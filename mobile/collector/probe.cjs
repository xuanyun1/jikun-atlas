'use strict';
// Pure pointer traversal against a verified reader. The offsets and object
// layouts are shared with the desktop analysis; only the library RVA is
// selectable per capture profile.
const crypto = require('node:crypto');

function waiting(message, code = 'WORLD_NOT_READY') {
  return Object.assign(Error(message), { code });
}
function toBigInt(value, label) {
  try { return BigInt(value); } catch { throw waiting(`${label} 地址无效`, 'GAME_VERSION_UNSUPPORTED'); }
}

// Android 15+/KernelSU pointers can carry a top-byte tag (MTE/TBI); mask every
// pointer dereference so tagged words stay usable addresses (issue #18).
const PTR_MASK = 0x00FFFFFFFFFFFFFFn;

function findLibraryBase(maps, libraryName = 'libil2cpp.so', expectedSegmentSize = 109989888) {
  const suffix = '/' + libraryName;
  const candidates = (maps || []).filter(mapping => (mapping.path === libraryName || String(mapping.path || '').endsWith(suffix)) && Number(mapping.size) > 0);
  if (!candidates.length) return null;
  const offsetZero = candidates.filter(mapping => Number(mapping.offset) === 0);
  const pool = offsetZero.length ? offsetZero : candidates;
  const target = Number(expectedSegmentSize) || 109989888;
  pool.sort((a, b) => Math.abs(Number(a.size) - target) - Math.abs(Number(b.size) - target) || String(a.path || '').localeCompare(String(b.path || '')));
  return toBigInt(pool[0].startHex, 'libil2cpp');
}

function createMobileSession({ reader, profile, serial = 'mobile-local', pid } = {}) {
  if (!reader || typeof reader.read !== 'function' || typeof reader.readMany !== 'function') throw Error('需要已验证的只读内存读取器');
  if (!profile) throw Error('缺少采集结构配置');
  if (typeof profile.gameAppRva !== 'bigint') throw Error('缺少 GameApp RVA');
  async function read(address, length) { return reader.read(address, length); }
  async function readMany(ranges) { return reader.readMany(ranges); }
  async function ptr(address, label = 'pointer') {
    const value = (await read(address, 8)).readBigUInt64LE() & PTR_MASK;
    if (!value) throw waiting(`${label} 尚未就绪`);
    return value;
  }
  async function optionalPtr(address) { return (await read(address, 8)).readBigUInt64LE() & PTR_MASK; }
  async function cstring(address, label = 'string') {
    if (!address) throw waiting(`${label} 地址为空`);
    const bytes = await read(address, 128);
    const end = bytes.indexOf(0);
    if (end < 0) throw waiting(`${label} 读取失败`);
    return bytes.subarray(0, end).toString('utf8');
  }
  async function u32(address) { return (await read(address, 4)).readUInt32LE(); }
  async function u8(address) { return (await read(address, 1))[0]; }

  async function findStatics(base) {
    const rvas = [profile.gameAppRva];
    for (const known of [0x7421248n, 0x6f38c90n, 0x7412228n, 0x71f9768n, 0x7415240n, 0x6f2cc90n, 0x7411ba8n, 0x7412ad8n]) if (!rvas.includes(known)) rvas.push(known);
    let firstError = null;
    for (const rva of rvas) {
      try {
        const got = await optionalPtr(base + rva);
        if (!got) throw waiting('等待游戏初始化');
        const klass = await optionalPtr(got);
        if (!klass) throw waiting('当前游戏版本的结构尚未适配', 'GAME_VERSION_UNSUPPORTED');
        const namePointer = await optionalPtr(klass + 16n);
        const className = await cstring(namePointer, 'GameApp 类名');
        if (className !== 'GameApp') throw waiting('当前游戏版本的结构尚未适配', 'GAME_VERSION_UNSUPPORTED');
        const statics = await optionalPtr(klass + 184n);
        if (!statics) throw waiting('等待游戏初始化');
        return statics;
      } catch (error) {
        if (!firstError) firstError = error;
      }
    }
    throw firstError || waiting('等待游戏初始化');
  }

  async function probe() {
    if (typeof reader.maps !== 'function') throw waiting('读取器缺少进程映射接口');
    const maps = await reader.maps();
    const base = findLibraryBase(maps, profile.libraryName, profile.expectedSegmentSize);
    if (base === null) throw waiting('等待游戏库加载');
    const statics = await findStatics(base);
    const app = await ptr(statics + 48n, 'GameApp');
    const data = await ptr(app + 144n, 'GameApp.mData');
    const level = await ptr(data + 16n, 'Level');
    const info = await ptr(level + 160n, 'TileInfo');
    const bounds = await ptr(info + 16n, '数组边界');
    const count = (await read(info + 24n, 8)).readBigUInt64LE();
    const boundBytes = await read(bounds, 32);
    const width = boundBytes.readBigUInt64LE(0);
    const height = boundBytes.readBigUInt64LE(16);
    if (width < 1n || height < 1n || width > 8192n || height > 8192n || count < 1n || count > 4000000n || count !== width * height) throw waiting('等待地图加载完成');
    const levelType = await u32(level + 44n);
    const levelManager = await ptr(app + 192n, 'GameApp.mLevelManager');
    const world = await ptr(levelManager + 104n, 'WorldMap');
    const managerOffset = levelType === 3 ? 40n : 16n;
    const manager = await ptr(world + managerOffset, 'WorldMapManager');
    const painter = await ptr(manager + 32n, 'MinimapPainter');
    const loaded = await u8(painter + 40n);
    if (loaded !== 1) throw waiting('等待地图加载完成');
    const room = await optionalPtr(level + 48n);
    const complex = await optionalPtr(level + 152n);
    const worldMapId = await u32(level + 76n);
    const isCave = await u8(level + 104n);
    if (isCave !== 0 && isCave !== 1) throw waiting('等待地图加载完成');
    const personalSandboxId = await u32(level + 36n);
    const curPlayModel = await u32(level + 24n);
    let master = 0;
    if (personalSandboxId > 0 && curPlayModel === 1) master = await u32(level + 60n);
    const archiveKey = curPlayModel === 1 && personalSandboxId > 0 && master > 0
      ? crypto.createHash('sha256').update(`${serial}:${master}:${personalSandboxId}`).digest('hex').slice(0, 24)
      : null;
    const worldKey = crypto.createHash('sha256').update(`${serial}:${pid}:${level}:${info}:${world}:${room}:${complex}:${isCave}`).digest('hex').slice(0, 24);
    return {
      app, data, level, info, bounds, room, complex, world, count: Number(count), width: Number(width), height: Number(height),
      levelType, worldMapId, inDSTCave: isCave === 1, personalSandboxId, archiveKey, curPlayModel,
      pid: Number(pid), worldKey, base,
    };
  }

  async function terrain(initial) {
    const p = initial || await probe();
    const [header, bounds, roomHead, complexHead] = await readMany([
      { address: p.info, length: 32 },
      { address: p.bounds, length: 32 },
      { address: p.room, length: p.room ? 24 : 0 },
      { address: p.complex, length: p.complex ? 24 : 0 },
    ]);
    const klass = header.readBigUInt64LE(0) & PTR_MASK;
    const namePointer = (await read(klass + 16n, 8)).readBigUInt64LE() & PTR_MASK;
    if (!namePointer) throw waiting('地图数组类型不匹配', 'GAME_VERSION_UNSUPPORTED');
    const typeBytes = await read(namePointer, 64);
    const arrayName = typeBytes.subarray(0, typeBytes.indexOf(0)).toString('utf8');
    if (arrayName !== 'TileInfo[,]') throw waiting('地图数组类型不匹配', 'GAME_VERSION_UNSUPPORTED');
    const lengths = [roomHead, complexHead].map(bytes => bytes.length ? bytes.readInt32LE(16) : 0);
    if (lengths.some(length => length < 0 || length > 512)) throw waiting('世界标识尚未稳定');
    const [data, roomBytes, complexBytes] = await readMany([
      { address: p.info + 32n, length: p.count * 32 },
      { address: p.room + 20n, length: lengths[0] * 2 },
      { address: p.complex + 20n, length: lengths[1] * 2 },
    ]);
    const after = await probe();
    if (after.worldKey !== p.worldKey) throw waiting('世界切换中，等待新图');
    const metadata = {
      capturedAt: new Date().toISOString(), pid: p.pid, serial, base: '0x' + p.base.toString(16),
      width: p.width, height: p.height, count: p.count, stride: 32,
      roomId: roomBytes.toString('utf16le'), complexMapId: complexBytes.toString('utf16le'),
      worldMapId: p.worldMapId, levelType: p.levelType, inDSTCave: p.inDSTCave,
      personalSandboxId: p.personalSandboxId, archiveKey: p.archiveKey,
      worldPrefabManagerRva: profile.worldPrefabManagerRva,
      source: 'read-only-game-memory', consistentMapPointer: true,
      dataSha256: crypto.createHash('sha256').update(data).digest('hex'),
    };
    return { metadata, header, bounds, data, probe: p };
  }

  return { pid: Number(pid), serial, reader, probe, terrain };
}

module.exports = { createMobileSession, findLibraryBase, waiting };
