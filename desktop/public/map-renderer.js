'use strict';
(function(root,factory){const api=factory(root.MapRenderIndex||(typeof require==='function'?require('./map-render-index.js'):null));if(typeof module==='object'&&module.exports)module.exports=api;else root.MapRenderer=api;})(globalThis,function(index){
  const CACHE_BYTES=64*1024*1024;
  function create({imageFor,iconUrl,onReady=()=>{},makeCanvas=()=>document.createElement('canvas')}){
    const stamps=new Map();let current=null,visible=[],spatial=index.build([]),detailTimer=0,idleTimer=0,markerTimer=0,markerLayer=null,interacting=false,epoch=0;
    const make=(w,h)=>{const c=makeCanvas();c.width=Math.ceil(w);c.height=Math.ceil(h);return c;};
    function setScene({map,terrain,regions,grounds}){
      cancel();const roads=new Path2D(),routes=new Path2D(),s=map.coordinateSystem||{},size=s.tileSize||4,ox=Number.isFinite(s.originX)?s.originX:-map.width*size/2,oz=Number.isFinite(s.originZ)?s.originZ:-map.height*size/2;
      for(const i of map.roadCells||[])if(Number.isInteger(i))roads.rect(i%map.width,map.height-1-Math.floor(i/map.width),1,1);
      for(const route of map.routes||[]){const points=route.points||route;if(!Array.isArray(points))continue;points.forEach((p,i)=>{const x=Number.isFinite(p.tileX)?p.tileX:(p.x-ox)/size,y=Number.isFinite(p.tileY)?p.tileY:(p.z-oz)/size;if(Number.isFinite(x)&&Number.isFinite(y))routes[i?'lineTo':'moveTo'](x,map.height-y);});}
      markerLayer=null;current={map,terrain,regions,grounds,roads,routes,overview:null,chunks:new Map(),chunkBytes:0,version:0,pending:[],layers:null};return current;
    }
    function setEntities(entities){visible=entities;spatial=index.build(entities);markerLayer=null;}
    function cancel(){epoch++;clearTimeout(detailTimer);clearTimeout(idleTimer);clearTimeout(markerTimer);detailTimer=0;idleTimer=0;markerTimer=0;}
    function interaction(active){interacting=active;if(active){clearTimeout(detailTimer);detailTimer=0;}else onReady();}
    function settle(){interaction(true);clearTimeout(idleTimer);idleTimer=setTimeout(()=>{idleTimer=0;interaction(false);},120);}
    function assetLoaded(terrain){stamps.clear();if(!terrain){clearTimeout(markerTimer);const refresh=()=>{if(interacting){markerTimer=setTimeout(refresh,100);return;}markerTimer=0;markerLayer=null;onReady();};markerTimer=setTimeout(refresh,60);return;}const scene=current;if(!scene)return;clearTimeout(scene.refreshTimer);const refresh=()=>{if(current!==scene)return;if(interacting){scene.refreshTimer=setTimeout(refresh,100);return;}scene.version++;scene.overview=null;scene.chunks.clear();scene.chunkBytes=0;scene.pending=[];onReady();};scene.refreshTimer=setTimeout(refresh,80);}
    function patch(scene,x,y,w,h,resolution,textures=true){
      const {map}=scene,c=make(w*resolution,h*resolution),ctx=c.getContext('2d');ctx.drawImage(scene.terrain,x,y,w,h,0,0,c.width,c.height);if(!textures)return c;
      ctx.scale(c.width/w,c.height/h);ctx.translate(-x,-y);const paths=new Map();
      // Merge adjacent cells with the same ground into one path rectangle.
      // Large underground maps have hundreds of thousands of tiles but only a
      // few thousand horizontal runs; one rect per tile made the first
      // overview draw block the WebView for tens of seconds.
      for(let yy=y;yy<y+h;yy++){const row=(map.height-1-yy)*map.width;let xx=x;while(xx<x+w){const code=map.tiles[row+xx];let end=xx+1;while(end<x+w&&map.tiles[row+end]===code)end++;let path=paths.get(code);if(!path){path=new Path2D();paths.set(code,path);}path.rect(xx,yy,end-xx,1.01);xx=end;}}
      for(const[code,path]of paths){const ground=scene.grounds.get(String(code)),url=ground?.textureUrl,img=imageFor(url);if(!img)continue;const pattern=ctx.createPattern(img,'repeat'),span=map.rendering?.textureTileSpan||ground.tileSpan||32/3.5;pattern.setTransform(new DOMMatrix().scale(span/img.naturalWidth,span/img.naturalHeight));ctx.fillStyle=pattern;ctx.fill(path);}return c;
    }
    function scheduleDetails(scene){
      if(detailTimer||interacting||!scene.pending.length||scene!==current)return;const generation=epoch;
      detailTimer=setTimeout(()=>{detailTimer=0;if(interacting||generation!==epoch||scene!==current)return;const next=scene.pending.shift();if(next&&!scene.chunks.has(next.key)){
        const chunk=patch(scene,next.x,next.y,next.w,next.h,next.resolution),bytes=chunk.width*chunk.height*4;
        while(scene.chunkBytes+bytes>CACHE_BYTES&&scene.chunks.size){const key=scene.chunks.keys().next().value,old=scene.chunks.get(key);scene.chunkBytes-=old.width*old.height*4;scene.chunks.delete(key);}scene.chunks.set(next.key,chunk);scene.chunkBytes+=bytes;onReady();
      }scheduleDetails(scene);},16);
    }
    function bounds(scene,v,pad=32){return{left:(-v.x-pad)/v.scale,right:(v.width-v.x+pad)/v.scale,bottom:scene.map.height-(v.height-v.y+pad)/v.scale,top:scene.map.height-(-v.y-pad)/v.scale};}
    function candidates(scene,v){return spatial.query(bounds(scene,v));}
    function stamp(entity){
      const url=iconUrl(entity._descriptor?.iconName||entity.iconName||entity.prefab),boss=/boss/.test(entity._descriptor?.category||entity.category||''),live=entity.observationType==='current-scan'||entity.source==='loaded-scene-object',highlight=entity._highlight?.key||'',size=boss?29:25,key=[url||'',boss,live,highlight].join('|');
      if(stamps.has(key))return stamps.get(key);const c=make(68,68),ctx=c.getContext('2d'),img=imageFor(url);ctx.scale(2,2);ctx.beginPath();ctx.arc(17,17,size/2+2,0,Math.PI*2);ctx.fillStyle=highlight?'rgba(201,37,45,.95)':live?'rgba(105,208,154,.72)':'rgba(23,31,29,.76)';ctx.fill();if(highlight){ctx.strokeStyle='rgba(255,224,224,.94)';ctx.lineWidth=1.4;ctx.stroke();}if(img){const scale=Math.min(size/img.naturalWidth,size/img.naturalHeight);ctx.drawImage(img,17-img.naturalWidth*scale/2,17-img.naturalHeight*scale/2,img.naturalWidth*scale,img.naturalHeight*scale);}else{ctx.fillStyle=highlight?'#fff5f5':boss?'#f5a46b':'#e5d59d';ctx.beginPath();ctx.arc(17,17,5,0,Math.PI*2);ctx.fill();}stamps.set(key,c);return c;
    }
    function drawLinks(ctx,scene,v,links,entities){
      if(!Array.isArray(links)||!links.length)return;
      const shown=new Set(Array.isArray(entities)?entities:[]),active=links.filter(link=>shown.has(link.a)&&shown.has(link.b));
      if(!active.length)return;
      const scale=v.scale,dash=[9/scale,6/scale];
      ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
      for(const link of active){
        const a=link.a?._position,b=link.b?._position;if(!a||!b)continue;
        const ax=a.tileX,ay=scene.map.height-a.tileY,bx=b.tileX,by=scene.map.height-b.tileY;
        if(![ax,ay,bx,by].every(Number.isFinite))continue;
        ctx.setLineDash(dash);
        ctx.strokeStyle='rgba(7,16,14,.74)';ctx.lineWidth=6/scale;
        ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);ctx.stroke();
        ctx.strokeStyle=link.color||'#ffd43b';ctx.lineWidth=3/scale;
        ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);ctx.stroke();
      }
      ctx.setLineDash([]);ctx.restore();
    }
    function drawMarkers(ctx,scene,v,entities,layers,labelLimit){
      const labels=new Map(),font='500 11px "Microsoft YaHei UI",system-ui';ctx.textAlign='center';ctx.textBaseline='top';ctx.font=font;let count=0;
      for(const e of entities){const p=e._position,x=v.x+p.tileX*v.scale,y=v.y+(scene.map.height-p.tileY)*v.scale;if(x<-32||y<-32||x>v.width+32||y>v.height+32)continue;ctx.drawImage(stamp(e),x-17,y-17,34,34);
        if(!layers.labels||count>=labelLimit)continue;const label=e._label,w=e._labelWidth||(e._labelWidth=ctx.measureText(label).width+10);
        const badge=e._shield?.badge||'',badgeW=badge?(e._shieldWidth||(e._shieldWidth=ctx.measureText(badge).width+12)):0,gap=badge?4:0,totalW=w+badgeW+gap;
        const rect={x:x-totalW/2,y:y+17,w:totalW,h:18},cells=[];let collides=false;
        for(let gy=Math.floor(rect.y/32);gy<=Math.floor((rect.y+18)/32);gy++)for(let gx=Math.floor(rect.x/128);gx<=Math.floor((rect.x+totalW)/128);gx++){const key=gx+','+gy;cells.push(key);for(const q of labels.get(key)||[])if(q.x<rect.x+totalW&&q.x+q.w>rect.x&&q.y<rect.y+18&&q.y+q.h>rect.y){collides=true;break;}}
        if(collides)continue;for(const key of cells){if(!labels.has(key))labels.set(key,[]);labels.get(key).push(rect);}count++;
        const highlight=!!e._highlight;ctx.fillStyle=highlight?'rgba(164,28,36,.94)':'rgba(15,24,23,.84)';ctx.fillRect(rect.x,rect.y,w,18);ctx.fillStyle=highlight?'#fff5f5':'#f5eed7';ctx.fillText(label,rect.x+w/2,rect.y+2);
        if(badge){ctx.fillStyle=e._shield.color;ctx.fillRect(rect.x+w+gap,rect.y,badgeW,18);ctx.fillStyle='#fff';ctx.fillText(badge,rect.x+w+gap+badgeW/2,rect.y+2);}
      }
    }
    function drawMarkerLayer(ctx,scene,v,layers){
      const fixed=!!layers.fixedIcons;
      const fullWidth=scene.map.width*v.scale+160,fullHeight=scene.map.height*v.scale+160,whole=fullWidth<=4096&&fullHeight<=4096&&fullWidth*fullHeight<=4*1024*1024;
      let cache=markerLayer;
      const compatible=cache&&cache.scene===scene&&cache.labels===layers.labels&&cache.fixed===fixed;
      const covered=compatible&&(cache.whole||v.x-cache.view.x+cache.padding>=-280&&v.x-cache.view.x+cache.padding<=280&&v.y-cache.view.y+cache.padding>=-280&&v.y-cache.view.y+cache.padding<=280&&v.width===cache.viewportWidth&&v.height===cache.viewportHeight);
      // With fixedIcons the marker layer is never rescaled: if the zoom changes
      // it is rebuilt at the new scale, so stamps and labels keep their screen
      // size even during wheel/pinch gestures. Without the option the cache is
      // still reused (and temporarily scaled) while interacting, as before.
      if(!compatible||!covered||(cache.scale!==v.scale&&(fixed||!interacting))){
        const padding=whole?80:320,width=whole?fullWidth:v.width+padding*2,height=whole?fullHeight:v.height+padding*2,view={x:whole?padding:v.x+padding,y:whole?padding:v.y+padding,width,height,scale:v.scale},image=make(width,height),drawContext=image.getContext('2d');
        drawMarkers(drawContext,scene,view,whole?visible:candidates(scene,view),layers,160);
        cache=markerLayer={scene,labels:layers.labels,image,view,scale:v.scale,padding,whole,fixed,viewportWidth:v.width,viewportHeight:v.height};
      }
      const ratio=fixed?1:v.scale/cache.scale,x=v.x-cache.view.x*ratio,y=v.y-cache.view.y*ratio;ctx.drawImage(cache.image,x,y,cache.image.width*ratio,cache.image.height*ratio);
    }
    function drawRegions(ctx,scene,v){const used=[];ctx.font='600 13px "Microsoft YaHei UI",system-ui';ctx.textAlign='center';ctx.textBaseline='middle';for(const r of scene.regions){if(r.size*v.scale*v.scale<1300)continue;const x=v.x+r.x*v.scale,y=v.y+r.y*v.scale;if(x<0||y<0||x>v.width||y>v.height||used.some(p=>Math.abs(p.x-x)<95&&Math.abs(p.y-y)<34))continue;used.push({x,y});ctx.strokeStyle='rgba(20,30,25,.8)';ctx.lineWidth=4;ctx.strokeText(r.label,x,y);ctx.fillStyle='rgba(239,234,207,.8)';ctx.fillText(r.label,x,y);}}
    function drawGrid(ctx,scene,v){const m=scene.map,step=v.scale>5?8:32;ctx.strokeStyle='rgba(238,230,204,.15)';ctx.lineWidth=1;ctx.beginPath();for(let x=0;x<=m.width;x+=step){const px=v.x+x*v.scale;if(px<0||px>v.width)continue;ctx.moveTo(px,Math.max(0,v.y));ctx.lineTo(px,Math.min(v.height,v.y+m.height*v.scale));}for(let y=0;y<=m.height;y+=step){const py=v.y+y*v.scale;if(py<0||py>v.height)continue;ctx.moveTo(Math.max(0,v.x),py);ctx.lineTo(Math.min(v.width,v.x+m.width*v.scale),py);}ctx.stroke();}
    function render(ctx,v,{scene=current,layers,entities=null,exporting=false,links=[]}={}){
      if(!scene)return;const m=scene.map;ctx.save();ctx.translate(v.x,v.y);ctx.scale(v.scale,v.scale);ctx.imageSmoothingEnabled=true;
      if(!layers.textures)ctx.drawImage(scene.terrain,0,0,m.width,m.height);else if(exporting){const full=patch(scene,0,0,m.width,m.height,v.scale);ctx.drawImage(full,0,0,m.width,m.height);}else{
        if(!scene.overview)scene.overview=patch(scene,0,0,m.width,m.height,Math.min(4,2048/Math.max(m.width,m.height)));ctx.drawImage(scene.overview,0,0,m.width,m.height);
        if(v.scale>5){const size=32,resolution=v.scale>14?32:16,x0=Math.max(0,Math.floor(-v.x/v.scale/size)*size),y0=Math.max(0,Math.floor(-v.y/v.scale/size)*size),x1=Math.min(m.width,(v.width-v.x)/v.scale),y1=Math.min(m.height,(v.height-v.y)/v.scale),pending=[];
          for(let y=y0;y<y1;y+=size)for(let x=x0;x<x1;x+=size){const w=Math.min(size,m.width-x),h=Math.min(size,m.height-y),key=`${scene.version}:${x},${y},${resolution}`,chunk=scene.chunks.get(key);if(chunk)ctx.drawImage(chunk,x,y,w,h);else if(!interacting)pending.push({key,x,y,w,h,resolution});}scene.pending=pending;scheduleDetails(scene);
        }
      }
      if(layers.routes){ctx.fillStyle='rgba(219,190,132,.6)';ctx.fill(scene.roads);ctx.strokeStyle='#cdb98d';ctx.lineWidth=1.8/v.scale;ctx.stroke(scene.routes);}drawLinks(ctx,scene,v,links,entities||visible);ctx.restore();if(layers.grid)drawGrid(ctx,scene,v);if(layers.regions)drawRegions(ctx,scene,v);if(exporting)drawMarkers(ctx,scene,v,entities||visible,layers,1200);else drawMarkerLayer(ctx,scene,v,layers);
    }
    function pick(x,y,v){if(!current)return null;const tx=(x-v.x)/v.scale,ty=current.map.height-(y-v.y)/v.scale,radius=23/v.scale;let best=null,distance=23*23;for(const e of spatial.query({left:tx-radius,right:tx+radius,bottom:ty-radius,top:ty+radius})){const p=e._position,d=(v.x+p.tileX*v.scale-x)**2+(v.y+(current.map.height-p.tileY)*v.scale-y)**2;if(d<distance){distance=d;best=e;}}return best;}
    return{setScene,setEntities,render,pick,interaction,settle,assetLoaded,cancel,getScene:()=>current,getVisible:()=>visible};
  }
  return{create};
});
