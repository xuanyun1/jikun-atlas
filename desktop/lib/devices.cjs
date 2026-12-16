'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Vdi, Ext4 } = require('../tools/vdi-ext4.cjs');
const runFile = promisify(execFile);
const PACKAGE = 'com.tencent.dontstarve';
const ROOTS = [`/data/${PACKAGE}/files`, `/media/0/Android/data/${PACKAGE}/files`];
const SAVE_DIRECTORY = /^(?:saves?|savedgames?|worlds?|worlddata|localworlds?|sessions?|clusters?|cluster_\d+|persistentdata|ugcapp)$/i;
const SAVE_FILE = /^(?:world|save|session|archive)[a-z0-9_. -]*\.(?:json|sav|dat|bin|bytes)$/i;
const REJECT_NAME = /(?:initmap|resource|filelist|mapping|manifest|token|ticket|login|credential|account|password|secret|auth)/i;
const sources = new Map();

function portReachable(port) {
  if (!port) return Promise.resolve(false);
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let finished = false;
    const done = value => { if (finished) return; finished = true; socket.destroy(); resolve(value); };
    socket.setTimeout(350);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

function diagnostic(code, message, extra = {}) { return { code, message, ...extra }; }
function identifier(value) { return crypto.createHash('sha256').update(String(value).toLowerCase()).digest('hex').slice(0, 20); }
function safeJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } }
function listNames(ext, dir) { try { return ext.entries(ext.resolve(dir)); } catch { return []; } }
function openDisk(diskPath) {
  const disk = new Vdi(diskPath);
  try {
    for (const partition of disk.partitions().reverse()) {
      try {
        const ext = new Ext4(disk, partition.offset);
        if (listNames(ext, '/').some(e => e.name === 'app') && listNames(ext, '/').some(e => e.name === 'media')) return { disk, ext, partition };
      } catch { /* A non-data partition is expected. */ }
    }
    throw Object.assign(Error('无法识别 MuMu 的 Android /data 文件系统。'), { code: 'UNSUPPORTED_DATA_FILESYSTEM' });
  } catch (error) { fs.closeSync(disk.fd); throw error; }
}

async function registryInstalls() {
  if (process.platform !== 'win32') return [];
  const script = "$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); $p=@('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'); @(Get-ItemProperty $p -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -match 'MuMu'} | Select-Object InstallLocation,DisplayIcon) | ConvertTo-Json -Compress";
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, timeout: 10000, maxBuffer: 65536, encoding: 'utf8' });
  const parsed = JSON.parse(stdout.trim().replace(/^\uFEFF/, '') || '[]');
  const results = [];
  for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
    if (item.InstallLocation) results.push(item.InstallLocation);
    if (item.DisplayIcon) {
      const icon = item.DisplayIcon.replace(/^"|"(?:,\d+)?$/g, '').replace(/,\d+$/, '');
      const directory = path.dirname(icon);
      results.push(/^(?:nx_main|shell)$/i.test(path.basename(directory)) ? path.dirname(directory) : directory);
    }
  }
  return results;
}

function defaultInstalls() {
  if (process.platform !== 'win32') return [];
  const results = [];
  for (const drive of ['C', 'D', 'E', 'F']) {
    for (const suffix of ['MuMu\\MuMuPlayer-12.0', 'Program Files\\Netease\\MuMuPlayer-12.0', 'Program Files\\MuMuPlayer-12.0']) results.push(`${drive}:\\${suffix}`);
  }
  return results;
}

async function readCliInfo(installPath) {
  const candidates = [path.join(installPath, 'nx_main', 'mumu-cli.exe'), path.join(installPath, 'shell', 'mumu-cli.exe')];
  const executable = candidates.find(file => fs.existsSync(file));
  if (!executable) return {};
  try {
    const { stdout } = await runFile(executable, ['info', '--vmindex', 'all'], { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024, encoding: 'utf8' });
    const info = JSON.parse(stdout.trim().replace(/^\uFEFF/, '') || '{}');
    return info && typeof info === 'object' ? info : {};
  } catch { return {}; }
}

function findApk(ext) {
  for (const first of listNames(ext, '/app')) {
    if (first.type !== 2) continue;
    const firstPath = '/app/' + first.name;
    const candidates = first.name.startsWith(PACKAGE + '-') ? [{ name: '', type: 2 }] : listNames(ext, firstPath).filter(e => e.type === 2 && e.name.startsWith(PACKAGE + '-'));
    for (const entry of candidates) {
      const packageDir = entry.name ? firstPath + '/' + entry.name : firstPath;
      if (listNames(ext, packageDir).some(e => e.name === 'base.apk' && e.type === 1)) return packageDir + '/base.apk';
    }
  }
  return null;
}

function readGameVersion(ext) {
  // Only the exact non-secret version keys are selected from game preferences.
  // No preference object or other values are exported.
  try {
    const file = `/data/${PACKAGE}/shared_prefs/${PACKAGE}.v2.playerprefs.xml`;
    const ino = ext.resolve(file);
    if (ino.size <= 1024 * 1024) {
      const xml = ext.file(ino).toString('utf8');
      const appVersion = xml.match(/<string\b[^>]*\bname="CurrAppVersion"[^>]*>([\d.]+)<\/string>/)?.[1];
      const resourceVersion = xml.match(/<string\b[^>]*\bname="CurrResVersion"[^>]*>([\d.]+)<\/string>/)?.[1];
      if (appVersion) return { gameVersion: appVersion, resourceVersion: resourceVersion || null, versionSource: '/data' + file + '#CurrAppVersion', versionKind: 'app' };
    }
  } catch { /* Fall back to resource version files without guessing app version. */ }
  // SDK credential stores are never inspected.
  for (const file of [ROOTS[1] + '/local_version.dat', ROOTS[1] + '/resource_version.txt']) {
    try {
      const ino = ext.resolve(file);
      if (ino.size > 512) continue;
      const text = ext.file(ino).toString('utf8');
      const match = text.match(/(?:^|[^\d])(\d+\.\d+\.\d+(?:\.\d+)?)(?:[^\d]|$)/);
      if (match) return { gameVersion: match[1], versionSource: '/data' + file, versionKind: 'resource' };
    } catch { /* Not all versions use these files. */ }
  }
  return { gameVersion: null, versionSource: null };
}

function normalizeLocalSave(document, source) {
  // Accept only a self-identified save with complete grid data, never a template
  // or a world-list/network-reference JSON file. Unknown native formats stay diagnostic.
  if (!document || typeof document !== 'object' || Array.isArray(document)) return null;
  if (document.kind !== 'save' || document.sourceKind === 'template' || document.template === true) return null;
  const worldId = document.worldId ?? document.saveId ?? document.id;
  const map = document.map && typeof document.map === 'object' ? document.map : document;
  const width = Number(map.width), height = Number(map.height);
  if (worldId == null || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16777216) return null;
  if (!Array.isArray(map.tiles) || map.tiles.length !== width * height || !map.tiles.every(t => Number.isInteger(t) && t >= 0 && t <= 65535)) return null;
  const coordinate = map.coordinateSystem ?? document.coordinateSystem;
  if (!coordinate || !Number.isFinite(coordinate.tileSize) || coordinate.tileSize <= 0 || !Number.isFinite(coordinate.originX) || !Number.isFinite(coordinate.originZ)) return null;
  const entities = (Array.isArray(map.entities) ? map.entities : []).filter(e => e && Number.isFinite(e.x) && Number.isFinite(e.z)).map((e, i) => ({ id: String(e.id ?? i), type: String(e.type ?? 'unknown'), label: String(e.label ?? e.type ?? ''), x: e.x, z: e.z }));
  return { id: String(worldId), name: String(document.name ?? map.name ?? worldId).slice(0, 200), width, height, tiles: map.tiles, entities, routes: Array.isArray(map.routes) ? map.routes : [], coordinateSystem: coordinate, kind: 'save', source };
}

function scanWorlds(ext, device) {
  const worlds = [], candidates = [], visitedRoots = [];
  let budget = 1000;
  const inspectFile = (file, inSaveDirectory) => {
    const name = path.posix.basename(file);
    if (REJECT_NAME.test(name) || (!inSaveDirectory && !SAVE_FILE.test(name))) return;
    if (!/\.(?:json|sav|dat|bin|bytes)$/i.test(name)) return;
    const ino = ext.resolve(file);
    if ((ino.mode & 0xf000) !== 0x8000 || !ino.size) return;
    const meta = { path: '/data' + file, bytes: ino.size };
    if (ino.size > 32 * 1024 * 1024) { candidates.push({ ...meta, reason: '超过单存档读取上限，未读取内容' }); return; }
    const head = ext.file(ino, 0, Math.min(32, ino.size)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    if (!head.startsWith('{')) { candidates.push({ ...meta, reason: '本地候选为未支持的原生/二进制格式，不能确认为可读世界' }); return; }
    let document;
    try { document = JSON.parse(ext.file(ino).toString('utf8').replace(/^\uFEFF/, '')); } catch { candidates.push({ ...meta, reason: '候选 JSON 无法解析' }); return; }
    const source = { kind: 'local-save', deviceId: device.id, path: '/data' + file, bytes: ino.size };
    const decoded = normalizeLocalSave(document, source);
    if (!decoded) { candidates.push({ ...meta, reason: '缺少已验证的完整地形、存档身份或坐标结构；未当作世界列出' }); return; }
    const id = identifier(device.id + '\n' + file);
    worlds.push({ id, name: decoded.name, path: '/data' + file, sourceKind: 'local-save', format: 'normalized-json-v1', width: decoded.width, height: decoded.height, bytes: ino.size });
    sources.set(device.id + ':' + id, { diskPath: device.diskPath, file, size: ino.size, deviceId: device.id, format: 'normalized-json-v1' });
  };
  const walk = (dir, depth, isSave) => {
    if (depth > 5 || budget <= 0) return;
    for (const entry of listNames(ext, dir)) {
      if (--budget < 0) break;
      const file = dir + '/' + entry.name;
      if (entry.type === 2) {
        if (REJECT_NAME.test(entry.name) || entry.name.startsWith('.')) continue;
        const isSaveChild = isSave || SAVE_DIRECTORY.test(entry.name);
        if (isSaveChild) { if (!isSave) visitedRoots.push('/data' + file); walk(file, depth + 1, isSaveChild); }
      } else if (entry.type === 1) inspectFile(file, isSave);
    }
  };
  for (const root of ROOTS) walk(root, 0, false);
  return { worlds, candidates, visitedRoots, budgetExhausted: budget <= 0 };
}

function storageChecks(ext) {
  const locations = [
    ['/data/' + PACKAGE + '/cache', '内部缓存'],
    ['/data/' + PACKAGE + '/databases', '内部数据库'],
    ['/data/' + PACKAGE + '/app_databases', '应用数据库'],
    ['/media/0/Android/data/' + PACKAGE + '/cache', '外部缓存'],
    [ROOTS[1] + '/UGCApp', 'UGC 保存目录候选'],
    [ROOTS[1] + '/logs', '游戏日志目录'],
  ];
  const checks = locations.map(([dir, label]) => ({ path: '/data' + dir, label, entries: listNames(ext, dir).length, contentRead: false }));
  let gpmDataPresent = false;
  try { gpmDataPresent = ext.resolve(ROOTS[0] + '/hawk_data').size > 0; } catch { /* Optional SDK store. */ }
  let resourceManifest = {};
  try {
    const inode = ext.resolve(ROOTS[1] + '/filelist.json');
    if (inode.size < 1024 * 1024) resourceManifest = JSON.parse(ext.file(inode).toString('utf8'));
  } catch { /* Unknown versions remain unclassified. */ }
  let unclassifiedContainers = 0, resourceIndexContainers = 0;
  for (const entry of listNames(ext, ROOTS[1]).filter(entry => entry.type === 1 && /\.ifs\.res$/i.test(entry.name))) {
    try {
      const inode = ext.inode(entry.id), head = ext.file(inode, 0, Math.min(172, inode.size));
      if (isResourceIndex(head, entry.name, resourceManifest)) resourceIndexContainers++;
      else unclassifiedContainers++;
    } catch { unclassifiedContainers++; }
  }
  return { checks, gpmDataPresent, unclassifiedContainers, resourceIndexContainers };
}

function isResourceIndex(header, filename, manifest) {
  if (!Buffer.isBuffer(header) || header.length < 100 || header.subarray(96, 100).toString('ascii') !== 'nifs') return false;
  return Array.isArray(manifest?.filelist) && manifest.filelist.some(item =>
    typeof item.filename === 'string' && filename === item.filename + '.res' &&
    Number.isSafeInteger(item.filesize) && item.filesize === header.readUInt32LE(24));
}

async function discoverDevices(options = {}) {
  const diagnostics = [], devices = [];
  let installs = [...(options.installPaths || []), ...(options.mumuPaths || [])];
  if (options.registry !== false) {
    try { installs.push(...await registryInstalls()); }
    catch { diagnostics.push(diagnostic('REGISTRY_UNAVAILABLE', '未能读取 MuMu 安装注册表，继续检查默认目录。')); }
  }
  if (options.includeDefaults !== false) installs.push(...defaultInstalls());
  const unique = [...new Map(installs.filter(x => typeof x === 'string' && x).map(x => [path.resolve(x).toLowerCase(), path.resolve(x)])).values()];
  for (const installPath of unique) {
    const vmsPath = path.join(installPath, 'vms');
    let instances;
    try { instances = fs.readdirSync(vmsPath, { withFileTypes: true }).filter(x => x.isDirectory()); } catch { continue; }
    const cliInfo = options.probeCli === false ? {} : await readCliInfo(installPath);
    for (const instance of instances) {
      const instancePath = path.join(vmsPath, instance.name), diskPath = path.join(instancePath, 'data.vdi');
      if (!fs.existsSync(diskPath)) continue;
      const vmConfig = safeJson(path.join(instancePath, 'configs', 'vm_config.json'));
      const hostPort = Number(vmConfig?.vm?.nat?.port_forward?.adb?.host_port);
      const device = { id: identifier(diskPath), name: instance.name, kind: 'mumu', installPath, instancePath, diskPath, adbPort: Number.isInteger(hostPort) && hostPort > 0 && hostPort < 65536 ? hostPort : null, packageName: PACKAGE, gameVersion: null, installed: false, worlds: [], diagnostics: [], sourceStatus: 'unknown' };
      const index = instance.name.match(/-(\d+)$/)?.[1];
      const info = index == null ? null : cliInfo[index];
      device.instanceIndex = index ?? null;
      device.running = info && typeof info.is_process_started === 'boolean' ? info.is_process_started : null;
      device.androidStarted = info && typeof info.is_android_started === 'boolean' ? info.is_android_started : null;
      if (info?.name) device.name = String(info.name).slice(0, 100);
      if (Number.isInteger(Number(info?.adb_port)) && Number(info.adb_port) > 0 && Number(info.adb_port) < 65536) device.adbPort = Number(info.adb_port);
      device.adbReachable = options.probeAdb === false ? null : await portReachable(device.adbPort);
      let opened;
      try {
        const before = fs.statSync(diskPath);
        opened = openDisk(diskPath);
        const { ext } = opened;
        device.installed = !!findApk(ext);
        Object.assign(device, readGameVersion(ext));
        if (!device.installed) {
          device.sourceStatus = 'game-not-found';
          device.diagnostics.push(diagnostic('GAME_NOT_INSTALLED', '该实例未找到饥困荒野安装包。'));
        } else {
          const scan = scanWorlds(ext, device);
          device.worlds = scan.worlds;
          device.checkedPaths = ROOTS.map(root => '/data' + root);
          device.saveDirectories = scan.visitedRoots;
          device.sourceStatus = scan.worlds.length ? 'local-saves-found' : 'local-save-unconfirmed';
          const storage = storageChecks(ext);
          device.storageChecks = storage.checks;
          if (!scan.worlds.length) device.diagnostics.push(diagnostic('LOCAL_SAVE_NOT_FOUND', '已识别游戏并只读检查本地游戏文件，未找到可验证并解码的当前世界存档。游戏内世界列表可能依赖服务器或尚未识别的缓存；内置地图模板不作为存档。'));
          if (!scan.worlds.length && storage.gpmDataPresent) device.diagnostics.push(diagnostic('SDK_DATA_EXCLUDED', '已定位 hawk_data 的 GCloud GPM 性能监测 SDK 引用，该文件没有作为世界存档使用。'));
          if (storage.resourceIndexContainers) device.diagnostics.push(diagnostic('RESOURCE_INDEX_EXCLUDED', '已通过资源清单、包大小和 nifs 标记确认本地 .ifs.res 属于更新资源索引。', { count: storage.resourceIndexContainers }));
          if (!scan.worlds.length && storage.unclassifiedContainers) device.diagnostics.push(diagnostic('UNCLASSIFIED_ROOT_ARTIFACT', '本地存在尚未识别的 .ifs.res 容器，未将其认定为地图或存档；当前结果不能证明世界数据只保存在服务器。', { count: storage.unclassifiedContainers }));
          if (scan.candidates.length) device.diagnostics.push(diagnostic('UNRECOGNIZED_SAVE_CANDIDATES', '发现保存目录候选，但格式或世界身份尚未验证。', { candidates: scan.candidates }));
          if (scan.budgetExhausted) device.diagnostics.push(diagnostic('SCAN_LIMIT_REACHED', '候选保存目录扫描达到数量上限。'));
        }
        const after = fs.statSync(diskPath);
        device.diskSnapshot = { bytes: after.size, modifiedAt: after.mtime.toISOString(), consistentDuringRead: before.size === after.size && before.mtimeMs === after.mtimeMs };
        if (!device.diskSnapshot.consistentDuringRead) device.diagnostics.push(diagnostic('DISK_CHANGED_DURING_READ', '模拟器数据盘在读取期间发生变化；结果不是一致性快照。'));
        else device.diagnostics.push(diagnostic('READ_ONLY_DISK', '使用只读文件句柄检查数据盘，未挂载或修改游戏、Root 和 MuMu 设置。'));
      } catch (error) {
        device.sourceStatus = 'read-error';
        device.diagnostics.push(diagnostic(error.code || 'DISK_READ_FAILED', '无法完整读取该实例的数据盘。'));
      } finally { if (opened) fs.closeSync(opened.disk.fd); }
      devices.push(device);
    }
  }
  if (!devices.length) diagnostics.push(diagnostic('MUMU_NOT_FOUND', '未自动识别到具有 data.vdi 的 MuMu 实例。'));
  return { devices, diagnostics };
}

async function readWorld(deviceId, worldId) {
  const source = sources.get(deviceId + ':' + worldId);
  if (!source) throw Object.assign(Error('该世界尚未识别为可读取的真实本地存档。'), { code: 'WORLD_NOT_FOUND' });
  const opened = openDisk(source.diskPath);
  try {
    const ino = opened.ext.resolve(source.file);
    if (ino.size > 32 * 1024 * 1024) throw Object.assign(Error('存档超过读取上限。'), { code: 'SAVE_TOO_LARGE' });
    const document = JSON.parse(opened.ext.file(ino).toString('utf8').replace(/^\uFEFF/, ''));
    const decoded = normalizeLocalSave(document, { kind: 'local-save', deviceId, path: '/data' + source.file, bytes: ino.size });
    if (!decoded) throw Object.assign(Error('存档内容变化后不再满足已验证格式。'), { code: 'UNSUPPORTED_SAVE_FORMAT' });
    return { ...decoded, id: worldId };
  } finally { fs.closeSync(opened.disk.fd); }
}

module.exports = { discoverDevices, readWorld, normalizeLocalSave, isResourceIndex };
