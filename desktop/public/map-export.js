'use strict';
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.MapPngExport=api;
})(globalThis,function(){
  const FONT='"Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif';
  const LIMITS=Object.freeze({maxEdge:8192,maxPixels:32*1024*1024,maxMapEdge:4096});
  const METADATA_KEY='fullmapvision';
  const PNG_SIGNATURE=[137,80,78,71,13,10,26,10];
  const number=value=>Number.isFinite(Number(value))?Number(value):0;
  const text=value=>String(value??'');
  let crcTable=null;
  function bytesOf(value){
    if(value instanceof Uint8Array)return value;
    if(value instanceof ArrayBuffer)return new Uint8Array(value);
    if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
    throw Error('PNG 数据格式无效。');
  }
  function isPng(bytes){
    return bytes.length>=PNG_SIGNATURE.length&&PNG_SIGNATURE.every((value,index)=>bytes[index]===value);
  }
  function readU32(bytes,offset){
    return((bytes[offset]<<24)|(bytes[offset+1]<<16)|(bytes[offset+2]<<8)|bytes[offset+3])>>>0;
  }
  function writeU32(bytes,offset,value){
    bytes[offset]=value>>>24;bytes[offset+1]=value>>>16;bytes[offset+2]=value>>>8;bytes[offset+3]=value;
  }
  function crc32(bytes,start,end){
    if(!crcTable){
      crcTable=new Uint32Array(256);
      for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);crcTable[n]=c>>>0;}
    }
    let crc=0xffffffff;
    for(let at=start;at<end;at++)crc=(crc>>>8)^crcTable[(crc^bytes[at])&255];
    return(crc^0xffffffff)>>>0;
  }
  function latin1(bytes,start=0,end=bytes.length){
    let output='';
    for(let at=start;at<end;at+=8192)output+=String.fromCharCode.apply(null,bytes.subarray(at,Math.min(end,at+8192)));
    return output;
  }
  function asciiJson(value){
    const json=typeof value==='string'?value:JSON.stringify(value);
    if(typeof json!=='string'||!json)throw Error('没有可写入 PNG 的 JSON 数据。');
    return json.replace(/[^\x00-\x7f]/g,character=>'\\u'+character.charCodeAt(0).toString(16).padStart(4,'0'));
  }
  function chunkBytes(type,data){
    const result=new Uint8Array(12+data.length);
    writeU32(result,0,data.length);
    for(let at=0;at<4;at++)result[4+at]=type.charCodeAt(at);
    result.set(data,8);
    writeU32(result,8+data.length,crc32(result,4,8+data.length));
    return result;
  }
  function insertTextChunk(input,keyword,value){
    const bytes=bytesOf(input);
    if(bytes.length<33||!isPng(bytes))throw Error('不是有效的 PNG 文件。');
    const firstLength=readU32(bytes,8),firstType=latin1(bytes,12,16);
    if(firstType!=='IHDR'||firstLength!==13||20+firstLength>bytes.length)throw Error('PNG 缺少有效的 IHDR。');
    let offset=8,sawIend=false;
    while(offset+12<=bytes.length){
      const length=readU32(bytes,offset),end=offset+12+length,type=latin1(bytes,offset+4,offset+8);
      if(end>bytes.length)throw Error('PNG 数据不完整。');
      if(type==='IEND'){sawIend=true;break;}
      offset=end;
    }
    if(!sawIend)throw Error('PNG 文件缺少结束块。');
    const key=text(keyword);
    if(!key||key.length>79||/[^\x00-\x7f]/.test(key))throw Error('PNG 文本块关键字无效。');
    const keyBytes=Uint8Array.from(key,character=>character.charCodeAt(0));
    const valueBytes=Uint8Array.from(text(value),character=>{
      const code=character.charCodeAt(0);
      if(code>0x7f)throw Error('PNG 文本块只允许 ASCII。');
      return code;
    });
    const data=new Uint8Array(keyBytes.length+1+valueBytes.length);
    data.set(keyBytes,0);data[keyBytes.length]=0;data.set(valueBytes,keyBytes.length+1);
    const chunk=chunkBytes('tEXt',data),insertAt=8+12+firstLength;
    const result=new Uint8Array(bytes.length+chunk.length);
    result.set(bytes.subarray(0,insertAt),0);
    result.set(chunk,insertAt);
    result.set(bytes.subarray(insertAt),insertAt+chunk.length);
    return result;
  }
  function textChunks(input){
    const bytes=bytesOf(input);
    if(!isPng(bytes))throw Error('不是有效的 PNG 文件。');
    const chunks=[];
    let offset=8;
    while(offset+12<=bytes.length){
      const length=readU32(bytes,offset),type=latin1(bytes,offset+4,offset+8),start=offset+8,end=start+length;
      if(end+4>bytes.length)throw Error('PNG 数据不完整。');
      const data=bytes.subarray(start,end);
      if(type==='tEXt'){
        const split=data.indexOf(0);
        if(split>0)chunks.push({keyword:latin1(data,0,split),text:latin1(data,split+1,data.length)});
      }else if(type==='iTXt'){
        const split=data.indexOf(0);
        if(split>0&&split+3<=data.length){
          const compressed=data[split+1],languageEnd=data.indexOf(0,split+3);
          if(languageEnd>=0){
            const translatedEnd=data.indexOf(0,languageEnd+1);
            if(translatedEnd>=0&&compressed===0){
              const decoded=new TextDecoder('utf-8').decode(data.subarray(translatedEnd+1));
              chunks.push({keyword:latin1(data,0,split),text:decoded});
            }
          }
        }
      }
      if(type==='IEND')break;
      offset=end+4;
    }
    return chunks;
  }
  function embedJson(input,json){
    return insertTextChunk(input,METADATA_KEY,asciiJson(json));
  }
  function readJson(input){
    const chunks=textChunks(input);
    let own=null;
    for(const chunk of chunks)if(chunk.keyword===METADATA_KEY)own=chunk.text;
    if(own)return own;
    for(const chunk of chunks){
      const value=chunk.text.trim();
      if(!value)continue;
      try{
        const parsed=JSON.parse(value);
        if(parsed&&(parsed.format==='fullmapvision-archive'||parsed.kind==='snapshot'))return chunk.text;
      }catch{}
    }
    return null;
  }
  function stamp(value){
    const d=new Date(value);
    if(!Number.isFinite(d.getTime()))return null;
    const values=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(p=>[p.type,p.value]));
    return{display:`${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`,file:`${values.year}${values.month}${values.day}-${values.hour}${values.minute}`};
  }
  function filename(snapshot){
    const safe=value=>text(value).replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'').slice(0,72)||'地图';
    const at=stamp(snapshot.capturedAt||snapshot.map?.entityScope?.capturedAt||snapshot.map?.capturedAt);
    return`${safe(snapshot.archiveName||snapshot.map?.name||'本地存档')}-${safe(snapshot.layerName||'地图')}-${at?.file||'时间未记录'}.png`;
  }
  function legend(snapshot){
    const entries=[],byKey=new Map(),seen=new Map();
    for(const type of snapshot.selectedTypes||[]){
      if(type.selected===false)continue;
      const key=text(type.key||type.prefab||type.id),label=text(type.label||type.name||'未识别物件'),category=text(type.category);
      // The caller provides UI groups. Keep their stable key: identically named
      // unknown prefabs and a Boss versus its spawn point may be distinct.
      const identity=key||`${category}\n${label}`;
      let entry=seen.get(identity);
      if(!entry){entry={key:identity,label,category,iconName:type.iconName||type.prefab||key,prefabs:[],count:0,current:0,cached:0};seen.set(identity,entry);entries.push(entry);}
      for(const member of new Set([key,...(type.prefabs||type.keys||[])]))if(member){entry.prefabs.push(text(member));byKey.set(text(member),entry);}
    }
    for(const entity of snapshot.visibleEntities||[]){
      const keys=[entity._groupKey,entity.groupKey,entity._key,entity.prefab,entity.iconName,entity.type].filter(Boolean).map(String);
      const entry=keys.map(k=>byKey.get(k)).find(Boolean);
      if(!entry)continue;
      entry.count++;
      if(entity.observationType==='current-scan'||entity.source==='loaded-scene-object')entry.current++;
      else entry.cached++;
    }
    return entries.filter(e=>snapshot.includeEmptyTypes||e.count>0);
  }
  function wrap(ctx,value,width){
    const lines=[];
    for(const paragraph of text(value).split(/\r?\n/)){
      let line='';
      for(const character of paragraph){
        const candidate=line+character;
        if(line&&ctx.measureText(candidate).width>width){lines.push(line);line=character;}
        else line=candidate;
      }
      lines.push(line);
    }
    return lines;
  }
  function plan(snapshot,ctx,options={}){
    const map=snapshot.map||{},w=number(map.width),h=number(map.height);
    if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1)throw Error('没有可导出的完整地图。');
    const margin=48,mapEdge=Math.min(LIMITS.maxMapEdge,Math.max(1536,number(options.mapEdge)||Math.max(w,h)*8)),scale=mapEdge/Math.max(w,h);
    const width=Math.ceil(Math.max(1280,w*scale)+margin*2),contentWidth=width-margin*2;
    ctx.font=`600 32px ${FONT}`;
    const title=wrap(ctx,snapshot.archiveName||map.name||'本地存档',contentWidth);
    const infoLines=Array.isArray(snapshot.infoLines)?snapshot.infoLines.map(text).filter(Boolean).slice(0,4):[];
    const titleHeight=title.length*42,headerHeight=titleHeight+102+(infoLines.length?infoLines.length*27+10:0);
    const mapRect={x:(width-w*scale)/2,y:headerHeight,width:w*scale,height:h*scale,scale,mapWidth:w,mapHeight:h,pixelRatio:1};
    const entries=legend(snapshot),columns=Math.min(8,Math.max(1,Math.floor(contentWidth/340))),gap=22,columnWidth=(contentWidth-(columns-1)*gap)/columns;
    ctx.font=`20px ${FONT}`;
    const rows=[];
    for(let at=0;at<entries.length;at+=columns){
      const items=entries.slice(at,at+columns).map(entry=>({...entry,lines:wrap(ctx,entry.label,columnWidth-96)}));
      rows.push({items,height:Math.max(52,...items.map(item=>item.lines.length*27+20))});
    }
    const legendTop=mapRect.y+mapRect.height+36,legendHeight=Math.max(68,rows.reduce((sum,row)=>sum+row.height,0));
    const footerTop=legendTop+82+legendHeight+28,height=Math.ceil(footerTop+86);
    if(width>LIMITS.maxEdge||height>LIMITS.maxEdge||width*height>LIMITS.maxPixels)throw Error('地图和图例超出单张 PNG 的尺寸上限，请减少勾选类型后再导出。');
    let rowY=legendTop+82;
    for(const row of rows){row.y=rowY;rowY+=row.height;}
    return{width,height,margin,mapRect,title,titleHeight,infoLines,headerHeight,legend:entries,legendTop,rows,columns,columnWidth,gap,footerTop};
  }
  function writeLines(ctx,lines,x,y,lineHeight){for(let i=0;i<lines.length;i++)ctx.fillText(lines[i],x,y+i*lineHeight);}
  function drawLayout(ctx,layout,snapshot,iconFor){
    const {width,height,margin,mapRect}=layout;
    ctx.fillStyle='#f6f3e9';ctx.fillRect(0,0,width,height);
    ctx.textAlign='left';ctx.textBaseline='top';ctx.fillStyle='#193d32';ctx.font=`600 32px ${FONT}`;
    writeLines(ctx,layout.title,margin,28,42);
    const capture=stamp(snapshot.capturedAt||snapshot.map?.entityScope?.capturedAt||snapshot.map?.capturedAt);
    ctx.font=`20px ${FONT}`;ctx.fillStyle='#627265';
    ctx.fillText(`${snapshot.layerName||'地图'} · ${snapshot.map.width} × ${snapshot.map.height} 格 · 扫描时间 ${capture?.display||'未记录'}（香港时间）`,margin,28+layout.title.length*42+8);
    if(layout.infoLines.length){
      ctx.font=`18px ${FONT}`;ctx.fillStyle='#425b50';
      const infoTop=28+layout.title.length*42+40;
      for(let i=0;i<layout.infoLines.length;i++)ctx.fillText(layout.infoLines[i],margin,infoTop+i*27,width-margin*2);
    }
    ctx.fillStyle='#172f2a';ctx.fillRect(mapRect.x,mapRect.y,mapRect.width,mapRect.height);
    ctx.font=`600 26px ${FONT}`;ctx.fillStyle='#193d32';
    ctx.fillText(`当前图例 · ${layout.legend.length} 类 · ${(snapshot.visibleEntities||[]).length} 个标记`,margin,layout.legendTop);
    ctx.font=`18px ${FONT}`;ctx.fillStyle='#627265';
    const shieldCounts=new Map();for(const entity of snapshot.visibleEntities||[]){const badge=entity._shield?.badge;if(badge)shieldCounts.set(badge,(shieldCounts.get(badge)||0)+1);}
    const shieldSummary=[...shieldCounts].map(([badge,count])=>`${badge}×${count}`).join('、');
    const visible=new Set(snapshot.visibleEntities||[]),linkCount=(Array.isArray(snapshot.links)?snapshot.links:[]).filter(link=>visible.has(link.a)&&visible.has(link.b)).length;
    const shadowBaseCount=(snapshot.visibleEntities||[]).filter(entity=>entity._highlight?.key==='shadow-trio-base').length;
    const filter=[snapshot.sourceLabel||'全部来源',shieldSummary?`元素盾：${shieldSummary}`:'',shadowBaseCount?`暗影三基佬基座 ${shadowBaseCount} 座（红色）`:'',linkCount?`固定连接 ${linkCount} 组（彩色虚线）`:''].filter(Boolean).join(' · ');
    ctx.fillText(filter,margin,layout.legendTop+38,width-margin*2);
    ctx.strokeStyle='#d9dfd2';ctx.lineWidth=1;
    for(const row of layout.rows)for(let column=0;column<row.items.length;column++){
      const entry=row.items[column],x=margin+column*(layout.columnWidth+layout.gap),y=row.y;
      const image=iconFor?.(entry.iconName,entry);
      if(image&&(image.naturalWidth||image.width)&&(image.naturalHeight||image.height)){
        const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height,s=Math.min(32/iw,32/ih);
        ctx.drawImage(image,x+(32-iw*s)/2,y+5+(32-ih*s)/2,iw*s,ih*s);
      }else{ctx.fillStyle='#a8b98a';ctx.beginPath();ctx.arc(x+16,y+21,5,0,Math.PI*2);ctx.fill();}
      ctx.textAlign='left';ctx.font=`20px ${FONT}`;ctx.fillStyle='#243d31';writeLines(ctx,entry.lines,x+44,y+3,27);
      ctx.textAlign='right';ctx.fillStyle='#627265';ctx.fillText(entry.count.toLocaleString('zh-CN'),x+layout.columnWidth-4,y+3);ctx.textAlign='left';
      ctx.beginPath();ctx.moveTo(x,y+row.height-8);ctx.lineTo(x+layout.columnWidth,y+row.height-8);ctx.stroke();
    }
    if(!layout.legend.length){ctx.fillStyle='#627265';ctx.font=`20px ${FONT}`;ctx.fillText('当前筛选条件下没有标记。',margin,layout.legendTop+88);}
    ctx.strokeStyle='#cbd5c5';ctx.beginPath();ctx.moveTo(margin,layout.footerTop);ctx.lineTo(width-margin,layout.footerTop);ctx.stroke();
    ctx.font=`17px ${FONT}`;ctx.fillStyle='#627265';
    ctx.fillText('荒野图志 · 当前图层全图 · 按导出时的类型和来源筛选',margin,layout.footerTop+18);
    ctx.fillText('红色标记为暗影三基佬基座；全局缓存及刷新点不代表当前存在或存活；已加载场景仅覆盖角色附近；地图朝向与网页显示一致。',margin,layout.footerTop+46);
  }
  async function create(snapshot,options={}){
    if(typeof options.renderMap!=='function')throw Error('地图导出绘制器未就绪。');
    const canvas=options.createCanvas?options.createCanvas():globalThis.document?.createElement('canvas');
    if(!canvas)throw Error('当前环境不支持 PNG 导出。');
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('无法创建导出画布。');
    const layout=plan(snapshot,ctx,options);
    canvas.width=layout.width;canvas.height=layout.height;
    drawLayout(ctx,layout,snapshot,options.iconFor);
    ctx.save();
    try{
      const rect=layout.mapRect;
      ctx.beginPath();ctx.rect(rect.x,rect.y,rect.width,rect.height);ctx.clip();
      await options.renderMap(ctx,Object.freeze({...rect}),snapshot);
    }finally{ctx.restore();}
    let blob;
    if(typeof canvas.convertToBlob==='function')blob=await canvas.convertToBlob({type:'image/png'});
    else if(typeof canvas.toBlob==='function')blob=await new Promise((resolve,reject)=>{
      try{canvas.toBlob(value=>value?resolve(value):reject(Error('PNG 编码失败，请重试。')),'image/png');}catch(error){reject(error);}
    });
    if(!blob||blob.type!=='image/png')throw Error('当前浏览器无法编码 PNG，请更新浏览器后重试。');
    if(options.metadataJson!=null&&options.metadataJson!==''){
      const embedded=embedJson(new Uint8Array(await blob.arrayBuffer()),options.metadataJson);
      blob=new Blob([embedded],{type:'image/png'});
    }
    return{blob,filename:filename(snapshot),width:layout.width,height:layout.height,legend:layout.legend,mapRect:layout.mapRect};
  }
  function download(result){
    if(!result?.blob||result.blob.type!=='image/png')throw Error('没有可下载的 PNG。');
    const url=URL.createObjectURL(result.blob),anchor=document.createElement('a');
    anchor.href=url;anchor.download=result.filename;anchor.hidden=true;document.body.append(anchor);
    try{anchor.click();}finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }
  return{create,download,embedJson,readJson,textChunks,legend,plan,filename,limits:LIMITS,metadataKey:METADATA_KEY};
});
