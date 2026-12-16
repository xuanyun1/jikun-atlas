'use strict';
const path=require('node:path');
const {createSession}=require('./live-session.cjs');
function createMonitor({discover,snapshots,openSession=createSession,enrich,pollIntervalMs=750,rescanIntervalMs=10000,markerRefreshMs=15000,now=()=>Date.now()}={}) {
  let state={enabled:false,phase:'off',message:'自动采集已关闭，保留当前地图',deviceId:null,deviceName:null,worldKey:null,world:null,lastCaptureAt:null,captureSequence:0,pollIntervalMs,enriching:false,durationMs:null,capturingStartedAt:null};
  let generation=0,timer=null,busy=false,selected='',cachedDevices=[],scannedAt=-Infinity,current=null,capturedKey=null,enrichment=null,latestTerrain=null,lastEnrichedAt=-Infinity;
  const status=()=>({...state,selectedDeviceId:selected||null,world:state.world?{...state.world}:null});
  const update=(patch)=>{state={...state,...patch};};
  const valid=g=>state.enabled&&generation===g;
  const schedule=()=>{if(state.enabled&&!timer)timer=setTimeout(()=>{timer=null;void tick();},pollIntervalMs);};
  async function enrichMap(device,session,result,key,g) {
    if(!enrich)return;
    update({enriching:true,message:'全图已就绪，正在读取特殊物件'});
    const task={key,g};enrichment=task;
    try {
      const additional=await enrich(session,result);
      if(!valid(g)||capturedKey!==key||enrichment!==task)return;
      const currentProbe=await session.probe();if(currentProbe.worldKey!==result.probe.worldKey)return;
      const enriched={...result,...additional,metadata:{...result.metadata,capturedAt:new Date(now()).toISOString()}};
      const saved=snapshots.saveCapture(device,enriched);
      update({world:saved.world,lastCaptureAt:saved.world.capturedAt,captureSequence:state.captureSequence+1,message:'当前世界已自动保存',enriching:false});
    } catch(error) {
      if(valid(g)&&capturedKey===key)update({enriching:false,message:'全图已保存；特殊物件补充暂不可用',detail:error.message});
    } finally {if(enrichment===task){enrichment=null;lastEnrichedAt=now();if(valid(g))update({enriching:false});}}
  }
  async function tick() {
    if(!state.enabled||busy)return;
    busy=true;const g=generation;
    try {
      if(now()-scannedAt>=rescanIntervalMs){const found=await discover();if(!valid(g))return;cachedDevices=found.devices||[];scannedAt=now();}
      const candidates=cachedDevices.filter(d=>d.installed&&Number.isInteger(d.adbPort)&&(!selected||d.id===selected));
      if(!candidates.length){current=null;capturedKey=null;update({phase:'detecting',message:'等待发现已安装游戏的 MuMu 设备',deviceId:null,deviceName:null});return;}
      let device,session,probe,lastError;
      const ordered=[...candidates].sort((a,b)=>Number(b.id===current?.device.id)-Number(a.id===current?.device.id)||Number(!!b.running)-Number(!!a.running));
      for(const candidate of ordered) {
        try {
          const live=current?.device.id===candidate.id?current.session:await openSession({adbPath:path.join(candidate.installPath,'nx_main','adb.exe'),serial:'127.0.0.1:'+candidate.adbPort});
          const info=await live.probe();device=candidate;session=live;probe=info;current={device,session};break;
        } catch(error) {lastError=error;if(current?.device.id===candidate.id&&error.code!=='WORLD_NOT_READY')current=null;}
      }
      if(!valid(g))return;
      if(!probe){
        if(lastError?.code==='GAME_NOT_RUNNING'){capturedKey=null;update({phase:'waiting-game',message:'等待游戏启动',deviceId:candidates[0].id,deviceName:candidates[0].name});}
        else if(lastError?.code==='WORLD_NOT_READY'){capturedKey=null;update({phase:'waiting-world',message:'等待进入世界并完成地图加载',deviceId:candidates[0].id,deviceName:candidates[0].name});}
        else update({phase:'error',message:lastError?.message||'设备暂时无法读取'});
        return;
      }
      const key=device.id+':'+probe.worldKey;
      update({deviceId:device.id,deviceName:device.name,worldKey:probe.worldKey});
      if(key===capturedKey){update({phase:'ready',message:state.enriching?'全图已就绪，正在读取特殊物件':'正在监测当前世界，切图后自动采集'});if(enrich&&!enrichment&&latestTerrain&&now()-lastEnrichedAt>=markerRefreshMs)void enrichMap(device,session,latestTerrain,key,g);return;}
      const started=now();update({phase:'capturing',message:'检测到新地图，正在读取完整地形',capturingStartedAt:new Date(started).toISOString(),enriching:false,detail:null});
      const result=await session.terrain(probe);if(!valid(g))return;
      const saved=snapshots.saveCapture(device,result);capturedKey=key;latestTerrain=result;
      update({phase:'ready',world:saved.world,lastCaptureAt:saved.world.capturedAt,captureSequence:state.captureSequence+1,durationMs:now()-started,capturingStartedAt:null,message:'当前世界全图已自动保存'});
      void enrichMap(device,session,result,key,g);
    } catch(error) {if(valid(g))update({phase:error.code==='WORLD_NOT_READY'?'waiting-world':'error',message:error.message,capturingStartedAt:null});}
    finally {busy=false;schedule();}
  }
  function configure(body={}) {
    if(typeof body.enabled!=='boolean'||(body.deviceId!=null&&typeof body.deviceId!=='string'))throw Object.assign(Error('自动采集设置无效'),{code:'INVALID_REQUEST'});
    const nextSelected=body.deviceId||'';
    if(body.enabled===state.enabled&&nextSelected===selected)return status();
    generation++;selected=nextSelected;capturedKey=null;current=null;scannedAt=-Infinity;enrichment=null;latestTerrain=null;lastEnrichedAt=-Infinity;
    if(timer){clearTimeout(timer);timer=null;}
    update({enabled:body.enabled,phase:body.enabled?'detecting':'off',message:body.enabled?'正在发现当前游戏设备':'自动采集已关闭，保留当前地图',enriching:false,capturingStartedAt:null,detail:null});
    if(body.enabled)queueMicrotask(()=>void tick());
    return status();
  }
  function close(){generation++;if(timer)clearTimeout(timer);timer=null;state.enabled=false;}
  return {status,configure,close,tick};
}
module.exports={createMonitor};
