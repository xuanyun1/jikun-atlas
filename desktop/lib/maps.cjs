'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readZipEntry } = require('./zip.cjs');
const { readMapBundle } = require('./map-bundle.cjs');
const { parseSerialized } = require('../tools/unity-serialized.cjs');
const { decodeMap, parseTerrain, parseInit, countMapEntities } = require('./map-codec.cjs');

const root = path.resolve(__dirname, '..');
let configuration = {};
let catalogue = null;
let lastError = null;
const decoded = new Map();

function configure(options = {}) {
  const next = { apkPath: options.apkPath || null, bundlePath: options.bundlePath || null, source: options.source || null };
  if (JSON.stringify(next) !== JSON.stringify(configuration)) {
    configuration = next; catalogue = null; lastError = null; decoded.clear();
  }
  return { ...configuration };
}
function sourceFile() {
  if (configuration.bundlePath) return { file: path.resolve(configuration.bundlePath), type: 'bundle' };
  if (configuration.apkPath) return { file: path.resolve(configuration.apkPath), type: 'apk' };
  const candidates = [
    { file: path.join(root, 'resources', 'map-1000.ab'), type: 'bundle' },
  ];
  const result = candidates.find(candidate => fs.existsSync(candidate.file));
  if (!result) throw Error('未找到地图资源；请配置游戏 APK 或 map/1000.ab 路径。');
  return result;
}
function sourceStamp(source) {
  const stat = fs.statSync(source.file);
  if (!stat.isFile()) throw Error('地图资源路径不是文件');
  return `${source.file}:${stat.size}:${stat.mtimeMs}`;
}
function mapLabel(name) {
  const labels = { personalworld_spring_map: '个人世界 · 春季', personworld_winter_map: '个人世界 · 冬季', DST01_map: 'DST01', sandbox_forest1_map: '沙盒 · 森林', sandbox_cave1_map: '沙盒 · 洞穴' };
  return labels[name] || name.replace(/_map$/, '');
}
function loadCatalogue() {
  try {
    const source = sourceFile(), stamp = sourceStamp(source);
    if (catalogue?.stamp === stamp) return catalogue;
    decoded.clear();
    const bytes = source.type === 'apk' ? readZipEntry(source.file, 'assets/map/1000.ab') : fs.readFileSync(source.file);
    const bundle = readMapBundle(bytes), assets = new Map();
    let textAssetCount = 0;
    for (const node of bundle.nodes) {
      if (!(node.flags & 4)) continue;
      const serialized = parseSerialized(bundle.data.subarray(node.offset, node.offset + node.size));
      for (const object of serialized.objects) if (object.classId === 49) { assets.set(object.name, object.script); textAssetCount++; }
    }
    const records = new Map(), errors = [];
    for (const [name, script] of assets) {
      if (script.length < 4 || script.subarray(0, 4).toString() !== 'VRSN') continue;
      try {
        const terrain = parseTerrain(script);
        const base = name.replace(/_map$/, '');
        const initName = [`initmap${base}`, `initmap${name}`].find(candidate => assets.has(candidate));
        let init = {}, initError = null;
        if (initName) { try { init = parseInit(assets.get(initName)); } catch (error) { initError = error.message; } }
        const count = countMapEntities(init);
        const summary = {
          id: name, name, label: mapLabel(name), width: terrain.width, height: terrain.height,
          kind: 'template', entityCount: count, routeCount: terrain.routes.length,
          tileTypeCount: terrain.codes.size, hasInitialEntities: Boolean(initName),
          group: /personal|person\d|personworld/.test(name) ? '个人世界候选' : /sandbox/.test(name) ? '沙盒候选' : /shadowbook/.test(name) ? '暗影秘典候选' : /rl_|roguelike/i.test(name) ? '关卡候选' : '内置地图',
          source: { type: 'apk-template', ...configuration.source, file: source.file, entry: configuration.source?.entry || (source.type === 'apk' ? 'assets/map/1000.ab' : null), asset: name, initAsset: initName || null, unityRevision: bundle.revision },
          formatConfidence: 'validated-structure', initError,
        };
        records.set(name, { summary, script, init });
      } catch (error) { errors.push({ name, message: error.message }); }
    }
    catalogue = { source, stamp, records, errors, revision: bundle.revision, textAssetCount };
    lastError = null;
    return catalogue;
  } catch (error) { lastError = error.message; throw error; }
}
function listMaps() {
  const data = loadCatalogue();
  return [...data.records.values()].map(record => ({ ...record.summary })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}
function getMap(id) {
  const data = loadCatalogue();
  // Accept a base name for callers, while keeping exact TextAsset names as IDs.
  const key = data.records.has(id) ? id : data.records.has(`${id}_map`) ? `${id}_map` : id;
  const record = data.records.get(key);
  if (!record) { const error = Error(`未找到地图：${id}`); error.code = 'MAP_NOT_FOUND'; throw error; }
  if (!decoded.has(key)) {
    const map = decodeMap(record.script, record.init, record.summary);
    map.group = record.summary.group;
    map.hasInitialEntities = record.summary.hasInitialEntities;
    decoded.set(key, map);
    // Keep a few full maps cached without retaining every tile array indefinitely.
    if (decoded.size > 8) decoded.delete(decoded.keys().next().value);
  }
  return decoded.get(key);
}
function getStatus({ load = false } = {}) {
  if (load) { try { loadCatalogue(); } catch { /* Report a useful status instead of throwing. */ } }
  return {
    configured: { ...configuration }, loaded: Boolean(catalogue), mapCount: catalogue?.records.size || 0,
    textAssetCount: catalogue?.textAssetCount || 0, source: catalogue ? { ...catalogue.source, ...configuration.source } : null,
    unityRevision: catalogue?.revision || null, rejectedMaps: catalogue?.errors || [], error: lastError,
    scope: '客户端内置静态模板；尚未自动关联当前在线世界。',
  };
}
module.exports = { configure, listMaps, getMap, getStatus, decodeMap, parseTerrain };
