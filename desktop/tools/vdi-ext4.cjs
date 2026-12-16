// Read-only VDI/ext4 inspection. The source disk is always opened with flag 'r'.
const fs = require('fs');
class Vdi {
  constructor(path) {
    this.fd = fs.openSync(path, 'r');
    try {
      const h = this.raw(0, 512);
      if (h.readUInt32LE(64) !== 0xbeda107f) throw Error('Not VDI');
      if (h.readUInt32LE(76) !== 1) throw Error('Only standard dynamic VDI is supported');
      this.dataOffset = h.readUInt32LE(344);
      this.blockSize = h.readUInt32LE(376);
      this.blockExtra = h.readUInt32LE(380);
      this.diskSize = Number(h.readBigUInt64LE(368));
      const blockCount = h.readUInt32LE(384);
      if (!this.blockSize || blockCount > 16777216 || !Number.isSafeInteger(this.diskSize)) throw Error('Unsupported VDI geometry');
      this.table = this.raw(h.readUInt32LE(340), blockCount * 4);
    } catch (error) { fs.closeSync(this.fd); throw error; }
  }
  raw(offset, length) {
    const b = Buffer.alloc(length);
    let done = 0;
    while (done < length) {
      const n = fs.readSync(this.fd, b, done, length - done, offset + done);
      if (!n) throw Error('Unexpected EOF');
      done += n;
    }
    return b;
  }
  read(offset, length) {
    if (offset < 0 || offset + length > this.diskSize) throw Error('VDI read outside disk');
    const b = Buffer.alloc(length);
    for (let done = 0; done < length;) {
      const logical = Math.floor((offset + done) / this.blockSize);
      const within = (offset + done) % this.blockSize;
      const count = Math.min(length - done, this.blockSize - within);
      const physical = this.table.readUInt32LE(logical * 4);
      if (physical < 0xfffffffe) {
        const p = this.dataOffset + physical * (this.blockSize + this.blockExtra) + this.blockExtra + within;
        this.raw(p, count).copy(b, done);
      }
      done += count;
    }
    return b;
  }
  partitions() {
    const m = this.read(0, 512), p = [];
    for (let i = 0; i < 4; i++) {
      const o = 446 + i * 16;
      if (m[o + 4]) p.push({index: i, type: m[o + 4], offset: m.readUInt32LE(o + 8) * 512, length: m.readUInt32LE(o + 12) * 512});
    }
    return p;
  }
}
class Ext4 {
  constructor(disk, offset) {
    this.disk = disk; this.offset = offset;
    const s = this.read(1024, 1024);
    if (s.readUInt16LE(56) !== 0xef53) throw Error('Not ext4');
    this.blockSize = 1024 * 2 ** s.readUInt32LE(24);
    this.inodesPerGroup = s.readUInt32LE(40);
    this.inodeSize = s.readUInt16LE(88);
    this.descSize = Math.max(32, s.readUInt16LE(254));
    this.descBase = this.blockSize === 1024 ? 2 * this.blockSize : this.blockSize;
    this.cache = new Map();
  }
  read(p, n) { return this.disk.read(this.offset + p, n); }
  block(n) { return this.read(n * this.blockSize, this.blockSize); }
  inode(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    const group = Math.floor((id - 1) / this.inodesPerGroup), local = (id - 1) % this.inodesPerGroup;
    const d = this.read(this.descBase + group * this.descSize, this.descSize);
    const table = d.readUInt32LE(8) + (this.descSize >= 64 ? d.readUInt32LE(40) * 2 ** 32 : 0);
    const b = this.read(table * this.blockSize + local * this.inodeSize, this.inodeSize);
    const inodeTime = (baseOffset, extraOffset) => {
      const extra = b.length >= extraOffset + 4 ? b.readUInt32LE(extraOffset) : 0;
      const seconds = b.readUInt32LE(baseOffset) + (extra & 3) * 2 ** 32;
      return { seconds, nanoseconds: extra >>> 2, iso: seconds ? new Date(seconds * 1000 + (extra >>> 2) / 1000000).toISOString() : null };
    };
    const ino = {
      id, mode: b.readUInt16LE(0), size: b.readUInt32LE(4) + b.readUInt32LE(108) * 2 ** 32,
      uid: b.readUInt16LE(2) + (b.length >= 124 ? b.readUInt16LE(120) * 65536 : 0),
      gid: b.readUInt16LE(24) + (b.length >= 124 ? b.readUInt16LE(122) * 65536 : 0),
      links: b.readUInt16LE(26),
      atime: inodeTime(8, 140), ctime: inodeTime(12, 132), mtime: inodeTime(16, 136),
      birthtime: b.length >= 148 ? inodeTime(144, 148) : null,
      flags: b.readUInt32LE(32), data: b.subarray(40, 100)
    };
    this.cache.set(id, ino); return ino;
  }
  extents(inode) {
    const out = [];
    const visit = (b) => {
      if (b.readUInt16LE(0) !== 0xf30a) throw Error('Bad extent header');
      const count = b.readUInt16LE(2), depth = b.readUInt16LE(6);
      for (let i = 0; i < count; i++) {
        const o = 12 + i * 12, logical = b.readUInt32LE(o);
        if (depth) visit(this.block(b.readUInt32LE(o + 4) + b.readUInt16LE(o + 8) * 2 ** 32));
        else {
          const length = b.readUInt16LE(o + 4), physical = b.readUInt32LE(o + 8) + b.readUInt16LE(o + 6) * 2 ** 32;
          out.push({logical, physical, length: length > 32768 ? length - 32768 : length, unwritten: length > 32768});
        }
      }
    };
    if (inode.flags & 0x80000) visit(inode.data);
    else {
      const add = (ptr, logical) => { if(ptr) out.push({logical, physical:ptr, length:1}); };
      for(let i=0;i<12;i++) add(inode.data.readUInt32LE(i*4),i);
      if(inode.data.readUInt32LE(48)) {
        const ind=this.block(inode.data.readUInt32LE(48));
        for(let i=0;i<ind.length/4;i++) add(ind.readUInt32LE(i*4),12+i);
      }
      if(inode.data.readUInt32LE(52)) throw Error('Double indirect inode not implemented');
    }
    return out.sort((a,b)=>a.logical-b.logical);
  }
  file(inode, offset=0, length=inode.size-offset) {
    if ((inode.mode & 0xf000) === 0xa000 && inode.size <= 60 && !(inode.flags & 0x80000)) return inode.data.subarray(offset,offset+length);
    const b = Buffer.alloc(length), end=offset+length;
    for (const e of this.extents(inode)) {
      if (e.unwritten) continue;
      const start=e.logical*this.blockSize, stop=start+e.length*this.blockSize;
      const lo=Math.max(offset,start), hi=Math.min(end,stop);
      if(hi>lo) this.read(e.physical*this.blockSize+lo-start,hi-lo).copy(b,lo-offset);
    }
    return b;
  }
  entries(inode) {
    if((inode.mode & 0xf000)!==0x4000) throw Error('Not a directory');
    const b=this.file(inode), out=[];
    for(let o=0;o+8<=b.length;) {
      const id=b.readUInt32LE(o), len=b.readUInt16LE(o+4), n=b[o+6], type=b[o+7];
      if(len<8 || o+len>b.length) { o=(Math.floor(o/this.blockSize)+1)*this.blockSize;continue; }
      const name=b.subarray(o+8,o+8+n).toString('utf8');
      if(id && name!=='.' && name!=='..') out.push({name,id,type});
      o+=len;
    }
    return out;
  }
  resolve(path) {
    let ino=this.inode(2);
    for(const p of path.split('/').filter(Boolean)) {
      const e=this.entries(ino).find(e=>e.name===p);
      if(!e) throw Error('Path not found: '+path+' ('+p+')');
      ino=this.inode(e.id);
    }
    return ino;
  }
  list(path) { return this.entries(this.resolve(path)).map(e=>({...e,size:this.inode(e.id).size,mode:this.inode(e.id).mode.toString(8)})); }
  extract(path, destination) {
    const ino=this.resolve(path);
    if((ino.mode & 0xf000)!==0x8000) throw Error('Not regular file');
    const out=fs.openSync(destination,'wx');
    try { for(let o=0;o<ino.size;o+=4*1024*1024) fs.writeSync(out,this.file(ino,o,Math.min(4*1024*1024,ino.size-o))); }
    finally { fs.closeSync(out); }
    return ino.size;
  }
}
module.exports={Vdi,Ext4};
if(require.main===module) {
  const [diskPath,command='parts',path='/',destination]=process.argv.slice(2);
  const disk=new Vdi(diskPath);
  if(command==='parts') console.log(JSON.stringify(disk.partitions(),null,2));
  else {
    const ext=new Ext4(disk,disk.partitions()[2].offset);
    if(command==='ls') console.log(JSON.stringify(ext.list(path),null,2));
    else if(command==='extract') console.log(JSON.stringify({path,destination,bytes:ext.extract(path,destination)}));
    else if(command==='text') process.stdout.write(ext.file(ext.resolve(path)).toString('utf8'));
    else throw Error('Use parts, ls, extract, or text');
  }
}
