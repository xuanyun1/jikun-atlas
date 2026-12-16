'use strict';
// Reads known scene-object containers only. No heap scan, game calls or writes.
const LABELS={
 multiplayer_portal:'绚丽之门',portal_level_0:'家园之门',adventure_portal:'冒险传送门',wormhole:'虫洞',wormhole_limited_1:'有限虫洞',
 teleportato_base:'传送机基座',telebase:'传送焦点',telestaff:'传送法杖',townportal:'沙漠传送塔',
 sculpture_rooknose:'可疑的大理石（战车鼻）',sculpture_knighthead:'可疑的大理石（骑士头）',sculpture_bishophead:'可疑的大理石（主教头）',
 sculpture_rookbody:'可疑的大理石（战车雕像）',sculpture_knightbody:'可疑的大理石（骑士雕像）',sculpture_bishopbody:'可疑的大理石（主教雕像）',
 resurrectionstone:'试金石',cave_entrance:'洞穴入口',cave_entrance_open:'洞穴入口',cave_exit:'洞穴出口',
 pigking:'猪王',antlion:'蚁狮',dragonfly:'龙蝇',beefalo:'皮弗娄牛',chester_eyebone:'眼骨',
 berrybush:'浆果丛',berrybush2:'浆果丛',carrot_planted:'胡萝卜',flint:'燧石',rocks:'石头',twigs:'树枝',flower:'花',grass:'草',sapling:'树苗',
 evergreen:'常青树',evergreen_sparse:'常青树',deciduoustree:'桦栗树',rock1:'岩石',rock2:'金矿石',rock_flintless:'岩石',
 spiderden:'蜘蛛巢',pighouse:'猪人房',rabbithole:'兔子洞',rabbit:'兔子',crow:'乌鸦',robin:'红雀',robin_winter:'雪雀',butterfly:'蝴蝶',red_mushroom:'红蘑菇',green_mushroom:'绿蘑菇',blue_mushroom:'蓝蘑菇',
};
function entityLabel(prefab){return LABELS[prefab]||prefab;}
function specialKind(prefab){
 if(/sculpture_(?:rook|knight|bishop)(?:nose|head|body)/.test(prefab))return 'suspicious-marble';
 if(/portal|wormhole|teleportato|telebase|cave_entrance|cave_exit/.test(prefab))return 'teleport';
 if(/resurrection|chester_eyebone|pigking|antlion|dragonfly/.test(prefab))return 'landmark';
 return null;
}
async function captureEntities({reader,app,metadata={},maxEntities=10000}={}){
 if(!reader||typeof reader.read!=='function')throw Error('A verified read-only reader is required');
 app=BigInt(app);if(app<=0n)throw Error('GameApp pointer is required');
 maxEntities=Math.min(10000,Math.max(1,Number(maxEntities)||10000));
 const diagnostics=[],containerStats=[],classCache=new Map(),nameCache=new Map(),pages=new Map();
 const skipped={players:0,owned:0,wrongClass:0,destroyed:0,unreadable:0,invalidPosition:0};
 async function batch(ranges){
  const wanted=new Set();
  for(const r of ranges){const address=BigInt(r.address);for(let p=address/4096n*4096n;p<address+BigInt(r.length);p+=4096n)if(!pages.has(p.toString()))wanted.add(p.toString());}
  if(pages.size+wanted.size>4096)throw Error('Scene object page limit exceeded');
  const ordered=[...wanted].map(BigInt).sort((a,b)=>a<b?-1:a>b?1:0),groups=[];
  for(const p of ordered){const last=groups[groups.length-1];if(last&&last.address+BigInt(last.length)===p&&last.length<262144)last.length+=4096;else groups.push({address:p,length:4096});}
  for(let i=0;i<groups.length;i+=128){const part=groups.slice(i,i+128);let outputs;try{outputs=reader.readMany?await reader.readMany(part):await Promise.all(part.map(r=>reader.read(r.address,r.length)));}catch{outputs=[];for(const r of part){try{outputs.push(await reader.read(r.address,r.length));}catch{outputs.push(null);}}}
   part.forEach((r,j)=>{const b=outputs[j];if(!b)return;for(let at=0;at<r.length;at+=4096)pages.set((r.address+BigInt(at)).toString(),b.subarray(at,at+4096));});
  }
  return ranges.map(r=>{let cursor=BigInt(r.address),remaining=r.length;const parts=[];while(remaining){const page=cursor/4096n*4096n,b=pages.get(page.toString());if(!b)return null;const at=Number(cursor-page),n=Math.min(remaining,4096-at);parts.push(b.subarray(at,at+n));remaining-=n;cursor+=BigInt(n);}return Buffer.concat(parts);});
 }
 const read=async(a,n)=>{const b=(await batch([{address:BigInt(a),length:n}]))[0];if(!b)throw Error('Unreadable scene object field');return b;};
 const ptr=async a=>(await read(a,8)).readBigUInt64LE();
 async function info(klass){
  if(!klass)return {name:'',parent:0n};const key=klass.toString();if(classCache.has(key))return classCache.get(key);
  const b=await read(klass+16n,80),p=b.readBigUInt64LE(0),raw=await read(p,128),end=raw.indexOf(0);
  if(end<1)throw Error('Invalid entity class name');const value={name:raw.subarray(0,end).toString('utf8'),parent:b.readBigUInt64LE(72)};classCache.set(key,value);return value;
 }
 async function className(object){if(!object)return '';return (await info(await ptr(object))).name;}
 async function derives(object,target){let klass=await ptr(object);for(let i=0;klass&&i<10;i++){const c=await info(klass);if(c.name===target)return true;klass=c.parent;}return false;}
 async function isUnit(klass){let kind='unit';for(let i=0;klass&&i<10;i++){const c=await info(klass);if(/Player|Wilson|UnitRole/.test(c.name))return 'player';if(c.name==='UnitBoss')kind='boss';else if(c.name==='UnitCreature'&&kind!=='boss')kind='creature';else if(c.name==='UnitNPC'&&kind==='unit')kind='npc';if(c.name==='UnitBase')return kind;klass=c.parent;}return false;}
 async function strings(pointers){
  const unique=[...new Set(pointers.filter(p=>p&&p!==0n).map(String))].filter(p=>!nameCache.has(p));
  const heads=await batch(unique.map(p=>({address:BigInt(p)+16n,length:4}))),pending=[];
  for(let i=0;i<unique.length;i++){const n=heads[i]?.readInt32LE();if(!Number.isInteger(n)||n<0||n>160){nameCache.set(unique[i],'');continue;}if(!n){nameCache.set(unique[i],'');continue;}pending.push({key:unique[i],length:n*2});}
  const bodies=await batch(pending.map(p=>({address:BigInt(p.key)+20n,length:p.length})));
  pending.forEach((p,i)=>nameCache.set(p.key,bodies[i]?.toString('utf16le')||''));
 }
 const [dataBytes,unitBytes,levelManagerBytes]=await batch([{address:app+144n,length:8},{address:app+160n,length:8},{address:app+192n,length:8}]);
 if(!dataBytes||!unitBytes||!levelManagerBytes)throw Error('World object owners unavailable');
 const data=dataBytes.readBigUInt64LE(),manager=unitBytes.readBigUInt64LE(),levelManager=levelManagerBytes.readBigUInt64LE();
 if(await className(manager)!=='UnitManager'||!await derives(levelManager,'LevelManager'))throw Error('Unexpected entity manager type: '+await className(manager)+' / '+await className(levelManager));
 const level=await ptr(data+16n),unitList=await ptr(manager+40n);
 if(await className(unitList)!=='List`1')throw Error('Unexpected unit list type');
 const lh=await read(unitList,32),items=lh.readBigUInt64LE(16),count=lh.readInt32LE(24);
 if(count<0||count>maxEntities)throw Error('Scene object list exceeds supported count');
 const itemPointers=count?await read(items+32n,count*8):Buffer.alloc(0);
 const unitPointers=[];for(let i=0;i<count;i++){const p=itemPointers.readBigUInt64LE(i*8);if(p)unitPointers.push(p);}
 const classPointers=await batch(unitPointers.map(p=>({address:p,length:8}))),units=[],unitKinds=new Map();
 for(let i=0;i<unitPointers.length;i++){
  if(!classPointers[i]){skipped.unreadable++;continue;}
  try{const kind=await isUnit(classPointers[i].readBigUInt64LE());if(kind==='player'){skipped.players++;continue;}if(!kind){skipped.wrongClass++;continue;}units.push(unitPointers[i]);unitKinds.set(unitPointers[i].toString(),kind);}catch{skipped.unreadable++;}
 }
 const fields=await batch(units.flatMap(p=>[{address:p+296n,length:12},{address:p+440n,length:8},{address:p+456n,length:8}])),records=[];
 for(let i=0;i<units.length;i++){
  const [position,detail,owner]=fields.slice(i*3,i*3+3);if(!position||!detail||!owner){skipped.unreadable++;continue;}
  if(owner.readBigUInt64LE()){skipped.owned++;continue;}
  const x=position.readFloatLE(0),z=position.readFloatLE(8);
  if(!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>100000||Math.abs(z)>100000){skipped.invalidPosition++;continue;}
  const unitData=detail.readBigUInt64LE();if(unitData)records.push({x,z,data:unitData,nativeKind:unitKinds.get(units[i].toString())});
 }
 const details=await batch(records.flatMap(r=>[{address:r.data+480n,length:8},{address:r.data+392n,length:4},{address:r.data+16n,length:1}]));
 const active=[];
 for(let i=0;i<records.length;i++){
  const [prefab,id,destroyed]=details.slice(i*3,i*3+3);if(!prefab||!id||!destroyed){skipped.unreadable++;continue;}if(destroyed[0]){skipped.destroyed++;continue;}
  active.push({...records[i],prefabPointer:prefab.readBigUInt64LE(),objectId:id.readUInt32LE()});
 }
 await strings(active.map(r=>r.prefabPointer));
 const entities=[];
 for(const r of active){const prefab=nameCache.get(r.prefabPointer.toString());if(!prefab||!/^[A-Za-z0-9_./-]{1,160}$/.test(prefab)){skipped.unreadable++;continue;}const label=entityLabel(prefab);entities.push({id:'scene-'+r.objectId,name:label,label,type:prefab,typeLabel:label,prefab,iconName:prefab,x:r.x,z:r.z,nativeKind:r.nativeKind,isBoss:r.nativeKind==='boss',isCreature:r.nativeKind==='creature'||r.nativeKind==='boss',specialKind:specialKind(prefab),source:'loaded-scene-object',positionConfidence:'native-Vector3-field'});}
 containerStats.push({name:'UnitManager.UnitLst',count,accepted:entities.length});
 // Count uninstantiated static caches separately; an empty scene list must never
 // be promoted to complete-world coverage.
 for(const [name,offset]of [['staticPrefabMap',32n],['activeStaticPrefabMap',40n],['absolutelyStaticPrefabMap',56n],['activeAbsolutelyStaticPrefabMap',64n]]){
  try{const p=await ptr(levelManager+offset);if(!p){containerStats.push({name,count:0});continue;}if(await className(p)!=='Dictionary`2')throw Error('Unexpected static cache type');const h=await read(p+32n,16),n=h.readInt32LE(0),free=h.readInt32LE(12);if(n<0||n>100000||free<0||free>n)throw Error('Invalid static cache count');containerStats.push({name,count:n,free,used:n-free});}catch(error){diagnostics.push({code:'STATIC_CACHE_UNREADABLE',container:name,message:error.message});}
 }
 const finalRanges=[{address:data+16n,length:8},{address:app+144n,length:8},{address:app+160n,length:8}];
 const final=reader.readMany?await reader.readMany(finalRanges):await Promise.all(finalRanges.map(r=>reader.read(r.address,r.length)));
 if(final[0].readBigUInt64LE()!==level||final[1].readBigUInt64LE()!==data||final[2].readBigUInt64LE()!==manager)throw Object.assign(Error('World changed during entity capture'),{code:'ENTITY_WORLD_CHANGED'});
 const capturedAt=new Date().toISOString();for(const entity of entities)entity.observedAt=capturedAt;
 return {entities,capturedAt,scope:'loaded-scene-objects',complete:false,coverage:'仅包含客户端当前已加载的非玩家场景物件，未证明覆盖全世界特殊物件。',containerStats,skipped,diagnostics,worldId:metadata.roomId||null};
}
module.exports={captureEntities,entityLabel,specialKind};
