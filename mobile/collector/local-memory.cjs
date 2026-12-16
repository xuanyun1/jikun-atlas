'use strict';
// On-device, read-only memory access. Requires an already-rooted phone; the
// server never enables root, changes permissions, attaches a debugger or writes.
const fs = require('node:fs');
const path = require('node:path');
const { parseMaps, ensureRange, address } = require('../../desktop/lib/live-memory.cjs');

const PACKAGE = 'com.tencent.dontstarve';
const MAX_READ = 16 * 1024 * 1024;
const PAGE_BYTES = 4096;

function gameError(message, code) {
  return Object.assign(Error(message), { code });
}

function findGamePid({ procRoot = '/proc', packageName = PACKAGE } = {}) {
  let entries;
  try { entries = fs.readdirSync(procRoot, { withFileTypes: true }); }
  catch (error) { throw gameError('无法读取 /proc：' + error.message, 'PROC_UNAVAILABLE'); }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    try {
      const raw = fs.readFileSync(path.join(procRoot, entry.name, 'cmdline'));
      const name = raw.toString('utf8').split('\0')[0];
      if (name === packageName) return Number(entry.name);
    } catch {}
  }
  throw gameError('未发现正在运行的游戏进程，请先启动游戏并进入世界', 'GAME_NOT_RUNNING');
}

function createLocalReader({ pid, packageName = PACKAGE, procRoot = '/proc' } = {}) {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 0 || pid > 2147483647) throw gameError('无效的游戏进程号', 'INVALID_PID');
  const memPath = path.join(procRoot, String(pid), 'mem');
  const mapsPath = path.join(procRoot, String(pid), 'maps');
  const cmdlinePath = path.join(procRoot, String(pid), 'cmdline');
  let fd;
  try { fd = fs.openSync(memPath, 'r'); }
  catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) throw gameError('读取游戏内存需要 root 权限：请在 Termux 中通过 su -c 启动本服务', 'ROOT_REQUIRED');
    if (error.code === 'ENOENT') throw gameError('游戏进程已退出', 'GAME_NOT_RUNNING');
    throw gameError('无法打开游戏进程内存：' + error.message, 'MEMORY_OPEN_FAILED');
  }
  let cachedMaps = null, identityAt = 0, closed = false;

  function verifyIdentity(force = false) {
    if (!force && Date.now() - identityAt < 1000) return;
    let raw;
    try { raw = fs.readFileSync(cmdlinePath); }
    catch { throw gameError('游戏进程已退出', 'GAME_NOT_RUNNING'); }
    const actual = raw.toString('utf8').split('\0')[0];
    if (actual !== packageName) throw gameError('目标进程不是游戏进程（PID 已变化）', 'GAME_PROCESS_MISMATCH');
    identityAt = Date.now();
  }
  function refreshMaps() {
    let text;
    try { text = fs.readFileSync(mapsPath, 'utf8'); }
    catch (error) { throw gameError('读取进程映射失败：' + error.message, 'MAPS_UNAVAILABLE'); }
    cachedMaps = parseMaps(text);
    return cachedMaps;
  }
  function ensureMapped(start, length) {
    try { ensureRange(cachedMaps, start, length); }
    catch { refreshMaps(); ensureRange(cachedMaps, start, length); }
  }
  function readSync(start, length) {
    if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_READ) throw gameError('单次读取长度无效', 'INVALID_READ');
    const position = Number(start);
    if (!Number.isSafeInteger(position) || position < 0) throw gameError('内存地址超出可安全读取范围', 'UNSAFE_ADDRESS');
    const buffer = Buffer.allocUnsafe(length);
    try {
      let read = 0;
      while (read < length) {
        const n = fs.readSync(fd, buffer, read, length - read, position + read);
        if (!n) break;
        read += n;
      }
      if (read !== length) throw gameError(`游戏内存读取不完整（${read} / ${length}）`, 'SHORT_MEMORY_READ');
    } catch (error) {
      if (error.code === 'SHORT_MEMORY_READ') throw error;
      if (error.code === 'EIO' || error.code === 'EINVAL' || error.code === 'EFAULT') throw gameError('游戏内存当前不可读取', 'MEMORY_READ_FAILED');
      throw error;
    }
    return buffer;
  }
  async function maps() {
    verifyIdentity(true);
    return refreshMaps().map(mapping => ({ ...mapping }));
  }
  async function read(start, length) {
    start = address(start);
    if (!Number.isInteger(length) || length < 0 || length > MAX_READ) throw gameError('单次读取长度需在 0 到 16 MiB 之间', 'INVALID_READ');
    if (!length) return Buffer.alloc(0);
    verifyIdentity();
    if (!cachedMaps) refreshMaps();
    ensureMapped(start, length);
    return readSync(start, length);
  }
  async function readMany(ranges) {
    if (!Array.isArray(ranges) || ranges.length > 256) throw gameError('读取批次无效', 'INVALID_BATCH');
    const records = ranges.map(range => ({ start: address(range.address), length: range.length }));
    if (records.some(record => !Number.isInteger(record.length) || record.length < 0 || record.length > MAX_READ) || records.reduce((total, record) => total + record.length, 0) > 32 * 1024 * 1024) throw gameError('读取批次过大', 'INVALID_BATCH');
    if (!records.some(record => record.length)) return records.map(() => Buffer.alloc(0));
    verifyIdentity();
    if (!cachedMaps) refreshMaps();
    try { for (const record of records) if (record.length) ensureRange(cachedMaps, record.start, record.length); }
    catch { refreshMaps(); for (const record of records) if (record.length) ensureRange(cachedMaps, record.start, record.length); }
    return records.map(record => record.length ? readSync(record.start, record.length) : Buffer.alloc(0));
  }
  function close() {
    if (closed) return;
    closed = true;
    try { fs.closeSync(fd); } catch {}
  }
  return { pid, serial: 'mobile-local', maps, read, readMany, close, maxReadBytes: MAX_READ };
}

module.exports = { findGamePid, createLocalReader, MAX_READ, PAGE_BYTES };
