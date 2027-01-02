'use strict';
// Small, fixed pointer probe. Its guest script only reads the verified game PID.
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {createReader,u64}=require('./live-memory.cjs');
const run=promisify(execFile);
// The current build exposes two libil2cpp.so mappings; capture only the 109.9 MB
// data segment. Keep this in sync with mobile/config.json's expectedSegmentSize.
const expectedSegmentSize=109989888;
const fallbackGameAppRvas=[0x7421248n,0x6f38c90n,0x7412228n,0x71f9768n,0x7415240n,0x6f2cc90n,0x7411ba8n,0x7412ad8n];
const waiting=(message,code='WORLD_NOT_READY')=>Object.assign(Error(message),{code});
// Capture profiles are optional: monitor and direct CLI callers keep the legacy
// fallback list, while the desktop server resolves the saved profile per scan.
function normalizeProfile(profile){
  if(!profile)return null;
  const rva=(value,label)=>{
    if(value==null)return null;
    try{
      const result=typeof value==='bigint'?value:BigInt(value);
      if(result<0n||result>0xffffffffffffffffn)throw Error('range');
      return result;
    }catch{throw Object.assign(Error('采集结构配置中的 '+label+' 无效'),{code:'CAPTURE_PROFILE_INVALID'});}
  };
  const libraryName=profile.libraryName||'libil2cpp.so';
  if(typeof libraryName!=='string'||!/^[A-Za-z0-9_.-]{1,64}$/.test(libraryName))throw Object.assign(Error('采集结构配置中的 libraryName 无效'),{code:'CAPTURE_PROFILE_INVALID'});
  return {libraryName,expectedSegmentSize:Number(profile.expectedSegmentSize)>0?Number(profile.expectedSegmentSize):expectedSegmentSize,gameAppRva:rva(profile.gameAppRva,'gameAppRva'),worldPrefabManagerRva:rva(profile.worldPrefabManagerRva,'worldPrefabManagerRva')};
}
async function createSession({adbPath,serial,profile,reader:providedReader,pid:providedPid}) {
  const captureProfile=normalizeProfile(profile);
  let pid=providedPid,reader=providedReader;
  if(!reader){
    const invoke=async(args,maxBuffer=1024*1024)=>run(adbPath,['-s',serial,...args],{encoding:'buffer',windowsHide:true,timeout:10000,maxBuffer});
    try{pid=Number((await invoke(['shell','pidof','com.tencent.dontstarve'])).stdout.toString().trim().split(/\s+/)[0]);}catch(error){
      if(/^127\.0\.0\.1:\d+$/.test(serial)&&/device.*(?:not found|offline)|no devices/i.test(error.stderr?.toString()||error.message))try{
        await run(adbPath,['connect',serial],{encoding:'buffer',windowsHide:true,timeout:5000,maxBuffer:65536});
        pid=Number((await invoke(['shell','pidof','com.tencent.dontstarve'])).stdout.toString().trim().split(/\s+/)[0]);
      }catch{throw waiting('等待设备连接并启动游戏','GAME_NOT_RUNNING');}
      else throw waiting('等待游戏启动','GAME_NOT_RUNNING');
    }
    if(!pid)throw waiting('等待游戏启动','GAME_NOT_RUNNING');
    reader=createReader({adbPath,serial,pid});
  } else if(pid==null) pid=reader.pid;
  if(!pid)throw waiting('等待游戏启动','GAME_NOT_RUNNING');
  const mappings=await reader.maps();
  const libraryName=captureProfile?.libraryName||'libil2cpp.so',segmentSize=captureProfile?.expectedSegmentSize||expectedSegmentSize;
  const candidates=mappings.filter(m=>m.path.endsWith('/'+libraryName)&&m.offset===0).sort((a,b)=>Math.abs(a.size-segmentSize)-Math.abs(b.size-segmentSize));
  if(!candidates.length)throw waiting(captureProfile?`等待游戏库加载（未找到 ${libraryName} 映射）`:'等待游戏库加载');
  const base=BigInt(candidates[0].startHex);
  const ptr=async a=>u64(await reader.read(a,8));
  const rvas=captureProfile?.gameAppRva==null?fallbackGameAppRvas:[...new Set([captureProfile.gameAppRva,...fallbackGameAppRvas])];
  let statics=0n,firstError=null,tried=0;
  // A configured profile RVA is tried first; 0x7421248 / 0x6f38c90 are GameApp object slots in the
  // 2026-12-29 resource 0.0.1.483 layout. 0x7412228 / 0x71f9768 (0.0.1.472), 0x7415240 / 0x6f2cc90
  // (0.0.1.471) and 0x7411ba8 / 0x7412ad8 (older) remain as fallbacks.
  for(const rva of rvas){
    tried++;
    try{
      const got=await ptr(base+rva);if(!got)throw waiting('等待游戏初始化');
      const klass=await ptr(got);if(!klass)throw waiting('等待游戏初始化');
      const [namePointer,staticPointer]=await reader.readMany([{address:klass+16n,length:8},{address:klass+184n,length:8}]);
      const nameBytes=await reader.read(u64(namePointer),64),name=nameBytes.subarray(0,nameBytes.indexOf(0)).toString();
      if(name!=='GameApp')throw waiting('当前游戏版本的结构尚未适配','GAME_VERSION_UNSUPPORTED');
      const found=u64(staticPointer);if(!found)throw waiting('等待游戏初始化');
      statics=found;break;
    }catch(error){if(!firstError)firstError=error;}
  }
  if(!statics){
    if(!firstError)throw waiting('等待游戏初始化');
    const firstCode=firstError.code||'UNKNOWN',suffix=`（已试 ${tried} 个 GameApp RVA，首个错误 ${firstCode}）`;
    if(['GAME_VERSION_UNSUPPORTED','MEMORY_READ_FAILED','SHORT_MEMORY_READ','PROBE_FAILED'].includes(firstCode))throw waiting(`当前游戏版本的结构尚未适配${suffix}。可在“存档信息、地图显示与说明 → 采集结构设置”中更新 GameApp RVA。`,firstCode);
    throw Object.assign(Error(firstError.message+suffix),firstError.code?{code:firstError.code}:{});
  }
  const script=`set -e
trap 'printf "\\nPROBE_EXIT=%s\\n" "$?"' EXIT
[ "$(tr '\\000' '\\n' < /proc/${pid}/cmdline | head -n 1)" = com.tencent.dontstarve ] || exit 43
# Masked pointer read: od -t x8 relays the 16 hex digits, cut -c3- drops the
# top byte (MTE/TBI tag) as a string operation, and /system/bin/printf (toybox,
# 64-bit) converts hex to decimal. The shell's own arithmetic and builtin printf
# are 32-bit on some images (measured on MuMu Android 12 x86_64), so no
# arithmetic may touch pointer values here.
p() { h=$(od -An -t x8 -N8 -j "$1" /proc/${pid}/mem | tr -d ' \\n' | cut -c3-); /system/bin/printf '%d' "0x$h"; }
i() { od -An -t u4 -N4 -j "$1" /proc/${pid}/mem | tr -d ' \\n'; }
a() { expr "$1" + "$2"; }
need() { case "$1" in ''|0|*[!0-9]*) exit 42;; esac; }
app=$(p ${statics+48n}); need "$app"
data=$(p $(a "$app" 144)); need "$data"
level=$(p $(a "$data" 16)); need "$level"
info=$(p $(a "$level" 160)); need "$info"
bounds=$(p $(a "$info" 16)); need "$bounds"
count=$(p $(a "$info" 24)); need "$count"
width=$(p "$bounds"); height=$(p $(a "$bounds" 16)); need "$width"; need "$height"
[ "$width" -le 8192 ] && [ "$height" -le 8192 ] && [ "$count" -le 4000000 ] && [ "$count" -eq $((width*height)) ] || exit 42
leveltype=$(i $(a "$level" 44))
lm=$(p $(a "$app" 192)); need "$lm"
world=$(p $(a "$lm" 104)); need "$world"
manageroffset=16; [ "$leveltype" != 3 ] || manageroffset=40
manager=$(p $(a "$world" "$manageroffset")); need "$manager"
painter=$(p $(a "$manager" 32)); need "$painter"
loaded=$(od -An -t u1 -N1 -j $(a "$painter" 40) /proc/${pid}/mem | tr -d ' \\n')
[ "$loaded" = 1 ] || exit 42
room=$(p $(a "$level" 48)); complex=$(p $(a "$level" 152)); mapid=$(i $(a "$level" 76))
iscave=$(od -An -t u1 -N1 -j $(a "$level" 104) /proc/${pid}/mem | tr -d ' \\n')
[ "$iscave" = 0 ] || [ "$iscave" = 1 ] || exit 42
sandbox=$(i $(a "$level" 36))
playmodel=$(i $(a "$level" 24))
master=0; if [ "$sandbox" -gt 0 ] && [ "$playmodel" = 1 ]; then master=$(i $(a "$level" 60)); fi
difficulty=$(i $(a "$level" 88))
printf '%s ' "$app" "$data" "$level" "$info" "$bounds" "$count" "$width" "$height" "$world" "$room" "$complex" "$leveltype" "$mapid" "$iscave" "$sandbox" "$master" "$playmodel" "$difficulty"
`;
  async function probe() {
    let output=null,exitCode=null;
    if(typeof reader.execText==='function'){
      try{const fast=await reader.execText(script,60000);output=fast.stdout.toString();const marker=output.match(/PROBE_EXIT=(\d+)/);exitCode=marker?Number(marker[1]):fast.exitCode;}catch{output=null;}
    }
    if(output===null||(exitCode!==0&&exitCode!==42&&exitCode!==43)){
      let result;try{result=await reader.command(script,65536);}catch(error){if(error.code===43)throw waiting('游戏进程已退出','GAME_NOT_RUNNING');if(error.code===42)throw waiting('等待地图加载完成');throw Object.assign(Error('只读探测失败，请确认设备仍已开启 Root：'+(error.stderr?.toString().trim()||error.message)),{code:'PROBE_FAILED'});}
      output=result.toString();const marker=output.match(/PROBE_EXIT=(\d+)/);exitCode=marker?Number(marker[1]):0;
    }
    if(exitCode===43)throw waiting('等待游戏启动','GAME_NOT_RUNNING');
    if(exitCode===42)throw waiting('等待地图加载完成');
    if(exitCode!==0)throw Object.assign(waiting('只读探测失败（退出码 '+exitCode+'）','PROBE_FAILED'),{probeOutput:output.slice(0,600)});
    const values=output.replace(/PROBE_EXIT=\d+/,'').trim().split(/\s+/);
    if(values.length!==18||values.some(v=>!/^\d+$/.test(v)))throw Object.assign(waiting('地图指针尚未稳定'),{probeOutput:output.slice(0,600)});
    const [app,data,level,info,bounds,count,width,height,world,room,complex,levelType,worldMapId,isCave,personalSandboxId,master,curPlayModel,difficulty]=values.map(BigInt);
    const archiveKey=curPlayModel===1n&&personalSandboxId>0n&&master>0n?crypto.createHash('sha256').update(serial+':'+master+':'+personalSandboxId).digest('hex').slice(0,24):null;
    return {app,data,level,info,bounds,room,complex,world,count:Number(count),width:Number(width),height:Number(height),levelType:Number(levelType),worldMapId:Number(worldMapId),inDSTCave:isCave===1n,personalSandboxId:Number(personalSandboxId),archiveKey,curPlayModel:Number(curPlayModel),difficulty:Number(difficulty),pid,worldKey:crypto.createHash('sha256').update(serial+':'+pid+':'+level+':'+info+':'+world+':'+room+':'+complex+':'+isCave).digest('hex').slice(0,24)};
  }
  async function terrain(initial) {
    const p=initial||await probe();
    const [header,bounds,roomHead,complexHead]=await reader.readMany([{address:p.info,length:32},{address:p.bounds,length:32},{address:p.room,length:p.room?24:0},{address:p.complex,length:p.complex?24:0}]);
    const klass=u64(header),namePtr=u64(await reader.read(klass+16n,8));
    const typeBytes=await reader.read(namePtr,64),arrayName=typeBytes.subarray(0,typeBytes.indexOf(0)).toString();
    if(arrayName!=='TileInfo[,]')throw waiting('地图数组类型不匹配','GAME_VERSION_UNSUPPORTED');
    const lengths=[roomHead,complexHead].map(b=>b.length?b.readInt32LE(16):0);
    if(lengths.some(n=>n<0||n>512))throw waiting('世界标识尚未稳定');
    const [data,roomBytes,complexBytes]=await reader.readMany([{address:p.info+32n,length:p.count*32},{address:p.room+20n,length:lengths[0]*2},{address:p.complex+20n,length:lengths[1]*2}]);
    const after=await probe();if(after.worldKey!==p.worldKey)throw waiting('世界切换中，等待新图');
    const metadata={capturedAt:new Date().toISOString(),pid,serial,base:'0x'+base.toString(16),width:p.width,height:p.height,count:p.count,stride:32,roomId:roomBytes.toString('utf16le'),complexMapId:complexBytes.toString('utf16le'),worldMapId:p.worldMapId,levelType:p.levelType,inDSTCave:p.inDSTCave,personalSandboxId:p.personalSandboxId,curPlayModel:p.curPlayModel,difficulty:p.difficulty,archiveKey:p.archiveKey,source:'read-only-game-memory',consistentMapPointer:true,dataSha256:crypto.createHash('sha256').update(data).digest('hex')};
    if(captureProfile?.worldPrefabManagerRva!=null)metadata.worldPrefabManagerRva=captureProfile.worldPrefabManagerRva;
    return {metadata,header,bounds,data,probe:p};
  }
  return {pid,serial,reader,base,probe,terrain};
}
module.exports={createSession};
