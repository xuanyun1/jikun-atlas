'use strict';
// Bounded inspection of the known LevelManager registry; never scans a heap.
async function inspectCaveCache({reader,app,level}={}) {
  app=BigInt(app);level=BigInt(level);
  const classes=new Map(),diagnostics=[];
  const read=(a,n)=>reader.read(BigInt(a),n);
  const ptr=async a=>(await read(a,8)).readBigUInt64LE();
  const cname=async klass=>{
    if(!klass)return{name:'',parent:0n};
    if(classes.has(klass.toString()))return classes.get(klass.toString());
    const fields=await read(klass+16n,80),namePtr=fields.readBigUInt64LE(0),bytes=await read(namePtr,128),end=bytes.indexOf(0);
    if(end<1)throw Error('Invalid class name');
    const result={name:bytes.subarray(0,end).toString(),parent:fields.readBigUInt64LE(72)};classes.set(klass.toString(),result);return result;
  };
  const objclass=async object=>cname(await ptr(object));
  const active=await ptr(app+192n),activeKlass=await ptr(active);
  let currentKlass=activeKlass,baseKlass=0n;
  for(let n=0;n<12&&currentKlass;n++){const c=await cname(currentKlass);if(c.name==='LevelManager'){baseKlass=currentKlass;break;}currentKlass=c.parent;}
  if(!baseKlass)throw Error('Known LevelManager base class not found');
  const statics=await ptr(baseKlass+184n),registry=statics?await ptr(statics):0n;
  const flags=await read(level+104n,1),identifiers=await read(level+24n,24);
  if(flags[0]>1)throw Error('inDSTCave flag invalid');
  const output={checkedAt:new Date().toISOString(),scope:'known LevelManager static registry only',current:{managerClass:(await cname(activeKlass)).name,inDSTCave:!!flags[0],personalSandboxId:identifiers.readInt32LE(12),levelType:identifiers.readInt32LE(20)},registry:{present:!!registry},managers:[],diagnostics};
  const managers=[active];
  if(registry){
    const type=(await objclass(registry)).name;output.registry.type=type;
    if(type==='List`1'){
      const h=await read(registry,32),items=h.readBigUInt64LE(16),count=h.readInt32LE(24);if(count<0||count>64)throw Error('Level manager registry exceeds bounded count');
      output.registry.count=count;
      const b=count?await read(items+32n,count*8):Buffer.alloc(0);for(let n=0;n<count;n++){const p=b.readBigUInt64LE(n*8);if(p)managers.push(p);}
    }else if(type==='Dictionary`2'){
      const h=await read(registry,48),entries=h.readBigUInt64LE(24),count=h.readInt32LE(32),free=h.readInt32LE(44);if(count<0||count>64||free<0||free>count)throw Error('Level manager registry exceeds bounded count');
      output.registry.count=count-free;
      const b=count?await read(entries+32n,count*24):Buffer.alloc(0);for(let n=0;n<count;n++)if(b.readInt32LE(n*24)>=0){const p=b.readBigUInt64LE(n*24+16);if(p)managers.push(p);}
    }else if(type==='Type[]'){
      const h=await read(registry,32),count=Number(h.readBigUInt64LE(24));if(count<0||count>128)throw Error('Level type registry exceeds bounded count');
      output.registry.count=count;output.registry.kind='type-registration-array';
      if(count){const first=await ptr(registry+32n);output.registry.firstElementClass=first?(await objclass(first)).name:null;}
      diagnostics.push({code:'LEVEL_REGISTRY_HAS_TYPES_ONLY',message:'sLevelManagerLst retains type registrations rather than loaded map instances.'});
    }else diagnostics.push({code:'UNSUPPORTED_LEVEL_REGISTRY',message:type});
  }
  const seen=new Set();
  for(const manager of managers){
    if(seen.has(manager.toString()))continue;seen.add(manager.toString());
    try{
      const type=(await objclass(manager)).name;
      if(!/LevelManager$/.test(type)){diagnostics.push({code:'NOT_A_LEVEL_MANAGER',message:type});continue;}
      const b=await read(manager+96n,40),world=b.readBigUInt64LE(8),item={type,isActive:manager===active,levelType:b.readInt32LE(32),hasWorldMap:!!world,terrain:null};
      output.managers.push(item);if(!world)continue;
      const wc=(await objclass(world)).name;item.worldClass=wc;
      const managerOffset=wc==='HomeWorldMap'?40n:['SandBoxWorldMap','DefaultWorldMap'].includes(wc)?16n:null;if(managerOffset===null){item.readableTerrain=false;continue;}
      const wm=await ptr(world+managerOffset),generator=wm?await ptr(wm+24n):0n;if(!generator)continue;
      if((await objclass(generator)).name!=='WorldMapGenerator')continue;
      const gb=await read(generator+16n,24),width=gb.readInt32LE(),height=gb.readInt32LE(4),array=gb.readBigUInt64LE(16);if(!array||width<1||height<1||width>8192||height>8192)continue;
      const ah=await read(array,32),arrayName=(await cname(ah.readBigUInt64LE())).name,count=Number(ah.readBigUInt64LE(24));
      if(arrayName!=='TileInfo[,]'||count!==width*height||count>4000000)continue;
      const bounds=await read(ah.readBigUInt64LE(16),32);if(Number(bounds.readBigUInt64LE())!==width||Number(bounds.readBigUInt64LE(16))!==height)continue;
      item.terrain={width,height,count,elementClass:arrayName,validated:true,associatedWithCurrentArchive:manager===active};
    }catch(error){diagnostics.push({code:'LEVEL_REGISTRY_ENTRY_UNREADABLE',message:error.message});}
  }
  output.simultaneousValidatedTerrainCount=output.managers.filter(m=>m.terrain?.validated).length;
  output.otherArchiveTerrainUnverified=output.managers.some(m=>m.terrain?.validated&&!m.isActive);
  return output;
}
module.exports={inspectCaveCache};
