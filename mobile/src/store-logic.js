'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MapStoreLogic = api;
})(globalThis, function () {
  const ID = /^[a-f0-9]{24}$/;
  const MAX_MAPS = 32;
  const MAX_CELLS = 4000000;
  const LAYER_LABELS = { surface: '主世界', underground: '地下', home: '家园', unknown: '未识别图层' };
  const LAYER_ORDER = { surface: 0, home: 0, unknown: 1, underground: 2 };

  function cleanName(value, max = 64) {
    return String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);
  }

  function layerKind(map) {
    if (map?.layer && LAYER_LABELS[map.layer]) return map.layer;
    const source = map?.source || {};
    if (source.levelType === 3) return 'home';
    if (typeof source.inDSTCave === 'boolean') return source.inDSTCave ? 'underground' : 'surface';
    return 'unknown';
  }

  function layerLabel(kind) {
    return LAYER_LABELS[kind] || LAYER_LABELS.unknown;
  }

  function validateMap(map) {
    if (!map || typeof map !== 'object') throw Error('不是有效的地图数据');
    if (map.kind !== 'snapshot') throw Error('不是荒野图志的地图快照');
    if (!ID.test(map.id || '')) throw Error('地图标识无效');
    const width = map.width, height = map.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > MAX_CELLS) throw Error('地图尺寸超出支持范围');
    if (!Array.isArray(map.tiles) || map.tiles.length !== width * height) throw Error('地图地形数据不完整');
    if (!map.source || typeof map.source !== 'object') throw Error('地图缺少来源信息');
    if (map.entities != null && !Array.isArray(map.entities)) throw Error('地图物件列表无效');
    if ((map.entities?.length || 0) > 200000) throw Error('地图物件数量超出支持范围');
    return map;
  }

  function metaForMap(map, archiveId) {
    return {
      id: map.id,
      archiveId,
      layer: layerKind(map),
      width: map.width,
      height: map.height,
      capturedAt: map.capturedAt || map.source?.capturedAt || '',
      entityCount: Array.isArray(map.entities) ? map.entities.length : 0,
      deviceId: map.source?.deviceId || '',
      deviceName: map.source?.deviceName || '',
      roomId: map.source?.roomId ?? null,
      levelType: map.source?.levelType ?? null,
      difficulty: map.source?.difficulty ?? null,
      curPlayModel: map.source?.curPlayModel ?? null,
      inDSTCave: typeof map.source?.inDSTCave === 'boolean' ? map.source.inDSTCave : null,
      gameArchiveName: map.source?.gameArchiveName || null,
      archiveNameSource: map.source?.archiveNameSource || null,
      name: map.name || '',
    };
  }

  function fallbackDigest(text) {
    const bytes = new TextEncoder().encode(String(text));
    const fnv = seed => {
      let hash = seed >>> 0;
      for (const byte of bytes) { hash ^= byte; hash = Math.imul(hash, 0x01000193) >>> 0; }
      return hash.toString(16).padStart(8, '0');
    };
    return fnv(0x811c9dc5) + fnv(0x9e3779b9) + fnv(0x85ebca6b);
  }

  async function digest24(text) {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 24);
    }
    return fallbackDigest(text);
  }

  async function archiveIdForMap(map, deviceId = map.source?.deviceId) {
    const existing = map.source?.archiveGroupId;
    if (ID.test(existing || '')) return existing;
    // Mirrors desktop/lib/archives.cjs: old snapshots are grouped by their room key.
    const roomKey = [deviceId || '', map.source?.roomId || map.id, map.source?.levelType ?? ''].join(':');
    return digest24('archive:' + roomKey);
  }

  function archiveRecordFrom(archiveSource, maps) {
    const record = { id: null, nameOverride: null, gameName: null, gameNameSource: null };
    if (ID.test(archiveSource?.id || '')) record.id = archiveSource.id;
    if (archiveSource) {
      const sourceName = cleanName(archiveSource.name);
      if (archiveSource.nameSource === 'user' && sourceName) record.nameOverride = sourceName;
      const gameName = cleanName(archiveSource.gameName);
      if (gameName) { record.gameName = gameName; record.gameNameSource = archiveSource.gameNameSource || archiveSource.nameSource || null; }
      else if (sourceName && ['game', 'game-memory', 'game-ui-observed', 'game-save'].includes(archiveSource.nameSource)) {
        record.gameName = sourceName; record.gameNameSource = archiveSource.nameSource;
      }
    }
    if (!record.gameName) {
      for (const map of maps) {
        const name = cleanName(map.source?.gameArchiveName);
        if (name) { record.gameName = name; record.gameNameSource = map.source?.archiveNameSource || null; break; }
      }
    }
    return record;
  }

  async function parseImport(text) {
    let data;
    try { data = JSON.parse(String(text)); } catch { throw Error('文件不是有效的 JSON'); }
    let maps, archiveSource = null;
    if (data && data.format === 'fullmapvision-archive') {
      if (data.version !== 1) throw Error('不支持的存档导出版本');
      if (!Array.isArray(data.maps) || !data.maps.length) throw Error('存档包中没有地图');
      if (data.maps.length > MAX_MAPS) throw Error('存档包中的地图数量过多');
      maps = data.maps.map(validateMap);
      archiveSource = data.archive && typeof data.archive === 'object' ? data.archive : null;
    } else if (data && data.kind === 'snapshot') {
      maps = [validateMap(data)];
    } else if (Array.isArray(data)) {
      throw Error('不支持一次导入多个快照，请使用桌面存档 JSON 包或单个快照文件');
    } else {
      throw Error('不是荒野图志导出的存档文件');
    }
    const record = archiveRecordFrom(archiveSource, maps);
    if (!record.id) {
      record.id = await archiveIdForMap(maps[0]);
      if (!ID.test(record.id)) record.id = await digest24('import:' + maps.map(map => map.id).join(','));
    }
    return { archive: record, maps };
  }

  function buildArchives(metas, records) {
    const recordMap = new Map();
    for (const record of records || []) if (record && ID.test(record.id || '')) recordMap.set(record.id, record);
    const groups = new Map();
    for (const meta of metas || []) {
      if (!meta || !ID.test(meta.archiveId || '')) continue;
      if (!groups.has(meta.archiveId)) groups.set(meta.archiveId, { id: meta.archiveId, layers: [] });
      groups.get(meta.archiveId).layers.push(meta);
    }
    const result = [];
    for (const group of groups.values()) {
      const record = recordMap.get(group.id) || {};
      const ordered = [...group.layers].sort((a, b) => (LAYER_ORDER[a.layer] ?? 3) - (LAYER_ORDER[b.layer] ?? 3) || String(b.capturedAt).localeCompare(String(a.capturedAt)));
      const latest = [...group.layers].sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))[0] || {};
      const gameNamed = [...group.layers].filter(layer => layer.gameArchiveName).sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))[0];
      const gameName = gameNamed?.gameArchiveName || record.gameName || null;
      const home = ordered.length > 0 && ordered.every(layer => layer.layer === 'home');
      const name = record.nameOverride || gameName || (home ? '家园' : '名称待识别的存档');
      const nameSource = record.nameOverride ? 'user' : gameName ? (gameNamed?.archiveNameSource || record.gameNameSource || 'game') : home ? 'game-home' : 'unknown';
      result.push({
        id: group.id, name, gameName, nameSource,
        deviceId: latest.deviceId || '', deviceName: latest.deviceName || '',
        capturedAt: latest.capturedAt || '', layers: ordered,
        hasSurface: ordered.some(layer => layer.layer === 'surface' || layer.layer === 'home'),
        hasUnderground: ordered.some(layer => layer.layer === 'underground'),
        entityCount: ordered.reduce((sum, layer) => sum + (layer.entityCount || 0), 0),
      });
    }
    return result.sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)));
  }

  function exportBundle(archive, maps) {
    return {
      format: 'fullmapvision-archive', version: 1,
      exportedAt: new Date().toISOString(),
      archive: {
        id: archive.id, name: archive.name, gameName: archive.gameName || null, nameSource: archive.nameSource,
        deviceId: archive.deviceId, deviceName: archive.deviceName, capturedAt: archive.capturedAt,
        layers: archive.layers, hasSurface: archive.hasSurface, hasUnderground: archive.hasUnderground,
        entityCount: archive.entityCount,
      },
      maps,
    };
  }

  function safeFileName(value, fallback = '存档') {
    return String(value ?? '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/[. ]+$/g, '').slice(0, 80) || fallback;
  }

  return { ID, MAX_MAPS, MAX_CELLS, LAYER_LABELS, cleanName, layerKind, layerLabel, validateMap, metaForMap, digest24, archiveIdForMap, parseImport, buildArchives, exportBundle, safeFileName };
});
