'use strict';
// External, read-only access to one verified game process using existing guest su.
// Never creates guest files, changes permissions, enables root, or attaches a debugger.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const runFile=promisify(execFile);
const PACKAGE='com.tencent.dontstarve';
const PAGE=4096n;
const MAX_READ=16*1024*1024;
const MAX_BATCH_RANGES=1024;
// ADB passes the read script as one Windows command-line argument. Stay well
// below the 32767-character CreateProcess limit and split extra-large batches.
const MAX_SCRIPT_CHARS=24000;

function address(value) {
  if(typeof value==='number' && (!Number.isSafeInteger(value)||value<0))throw Error('Address must be a safe integer or BigInt');
  if(typeof value==='string'&&!/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value))throw Error('Invalid address');
  const result=BigInt(value);
  if(result<0n||result>0xffffffffffffffffn)throw Error('Address outside uint64');
  return result;
}
function parseMaps(text) {
  return text.split(/\r?\n/).filter(Boolean).map(line=>{
    const m=line.match(/^([0-9a-f]+)-([0-9a-f]+)\s+([rwxps-]{4})\s+([0-9a-f]+)\s+(\S+)\s+(\d+)\s*(.*)$/i);
    if(!m)throw Error('Unsupported /proc maps line');
    const start=BigInt('0x'+m[1]),end=BigInt('0x'+m[2]),offset=BigInt('0x'+m[4]);
    if(end<=start)throw Error('Invalid mapping range');
    const safe=n=>n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):'0x'+n.toString(16);
    return {start:safe(start),end:safe(end),startHex:'0x'+start.toString(16),endHex:'0x'+end.toString(16),size:safe(end-start),perms:m[3],offset:safe(offset),offsetHex:'0x'+offset.toString(16),device:m[5],inode:m[6],path:m[7]};
  });
}
function ensureRange(maps,start,length) {
  let cursor=start,stop=start+BigInt(length);
  for(const mapping of maps) {
    const lo=address(mapping.startHex),hi=address(mapping.endHex);
    if(hi<=cursor)continue;
    if(lo>cursor||mapping.perms[0]!=='r')break;
    cursor=hi<stop?hi:stop;
    if(cursor===stop)return;
  }
  throw Object.assign(Error('Requested range is not fully inside readable game mappings'),{code:'MEMORY_RANGE_UNMAPPED'});
}
function createReader({adbPath,serial,pid,timeoutMs=15000}={}) {
  if(typeof adbPath!=='string'||!adbPath)throw Error('adbPath is required');
  if(typeof serial!=='string'||!serial||/[\r\n\0]/.test(serial))throw Error('Invalid ADB serial');
  pid=Number(pid);
  if(!Number.isInteger(pid)||pid<=0||pid>2147483647)throw Error('Invalid game PID');
  let cachedMaps=null,identityAt=0;
  async function command(text,maxBuffer=1024*1024) {
    // adb passes this single command argument through its own shell transport.
    // Every command below is constructed only from validated numeric values.
    const {stdout}=await runFile(adbPath,['-s',serial,'exec-out','su','-c',text],{encoding:'buffer',windowsHide:true,timeout:timeoutMs,maxBuffer});
    return stdout;
  }
  async function verifyIdentity(force=false) {
    if(!force&&Date.now()-identityAt<1000)return;
    const buffer=await command(`cat /proc/${pid}/cmdline`,65536);
    const actual=buffer.toString('utf8').split('\0')[0];
    if(actual!==PACKAGE)throw Object.assign(Error('PID is not the target game process'),{code:'GAME_PROCESS_MISMATCH'});
    identityAt=Date.now();
  }
  async function maps() {
    await verifyIdentity(true);
    const bytes=await command(`cat /proc/${pid}/maps`,4*1024*1024);
    cachedMaps=parseMaps(bytes.toString('utf8'));
    return cachedMaps.map(m=>({...m}));
  }
  async function read(start,length) {
    start=address(start);
    if(!Number.isInteger(length)||length<0||length>MAX_READ)throw Error('Read length must be between 0 and 16 MiB');
    if(!length)return Buffer.alloc(0);
    await verifyIdentity();
    if(!cachedMaps)await maps();
    try{ensureRange(cachedMaps,start,length);}catch(error){await maps();ensureRange(cachedMaps,start,length);}
    const pageStart=start/PAGE,within=Number(start%PAGE),pages=Math.ceil((within+length)/Number(PAGE));
    const expected=pages*Number(PAGE);
    const bytes=await command(`dd if=/proc/${pid}/mem bs=4096 skip=${pageStart} count=${pages} status=none`,expected+65536);
    if(bytes.length!==expected)throw Object.assign(Error('Short game memory read: '+bytes.length+' / '+expected),{code:'SHORT_MEMORY_READ'});
    return bytes.subarray(within,within+length);
  }
  async function readMany(ranges) {
    if(!Array.isArray(ranges)||ranges.length>MAX_BATCH_RANGES)throw Error('Invalid read batch');
    const records=ranges.map(range=>({start:address(range.address),length:range.length}));
    if(records.some(r=>!Number.isInteger(r.length)||r.length<0||r.length>MAX_READ)||records.reduce((n,r)=>n+r.length,0)>32*1024*1024)throw Error('Invalid batch size');
    if(!records.some(r=>r.length))return records.map(()=>Buffer.alloc(0));
    await verifyIdentity();if(!cachedMaps)await maps();
    try{for(const r of records)if(r.length)ensureRange(cachedMaps,r.start,r.length);}catch{await maps();for(const r of records)if(r.length)ensureRange(cachedMaps,r.start,r.length);}
    async function readBatch(batch){
      if(!batch.length)return [];
      if(!batch.some(r=>r.length))return batch.map(()=>Buffer.alloc(0));
      const requests=batch.filter(r=>r.length).map(r=>({lo:r.start/PAGE*PAGE,hi:(r.start+BigInt(r.length)+PAGE-1n)/PAGE*PAGE})).sort((a,b)=>a.lo<b.lo?-1:a.lo>b.lo?1:0);
      const spans=[];
      for(const next of requests){const previous=spans.at(-1);if(previous&&next.lo<=previous.hi&&next.hi-previous.lo<=BigInt(MAX_READ+8192)){if(next.hi>previous.hi)previous.hi=next.hi;}else spans.push({...next});}
      let expected=0;for(const span of spans){span.offset=expected;expected+=Number(span.hi-span.lo);}
      const script='set -e\n'+spans.map(r=>`dd if=/proc/${pid}/mem bs=4096 skip=${r.lo/PAGE} count=${(r.hi-r.lo)/PAGE} status=none`).join('\n');
      if(script.length>MAX_SCRIPT_CHARS&&batch.length>1){
        const mid=batch.length>>1;
        return [...await readBatch(batch.slice(0,mid)),...await readBatch(batch.slice(mid))];
      }
      await verifyIdentity();if(!cachedMaps)await maps();
      try{for(const r of batch)if(r.length)ensureRange(cachedMaps,r.start,r.length);}catch{await maps();for(const r of batch)if(r.length)ensureRange(cachedMaps,r.start,r.length);}
      const bytes=await command(script,expected+65536);
      if(bytes.length!==expected)throw Object.assign(Error('Short batched memory read'),{code:'SHORT_MEMORY_READ'});
      return batch.map(r=>{if(!r.length)return Buffer.alloc(0);const span=spans.find(s=>s.lo<=r.start&&s.hi>=r.start+BigInt(r.length));const offset=span.offset+Number(r.start-span.lo);return bytes.subarray(offset,offset+r.length);});
    }
    return readBatch(records);
  }
  return {pid,serial,maps,read,readMany,maxReadBytes:MAX_READ};
}
module.exports={createReader,parseMaps,ensureRange,address};
