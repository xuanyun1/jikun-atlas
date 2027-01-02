'use strict';
// External, read-only access to one verified game process. Uses the emulator's
// already-authorized root (direct adbd root or existing guest su); never creates
// guest files, changes game files, or attaches a debugger.
const {execFile,spawn}=require('node:child_process');
const readline=require('node:readline');
const {promisify}=require('node:util');
const runFile=promisify(execFile);
const PACKAGE='com.tencent.dontstarve';
const PAGE=4096n;
const MAX_READ=16*1024*1024;
const MAX_BATCH_RANGES=1024;
// ADB passes the read script as one Windows command-line argument. Stay well
// below the 32767-character CreateProcess limit and split extra-large batches.
const MAX_SCRIPT_CHARS=24000;

// Android 15+/KernelSU pointers can carry a top-byte tag (MTE/TBI); every
// pointer dereference is masked to 56 bits so tagged words stay usable
// addresses (issue #18). Payload reads (counts, dimensions, floats) are not
// routed through this helper.
const PTR_MASK=0x00FFFFFFFFFFFFFFn;
function u64(buffer, offset=0) { return buffer.readBigUInt64LE(offset) & PTR_MASK; }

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

// Some emulators expose root through `adb root` without a working su binary,
// while others (including MuMu 12) restart adbd as root. Prefer an already-root
// adb shell, otherwise try adb root once and wait for adbd to reconnect; keep
// `su -c` as the compatibility fallback.
async function detectRootArgs({adbPath,serial,timeoutMs=15000,run=runFile,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  const uid=async()=>{
    try{
      const {stdout}=await run(adbPath,['-s',serial,'shell','id','-u'],{windowsHide:true,timeout:timeoutMs,encoding:'utf8',maxBuffer:65536});
      const raw=String(stdout??'').trim();
      if(!/^\d+$/.test(raw))return null;
      const value=Number(raw);
      return Number.isInteger(value)?value:null;
    }catch{return null;}
  };
  if(await uid()===0)return {args:[],mode:'direct'};
  let restarting=false;
  try{
    const {stdout='',stderr=''}=await run(adbPath,['-s',serial,'root'],{windowsHide:true,timeout:timeoutMs,encoding:'utf8',maxBuffer:65536});
    const text=String(stdout)+'\n'+String(stderr);
    if(/restarting|already running as root/i.test(text))restarting=true;
    else if(/cannot run as root|production builds|not allowed|permission denied/i.test(text))restarting=false;
    else restarting=true;
  }catch{restarting=false;}
  if(restarting){
    for(let attempt=0;attempt<10;attempt++){
      await pause(250);
      if(await uid()===0)return {args:[],mode:'adb-root'};
    }
  }
  return {args:['su','-c'],mode:'su'};
}

// LDPlayer 14 can ship a broken standalone `dd`. Probe Toybox with a single
// synthetic byte once; preserve `dd` on older images (and if the probe fails).
async function resolvePageDd(command) {
  try{
    const bytes=await command('/system/bin/toybox dd if=/dev/zero bs=1 count=1 status=none',1024);
    return Buffer.isBuffer(bytes)&&bytes.length===1&&bytes[0]===0?'/system/bin/toybox dd':'dd';
  }catch{return 'dd';}
}

function createReader({adbPath,serial,pid,timeoutMs=15000}={}) {
  if(typeof adbPath!=='string'||!adbPath)throw Error('adbPath is required');
  if(typeof serial!=='string'||!serial||/[\r\n\0]/.test(serial))throw Error('Invalid ADB serial');
  pid=Number(pid);
  if(!Number.isInteger(pid)||pid<=0||pid>2147483647)throw Error('Invalid game PID');
  let cachedMaps=null,identityAt=0;
  let rootArgs=null,rootArgsPromise=null,pageDdPromise=null;
  async function ensureRootArgs() {
    if(rootArgs)return rootArgs;
    if(rootArgsPromise)return rootArgsPromise;
    rootArgsPromise=detectRootArgs({adbPath,serial,timeoutMs}).then(result=>{
      rootArgs=result.args;
      return rootArgs;
    }).finally(()=>{rootArgsPromise=null;});
    return rootArgsPromise;
  }
  async function pageDd() {
    if(!pageDdPromise)pageDdPromise=resolvePageDd(text=>command(text,1024));
    return pageDdPromise;
  }
  function createShellChannel() {
    let shell=null,shellStarting=null,shellSequence=0,pending=0;
    function failShellSession(session,error) {
      if(!session||session.closed)return;
      session.closed=true;if(shell===session)shell=null;
      clearTimeout(session.idleTimer);session.idleTimer=null;
      for(const job of session.jobs.splice(0)){clearTimeout(job.timer);job.reject(error);}
      while(session.waiters.length)session.waiters.shift()(null);
      try{session.reader.close();}catch{}
      try{session.child.stdin.end();}catch{}
      try{session.child.kill();}catch{}
    }
    function closeChannel(){if(shell)failShellSession(shell,Error('Root read session closed'));}
    function touchShell(session){if(session.idleTimer)clearTimeout(session.idleTimer);session.idleTimer=setTimeout(()=>{if(shell===session)closeChannel();},1200);session.idleTimer.unref?.();}
    function nextShellLine(session,timeoutMs) {
      if(session.lines.length)return Promise.resolve(session.lines.shift());
      if(session.closed)return Promise.resolve(null);
      return new Promise(resolve=>{
        let done=false;
        const waiter=line=>{if(done)return;done=true;clearTimeout(timer);resolve(line);};
        const timer=setTimeout(()=>{if(done)return;done=true;const index=session.waiters.indexOf(waiter);if(index>=0)session.waiters.splice(index,1);resolve(null);},Math.max(1,timeoutMs));
        session.waiters.push(waiter);
      });
    }
    function handleShellLine(session,line) {
      const job=session.jobs[0];
      if(!job)return;
      if(job.mode==='text'){
        if(line.startsWith(job.marker+'=')){
          clearTimeout(job.timer);job.timer=null;session.jobs.shift();if(!session.jobs.length)touchShell(session);
          let exitCode=1;try{exitCode=Number(line.slice(job.marker.length+1));}catch{}
          job.resolve({exitCode,stdout:Buffer.from(job.lines.join('\n')+'\n','utf8')});return;
        }
        job.lines.push(line);return;
      }
      if(line===job.marker){
        clearTimeout(job.timer);job.timer=null;
        const bytes=Buffer.from(job.lines.join(''),'base64');
        if(bytes.length!==job.expected){failShellSession(session,Error('Short persistent memory read: '+bytes.length+' / '+job.expected));return;}
        session.jobs.shift();if(!session.jobs.length)touchShell(session);job.resolve(bytes);return;
      }
      if(!line)return;
      if(!/^[A-Za-z0-9+/=]+$/.test(line)){failShellSession(session,Error('Root read session error: '+line.slice(0,200)));return;}
      job.lines.push(line);
    }
    async function ensureShell() {
      if(shell&&!shell.closed)return shell;
      if(shellStarting)return shellStarting;
      const starting=(async()=>{
        const args=await ensureRootArgs();
        const child=spawn(adbPath,['-s',serial,'shell',args.length?'su -c sh':'sh'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
        const session={child,closed:false,lines:[],waiters:[],jobs:[],stderr:'',reader:null,idleTimer:null};
        child.stderr.on('data',chunk=>{session.stderr=(session.stderr+chunk.toString()).slice(-4096);});
        session.reader=readline.createInterface({input:child.stdout,crlfDelay:Infinity});
        session.reader.on('line',line=>{if(session.jobs.length){handleShellLine(session,line);return;}if(session.waiters.length)session.waiters.shift()(line);else session.lines.push(line);});
        child.on('error',error=>failShellSession(session,error));
        child.on('exit',()=>failShellSession(session,Error('Root read session exited')));
        const ready='__FMV_SHELL_READY__';
        try{child.stdin.write(`echo '${ready}'\n`);}catch(error){failShellSession(session,error);throw error;}
        const line=await nextShellLine(session,8000);
        if(line!==ready){failShellSession(session,Error('Root read session did not start'+(session.stderr?': '+session.stderr.trim().slice(0,200):'')));throw Error('Root read session did not start');}
        shell=session;return session;
      })();
      shellStarting=starting;
      try{return await starting;}finally{if(shellStarting===starting)shellStarting=null;}
    }
    function read(script,expectedBytes,timeoutMs) {
      return ensureShell().then(session=>new Promise((resolve,reject)=>{
        if(session.closed){reject(Error('Root read session closed'));return;}
        if(session.idleTimer){clearTimeout(session.idleTimer);session.idleTimer=null;}
        const marker=`__FMV_READ_${++shellSequence}__`;
        const job={mode:'read',marker,expected:expectedBytes,lines:[],resolve,reject,timer:null};
        job.timer=setTimeout(()=>failShellSession(session,Error('Root read session timed out')),Math.max(timeoutMs,15000));
        session.jobs.push(job);
        try{session.child.stdin.write(`(\n${script}\n) | base64\necho '${marker}'\n`);}catch(error){failShellSession(session,error);}
      }));
    }
    function text(script,timeoutMs) {
      return ensureShell().then(session=>new Promise((resolve,reject)=>{
        if(session.closed){reject(Error('Root read session closed'));return;}
        if(session.idleTimer){clearTimeout(session.idleTimer);session.idleTimer=null;}
        const marker=`__FMV_TEXT_${++shellSequence}__`;
        const job={mode:'text',marker,lines:[],resolve,reject,timer:null};
        job.timer=setTimeout(()=>failShellSession(session,Error('Root read session timed out')),Math.max(timeoutMs,15000));
        session.jobs.push(job);
        try{session.child.stdin.write(`(\n${script}\n)\necho '${marker}='$?\n`);}catch(error){failShellSession(session,error);}
      }));
    }
    return {read,text,close:closeChannel,get pending(){return pending;},set pending(value){pending=value;}};
  }
  const shellChannels=Array.from({length:3},()=>createShellChannel());
  function shellRead(script,expectedBytes,timeoutMs) {
    let chosen=0,best=Infinity;
    for(let i=0;i<shellChannels.length;i++){const load=shellChannels[i].pending;if(load<best){best=load;chosen=i;}}
    const channel=shellChannels[chosen];channel.pending++;
    return channel.read(script,expectedBytes,timeoutMs).finally(()=>{channel.pending--;});
  }
  function shellText(script,timeoutMs) {
    let chosen=0,best=Infinity;
    for(let i=0;i<shellChannels.length;i++){const load=shellChannels[i].pending;if(load<best){best=load;chosen=i;}}
    const channel=shellChannels[chosen];channel.pending++;
    return channel.text(script,timeoutMs).finally(()=>{channel.pending--;});
  }
  function closeShells(){for(const channel of shellChannels)channel.close();}
  async function command(text,maxBuffer=1024*1024) {
    // adb passes this single command argument through its own shell transport.
    // Every command below is constructed only from validated numeric values.
    const args=await ensureRootArgs();
    const {stdout}=await runFile(adbPath,['-s',serial,'exec-out',...args,text],{encoding:'buffer',windowsHide:true,timeout:timeoutMs,maxBuffer});
    return stdout;
  }
  async function verifyIdentity(force=false) {
    if(!force&&Date.now()-identityAt<1000)return;
    const buffer=await command(`cat /proc/${pid}/cmdline`,65536);
    const actual=buffer.toString('utf8').split('\0')[0];
    if(actual!==PACKAGE)throw Object.assign(Error('无法以 Root 读取游戏进程身份，请确认模拟器已开启 Root 并授权 ADB（实际读到：'+actual.trim().slice(0,80)+'）'),{code:'ROOT_REQUIRED'});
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
    const script=`${await pageDd()} if=/proc/${pid}/mem bs=4096 skip=${pageStart} count=${pages} status=none`;
    let bytes;
    try{bytes=await shellRead(script,expected,timeoutMs);}
    catch{bytes=await command(script,expected+65536);}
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
      const dd=await pageDd();
      const script='set -e\n'+spans.map(r=>`${dd} if=/proc/${pid}/mem bs=4096 skip=${r.lo/PAGE} count=${(r.hi-r.lo)/PAGE} status=none`).join('\n');
      if(script.length>MAX_SCRIPT_CHARS&&batch.length>1){
        const mid=batch.length>>1;
        return [...await readBatch(batch.slice(0,mid)),...await readBatch(batch.slice(mid))];
      }
      await verifyIdentity();if(!cachedMaps)await maps();
      try{for(const r of batch)if(r.length)ensureRange(cachedMaps,r.start,r.length);}catch{await maps();for(const r of batch)if(r.length)ensureRange(cachedMaps,r.start,r.length);}
      let bytes;
      try{bytes=await shellRead(script,expected,timeoutMs);}
      catch{bytes=await command(script,expected+65536);}
      if(bytes.length!==expected)throw Object.assign(Error('Short batched memory read'),{code:'SHORT_MEMORY_READ'});
      return batch.map(r=>{if(!r.length)return Buffer.alloc(0);const span=spans.find(s=>s.lo<=r.start&&s.hi>=r.start+BigInt(r.length));const offset=span.offset+Number(r.start-span.lo);return bytes.subarray(offset,offset+r.length);});
    }
    return readBatch(records);
  }
  return {pid,serial,maps,read,readMany,execText:shellText,command,maxReadBytes:MAX_READ,close:closeShells};
}
module.exports={createReader,parseMaps,ensureRange,address,detectRootArgs,resolvePageDd,u64};
