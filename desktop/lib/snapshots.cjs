'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const toadstool=require('../public/entity-toadstool.js');
const entityLinks=require('../public/entity-links.js');
const ROOT=path.resolve(__dirname,'..');
const DEFAULT_DIRECTORY=path.join(ROOT,'data','worlds');
const safeId=/^[0-9a-f]{24}$/;
function layerFor(meta) {return meta.levelType===3?'home':meta.inDSTCave===true?'underground':meta.inDSTCave===false?'surface':'unknown';}
function createSnapshotStore({directory=DEFAULT_DIRECTORY,capture:captureLive}={}) {
const DIRECTORY=path.resolve(directory);
let capturing=false;
let cache={signature:null,summaries:[]};
function validate(map) {
  if(map?.kind!=='snapshot'||!safeId.test(map.id)||typeof map.source?.deviceId!=='string'||!Number.isInteger(map.width)||!Number.isInteger(map.height)||map.width<1||map.height<1||map.width*map.height>4000000||!Array.isArray(map.tiles)||map.tiles.length!==map.width*map.height)throw Error('无效世界快照');
  return map;
}
function summary(map) {
  return {id:map.id,name:map.name,label:map.label,width:map.width,height:map.height,capturedAt:map.capturedAt,sourceKind:'captured-world',deviceId:map.source.deviceId,deviceName:map.source.deviceName,roomId:map.source.roomId,complexMapId:map.source.complexMapId,worldMapId:map.source.worldMapId,levelType:map.source.levelType,difficulty:map.source.difficulty??null,personalSandboxId:map.source.personalSandboxId??null,gameArchiveName:map.source.gameArchiveName||null,archiveNameSource:map.source.archiveNameSource||null,layer:map.layer||layerFor(map.source),inDSTCave:map.source.inDSTCave??null,archiveGroupId:map.source.archiveGroupId||null,entityCount:map.entities?.length||0};
}
function directorySignature() {
  let names;try{names=fs.readdirSync(DIRECTORY).filter(name=>/^[0-9a-f]{24}\.json$/.test(name)).sort();}catch(error){if(error.code==='ENOENT')return'missing';throw error;}
  return names.map(name=>{try{const info=fs.statSync(path.join(DIRECTORY,name));return name+':'+info.size+':'+info.mtimeMs;}catch{return name+':missing';}}).join('|');
}
function cachedSummaries() {
  const signature=directorySignature();
  if(signature===cache.signature)return cache.summaries;
  const result=[];let files;try{files=fs.readdirSync(DIRECTORY);}catch(error){if(error.code==='ENOENT'){cache={signature,summaries:result};return result;}throw error;}
  for(const name of files.filter(name=>/^[0-9a-f]{24}\.json$/.test(name)))try{result.push(summary(validate(JSON.parse(fs.readFileSync(path.join(DIRECTORY,name),'utf8')))));}catch{}
  cache={signature,summaries:result};return result;
}
function listAllSnapshots(){return cachedSummaries().map(value=>({...value}));}
function listSnapshots() {
  const worlds=new Map();
  for(const map of cachedSummaries()){
    const key=map.roomId?[map.deviceId,map.roomId,map.levelType??'',map.worldMapId??'',map.inDSTCave===true?'underground':''].join(':'):map.id;
    if(!worlds.has(key)||map.capturedAt>worlds.get(key).capturedAt)worlds.set(key,map);
  }
  return [...worlds.values()].map(value=>({...value})).sort((a,b)=>b.capturedAt.localeCompare(a.capturedAt));
}
function readSnapshot(deviceId,id) {
  if(!safeId.test(id))throw Object.assign(Error('未找到已采集世界'),{code:'WORLD_NOT_FOUND'});
  let map;try{map=validate(JSON.parse(fs.readFileSync(path.join(DIRECTORY,id+'.json'),'utf8')));}catch(error){if(error.code==='ENOENT')throw Object.assign(Error('未找到已采集世界'),{code:'WORLD_NOT_FOUND'});throw error;}
  if(map.source.deviceId!==deviceId)throw Object.assign(Error('快照不属于该设备'),{code:'WORLD_NOT_FOUND'});
  return map;
}
function decorateDevices(result) {
  const saved=listSnapshots();
  const devices=result.devices.map(d=>({...d,worlds:[...(d.worlds||[]).filter(w=>w.sourceKind!=='captured-world'),...saved.filter(w=>w.deviceId===d.id)]}));
  for(const world of saved)if(!devices.some(d=>d.id===world.deviceId))devices.push({id:world.deviceId,name:world.deviceName||'离线采集设备',kind:'offline-snapshot',installed:false,running:false,offlineCaptured:true,worlds:saved.filter(w=>w.deviceId===world.deviceId),diagnostics:[{code:'OFFLINE_SNAPSHOTS',message:'这些世界副本已保存在本项目，可在设备关闭或断网时查看。'}]});
  return {...result,devices,snapshotCount:saved.length};
}
function buildSnapshotMap(device,captureResult) {
  const {decodeTileInfoGrid}=require('./live-grid.cjs');
  const meta=captureResult.metadata;
  if(!meta.roomId)throw Error('当前世界缺少可验证标识');
  // ComplexMapID changes on re-entry even for the same home. Room/level IDs
  // identify the saved world; keep one latest snapshot across those visits.
  const layer=layerFor(meta),layerLabel=layer==='underground'?' · 地下':layer==='surface'?' · 地表':'';
  const identity=[device.id,meta.roomId,meta.levelType??'',meta.worldMapId??''].join('\n')+(meta.inDSTCave===true?'\nunderground':'');
  const id=crypto.createHash('sha256').update(identity).digest('hex').slice(0,24);
  const name=(meta.levelType===3?'家园':meta.levelType===1?'沙盒世界':'世界')+layerLabel+' · '+(meta.complexMapId||meta.roomId);
  const source={kind:'runtime-snapshot',type:'runtime-snapshot',deviceId:device.id,deviceName:device.name,roomId:meta.roomId,complexMapId:meta.complexMapId,worldMapId:meta.worldMapId,levelType:meta.levelType,difficulty:Number.isInteger(meta.difficulty)?meta.difficulty:null,curPlayModel:Number.isInteger(meta.curPlayModel)?meta.curPlayModel:null,inDSTCave:typeof meta.inDSTCave==='boolean'?meta.inDSTCave:null,personalSandboxId:meta.personalSandboxId??null,capturedAt:meta.capturedAt,gameVersion:device.gameVersion,readOnly:true,terrainSha256:meta.dataSha256};
  source.archiveGroupId=typeof meta.archiveKey==='string'&&/^[0-9a-f]{24}$/.test(meta.archiveKey)?crypto.createHash('sha256').update(device.id+'\n'+meta.archiveKey).digest('hex').slice(0,24):null;
  source.gameArchiveName=typeof meta.archiveName==='string'&&meta.archiveName.trim()?meta.archiveName.trim():null;
  source.archiveNameSource=source.gameArchiveName?(meta.archiveNameSource||'game-memory'):null;
  const map=decodeTileInfoGrid({...captureResult,metadata:{id,name,capturedAt:meta.capturedAt,source}});
  map.layer=layer;
  applyDetails(map,captureResult);
  return map;
}
function saveCapture(device,captureResult) {
  return writeMap(buildSnapshotMap(device,captureResult));
}
function importMaps(maps) {
  if(!Array.isArray(maps)||!maps.length||maps.length>32)throw Object.assign(Error('存档包中的地图数量无效'),{code:'INVALID_REQUEST'});
  const worlds=[];
  for(const map of maps){
    try{validate(map);}catch(error){throw Object.assign(Error('存档地图数据无效：'+error.message),{code:'INVALID_REQUEST'});}
    if(map.width>8192||map.height>8192)throw Object.assign(Error('地图尺寸超出支持范围'),{code:'INVALID_REQUEST'});
    if((map.entities?.length||0)>200000)throw Object.assign(Error('地图物件数量超出支持范围'),{code:'INVALID_REQUEST'});
    worlds.push(writeMap(map).world);
  }
  return worlds;
}
function applyDetails(map,captureResult) {
  const meta=captureResult.metadata||{capturedAt:map.capturedAt};
  const landmarks=captureResult.landmarks;
  if(landmarks) {
    map.entities=landmarks.entities||[];map.entityCount=map.entities.length;
    map.entityScope={kind:'client-minimap-cache',complete:false,note:'仅采集客户端当前缓存的地图图标；未覆盖全世界资源。',capturedAt:landmarks.capturedAt||meta.capturedAt,containers:landmarks.containerStats||[],diagnostics:landmarks.diagnostics||[]};
    if(landmarks.coordinateSystem)map.coordinateSystem={...map.coordinateSystem,...landmarks.coordinateSystem,note:'坐标使用游戏原生 TileToWorld 公式及当前世界原点；显示朝向仍需游戏内对照。'};
    if(landmarks.rendering)map.rendering=landmarks.rendering;
    map.formatConfidence.entityPositions=map.entities.length?'native-world100-conversion-validated':'not-captured';
    map.formatConfidence.note='地形取自实际进程二维数组；图标只含客户端当前缓存，未覆盖全世界资源。';
    map.limitations=['地形取自客户端当时已经加载的内存数据。',map.entityScope.note,'快照不包含采集后的服务器变化。'];
  }
  const scene=captureResult.scene;
  if(scene) {
    const combined=[...map.entities],buckets=new Map();
    const key=(e,x=Math.floor(e.x),z=Math.floor(e.z))=>(e.prefab||e.iconName)+':'+x+':'+z;
    const index=e=>{const k=key(e);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(e);};
    combined.forEach(index);
    for(const entity of scene.entities||[]){
      let existing;for(let dx=-1;dx<=1&&!existing;dx++)for(let dz=-1;dz<=1&&!existing;dz++)existing=(buckets.get(key(entity,Math.floor(entity.x)+dx,Math.floor(entity.z)+dz))||[]).find(e=>Math.hypot(e.x-entity.x,e.z-entity.z)<.35);
      if(existing)Object.assign(existing,{...entity,id:existing.id,iconName:existing.iconName||entity.iconName});
      else{combined.push({...entity});index(combined.at(-1));}
    }
    map.entities=combined;map.entityCount=combined.length;
    map.entityScope={kind:'client-scene-cache',complete:false,note:'标注客户端已接收的地图图标及当前已加载物件；未覆盖整图尚未下发的特殊物件。',capturedAt:scene.capturedAt||meta.capturedAt,containers:[...(landmarks?.containerStats||map.entityScope?.containers||[]),...(scene.containerStats||[])],diagnostics:[...(landmarks?.diagnostics||map.entityScope?.diagnostics||[]),...(scene.diagnostics||[])]};
    map.formatConfidence.entityPositions='native-scene-and-minimap-fields';
    map.formatConfidence.note=map.entityScope.note;
    map.limitations=['地形取自客户端完整地图数组。',map.entityScope.note,'快照不包含采集后的服务器变化。'];
    map.stats.sceneEntities=(scene.entities||[]).length;map.stats.specialObjects=combined.filter(e=>e.specialKind).length;
  }
  // A scene observation alone cannot distinguish an empty toadstool pit.
  for(const e of map.entities||[])if(e.prefab==='toadstool_cap'){
    e.toadstoolState='unknown';e.iconName=toadstool.iconNameFor(e);delete e.toadstoolScale;delete e.toadstoolStateAt;
  }
  const global=captureResult.worldPrefabs;
  if(global){
    if(global.worldId&&global.worldId!==map.source.roomId)throw Error('全局物件数据不属于此世界');
    const combined=[...map.entities],buckets=new Map(),key=(e,x=Math.floor(e.x),z=Math.floor(e.z))=>(e.prefab||e.iconName)+':'+x+':'+z;
    const index=e=>{const k=key(e);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(e);};combined.forEach(index);
    const worldEntities=global.entities||[];
    // A big tentacle can switch between tentacle_pillar and tentacle_pillar_hole
    // at runtime. Treat both prefabs as the same fixed-link family when matching
    // a scene observation to its global cache record, keeping the scene state.
    const matchGlobal=e=>{
      const family=entityLinks.familyFor(e.prefab),prefabs=family?family.prefabs:[e.prefab||e.iconName];
      for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)for(const prefab of prefabs){
        const match=(buckets.get(prefab+':'+(Math.floor(e.x)+dx)+':'+(Math.floor(e.z)+dz))||[]).find(other=>Math.hypot(other.x-e.x,other.z-e.z)<.35);
        if(match)return match;
      }
      return null;
    };
    for(let order=0;order<worldEntities.length;order++){
      const e=worldEntities[order];let existing=matchGlobal(e);if(!existing){existing={...e};combined.push(existing);index(existing);}
      // Keep the global prefab order even when a scene entity was merged first;
      // the teleport-link helper relies on it to pair fixed wormhole/tentacle links.
      if(entityLinks.isLinkable(e.prefab))existing.prefabOrder=order;
      if(e.prefab==='toadstool_cap'){
        existing.toadstoolState=e.toadstoolState||toadstool.stateFromScale(e.toadstoolScale);
        existing.toadstoolScale=e.toadstoolScale||null;
        existing.toadstoolStateAt=global.capturedAt||meta.capturedAt||null;
        existing.iconName=toadstool.iconNameFor(existing);
      }}
    map.entities=combined;map.entityCount=combined.length;
    map.entityScope={kind:'world-prefab-cache',complete:false,note:'包含当前层全局预制体缓存及已接收物件；远处缓存不保证反映采集后变化。',capturedAt:global.capturedAt||meta.capturedAt,containers:[...(map.entityScope?.containers||[]),...(global.containerStats||[])],diagnostics:[...(map.entityScope?.diagnostics||[]),...(global.diagnostics||[])]};
    map.stats.worldPrefabEntities=(global.entities||[]).length;map.stats.specialObjects=combined.filter(e=>e.specialKind).length;
    map.formatConfidence.entityPositions='native-world-prefab-and-scene-fields';map.formatConfidence.note=map.entityScope.note;
    map.limitations=['地形取自客户端完整地图数组。',map.entityScope.note];
  }
  return map;
}
function writeMap(map) {
  validate(map);const id=map.id;fs.mkdirSync(DIRECTORY,{recursive:true});
  const temporary=path.join(DIRECTORY,id+'.'+process.pid+'.tmp');
  try{fs.writeFileSync(temporary,JSON.stringify(map),{flag:'wx'});fs.renameSync(temporary,path.join(DIRECTORY,id+'.json'));}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
  cache.signature=null;
  return {world:summary(map),map};
}
function updateDetails(deviceId,id,details) {
  const map=readSnapshot(deviceId,id);
  if(details.scene?.worldId&&details.scene.worldId!==map.source.roomId)throw Error('物件数据不属于此世界');
  applyDetails(map,details);return writeMap(map);
}
function trashSnapshots(ids){
  if(!Array.isArray(ids)||ids.some(id=>!safeId.test(id)))throw Error('无效地图标识');
  const directory=path.resolve(DIRECTORY,'..','archives-trash',Date.now()+'-'+crypto.randomBytes(4).toString('hex'));
  if(!directory.startsWith(path.resolve(DIRECTORY,'..')+path.sep))throw Error('无效回收目录');
  fs.mkdirSync(directory,{recursive:true});const moved=[];
  try{for(const id of new Set(ids)){const file=path.join(DIRECTORY,id+'.json');if(fs.existsSync(file)){fs.renameSync(file,path.join(directory,id+'.json'));moved.push(id);}}}
  catch(error){for(const id of moved)fs.renameSync(path.join(directory,id+'.json'),path.join(DIRECTORY,id+'.json'));throw error;}
  finally{cache.signature=null;}
  return{count:moved.length,directory};
}
async function captureDevice(device, options={}) {
  if(capturing)throw Object.assign(Error('正在采集，请等待当前读取完成'),{code:'CAPTURE_BUSY'});
  if(!device?.installed||!Number.isInteger(device.adbPort))throw Object.assign(Error('请选择已安装游戏的 MuMu 设备'),{code:'DEVICE_NOT_FOUND'});
  capturing=true;
  try {
    const adbPath=path.join(device.installPath,'nx_main','adb.exe');
    if(!fs.existsSync(adbPath))throw Error('设备缺少 ADB 工具');
    const capture=captureLive||require('./live-capture.cjs').capture;
    const result=await capture({adbPath,serial:'127.0.0.1:'+device.adbPort,output:'.runtime/live-capture',...(options?.profile?{profile:options.profile}:{})});
    return saveCapture(device,result);
  } finally {capturing=false;}
}
 return {listSnapshots,listAllSnapshots,readSnapshot,decorateDevices,buildSnapshotMap,saveCapture,applyDetails,updateDetails,trashSnapshots,captureDevice,summary,importMaps};
}
const defaultStore=createSnapshotStore();
module.exports={createSnapshotStore,buildSnapshotMap:defaultStore.buildSnapshotMap,...defaultStore};
