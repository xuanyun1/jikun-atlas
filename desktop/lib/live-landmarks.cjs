'use strict';
// Follows known minimap object fields only. Never writes process memory or scans a heap.
const MAX_ICONS=10000;
const PAGE=4096n;
const LABELS={multiplayer_portal:'绚丽之门'};
async function captureLandmarks({reader,app,metadata={}}={}) {
  if(!reader||typeof reader.read!=='function')throw Error('A verified read-only game reader is required');
  app=BigInt(app);if(app<=0n)throw Error('GameApp pointer is required');
  const trace=[],diagnostics=[],pageCache=new Map(),classCache=new Map();
  const read=async(address,length)=>{
    address=BigInt(address);if(length<0||length>16*1024*1024)throw Error('Invalid landmark read size');
    if(length>8192)return reader.read(address,length);
    const parts=[];let cursor=address,remaining=length;
    while(remaining){const page=cursor/PAGE*PAGE,key=page.toString();let bytes=pageCache.get(key);if(!bytes){bytes=await reader.read(page,4096);if(pageCache.size>2048)pageCache.delete(pageCache.keys().next().value);pageCache.set(key,bytes);}const offset=Number(cursor-page),n=Math.min(remaining,4096-offset);parts.push(bytes.subarray(offset,offset+n));cursor+=BigInt(n);remaining-=n;}
    return Buffer.concat(parts);
  };
  const ptr=async(address,label,nullable=false)=>{
    const value=(await read(address,8)).readBigUInt64LE(0);
    if(!value&&!nullable)throw Error(label+' is null');
    if(label)trace.push({label,address:'0x'+BigInt(address).toString(16),value:'0x'+value.toString(16)});
    return value;
  };
  const cstring=async(address)=>{if(!address)return '';const b=await read(address,128),end=b.indexOf(0);if(end<0)throw Error('Unterminated class name');return b.subarray(0,end).toString('utf8');};
  const className=async(address)=>{
    const klass=await ptr(address),key=klass.toString();if(classCache.has(key))return classCache.get(key);
    const name=await cstring(await ptr(klass+16n));classCache.set(key,name);return name;
  };
  const string=async(address,max=160)=>{
    if(!address)return '';const b=await read(address,24),n=b.readInt32LE(16);
    if(n<0||n>max)throw Error('Invalid icon string length');return n?(await read(address+20n,n*2)).toString('utf16le'):'';
  };
  const levelManager=await ptr(app+192n,'GameApp.mLevelManager');
  const world=await ptr(levelManager+104n,'LevelManager.mWorldMap');
  const worldClass=await className(world);
  const miniOffset=worldClass==='HomeWorldMap'?32n:['SandBoxWorldMap','DefaultWorldMap'].includes(worldClass)?24n:null;
  if(miniOffset===null)throw Object.assign(Error('Unsupported world map object: '+worldClass),{code:'LANDMARK_WORLD_UNSUPPORTED'});
  const minimap=await ptr(world+miniOffset,'WorldMap.MiniMap');
  const minimapClass=await className(minimap);
  if(!/minimapgenerator$/i.test(minimapClass))throw Error('Unexpected minimap class: '+minimapClass);
  const maxScale=(await read(minimap+16n,4)).readFloatLE();
  const rendering=Number.isFinite(maxScale)&&maxScale>0&&maxScale<100?{minimapMaxScale:maxScale,textureTileSpan:32/maxScale,confidence:'native-paint-scale-validated'}:null;
  let coordinateSystem=null;
  try{
    const manager=await ptr(world+(worldClass==='HomeWorldMap'?40n:16n),'WorldMap.mWorldMapManager');
    if(await className(manager)!=='WorldMapManager')throw Error('Unexpected world map manager class');
    const generator=await ptr(manager+24n,'WorldMapManager.worldGen');
    if(await className(generator)!=='WorldMapGenerator')throw Error('Unexpected world map generator class');
    const b=await read(generator+16n,16),width=b.readInt32LE(0),height=b.readInt32LE(4),offsetX=b.readInt32LE(8),offsetY=b.readInt32LE(12);
    if(width<1||height<1||width>4096||height>4096||Math.abs(offsetX)>4096||Math.abs(offsetY)>4096)throw Error('Invalid world generator dimensions');
    if((metadata.width&&metadata.width!==width)||(metadata.height&&metadata.height!==height))throw Error('World generator dimensions differ from captured terrain');
    coordinateSystem={tileSize:4,originX:-offsetX*4,originZ:-offsetY*4,width,height,offsetX,offsetY,confidence:'native-conversion-validated',evidence:'WorldMapGenerator.TileToWorld (tile - Offset) * 4; generator fields match terrain dimensions'};
  }catch(error){diagnostics.push({code:'LANDMARK_COORDINATES_UNAVAILABLE',message:error.message});}
  const containers=[{name:'m_StaticIconInfo',offset:88n,keyKind:'vector2int'},{name:'data2ui',offset:128n,keyKind:'icon'}];
  const pointers=new Map(),containerStats=[];
  for(const container of containers){
    const address=await ptr(minimap+container.offset,container.name,true);
    if(!address){containerStats.push({name:container.name,count:0,available:false});continue;}
    try{
      const dictName=await className(address);if(dictName!=='Dictionary`2')throw Error('Unexpected icon dictionary: '+dictName);
      const head=await read(address,48),entries=head.readBigUInt64LE(24),count=head.readInt32LE(32),free=head.readInt32LE(44);
      if(count<0||count>MAX_ICONS||free<0||free>count)throw Error('Icon dictionary exceeds bounded count');
      if(!count){containerStats.push({name:container.name,count:0,free,available:true});continue;}
      if(!entries)throw Error('Missing icon dictionary entries');
      const arrayHead=await read(entries,32),capacity=Number(arrayHead.readBigUInt64LE(24));
      if(capacity<count||capacity>MAX_ICONS*3)throw Error('Invalid icon entry capacity');
      const body=await read(entries+32n,count*24);let used=0;
      for(let i=0;i<count;i++){
        const p=i*24;if(body.readInt32LE(p)<0)continue;
        const icon=body.readBigUInt64LE(p+(container.keyKind==='icon'?8:16));if(!icon)continue;
        const key=icon.toString();if(!pointers.has(key))pointers.set(key,{pointer:icon,sources:[]});
        const sources=pointers.get(key).sources;if(!sources.includes(container.name))sources.push(container.name);used++;
      }
      containerStats.push({name:container.name,count,free,used,available:true});
    }catch(error){diagnostics.push({code:'LANDMARK_CONTAINER_UNREADABLE',container:container.name,message:error.message});}
  }
  const entities=[],skipped={wrongClass:0,invalidPosition:0,unreadable:0};
  for(const item of pointers.values()){
    try{
      if(await className(item.pointer)!=='MiniMapIcon'){skipped.wrongClass++;continue;}
      // MiniMapIcon.pos is Vector2Int containing world X/Z multiplied by 100.
      // AddStaticIcons multiplies source float positions by 100 before creating the icon;
      // SetIconPos passes this field to WorldPos2MiniInt100, which rescales by 0.01.
      const b=await read(item.pointer,88),rawX=b.readInt32LE(20),rawZ=b.readInt32LE(24),x=rawX/100,z=rawZ/100;
      if(Math.max(Math.abs(x),Math.abs(z))>10000000){skipped.invalidPosition++;continue;}
      const iconName=await string(b.readBigUInt64LE(32)),guid=await string(b.readBigUInt64LE(56));
      const type=b.readInt32LE(40),id=b.readInt32LE(44);
      const name=LABELS[iconName]||iconName||'地图图标 '+type;
      entities.push({id:guid||'minimap-'+id+'-'+entities.length,name,label:name,type:'minimap-'+type,prefab:iconName,iconName,guid,x,z,priority:b.readInt32LE(48),source:'loaded-minimap-cache',sourceContainers:item.sources,positionConfidence:'native-world100-conversion-validated'});
    }catch{skipped.unreadable++;}
  }
  const current=(await reader.read(levelManager+104n,8)).readBigUInt64LE(0);
  if(current!==world)throw Object.assign(Error('World changed while reading minimap icons'),{code:'LANDMARK_WORLD_CHANGED'});
  return {entities,coordinateSystem,rendering,scope:'loaded-minimap-cache',coverage:'Client-side minimap entries currently retained; not proof of all resources in the entire world.',capturedAt:new Date().toISOString(),worldClass,minimapClass,containerStats,skipped,diagnostics,trace,source:{type:'read-only-game-memory',worldId:metadata.roomId||metadata.worldId||null}};
}
module.exports={captureLandmarks};
