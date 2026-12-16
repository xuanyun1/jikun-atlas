'use strict';

const ENTITY_LABELS = {
  riddle_rewardchest: '谜题宝箱', newstone: '矿石', virtualpoint: '虚拟点位',
  fence_1: '围栏', airwall_2: '空气墙', trait_wall_stone: '石墙',
  wormhole: '虫洞', resurrectionstone: '复活石', spawnpoint: '出生点',
};
const TILE_COLORS = [
  '#51775e', '#808d54', '#c3b67e', '#796b53', '#7c8894', '#b5977b', '#527e7c',
  '#728ca2', '#a39167', '#8a716f', '#66866f', '#bbb095', '#6e647d', '#9b9977',
  '#55778c', '#af8d52', '#7d9c95', '#9c7b8c', '#babcb6', '#8d785a',
];
function tilePalette(codes) {
  const result = {};
  for (const code of [...codes].sort((a, b) => a - b)) {
    let color = TILE_COLORS[((code * 7) ^ (code >>> 3)) % TILE_COLORS.length];
    if (code === 0) color = '#171f24';
    result[code] = { color, label: `地形 ${code}`, semanticConfidence: 'unknown' };
  }
  return result;
}
function parseInit(input) {
  if (Buffer.isBuffer(input)) input = input.toString('utf8');
  if (typeof input === 'string') return JSON.parse(input.replace(/^\uFEFF/, ''));
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return input;
}
function entityKey(prefab, entry) {
  if (!entry || typeof entry !== 'object' || entry.x === undefined || entry.z === undefined || entry.x === null || entry.z === null) return null;
  const x = Number(entry.x), z = Number(entry.z);
  return Number.isFinite(x) && Number.isFinite(z) ? `${prefab}:${x.toFixed(4)}:${z.toFixed(4)}` : null;
}
function countMapEntities(input) {
  const init = parseInit(input), keys = new Set();
  for (const [prefab, entries] of Object.entries(init.ents || {})) {
    for (const entry of Array.isArray(entries) ? entries : [entries]) { const key = entityKey(prefab, entry); if (key) keys.add(key); }
  }
  if (Array.isArray(init.map?.riddle)) for (const entry of init.map.riddle) { const key = entityKey(String(entry.prefab || 'riddle'), entry); if (key) keys.add(key); }
  return keys.size;
}
function parseTerrain(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 8 || bytes.subarray(0, 4).toString() !== 'VRSN') throw Error('地图不是 VRSN 格式');
  const width = bytes.readUInt16LE(4), height = bytes.readUInt16LE(6), count = width * height;
  if (!width || !height || count > 4_000_000 || 8 + count * 2 > bytes.length) throw Error('VRSN 地图尺寸或地形数据不完整');
  const tiles = new Array(count), codes = new Set();
  for (let index = 0; index < count; index++) { const code = bytes.readUInt16LE(8 + index * 2); tiles[index] = code; codes.add(code); }
  let cursor = 8 + count * 2;
  const u32 = () => { if (cursor + 4 > bytes.length) throw Error('VRSN 道路数据不完整'); const value = bytes.readUInt32LE(cursor); cursor += 4; return value; };
  const routes = [];
  let variant = 'terrain-only', roadPointCount = 0;
  if (cursor < bytes.length) {
    roadPointCount = u32();
    if (roadPointCount > 2_000_000 || cursor + roadPointCount * 8 > bytes.length) throw Error('VRSN 道路点数无效');
    const points = [];
    for (let index = 0; index < roadPointCount; index++) {
      const tileX = bytes.readFloatLE(cursor), tileY = bytes.readFloatLE(cursor + 4); cursor += 8;
      if (!Number.isFinite(tileX) || !Number.isFinite(tileY)) throw Error('VRSN 道路坐标无效');
      points.push({ tileX, tileY });
    }
    const segmentCount = u32();
    if (segmentCount > roadPointCount + 1 || cursor + segmentCount * 4 > bytes.length) throw Error('VRSN 道路段数无效');
    const lengths = [];
    for (let index = 0; index < segmentCount; index++) lengths.push(u32());
    if (lengths.reduce((sum, value) => sum + value, 0) !== roadPointCount) throw Error('VRSN 道路分段长度不匹配');
    let flags = [];
    variant = 'terrain-and-roads';
    if (cursor < bytes.length) {
      const flagCount = u32();
      if (flagCount !== segmentCount || cursor + flagCount > bytes.length) throw Error('VRSN 道路标志数量不匹配');
      flags = [...bytes.subarray(cursor, cursor + flagCount)]; cursor += flagCount;
      if (flags.some(flag => flag > 1)) throw Error('VRSN 道路标志不是布尔值');
      variant = 'terrain-roads-and-flags';
    }
    let start = 0;
    for (let index = 0; index < segmentCount; index++) {
      routes.push({ id: `road-${index}`, points: points.slice(start, start + lengths[index]), flag: flags[index] ?? null });
      start += lengths[index];
    }
  }
  if (cursor !== bytes.length) throw Error(`VRSN 存在未识别尾部数据：${bytes.length - cursor} 字节`);
  return { width, height, tiles, codes, routes, variant, roadPointCount, bytesConsumed: cursor };
}
function decodeMap(bytes, initJson = {}, metadata = {}) {
  const terrain = parseTerrain(bytes), init = parseInit(initJson);
  const { width, height } = terrain;
  const tileSize = Number(metadata.tileSize) > 0 ? Number(metadata.tileSize) : 4;
  const coordinateSystem = {
    tileSize, originX: -(width * tileSize) / 2, originZ: -(height * tileSize) / 2,
    rowOrder: 'y*width+x', northDirection: 'positive-z', confidence: 'inferred',
    note: '地形与道路格坐标来自文件；实体按中心原点、每格4单位换算，尚待游戏内地标校准。',
  };
  const toGrid = (x, z) => ({ tileX: (x - coordinateSystem.originX) / tileSize, tileY: (z - coordinateSystem.originZ) / tileSize });
  const entities = [], seen = new Set();
  function addEntity(prefab, entry, source) {
    const key = entityKey(prefab, entry);
    if (!key || seen.has(key)) return; seen.add(key);
    const x = Number(entry.x), z = Number(entry.z);
    const type = String(entry.type || prefab);
    entities.push({
      id: `${metadata.id || metadata.name || 'map'}:entity-${entities.length}`,
      prefab, type, label: ENTITY_LABELS[prefab] || prefab, x, z, y: Number(entry.y) || 0,
      ...toGrid(x, z), source, category: /NPC/i.test(type) ? 'npc' : /chest|portal|wormhole|spawn|virtualpoint/.test(prefab) ? 'point' : /wall|fence|building/.test(prefab) ? 'structure' : 'resource',
      data: entry.data && typeof entry.data === 'object' ? entry.data : {},
    });
  }
  const groups = init.ents && typeof init.ents === 'object' ? init.ents : {};
  for (const [prefab, entries] of Object.entries(groups)) {
    for (const entry of Array.isArray(entries) ? entries : [entries]) addEntity(prefab, entry, 'initial-entities');
  }
  if (Array.isArray(init.map?.riddle)) for (const entry of init.map.riddle) addEntity(String(entry.prefab || 'riddle'), entry, 'riddle');
  const routes = terrain.routes.map(route => ({ ...route, points: route.points.map(point => ({ ...point, x: coordinateSystem.originX + point.tileX * tileSize, z: coordinateSystem.originZ + point.tileY * tileSize })) }));
  return {
    id: metadata.id || metadata.name || 'map', name: metadata.name || metadata.id || 'map',
    label: metadata.label || metadata.name || metadata.id || '地图', kind: metadata.kind || 'template',
    source: metadata.source || null, width, height, tiles: terrain.tiles, palette: tilePalette(terrain.codes),
    entities, entityCount: entities.length, routes, coordinateSystem,
    topology: init.map?.topology || null, rooms: init.map?.rooms || null, rawRoutes: init.map?.routes || null,
    seed: init.seed ?? null,
    formatConfidence: {
      terrain: 'validated-structure', roads: 'validated-structure', entityPositions: 'initial-static-data',
      entityAlignment: 'inferred', tileMeaning: 'unknown', gridOrientation: 'inferred',
      rowOrder: 'supported-by-road-grid-alignment',
      bytesConsumed: terrain.bytesConsumed, totalBytes: bytes.length, variant: terrain.variant,
      note: '已验证二进制完整长度和道路分段；地形名称、实体叠加原点与游戏方位尚待校准。',
    },
    limitations: [
      ...(metadata.kind === 'save' ? [] : ['这是客户端内置静态模板，尚未确认与当前在线世界对应。']),
      '实体来自初始化资源；当前采集状态、动态生成物和服务端变化不在此数据中。',
      '地形颜色用于区分编号，尚未对应游戏内地皮语义。',
    ],
  };
}
module.exports = { decodeMap, parseTerrain, parseInit, tilePalette, countMapEntities };
