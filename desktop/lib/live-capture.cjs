'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createSession}=require('./live-session.cjs');
const {captureDetails}=require('./capture-details.cjs');
const ROOT=path.resolve(__dirname,'..');
async function capture(options={}) {
 const adbPath=options.adbPath||process.env.ADB_PATH||'adb';
  const serial=options.serial||'127.0.0.1:16384';
  const session=options.session||await createSession({adbPath,serial});
  const result=await session.terrain(options.probe);
  if(!options.terrainOnly)Object.assign(result,await captureDetails(session,result));
  const after=await session.probe();
  if(after.worldKey!==result.probe.worldKey)throw Error('采集期间世界已切换，请重试');
  Object.assign(result.metadata,{className:'GameApp',arrayName:'TileInfo[,]',scope:'current map array and explicitly bounded scene/minimap object containers',landmarkCount:result.landmarks?.entities.length||0,sceneCount:result.scene?.entities.length||0,trace:[{label:'GameApp instance',value:'0x'+result.probe.app.toString(16)}]});
  const directory=path.resolve(ROOT,options.output||'.runtime/live-capture');fs.mkdirSync(directory,{recursive:true});
  for(const [name,bytes]of [['map-header.bin',result.header],['map-bounds.bin',result.bounds],['map-data.bin',result.data]])fs.writeFileSync(path.join(directory,name),bytes);
  fs.writeFileSync(path.join(directory,'map-capture.json'),JSON.stringify(result.metadata,null,2));
  if(result.landmarks)fs.writeFileSync(path.join(directory,'map-landmarks.json'),JSON.stringify(result.landmarks,null,2));
  if(result.scene)fs.writeFileSync(path.join(directory,'map-scene.json'),JSON.stringify(result.scene,null,2));
  return result;
}
module.exports={capture};
if(require.main===module)capture().then(r=>console.log(JSON.stringify({...r.metadata,trace:undefined},null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
