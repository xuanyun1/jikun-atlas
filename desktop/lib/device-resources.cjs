'use strict';

// Reads the installed APK through VDI -> ext4 -> ZIP without copying the APK.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Vdi, Ext4 } = require('../tools/vdi-ext4.cjs');
const { ZipReader } = require('./zip.cjs');
const { readMapBundle } = require('./map-bundle.cjs');

const PACKAGE = 'com.tencent.dontstarve';
const ENTRY = 'assets/map/1000.ab';
const RUNTIME = path.resolve(__dirname, '..', '.runtime');
const bundleCache = new Map();

function entries(ext, directory) {
  try { return ext.entries(ext.resolve(directory)); } catch { return []; }
}
function findApk(ext) {
  for (const first of entries(ext, '/app')) {
    if (first.type !== 2) continue;
    const firstPath = '/app/' + first.name;
    const candidates = first.name.startsWith(PACKAGE + '-')
      ? [{ name: '', type: 2 }]
      : entries(ext, firstPath).filter(entry => entry.type === 2 && entry.name.startsWith(PACKAGE + '-'));
    for (const entry of candidates) {
      const directory = entry.name ? firstPath + '/' + entry.name : firstPath;
      if (entries(ext, directory).some(file => file.type === 1 && file.name === 'base.apk')) return directory + '/base.apk';
    }
  }
  throw Object.assign(Error('设备中未找到饥困荒野的 base.apk。'), { code: 'GAME_APK_NOT_FOUND' });
}
function dataFilesystem(disk) {
  for (const partition of disk.partitions().reverse()) {
    try {
      const ext = new Ext4(disk, partition.offset);
      const names = entries(ext, '/').map(entry => entry.name);
      if (names.includes('app') && names.includes('media')) return ext;
    } catch { /* System/metadata partitions are not the Android data volume. */ }
  }
  throw Object.assign(Error('无法读取设备 Android 数据文件系统。'), { code: 'UNSUPPORTED_DATA_FILESYSTEM' });
}
function readDeviceMapBundle(device) {
  if (!device || typeof device.diskPath !== 'string' || !device.diskPath) throw Error('缺少设备数据盘路径');
  const diskPath = path.resolve(device.diskPath), before = fs.statSync(diskPath);
  const disk = new Vdi(diskPath);
  try {
    const ext = dataFilesystem(disk), apkPath = findApk(ext), inode = ext.resolve(apkPath);
    const reader = new ZipReader({ size: inode.size, read: (offset, length) => ext.file(inode, offset, length) });
    let bytes, entry;
    try {
      entry = reader.entries.get(ENTRY);
      if (!entry) throw Object.assign(Error('当前游戏 APK 不含 map/1000.ab。'), { code: 'MAP_BUNDLE_NOT_FOUND' });
      bytes = reader.read(ENTRY, { maxBytes: 128 * 1024 * 1024, verifyCrc: true });
    } finally { reader.close(); }
    const bundle = readMapBundle(bytes);
    const after = fs.statSync(diskPath);
    return {
      bytes,
      source: {
        type: 'device-apk-template', deviceId: String(device.id || ''), deviceName: String(device.name || ''),
        diskPath, apkAndroidPath: '/data' + apkPath, entry: ENTRY,
        crc32: entry.crc.toString(16).padStart(8, '0'), sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        apkBytes: inode.size, bundleBytes: bytes.length, unityRevision: bundle.revision,
        gameVersion: device.gameVersion || null, resourceVersion: device.resourceVersion || null,
        readAt: new Date().toISOString(),
        diskSnapshot: {
          bytes: after.size, modifiedAt: after.mtime.toISOString(),
          consistentDuringRead: before.size === after.size && before.mtimeMs === after.mtimeMs,
        },
        note: '资源直接读取此设备已安装 APK；这仍是内置模板，未关联当前在线世界。',
      },
    };
  } finally { fs.closeSync(disk.fd); }
}
function ensureDeviceBundle(device, runtimeDir = RUNTIME) {
  const destination = path.resolve(runtimeDir);
  if (destination !== RUNTIME && !destination.startsWith(RUNTIME + path.sep)) throw Error('设备资源副本只能保存到本项目 .runtime 目录。');
  const diskPath = path.resolve(device.diskPath);
  const cacheKey = diskPath + '|' + destination;
  const before = fs.statSync(diskPath);
  const signature = before.size + ':' + before.mtimeMs;
  const cached = bundleCache.get(cacheKey);
  if (cached && cached.signature === signature && fs.existsSync(cached.output.bundlePath)) return { ...cached.output, reused: true };
  const result = readDeviceMapBundle(device);
  const deviceKey = crypto.createHash('sha256').update(result.source.diskPath.toLowerCase()).digest('hex').slice(0, 20);
  const fileName = `device-${deviceKey}-map1000-${result.source.sha256.slice(0, 16)}.ab`;
  fs.mkdirSync(destination, { recursive: true });
  const bundlePath = path.join(destination, fileName);
  let reused = false;
  if (fs.existsSync(bundlePath)) {
    const existing = fs.readFileSync(bundlePath);
    reused = existing.length === result.bytes.length && crypto.createHash('sha256').update(existing).digest('hex') === result.source.sha256;
  }
  if (!reused) {
    const temporary = bundlePath + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(temporary, result.bytes, { flag: 'wx' });
      fs.renameSync(temporary, bundlePath);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  const output = { bundlePath, source: result.source, reused };
  try {
    const after = fs.statSync(diskPath);
    bundleCache.set(cacheKey, { signature: after.size + ':' + after.mtimeMs, output });
  } catch { /* A concurrently changing disk will simply miss the cache next time. */ }
  return output;
}
module.exports = { readDeviceMapBundle, ensureDeviceBundle };
