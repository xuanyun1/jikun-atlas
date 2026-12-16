const fs=require('fs');
function parseSerialized(b){
  const version=b.readUInt32BE(8),dataOffset=b.readUInt32BE(12);let o=20;
  if(version!==21||b[16]!==0)throw Error('Expected little-endian serialized file v21');
  let z=b.indexOf(0,o);const unityVersion=b.subarray(o,z).toString();o=z+1+4;
  const typeTree=b[o++],count=b.readUInt32LE(o);o+=4;const types=[];
  for(let i=0;i<count;i++){
    const classId=b.readInt32LE(o);o+=7;if(classId===114)o+=16;o+=16;
    if(typeTree){const nodes=b.readUInt32LE(o),strings=b.readUInt32LE(o+4);o+=8+nodes*32+strings}
    const dependencies=b.readUInt32LE(o);o+=4+dependencies*4;types.push(classId);
  }
  const objectCount=b.readUInt32LE(o);o+=4;const objects=[];
  for(let i=0;i<objectCount;i++){
    o=Math.ceil(o/4)*4;const pathId=String(b.readBigInt64LE(o)),offset=b.readUInt32LE(o+8),size=b.readUInt32LE(o+12),typeIndex=b.readInt32LE(o+16);o+=20;
    const classId=types[typeIndex],start=dataOffset+offset;
    const obj={pathId,offset:start,size,classId};
    if(classId===49){
      const len=b.readUInt32LE(start),name=b.subarray(start+4,start+4+len).toString();
      const p=Math.ceil((start+4+len)/4)*4,scriptSize=b.readUInt32LE(p);
      if(p+4+scriptSize>start+size)throw Error('TextAsset overflow');
      Object.assign(obj,{name,scriptSize,script:b.subarray(p+4,p+4+scriptSize)});
    }
    objects.push(obj);
  }
  return {version,unityVersion,dataOffset,types,objects};
}
module.exports={parseSerialized};
if(require.main===module){const r=parseSerialized(fs.readFileSync(process.argv[2]));console.log(JSON.stringify({...r,objects:r.objects.map(({script,...o})=>o)},null,2))}
