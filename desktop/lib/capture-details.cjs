'use strict';
const globalCaches=new WeakMap();
async function captureDetails(session,result) {
  const options={reader:session.reader,app:result.probe.app,metadata:result.metadata};
  const {captureLandmarks}=require('./live-landmarks.cjs');
  const {captureEntities}=require('./live-entities.cjs');
  const {captureWorldPrefabs}=require('./world-prefabs.cjs');
  let cached=globalCaches.get(session);
  const globalRequest=cached&&cached.key===result.probe.worldKey&&Date.now()-cached.at<60000?Promise.resolve(cached.data):captureWorldPrefabs(options).then(data=>{globalCaches.set(session,{key:result.probe.worldKey,at:Date.now(),data});return data;});
  const [icons,objects,globalObjects]=await Promise.allSettled([captureLandmarks(options),captureEntities(options),globalRequest]);
  const landmarks=icons.status==='fulfilled'?icons.value:{entities:[],diagnostics:[{code:'LANDMARK_READ_FAILED',message:icons.reason.message}]};
  const scene=objects.status==='fulfilled'?objects.value:{entities:[],complete:false,diagnostics:[{code:'SCENE_READ_FAILED',message:objects.reason.message}]};
  const worldPrefabs=globalObjects.status==='fulfilled'?globalObjects.value:null;
  if(!worldPrefabs)scene.diagnostics=[...(scene.diagnostics||[]),{code:'WORLD_PREFABS_UNAVAILABLE',message:globalObjects.reason.message}];
  return {landmarks,scene,worldPrefabs};
}
module.exports={captureDetails};
