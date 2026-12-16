const fs=require('fs');
function lz4(src, size) {
  const out=Buffer.alloc(size); let i=0,o=0;
  while(i<src.length) {
    const token=src[i++];let lit=token>>>4;
    if(lit===15){let x;do{x=src[i++];lit+=x}while(x===255)}
    if(i+lit>src.length||o+lit>size)throw Error('LZ4 literal overflow');
    src.copy(out,o,i,i+lit);i+=lit;o+=lit;
    if(i===src.length)break;
    const distance=src.readUInt16LE(i);i+=2;let len=(token&15)+4;
    if((token&15)===15){let x;do{x=src[i++];len+=x}while(x===255)}
    if(!distance||distance>o||o+len>size)throw Error('LZ4 match overflow');
    for(let j=0;j<len;j++)out[o+j]=out[o+j-distance];o+=len;
  }
  if(o!==size)throw Error('LZ4 size mismatch '+o+' != '+size);
  return out;
}
function decompress(b,size,flags){const c=flags&63;if(!c){if(b.length!==size)throw Error('Raw size mismatch');return b}if(c===2||c===3)return lz4(b,size);throw Error('Unsupported compression '+c)}
function readBundle(path){
  const b=fs.readFileSync(path);let o=0;
  const str=()=>{const e=b.indexOf(0,o),s=b.subarray(o,e).toString();o=e+1;return s};
  const signature=str(),format=b.readUInt32BE(o);o+=4;
  const unityVersion=str(),revision=str(),fileSize=Number(b.readBigUInt64BE(o));o+=8;
  const compressedInfoSize=b.readUInt32BE(o),infoSize=b.readUInt32BE(o+4),flags=b.readUInt32BE(o+8);o+=12;
  if(signature!=='UnityFS')throw Error('Not UnityFS');
  if(format>=7)o=Math.ceil(o/16)*16;
  const infoOffset=flags&128?b.length-compressedInfoSize:o;
  const info=decompress(b.subarray(infoOffset,infoOffset+compressedInfoSize),infoSize,flags);
  if(!(flags&128))o+=compressedInfoSize;
  if(flags&512)o=Math.ceil(o/16)*16;
  let q=16;const blockCount=info.readUInt32BE(q);q+=4;const blocks=[];
  for(let i=0;i<blockCount;i++){blocks.push({size:info.readUInt32BE(q),compressedSize:info.readUInt32BE(q+4),flags:info.readUInt16BE(q+8)});q+=10}
  const nodeCount=info.readUInt32BE(q);q+=4;const nodes=[];
  for(let i=0;i<nodeCount;i++){const offset=Number(info.readBigUInt64BE(q)),size=Number(info.readBigUInt64BE(q+8)),nodeFlags=info.readUInt32BE(q+16);q+=20;let e=info.indexOf(0,q);const name=info.subarray(q,e).toString();q=e+1;nodes.push({offset,size,flags:nodeFlags,name})}
  const chunks=[];for(const block of blocks){chunks.push(decompress(b.subarray(o,o+block.compressedSize),block.size,block.flags));o+=block.compressedSize}
  return {signature,format,unityVersion,revision,fileSize,flags,blocks,nodes,data:Buffer.concat(chunks)};
}
module.exports={lz4,readBundle};
if(require.main===module){const r=readBundle(process.argv[2]);console.log(JSON.stringify({...r,data:undefined,blocks:r.blocks.length},null,2));if(process.argv[3]){fs.mkdirSync(process.argv[3],{recursive:true});for(const n of r.nodes){if(n.name.includes('/')||n.name.includes('\\')||n.name==='..')throw Error('Unsafe node name');fs.writeFileSync(process.argv[3]+'/'+n.name,r.data.subarray(n.offset,n.offset+n.size))}}}
