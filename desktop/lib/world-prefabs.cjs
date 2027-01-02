'use strict';
const {u64}=require('./live-memory.cjs');
const {entityLabel,specialKind}=require('./live-entities.cjs');
const {stateFromScale}=require('../public/entity-toadstool.js');
// Bigger batches cut the number of ADB/su launches. The reader splits a batch
// automatically if its generated dd script would exceed the Windows CLI limit.
const BATCH_SIZE=1024;
async function captureWorldPrefabs({reader,metadata={}}={}) {
  if(!reader?.read||!reader?.readMany||!metadata.base)throw Error('Verified game reader and library base required');
  const ptr=async a=>u64(await reader.read(a,8));
  const cname=async object=>{const klass=await ptr(object),n=await ptr(klass+16n),b=await reader.read(n,128),end=b.indexOf(0);if(end<0)throw Error('Invalid prefab class name');return b.subarray(0,end).toString();};
  const configured=metadata.worldPrefabManagerRva==null?null:BigInt(metadata.worldPrefabManagerRva);
  // Current (2026-12-29 resource 0.0.1.483) hotfix slots; older slots stay as fallbacks.
  const rvas=configured==null?[0x73b2108n,0x6f3e2f8n,0x73a30e8n,0x71fedd0n,0x73a6100n,0x6f322f8n,0x73a2aa0n,0x73a39d0n]:[configured];
  let statics=null,manager=null,firstError=null,tried=0;
  for(const rva of rvas){
    tried++;
    try{
      const got=await ptr(BigInt(metadata.base)+rva),klass=await ptr(got);
      if(!klass)throw Error('Empty prefab manager class pointer');
      const namePointer=await ptr(klass+16n),nameBytes=await reader.read(namePointer,128);
      if(nameBytes.subarray(0,nameBytes.indexOf(0)).toString()!=='WorldPrefabManager')throw Error('Unexpected prefab manager type');
      const candidateStatics=await ptr(klass+184n),candidateManager=candidateStatics?await ptr(candidateStatics):0n;
      if(candidateManager&&await cname(candidateManager)!=='WorldPrefabManager')throw Error('Unexpected prefab manager instance');
      statics=candidateStatics;manager=candidateManager;break;
    }catch(error){if(!firstError)firstError=error;}
  }
  if(statics===null){
    const firstCode=firstError?.code||'GAME_VERSION_UNSUPPORTED';
    const firstDetail=firstError?`，首个错误 ${firstError.code||firstError.message}`:'';
    const triedList=rvas.map(rva=>'0x'+rva.toString(16)).join('、');
    throw Object.assign(Error(`未找到 WorldPrefabManager 结构（已试 ${tried} 个 RVA：${triedList}${firstDetail}）。可在“存档信息、地图显示与说明 → 采集结构设置”中更新 WorldPrefabManager RVA。`),{code:firstCode});
  }
  if(!manager)return {entities:[],scope:'world-prefab-cache',complete:false,diagnostics:[{code:'WORLD_PREFAB_MANAGER_EMPTY'}]};
  const list=await ptr(manager+16n);if(!list||await cname(list)!=='List`1')throw Error('Unexpected world prefab list');
  const head=await reader.read(list,32),items=u64(head,16),count=head.readInt32LE(24);
  if(count<0||count>50000)throw Error('Prefab count exceeds supported bounds');
  if(!count)return {entities:[],scope:'world-prefab-cache',complete:false,containerStats:[{name:'WorldPrefabManager.data',count:0}]};
  const itemHeader=await reader.read(items,32);if(Number(itemHeader.readBigUInt64LE(24))<count)throw Error('Prefab array capacity mismatch');
  const pointers=await reader.read(items+32n,count*8),first=u64(pointers),recordClass=await ptr(first),classHeader=await reader.read(recordClass,304);
  if(await cname(first)!=='PrefabInfo')throw Error('Unexpected prefab element');
  const fieldCount=classHeader.readUInt16LE(284);if(fieldCount!==14)throw Error('Prefab field layout changed');
  const table=await reader.read(u64(classHeader,128),fieldCount*32),names=await reader.readMany(Array.from({length:fieldCount},(_,i)=>({address:u64(table,i*32),length:128})));
  const fields=Object.fromEntries(names.map((b,i)=>[b.subarray(0,b.indexOf(0)).toString(),table.readInt32LE(i*32+24)]));
  for(const [name,expected]of Object.entries({ID:16,ObjID:20,X:24,Z:28,Prefab:40,recycle:92}))if(fields[name]!==expected)throw Error('Unsupported prefab field '+name);
  const scaleOffset=Number.isInteger(fields.scale)&&fields.scale>=0&&fields.scale+8<=96?fields.scale:null;
  const diagnostics=[],skipped={unreadable:0,recycled:0,wrongClass:0,invalidPosition:0,missingName:0};
  async function batch(ranges){
    if(!ranges.length)return[];
    try{return await reader.readMany(ranges);}catch(error){if(ranges.length===1){skipped.unreadable++;return[null];}const mid=Math.floor(ranges.length/2);return[...await batch(ranges.slice(0,mid)),...await batch(ranges.slice(mid))];}
  }
  const records=[];
  for(let i=0;i<count;i+=BATCH_SIZE){const out=await batch(Array.from({length:Math.min(BATCH_SIZE,count-i)},(_,j)=>({address:u64(pointers,(i+j)*8),length:96})));for(const b of out){if(!b)continue;if(u64(b)!==recordClass){skipped.wrongClass++;continue;}if(b[92]){skipped.recycled++;continue;}const x=b.readFloatLE(24),z=b.readFloatLE(28);if(!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>100000||Math.abs(z)>100000){skipped.invalidPosition++;continue;}const name=u64(b,40);if(!name){skipped.missingName++;continue;}records.push({id:b.readUInt32LE(16),objectId:b.readUInt32LE(20),x,z,name,...(scaleOffset===null?{}:{scale:[b.readFloatLE(scaleOffset),b.readFloatLE(scaleOffset+4)]})});}}
  const stringPointers=[...new Set(records.map(r=>r.name.toString()))],strings=new Map(),missing=[];
  // Read the length and the inline UTF-16 characters with one range per
  // string. The old two-pass routine launched one dd per string twice.
  for(let i=0;i<stringPointers.length;i+=BATCH_SIZE){
    const group=stringPointers.slice(i,i+BATCH_SIZE),raw=await batch(group.map(p=>({address:BigInt(p)+16n,length:4+160*2})));
    raw.forEach((b,j)=>{const n=b?.readInt32LE();if(Number.isInteger(n)&&n>0&&n<=160)strings.set(group[j],b.subarray(4,4+n*2).toString('utf16le'));else if(!b)missing.push(group[j]);});
  }
  if(missing.length){const heads=await batch(missing.map(p=>({address:BigInt(p)+16n,length:4})));const pending=[];heads.forEach((b,j)=>{if(!b)return;const n=b.readInt32LE();if(Number.isInteger(n)&&n>0&&n<=160)pending.push({key:missing[j],length:n*2});});if(pending.length){const bodies=await batch(pending.map(p=>({address:BigInt(p.key)+20n,length:p.length})));bodies.forEach((b,j)=>{if(b)strings.set(pending[j].key,b.toString('utf16le'));});}}
  const capturedAt=new Date().toISOString(),entities=[];
  for(const record of records){const prefab=strings.get(record.name.toString());if(!prefab||!/^[a-zA-Z0-9_./-]{1,160}$/.test(prefab)){skipped.missingName++;continue;}const label=entityLabel(prefab),state=prefab==='toadstool_cap'&&Array.isArray(record.scale)?stateFromScale(record.scale):null;entities.push({id:'world-prefab-'+record.id+'-'+record.objectId+'-'+prefab+'-'+Math.round(record.x*100)+'-'+Math.round(record.z*100),...(state?{toadstoolState:state,toadstoolScale:record.scale,toadstoolStateAt:capturedAt}:{}),name:label,label,type:prefab,typeLabel:label,prefab,iconName:prefab,x:record.x,z:record.z,specialKind:specialKind(prefab),source:'world-prefab-cache',positionConfidence:'native-PrefabInfo-float-fields'});}
  const fresh=await reader.read(list,32);if((await ptr(manager+16n))!==list||u64(fresh,16)!==items||fresh.readInt32LE(24)!==count)throw Error('World prefab list changed during capture');
  return {entities,capturedAt,scope:'world-prefab-cache',complete:false,coverage:'当前地图层的全局预制体缓存；包含远处初始物件，不保证所有动态变化。',containerStats:[{name:'WorldPrefabManager.data',count,accepted:entities.length}],diagnostics,skipped,worldId:metadata.roomId||null};
}
module.exports={captureWorldPrefabs};
