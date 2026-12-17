'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const catalog = window.MapEntityCatalog || {};
  const groupsApi = window.MapEntityGroups;
  const storeLogic = window.MapStoreLogic;
  const nativeBridge = window.FullmapAndroid || null;
  const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const num = value => n(value).toLocaleString('zh-CN');
  const coord = value => (Math.round(n(value) * 10) / 10).toFixed(1).replace(/\.0$/, '');
  const DEFAULT_PREFAB = new Set(['sculpture_knighthead', 'sculpture_bishophead', 'sculpture_rooknose', 'sculpture_knight', 'sculpture_bishop', 'sculpture_rook', 'sculpture_knightbody', 'sculpture_bishopbody', 'sculpture_rookbody', 'multiplayer_portal', 'dragonfly_spawner', 'cave_entrance', 'cave_entrance_open', 'cave_entrance_open_cave', 'cave_entrance_ruins']);
  const PREF_KEY = 'fullmapvision.mobile.selection.v1';
  const LAST_KEY = 'fullmapvision.mobile.last';
  const MINI_KEY = 'fullmapvision.mobile.mini';

  const canvas = $('map-canvas'), mainContext = canvas.getContext('2d');
  const miniCanvas = $('mini-canvas'), miniContext = miniCanvas.getContext('2d');
  const stage = $('map-stage');
  const miniEl = $('mini');

  function readStored(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }
  function writeStored(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
  function sanitizePrefs(value) {
    const out = { mode: ['default', 'all', 'none'].includes(value?.mode) ? value.mode : 'default', types: {}, categories: {} };
    for (const [key, enabled] of Object.entries(value?.types || {}).slice(0, 4096)) if (typeof enabled === 'boolean' && key.length < 1024) out.types[key] = enabled;
    for (const [key, enabled] of Object.entries(value?.categories || {})) if (typeof enabled === 'boolean' && key.length < 100) out.categories[key] = enabled;
    return out;
  }

  const state = {
    archives: [], archive: null, archiveQuery: '', map: null, layerMeta: null,
    types: [], selected: new Set(), prefs: sanitizePrefs(readStored(PREF_KEY, null)),
    query: '', source: 'all', point: null, request: 0,
    typesLimit: 80, resultsLimit: 60, searchTimer: 0,
    art: null, terrain: null, images: new Map(), groundCache: new Map(), regions: [],
    layers: { textures: true, labels: true, regions: true, routes: true, grid: false },
    view: { x: 0, y: 0, scale: 1, fitScale: 1 }, width: 0, height: 0, dpr: 1, frame: 0,
    visibleCache: null, miniFrame: 0, exportBusy: false, captureBusy: false,
    capture: { available: false, status: null, reason: '' },
    mini: { open: false, x: 0, y: 0, width: 0, height: 0, cw: 0, ch: 0, dpr: 1, view: { x: 0, y: 0, scale: 1, fitScale: 1 } },
  };
  let groundCache = state.groundCache;
  let activeSheet = null, sheetTimer = 0, toastTimer = 0;
  let deferredInstallPrompt = null, persistRequested = false;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }
  function iconElement(url, className = '') {
    if (!url) return null;
    const img = document.createElement('img');
    img.src = url; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    if (className) img.className = className;
    return img;
  }
  function time(value, short = false) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '未记录时间';
    return date.toLocaleString('zh-CN', { timeZone: 'Asia/Hong_Kong', ...(short ? {} : { year: 'numeric' }), month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }
  function errorText(error) { return error?.message || String(error) || '操作未完成，请稍后再试。'; }
  function toast(text, ms = 2400) {
    const el = $('toast'); el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  function libraryNotice(text, kind = '') {
    const el = $('library-notice');
    if (!text) { el.hidden = true; return; }
    el.textContent = text; el.classList.toggle('error', kind === 'error'); el.hidden = false;
  }

  /* ---------- Entity catalog and map preparation ---------- */
  const keyFor = entity => String(entity.prefab || entity.iconName || entity.type || 'unknown');
  function labelFor(entity) {
    const value = catalog.labelFor?.(entity);
    if (value && /[\u3400-\u9fff]/.test(value)) return value;
    const old = entity?.label || entity?.name;
    return old && /[\u3400-\u9fff]/.test(old) && !/[a-zA-Z_]/.test(old) ? old : '未识别物件';
  }
  function descriptor(entity) {
    const key = typeof entity === 'string' ? entity : keyFor(entity);
    const result = { ...(catalog.get?.(key) || { prefab: key, label: typeof entity === 'string' ? '未识别物件' : labelFor(entity), category: 'other', defaultSelected: DEFAULT_PREFAB.has(key), iconName: key }) };
    if (typeof entity === 'object' && entity) {
      if (entity.isBoss || entity.nativeKind === 'boss') { result.category = 'boss'; result.defaultSelected = true; }
      else if (entity.isCreature || entity.nativeKind === 'creature') { if (!/boss/.test(result.category)) result.category = 'creature'; }
    }
    return result;
  }
  function categoryName(value) {
    const names = { marble: '可疑大理石', 'marble-base': '大理石基座', base: '大理石基座', boss: '首领', 'boss-spawn': '首领刷新点', creature: '生物', spawn: '生物刷新点', resource: '常见物资', teleport: '传送与洞穴', landmark: '特殊地标', other: '其他物件', unknown: '其他物件' };
    return names[value] || (/[\u3400-\u9fff]/.test(value || '') ? value : '其他物件');
  }
  const observation = entity => entity.observationType || (entity.source === 'loaded-scene-object' ? 'current-scan' : 'cached-layout');
  const isSpawn = entity => /boss-spawn|刷新点|生成点/.test(descriptor(entity).category || '') || /_spawner$/.test(keyFor(entity));
  const originLabel = entity => isSpawn(entity) ? '刷新点' : observation(entity) === 'current-scan' ? '本次实采' : '缓存位置';
  const originTime = entity => entity.observedAt || entity.cachedAt || state.map?.entityScope?.capturedAt || state.map?.capturedAt;
  function rank(entity) {
    if (entity._priority !== undefined) return entity._priority;
    const key = keyFor(entity), category = descriptor(entity).category || '';
    return /sculpture_(knighthead|bishophead|rooknose)/.test(key) ? 6 : /sculpture_(knight|bishop|rook)/.test(key) ? 5 : /boss|首领/.test(category) ? 4 : entity.specialKind ? 3 : observation(entity) === 'current-scan' ? 2 : 1;
  }
  function layerKind(map) {
    return storeLogic?.layerKind ? storeLogic.layerKind(map) : (map?.layer || 'unknown');
  }
  function layerLabel(kind) { return storeLogic?.layerLabel ? storeLogic.layerLabel(kind) : kind; }

  function localizeMap(map) {
    const observedAt = map.entityScope?.capturedAt || map.capturedAt;
    const palette = Object.fromEntries(Object.entries(map.palette || {}).map(([code, item]) => {
      if (!item || typeof item !== 'object') return [code, item];
      const label = catalog.groundLabel?.(item.name || item.label || Number(code));
      return [code, label && label !== '未识别地形' ? { ...item, label } : item];
    }));
    const entities = (Array.isArray(map.entities) ? map.entities : []).map(entity => {
      const entry = catalog.get?.(entity.prefab || entity.iconName || entity.type) || {};
      const current = entity.source === 'loaded-scene-object';
      const boss = entity.isBoss || entity.nativeKind === 'boss';
      const category = boss ? 'boss' : entity.isCreature && entry.category !== 'boss' ? 'creature' : (entry.category || entity.category || 'other');
      const next = { ...entity, category, defaultSelected: boss || !!entry.defaultSelected, observationType: current ? 'current-scan' : 'cached-layout' };
      next.label = labelFor(entity);
      next.name = next.label; next.typeLabel = next.label;
      if (current) next.observedAt = entity.observedAt || observedAt; else next.cachedAt = observedAt;
      return next;
    });
    return { ...map, entities, palette };
  }

  function getPosition(entity) {
    const map = state.map, system = map.coordinateSystem || {}, size = n(system.tileSize) || 4;
    const ox = Number.isFinite(system.originX) ? system.originX : -map.width * size / 2;
    const oz = Number.isFinite(system.originZ) ? system.originZ : -map.height * size / 2;
    const tileX = Number.isFinite(entity.tileX) ? entity.tileX : (n(entity.x) - ox) / size;
    const tileY = Number.isFinite(entity.tileY) ? entity.tileY : (n(entity.z) - oz) / size;
    return { tileX, tileY, x: Number.isFinite(entity.x) ? entity.x : ox + tileX * size, z: Number.isFinite(entity.z) ? entity.z : oz + tileY * size };
  }
  function prepareEntities() {
    const entities = state.map.entities;
    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i], description = descriptor(entity);
      entity.id = entity.id || 'marker-' + i;
      entity._descriptor = description;
      entity._label = labelFor(entity);
      if (entity._label === '未识别物件' && description.category === 'boss') entity._label = '未识别首领';
      else if (entity._label === '未识别物件' && description.category === 'creature') entity._label = '未识别生物';
      entity._position = getPosition(entity);
      entity._category = categoryName(description.category);
      entity._priority = rank(entity);
    }
    state.types = groupsApi.build(entities, { describe: entity => ({ ...entity._descriptor, label: entity._label }), source: observation });
    for (const type of state.types) {
      type.categoryId = type.category;
      type.categoryLabel = categoryName(type.category);
      type.category = type.categoryLabel;
      for (const entity of type.entities) {
        entity._key = type.key;
        entity._search = [entity._label, entity._category, ...type.prefabs].join(' ').toLocaleLowerCase();
      }
    }
    let unknown = 0;
    for (const type of state.types) if (type.label === '未识别物件') type.label = '未识别物件 ' + (++unknown);
    applyPrefs();
    state.visibleCache = null;
  }
  function applyPrefs() {
    state.selected = new Set(state.types.filter(type => groupsApi.enabled(type, state.prefs)).map(type => type.key));
  }
  function savePrefs() { writeStored(PREF_KEY, state.prefs); }
  function entityVisible(entity) {
    return state.selected.has(entity._key) && (!state.query || entity._search.includes(state.query)) && (state.source === 'all' || observation(entity) === state.source);
  }
  function visibleEntities() {
    if (!state.map) return [];
    const cache = state.visibleCache;
    if (!cache || cache.map !== state.map || cache.selected !== state.selected || cache.query !== state.query || cache.source !== state.source) {
      const entities = state.map.entities.filter(entityVisible).sort((a, b) => rank(b) - rank(a) || a._label.localeCompare(b._label, 'zh-CN'));
      state.visibleCache = { map: state.map, selected: state.selected, query: state.query, source: state.source, entities };
      mainRenderer.setEntities(entities); miniRenderer.setEntities(entities);
    }
    return state.visibleCache.entities;
  }

  /* ---------- Renderer and images ---------- */
  const mainRenderer = window.MapRenderer.create({ imageFor, iconUrl, onReady: scheduleRender });
  const miniRenderer = window.MapRenderer.create({ imageFor, iconUrl, onReady: scheduleMiniRender });
  function assetUrl(value) {
    return typeof value === 'string' && value.startsWith('/game-assets/') && !value.includes('..') ? value : null;
  }
  function iconUrl(key) {
    const icons = state.art?.icons;
    if (!icons) return null;
    if (icons[key]) return assetUrl(icons[key].url);
    const aliases = { antlion_spawner: 'antlion', dragonfly_spawner: 'roguelike_boss', crabking_spawner: 'crabking', moose_nesting_ground: 'moose_easy', moose_nesting_ground_sandbox: 'moose_easy', moose: 'moose_easy', moose1: 'moose_easy', moose2: 'moose_easy', beequeen: 'beequeen_easy', deerclops: 'deerclops_easy' };
    return assetUrl(icons[aliases[key]]?.url);
  }
  function imageFor(url) {
    if (!url) return null;
    if (!state.images.has(url)) {
      const img = new Image();
      img.decoding = 'async';
      state.images.set(url, img);
      img.onload = () => {
        const terrain = url.includes('/terrains/');
        mainRenderer.assetLoaded(terrain); miniRenderer.assetLoaded(terrain);
      };
      img.onerror = () => { state.images.set(url, null); scheduleRender(); scheduleMiniRender(); };
      img.src = url;
    }
    const img = state.images.get(url);
    return img?.complete && img.naturalWidth ? img : null;
  }
  async function loadArt() {
    const response = await fetch('/game-assets/manifest.json', { cache: 'no-store' });
    if (!response.ok) throw Error('原生素材清单读取失败');
    state.art = await response.json();
    if (state.map) {
      buildTerrain();
      renderDisplay();
      renderFilters();
      renderResults();
      scheduleRender();
      scheduleMiniRender();
    }
    const status = $('art-status');
    status.textContent = '已加载游戏原生地形纹理与物件图标';
  }
  function ground(code) {
    const key = String(code);
    if (groundCache.has(key)) return groundCache.get(key);
    const palette = state.map?.palette?.[code] || {};
    const native = state.art?.terrains?.[palette.name];
    const label = catalog.groundLabel?.(palette.name || code);
    const value = {
      ...palette,
      label: label && label !== '未识别地形' ? label : (/[\u3400-\u9fff]/.test(palette.label || '') ? palette.label : '未识别地形'),
      color: palette.color || '#24383d',
      textureUrl: assetUrl(native?.url),
      tileSpan: native?.tileSpan,
    };
    groundCache.set(key, value);
    return value;
  }
  function findRegions() {
    const map = state.map, visited = new Uint8Array(map.tiles.length), out = [], queue = new Int32Array(map.tiles.length);
    for (let start = 0; start < map.tiles.length; start++) {
      if (visited[start]) continue;
      const code = map.tiles[start];
      let head = 0, tail = 1, sx = 0, sy = 0;
      queue[0] = start; visited[start] = 1;
      while (head < tail) {
        const at = queue[head++], x = at % map.width, y = Math.floor(at / map.width);
        sx += x; sy += y;
        for (const next of [at - map.width, at + map.width, at % map.width ? at - 1 : -1, at % map.width < map.width - 1 ? at + 1 : -1]) {
          if (next >= 0 && !visited[next] && map.tiles[next] === code) { visited[next] = 1; queue[tail++] = next; }
        }
      }
      const info = ground(code);
      if (tail >= 50 && !/IMPASSABLE|OCEAN|INVALID|ABYSS/.test(info.name || '')) out.push({ x: sx / tail, y: map.height - sy / tail, size: tail, label: info.label });
    }
    state.regions = out.sort((a, b) => b.size - a.size).slice(0, 80);
  }
  function buildTerrain() {
    groundCache = new Map(); state.groundCache = groundCache;
    const map = state.map;
    if (!map) return;
    const terrainCanvas = document.createElement('canvas');
    terrainCanvas.width = map.width; terrainCanvas.height = map.height;
    const terrainContext = terrainCanvas.getContext('2d');
    const pixels = terrainContext.createImageData(map.width, map.height);
    const colors = new Map();
    for (const code of new Set(map.tiles)) {
      const color = ground(code).color;
      const hex = /^#[0-9a-f]{6}$/i.test(color) ? color : '#24383d';
      colors.set(code, [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
    }
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
      const rgb = colors.get(map.tiles[y * map.width + x]);
      const at = ((map.height - 1 - y) * map.width + x) * 4;
      pixels.data[at] = rgb[0]; pixels.data[at + 1] = rgb[1]; pixels.data[at + 2] = rgb[2]; pixels.data[at + 3] = 255;
    }
    terrainContext.putImageData(pixels, 0, 0);
    state.terrain = terrainCanvas;
    findRegions();
    const scene = { map, terrain: terrainCanvas, regions: state.regions, grounds: groundCache };
    mainRenderer.setScene(scene); miniRenderer.setScene(scene);
    state.visibleCache = null; visibleEntities();
    for (const info of groundCache.values()) imageFor(info.textureUrl);
    scheduleRender(); scheduleMiniRender();
  }
  function fitView(map, width, height, margin) {
    const scale = Math.max(0.02, Math.min((width - margin * 2) / map.width, (height - margin * 2) / map.height));
    return { x: (width - map.width * scale) / 2, y: (height - map.height * scale) / 2, scale, fitScale: scale };
  }
  function capDpr() {
    const memory = navigator.deviceMemory;
    return Math.min(window.devicePixelRatio || 1, memory && memory < 4 ? 1.5 : 2);
  }
  function fitMap() {
    if (!state.map || !state.width || !state.height) return;
    Object.assign(state.view, fitView(state.map, state.width, state.height, 36));
    scheduleRender();
  }
  function fitMini() {
    if (!state.map || !state.mini.cw || !state.mini.ch) return;
    Object.assign(state.mini.view, fitView(state.map, state.mini.cw, state.mini.ch, 10));
    scheduleMiniRender();
  }
  function zoomAt(view, factor, x, y) {
    const fitScale = view.fitScale || 0.02;
    const next = Math.max(fitScale * 0.35, Math.min(40, view.scale * factor));
    const ratio = next / view.scale;
    view.x = x - (x - view.x) * ratio;
    view.y = y - (y - view.y) * ratio;
    view.scale = next;
  }
  function scheduleRender() {
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => { state.frame = 0; drawMain(); });
  }
  function scheduleMiniRender() {
    if (state.miniFrame) return;
    state.miniFrame = requestAnimationFrame(() => { state.miniFrame = 0; drawMini(); });
  }
  function drawPointMarker(context, view, width, height) {
    if (!state.point || !state.map) return;
    const map = state.map, system = map.coordinateSystem || {}, size = n(system.tileSize) || 4;
    const ox = Number.isFinite(system.originX) ? system.originX : -map.width * size / 2;
    const oz = Number.isFinite(system.originZ) ? system.originZ : -map.height * size / 2;
    const x = view.x + ((state.point.x - ox) / size) * view.scale;
    const y = view.y + (map.height - (state.point.z - oz) / size) * view.scale;
    if (x < -40 || y < -40 || x > width + 40 || y > height + 40) return;
    const radius = Math.min(28, Math.max(12, 12 + view.scale * 0.7));
    context.save();
    context.strokeStyle = '#fff0bd'; context.lineWidth = 2;
    context.beginPath(); context.arc(x, y, radius, 0, Math.PI * 2);
    context.moveTo(x - radius - 8, y); context.lineTo(x - radius + 2, y);
    context.moveTo(x + radius - 2, y); context.lineTo(x + radius + 8, y);
    context.moveTo(x, y - radius - 8); context.lineTo(x, y - radius + 2);
    context.moveTo(x, y + radius - 2); context.lineTo(x, y + radius + 8);
    context.stroke(); context.restore();
  }
  function drawMain() {
    if (!state.map || !state.terrain || !state.width || !state.height) return;
    mainContext.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    mainContext.clearRect(0, 0, state.width, state.height);
    visibleEntities();
    mainRenderer.render(mainContext, { ...state.view, width: state.width, height: state.height }, { layers: state.layers });
    drawPointMarker(mainContext, state.view, state.width, state.height);
  }
  function drawMini() {
    if (!state.mini.open || !state.map || !state.terrain || !state.mini.cw || !state.mini.ch) return;
    miniContext.setTransform(state.mini.dpr, 0, 0, state.mini.dpr, 0, 0);
    miniContext.clearRect(0, 0, state.mini.cw, state.mini.ch);
    visibleEntities();
    miniRenderer.render(miniContext, { ...state.mini.view, width: state.mini.cw, height: state.mini.ch }, { layers: state.layers });
    drawPointMarker(miniContext, state.mini.view, state.mini.cw, state.mini.ch);
  }

  /* ---------- IndexedDB ---------- */
  let dbPromise = null;
  function openDb() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(Error('此浏览器不支持本地存档存储')); return; }
      const request = indexedDB.open('fullmapvision-mobile', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('maps')) db.createObjectStore('maps', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) {
          const store = db.createObjectStore('meta', { keyPath: 'id' });
          store.createIndex('archiveId', 'archiveId');
        }
        if (!db.objectStoreNames.contains('archives')) db.createObjectStore('archives', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error('无法打开本地存档'));
      request.onblocked = () => reject(Error('本地存档被其他页面占用'));
    });
    return dbPromise;
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error('本地存储读写失败'));
    });
  }
  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || Error('本地存储读写失败'));
      tx.onabort = () => reject(tx.error || Error('本地存储被中止'));
    });
  }
  async function dbGet(storeName, key) {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readonly');
    return requestResult(tx.objectStore(storeName).get(key));
  }
  async function dbList() {
    const db = await openDb();
    const tx = db.transaction(['meta', 'archives'], 'readonly');
    const metas = requestResult(tx.objectStore('meta').getAll());
    const records = requestResult(tx.objectStore('archives').getAll());
    return { metas: await metas, records: await records };
  }
  async function dbGetMap(id) { return dbGet('maps', id); }
  async function dbSaveImport(parsed) {
    const db = await openDb();
    const incoming = parsed.archive, existing = await dbGet('archives', incoming.id);
    const record = {
      id: incoming.id,
      nameOverride: incoming.nameOverride || existing?.nameOverride || null,
      gameName: incoming.gameName || existing?.gameName || null,
      gameNameSource: incoming.gameNameSource || existing?.gameNameSource || null,
    };
    const tx = db.transaction(['maps', 'meta', 'archives'], 'readwrite');
    const maps = tx.objectStore('maps'), meta = tx.objectStore('meta'), archives = tx.objectStore('archives');
    for (const map of parsed.maps) {
      maps.put(map);
      meta.put(storeLogic.metaForMap(map, record.id));
    }
    archives.put(record);
    await transactionDone(tx);
    requestPersist();
  }
  async function dbRenameArchive(id, name) {
    const db = await openDb();
    const existing = await dbGet('archives', id);
    const tx = db.transaction('archives', 'readwrite');
    tx.objectStore('archives').put({ ...(existing || {}), id, nameOverride: name, updatedAt: new Date().toISOString() });
    await transactionDone(tx);
  }
  async function dbDeleteArchive(id) {
    const db = await openDb();
    const metas = await requestResult(db.transaction('meta', 'readonly').objectStore('meta').index('archiveId').getAll(id));
    const tx = db.transaction(['maps', 'meta', 'archives'], 'readwrite');
    for (const meta of metas) { tx.objectStore('maps').delete(meta.id); tx.objectStore('meta').delete(meta.id); }
    tx.objectStore('archives').delete(id);
    await transactionDone(tx);
  }
  function requestPersist() {
    if (persistRequested || !navigator.storage?.persist) return;
    persistRequested = true;
    navigator.storage.persist().catch(() => {});
  }
  async function updateStorageLine() {
    const el = $('storage-line');
    if (!navigator.storage?.estimate) { el.textContent = '数据保存在本机浏览器中。'; return; }
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      el.textContent = `本机存储：已用 ${formatBytes(usage)} / 可用约 ${formatBytes(quota)}`;
    } catch { el.textContent = '数据保存在本机浏览器中。'; }
  }

  /* ---------- Sheets and modal ---------- */
  function prepareSheet(id) {
    if (id === 'sheet-library') { renderArchives(); updateStorageLine(); }
    else if (id === 'sheet-filters') { renderFilters(); renderResults(); }
    else if (id === 'sheet-display') { renderDisplay(); }
    else if (id === 'sheet-point') { renderPointSheet(); }
  }
  function openSheet(id) {
    if (id !== 'sheet-library' && !state.map) return;
    if (activeSheet === id) { prepareSheet(id); return; }
    if (activeSheet) {
      const old = $(activeSheet);
      old.classList.remove('open'); old.hidden = true; clearTimeout(sheetTimer);
    }
    activeSheet = id;
    const el = $(id);
    prepareSheet(id);
    el.hidden = false; $('backdrop').hidden = false;
    requestAnimationFrame(() => { if (activeSheet === id) el.classList.add('open'); });
  }
  function closeSheet() {
    if (!activeSheet) return;
    const el = $(activeSheet);
    activeSheet = null;
    el.classList.remove('open'); $('backdrop').hidden = true;
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 280);
  }
  function showModal({ title, text = '', input = false, value = '', confirmLabel = '确定', validate = null }) {
    return new Promise(resolve => {
      const modal = $('modal'), form = $('modal-form'), field = $('modal-field'), inputEl = $('modal-input'), errorEl = $('modal-error');
      $('modal-title').textContent = title;
      $('modal-text').textContent = text; $('modal-text').hidden = !text;
      field.hidden = !input; inputEl.value = value; errorEl.hidden = true;
      $('modal-confirm').textContent = confirmLabel;
      let finished = false;
      const finish = result => {
        if (finished) return; finished = true;
        form.onsubmit = null; $('modal-cancel').onclick = null; modal.removeEventListener('close', onClose);
        if (modal.open) modal.close();
        resolve(result);
      };
      const onClose = () => finish(input ? null : false);
      form.onsubmit = event => {
        event.preventDefault();
        if (!input) { finish(true); return; }
        const name = inputEl.value.trim();
        const message = validate ? validate(name) : '';
        if (message) { errorEl.textContent = message; errorEl.hidden = false; return; }
        finish(name);
      };
      $('modal-cancel').onclick = () => finish(input ? null : false);
      modal.addEventListener('close', onClose);
      if (modal.open) modal.close();
      modal.showModal();
      if (input) setTimeout(() => inputEl.focus(), 60);
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try {
      const area = document.createElement('textarea');
      area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.append(area); area.select();
      const ok = document.execCommand('copy');
      area.remove(); return ok;
    } catch { return false; }
  }
  function downloadBlob(blob, filename) {
    if (nativeBridge && typeof nativeBridge.saveBase64 === 'function') {
      blob.arrayBuffer().then(buffer => {
        const bytes = new Uint8Array(buffer), chunk = 0x8000;
        let binary = '';
        for (let at = 0; at < bytes.length; at += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + chunk));
        const result = nativeBridge.saveBase64(filename, btoa(binary));
        if (result && String(result).startsWith('保存失败')) toast(String(result));
      }).catch(error => toast('保存失败：' + errorText(error)));
      return;
    }
    const url = URL.createObjectURL(blob), anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.rel = 'noopener'; anchor.style.display = 'none';
    document.body.append(anchor);
    try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }

  /* ---------- Archive library ---------- */
  function readLast() { return readStored(LAST_KEY, null); }
  function rememberLast() {
    if (!state.archive) return;
    writeStored(LAST_KEY, { archiveId: state.archive.id, layerId: state.layerMeta?.id || null });
  }
  function renderArchives() {
    const list = $('archive-list');
    list.replaceChildren();
    const query = state.archiveQuery.toLocaleLowerCase();
    const found = state.archives.filter(archive => `${archive.name} ${archive.deviceName || ''}`.toLocaleLowerCase().includes(query));
    if (!found.length) {
      const empty = node('div', 'list-empty');
    empty.append(node('strong', '', state.archives.length ? '没有匹配的存档' : '还没有本地存档'), node('span', '', state.archives.length ? '换个名称试试。' : '导入存档 JSON / PNG，或扫描本机游戏。'));
      list.append(empty);
      return;
    }
    for (const archive of found) {
      const card = node('article', 'archive-card');
      if (state.archive?.id === archive.id) card.classList.add('active');
      const top = node('div', 'archive-top');
      const info = node('div');
      info.append(node('h3', 'archive-name', archive.name), node('p', 'archive-meta', `${archive.deviceName || '本地离线存档'} · ${time(archive.capturedAt, true)} · ${num(archive.entityCount)} 个物件`));
      top.append(info); card.append(top);
      const layers = node('div', 'layer-row');
      for (const layer of archive.layers) {
        const button = node('button', 'layer-chip');
        button.type = 'button';
        if (state.layerMeta?.id === layer.id) button.classList.add('active');
        button.append(document.createTextNode(layerLabel(layer.layer)), node('small', '', `${num(layer.width)}×${num(layer.height)}`));
        button.addEventListener('click', () => openArchiveLayer(archive, layer));
        layers.append(button);
      }
      if (archive.hasSurface && !archive.hasUnderground) {
        const missing = node('button', 'layer-chip missing');
        missing.type = 'button'; missing.disabled = true;
        missing.append(document.createTextNode('地下'), node('small', '', '未采集'));
        layers.append(missing);
      }
      card.append(layers);
      const actions = node('div', 'archive-actions');
      const rename = node('button', '', '重命名'); rename.type = 'button';
      rename.addEventListener('click', () => renameArchive(archive));
      const exportJson = node('button', '', '导出 JSON'); exportJson.type = 'button';
      exportJson.addEventListener('click', () => exportArchiveJson(archive));
      const remove = node('button', 'danger', '删除本机副本'); remove.type = 'button';
      remove.addEventListener('click', () => deleteArchive(archive));
      actions.append(rename, exportJson, remove);
      card.append(actions);
      list.append(card);
    }
  }
  async function refreshArchives({ autoOpen = false } = {}) {
    let data;
    try { data = await dbList(); }
    catch (error) {
      libraryNotice('本地存档读取失败：' + errorText(error), 'error');
      state.archives = [];
      renderArchives();
      return;
    }
    state.archives = storeLogic.buildArchives(data.metas, data.records);
    if (state.archive) {
      const updated = state.archives.find(archive => archive.id === state.archive.id);
      if (updated) {
        state.archive = updated;
        if (state.layerMeta) {
          const updatedLayer = updated.layers.find(layer => layer.id === state.layerMeta.id);
          if (updatedLayer) state.layerMeta = updatedLayer;
        }
      } else { state.archive = null; clearMap(); }
    }
    renderArchives();
    renderLayerTabs();
    if (autoOpen && !state.map && state.archives.length) {
      const last = readLast();
      const archive = state.archives.find(item => item.id === last?.archiveId) || state.archives[0];
      const layer = archive.layers.find(item => item.id === last?.layerId) || archive.layers[0];
      if (layer) await openArchiveLayer(archive, layer);
    }
    updateStorageLine();
  }
  async function openArchiveLayer(archive, layer) {
    state.archive = archive; state.layerMeta = layer;
    rememberLast(); renderArchives(); renderLayerTabs(); closeSheet();
    await openLayer(layer);
  }
  async function openLayer(meta) {
    if (!meta) return;
    const request = ++state.request, previousLayer = state.layerMeta;
    state.layerMeta = meta;
    renderLayerTabs();
    $('map-loading').hidden = false; $('map-error').hidden = true; $('map-empty').hidden = true;
    try {
      const stored = await dbGetMap(meta.id);
      if (request !== state.request) return;
      if (!stored) throw Error('地图不在本机存储中，请重新导入或采集。');
      displayMap(localizeMap(stored), meta);
    } catch (error) {
      if (request !== state.request) return;
      state.layerMeta = previousLayer;
      renderLayerTabs();
      $('map-loading').hidden = true;
      $('map-error-text').textContent = errorText(error);
      $('map-error').hidden = false;
      if (!state.map) $('map-empty').hidden = false;
    }
  }
  function displayMap(map, meta) {
    state.map = map; state.layerMeta = meta; state.point = null; state.query = ''; state.source = 'all';
    state.typesLimit = 80; state.resultsLimit = 60;
    $('entity-search').value = '';
    prepareEntities();
    buildTerrain();
    renderLayerTabs(); renderSourceFilter(); renderFilters(); renderResults(); renderDisplay(); renderPointChip();
    $('map-empty').hidden = true; $('map-error').hidden = true; $('map-loading').hidden = true;
    $('map-head').hidden = false; $('map-bottom').hidden = false; $('mini-toggle').hidden = !!nativeBridge;
    $('system-pip').hidden = !nativeBridge;
    $('point-chip').hidden = true;
    nativeBridge?.setPipAuto?.(true);
    if (state.width < 2 || state.height < 2) resizeMain();
    fitMap();
    if (state.mini.open) { resizeMini(); fitMini(); }
    scheduleRender(); scheduleMiniRender();
    renderArchives(); rememberLast();
  }
  function clearMap() {
    state.request++; state.map = null; state.layerMeta = null; state.types = []; state.selected = new Set();
    state.point = null; state.terrain = null; state.visibleCache = null;
    closeMini();
    mainRenderer.cancel(); miniRenderer.cancel();
    mainContext.setTransform(1, 0, 0, 1, 0, 0); mainContext.clearRect(0, 0, canvas.width, canvas.height);
    miniContext.setTransform(1, 0, 0, 1, 0, 0); miniContext.clearRect(0, 0, miniCanvas.width, miniCanvas.height);
    $('map-head').hidden = true; $('map-bottom').hidden = true; $('mini-toggle').hidden = true;
    $('system-pip').hidden = true;
    $('map-loading').hidden = true; $('map-error').hidden = true; $('map-empty').hidden = false;
    $('point-chip').hidden = true; $('coord-readout').textContent = 'X —　Z —'; $('copy-coord').disabled = true;
    nativeBridge?.setPipAuto?.(false);
    renderArchives();
  }
  async function exportArchiveJson(archive) {
    try {
      const bundle = await archiveBundle(archive);
      downloadBlob(new Blob([JSON.stringify(bundle)], { type: 'application/json' }), `${storeLogic.safeFileName(archive.name, '存档')}.json`);
      toast('已导出存档 JSON');
    } catch (error) { toast(errorText(error)); }
  }
  async function archiveBundle(archive) {
    const maps = [];
    for (const layer of archive.layers) {
      const map = await dbGetMap(layer.id);
      if (!map) throw Error('缺少地图数据，无法导出。');
      maps.push(map);
    }
    return storeLogic.exportBundle(archive, maps);
  }
  async function renameArchive(archive) {
    const name = await showModal({
      title: '重命名存档', text: '只修改本机显示名称，不会改动游戏存档。',
      input: true, value: archive.name, confirmLabel: '保存名称',
      validate: value => !value ? '请输入名称' : value.length > 64 ? '名称最多 64 个字符' : '',
    });
    if (!name) return;
    try { await dbRenameArchive(archive.id, name); await refreshArchives(); toast('名称已保存'); }
    catch (error) { toast(errorText(error)); }
  }
  async function deleteArchive(archive) {
    const yes = await showModal({ title: '删除本机副本', text: `将删除「${archive.name}」在本机浏览器中的地图数据，不能撤销。桌面版与游戏存档不受影响。`, confirmLabel: '删除' });
    if (!yes) return;
    try {
      await dbDeleteArchive(archive.id);
      if (state.archive?.id === archive.id) { state.archive = null; clearMap(); }
      await refreshArchives();
      toast('已删除本机副本');
    } catch (error) { toast(errorText(error)); }
  }
  function renderLayerTabs() {
    const tabs = $('layer-tabs'), head = $('map-head');
    tabs.replaceChildren();
    if (!state.archive) { head.hidden = true; return; }
    head.hidden = false;
    const layerName = state.layerMeta ? layerLabel(layerKind(state.layerMeta)) : '';
    const title = state.archive.name + (layerName && layerName !== state.archive.name ? ' · ' + layerName : '');
    $('map-title').textContent = title;
    const layers = state.archive.layers || [];
    for (const layer of layers) {
      const active = state.layerMeta?.id === layer.id;
      const button = node('button', 'world-tab');
      button.type = 'button'; button.setAttribute('role', 'tab');
      button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active));
      button.append(document.createTextNode(layerLabel(layer.layer)), node('span', '', `${num(layer.width)}×${num(layer.height)}`));
      button.addEventListener('click', () => { if (state.layerMeta?.id !== layer.id) openLayer(layer); });
      tabs.append(button);
    }
    if (state.archive.hasSurface && !state.archive.hasUnderground) {
      const missing = node('button', 'world-tab');
      missing.type = 'button'; missing.disabled = true;
      missing.append(document.createTextNode('地下'), node('span', '', '未采集'));
      tabs.append(missing);
    }
    if (state.layerMeta) $('mini-title').textContent = title;
  }

  /* ---------- Filters and results ---------- */
  function renderSourceFilter() {
    const box = $('source-filter');
    box.replaceChildren();
    for (const [key, label] of [['all', '全部来源'], ['current-scan', '本次实采'], ['cached-layout', '缓存位置']]) {
      const button = node('button', '', label);
      button.type = 'button';
      button.classList.toggle('active', state.source === key);
      button.setAttribute('aria-pressed', String(state.source === key));
      button.addEventListener('click', () => {
        state.source = key; state.resultsLimit = 60;
        renderSourceFilter(); renderResults(); scheduleRender(); scheduleMiniRender();
      });
      box.append(button);
    }
  }
  function renderFilters() {
    const chips = $('category-chips'), list = $('entity-filters');
    chips.replaceChildren(); list.replaceChildren();
    if (!state.map) return;
    const categories = new Map();
    for (const type of state.types) {
      if (!categories.has(type.category)) categories.set(type.category, []);
      categories.get(type.category).push(type);
    }
    for (const [category, types] of categories) {
      const chosen = types.filter(type => state.selected.has(type.key)).length;
      const chip = node('button', 'chip', `${category} ${chosen}/${types.length}`);
      chip.type = 'button'; chip.classList.toggle('active', chosen === types.length);
      chip.setAttribute('aria-pressed', String(chosen === types.length));
      chip.addEventListener('click', () => {
        const enable = chosen !== types.length;
        for (const type of types) groupsApi.setEnabled(state.prefs, type, enable);
        updateFilters();
      });
      chips.append(chip);
    }
    const query = state.query;
    const matchesType = type => !query || type.searchText.includes(query);
    const filtered = query ? [...state.types.filter(type => state.selected.has(type.key) && !matchesType(type)), ...state.types.filter(matchesType)] : state.types;
    for (const type of filtered.slice(0, state.typesLimit)) {
      const row = node('label', 'filter-row');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox'; checkbox.checked = state.selected.has(type.key);
      checkbox.addEventListener('change', () => { groupsApi.setEnabled(state.prefs, type, checkbox.checked); updateFilters(); });
      row.append(checkbox);
      const image = iconElement(iconUrl(type.iconName));
      if (image) row.append(image);
      row.append(node('span', 'filter-name', type.label), node('span', 'filter-count', `${num(type.count)}${type.current ? ' · 实采 ' + num(type.current) : ''}`));
      list.append(row);
    }
    if (!filtered.length) list.append(node('p', 'section-empty', state.map ? '没有匹配的物件类型。' : '打开地图后可选择物件类型。'));
    $('more-types').hidden = filtered.length <= state.typesLimit;
  }
  function renderResults() {
    const list = $('entity-results');
    list.replaceChildren();
    const visible = visibleEntities();
    $('visible-count').textContent = num(visible.length);
    $('result-count').textContent = `${num(visible.length)} 个`;
    if (!visible.length) {
      list.append(node('p', 'section-empty', state.map ? '没有符合条件的物件，可勾选其他类型。' : '打开地图后在这里查看所选物件。'));
      $('more-results').hidden = true;
      return;
    }
    for (const entity of visible.slice(0, state.resultsLimit)) {
      const button = node('button', 'result-item');
      button.type = 'button';
      if (state.point?.entity?.id === entity.id) button.classList.add('active');
      const image = iconElement(iconUrl(entity._descriptor.iconName || entity.iconName || entity.prefab));
      if (image) button.append(image);
      const body = node('span', 'result-body');
      body.append(node('strong', '', entity._label), node('small', '', `X ${coord(entity._position.x)} · Z ${coord(entity._position.z)}`));
      button.append(body, node('span', 'origin', originLabel(entity)));
      button.addEventListener('click', () => { focusEntity(entity); closeSheet(); });
      list.append(button);
    }
    $('more-results').hidden = visible.length <= state.resultsLimit;
  }
  function updateFilters() {
    applyPrefs(); savePrefs();
    state.typesLimit = 80; state.resultsLimit = 60;
    if (state.point?.entity && !entityVisible(state.point.entity)) { state.point = null; renderPointChip(); }
    renderFilters(); renderResults(); renderDisplay();
    scheduleRender(); scheduleMiniRender();
  }
  function resetSelection(mode) {
    state.prefs = sanitizePrefs({ mode });
    updateFilters();
  }
  function focusEntity(entity) {
    state.point = { x: entity._position.x, z: entity._position.z, entity };
    const targetScale = Math.max(state.view.scale, Math.min(14, Math.max(4, state.view.fitScale * 4)));
    centerView(state.view, state.width, state.height, entity._position.tileX, entity._position.tileY, targetScale);
    if (state.mini.open) {
      const miniScale = Math.max(state.mini.view.scale, Math.min(14, Math.max(3, state.mini.view.fitScale * 3)));
      centerView(state.mini.view, state.mini.cw, state.mini.ch, entity._position.tileX, entity._position.tileY, miniScale);
      scheduleMiniRender();
    }
    renderPointChip(); renderResults(); scheduleRender();
  }
  function centerView(view, width, height, tileX, tileY, scale) {
    if (!state.map || !width || !height) return;
    view.scale = Math.max(view.fitScale * 0.35, Math.min(40, scale));
    view.x = width / 2 - tileX * view.scale;
    view.y = height / 2 - (state.map.height - tileY) * view.scale;
  }

  /* ---------- Point selection ---------- */
  function unproject(view, x, y) {
    const map = state.map, system = map.coordinateSystem || {}, size = n(system.tileSize) || 4;
    const tileX = (x - view.x) / view.scale, tileY = map.height - (y - view.y) / view.scale;
    const ox = Number.isFinite(system.originX) ? system.originX : -map.width * size / 2;
    const oz = Number.isFinite(system.originZ) ? system.originZ : -map.height * size / 2;
    return { tileX, tileY, x: ox + tileX * size, z: oz + tileY * size };
  }
  function choosePoint(position, entity = null) {
    state.point = { x: position.x, z: position.z, entity };
    renderPointChip(); renderResults(); scheduleRender(); scheduleMiniRender();
    if (activeSheet === 'sheet-point') renderPointSheet();
  }
  function renderPointChip() {
    const chip = $('point-chip');
    if (!state.point || !state.map) {
      chip.hidden = true; $('coord-readout').textContent = 'X —　Z —'; $('copy-coord').disabled = true;
      return;
    }
    const entity = state.point.entity;
    $('point-chip-label').textContent = entity ? entity._label : '地图坐标';
    $('point-chip-coords').textContent = `X ${coord(state.point.x)}　Z ${coord(state.point.z)}`;
    $('coord-readout').textContent = `X ${coord(state.point.x)}　Z ${coord(state.point.z)}`;
    $('copy-coord').disabled = false;
    chip.hidden = false;
  }
  function renderPointSheet() {
    if (!state.point) return;
    const entity = state.point.entity;
    $('point-kind').textContent = entity ? '物件' : '地图坐标';
    $('point-label').textContent = entity ? entity._label : '所选位置';
    $('point-source').textContent = entity ? `${originLabel(entity)} · ${time(originTime(entity))} · 地图朝向仍待游戏内对照` : '手指点击或双指缩放定位；地图朝向仍待游戏内对照';
    $('point-coords').textContent = `X ${coord(state.point.x)}　Z ${coord(state.point.z)}`;
  }
  async function copyPoint() {
    if (!state.point) return;
    const ok = await copyText(`X ${coord(state.point.x)}, Z ${coord(state.point.z)}`);
    toast(ok ? '坐标已复制' : '复制失败，可长按坐标手动复制');
  }

  /* ---------- Display and PNG export ---------- */
  function renderDisplay() {
    const enabled = !!state.map;
    $('export-png').disabled = !enabled || state.exportBusy;
    for (const key of Object.keys(state.layers)) {
      const input = $('layer-' + key);
      if (input) input.checked = !!state.layers[key];
    }
    const info = $('map-info');
    info.replaceChildren();
    if (state.map) {
      const map = state.map;
      const rows = [
        ['存档', state.archive?.name || '本地存档'],
        ['图层', layerLabel(layerKind(state.layerMeta || map))],
        ['地图尺寸', `${map.width} × ${map.height} 格`],
        ['物件数据', `${num(map.entities.length)} 项`],
        ['地形采集', time(map.capturedAt)],
        ['物件采集', time(map.entityScope?.capturedAt || map.capturedAt)],
        ['来源', map.source?.deviceName || map.source?.deviceId || '本地快照'],
      ];
      for (const [label, value] of rows) {
        const row = node('div');
        row.append(node('dt', '', label), node('dd', '', value));
        info.append(row);
      }
      $('art-status').textContent = state.art ? '已加载游戏原生地形纹理与物件图标' : '原生素材尚未就绪，先使用地形配色显示';
      const legend = $('terrain-legend');
      legend.replaceChildren();
      const counts = new Map();
      for (const tile of map.tiles) counts.set(tile, (counts.get(tile) || 0) + 1);
      for (const [code, count] of [...counts].sort((a, b) => b[1] - a[1])) {
        const info = ground(code);
        const row = node('div', 'terrain-row');
        const swatch = node('span', 'terrain-swatch');
        swatch.style.background = info.color;
        row.append(swatch, node('span', '', info.label), node('small', '', num(count)));
        legend.append(row);
      }
    } else {
      $('terrain-legend').replaceChildren();
      $('art-status').textContent = '本地原生地图素材';
    }
  }
  async function waitForImages(urls) {
    await Promise.all([...new Set(urls.filter(Boolean))].map(async url => {
      imageFor(url);
      const img = state.images.get(url);
      if (!img || img.complete) return;
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 8000);
        const done = () => { clearTimeout(timer); resolve(); };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    }));
  }
  async function exportPng() {
    if (state.exportBusy || !state.map || !state.archive) return;
    state.exportBusy = true;
    const button = $('export-png'), oldText = button.textContent;
    button.disabled = true; button.textContent = '正在导出…';
    try {
      const scene = mainRenderer.getScene();
      if (!scene) throw Error('地图尚未绘制完成，请稍后重试。');
      const entities = [...visibleEntities()];
      const types = state.types.filter(type => state.selected.has(type.key)).map(type => ({ key: type.key, label: type.label, category: type.category, iconName: type.iconName, prefabs: [...type.prefabs] }));
      const snapshot = {
        map: state.map, archiveName: state.archive.name, layerName: layerLabel(layerKind(state.layerMeta || state.map)),
        selectedTypes: types, visibleEntities: entities,
        sourceLabel: state.source === 'cached-layout' ? '缓存位置' : '全部来源', query: state.query,
        capturedAt: state.map.entityScope?.capturedAt || state.map.capturedAt, layers: { ...state.layers },
      };
      if (state.source === 'current-scan') snapshot.sourceLabel = '本次实采';
      const bundle = await archiveBundle(state.archive);
      await waitForImages([...scene.grounds.values()].map(info => info.textureUrl).concat(entities.map(entity => iconUrl(entity._descriptor.iconName || entity.prefab))));
      const mapEdge = Math.min(4096, Math.max(1536, Math.max(state.map.width, state.map.height) * 6));
      const result = await window.MapPngExport.create(snapshot, {
        metadataJson: JSON.stringify(bundle),
        mapEdge,
        iconFor: key => imageFor(iconUrl(key)),
        renderMap: (context, rect, data) => {
          context.save(); context.translate(rect.x, rect.y);
          context.fillStyle = '#19332c'; context.fillRect(0, 0, rect.width, rect.height);
          mainRenderer.render(context, { x: 0, y: 0, width: rect.width, height: rect.height, scale: rect.scale }, { scene, layers: data.layers, entities: data.visibleEntities, exporting: true });
          context.restore();
        },
      });
      downloadBlob(result.blob, result.filename);
      toast(`已导出 PNG · ${result.width}×${result.height} · 内含存档 JSON`);
    } catch (error) { toast(errorText(error)); }
    finally {
      state.exportBusy = false;
      button.disabled = !state.map; button.textContent = oldText;
    }
  }

  /* ---------- Gestures ---------- */
  function attachGestures(element, { renderer, getView, getWidth, getHeight, isMini }) {
    const pointers = new Map();
    let gesture = null, lastSnap = null, lastTapTime = 0, lastTapX = 0, lastTapY = 0;
    function snapshot() {
      let sx = 0, sy = 0;
      for (const pointer of pointers.values()) { sx += pointer.x; sy += pointer.y; }
      const count = pointers.size;
      if (!count) return null;
      const list = [...pointers.values()];
      return { count, x: sx / count, y: sy / count, distance: count >= 2 ? Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) : 0 };
    }
    function position(event) {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }
    function tap(x, y) {
      const view = getView(), width = getWidth(), height = getHeight();
      if (!state.map || !width || !height) return;
      const entity = renderer.pick(x, y, { x: view.x, y: view.y, scale: view.scale });
      choosePoint(entity ? entity._position : unproject(view, x, y), entity);
    }
    element.addEventListener('pointerdown', event => {
      if (!state.map || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const point = position(event);
      pointers.set(event.pointerId, point);
      try { element.setPointerCapture(event.pointerId); } catch {}
      if (pointers.size === 1) gesture = { time: Date.now(), x: point.x, y: point.y, moved: false, multi: false };
      else if (gesture) { gesture.multi = true; }
      lastSnap = snapshot();
      renderer.interaction(true);
    });
    element.addEventListener('pointermove', event => {
      if (!pointers.has(event.pointerId) || !state.map) return;
      pointers.set(event.pointerId, position(event));
      const current = snapshot(), previous = lastSnap;
      if (!previous || !current) { lastSnap = current; return; }
      const view = getView();
      if (current.count === 1 && previous.count === 1) {
        view.x += current.x - previous.x; view.y += current.y - previous.y;
        if (gesture && Math.hypot(current.x - gesture.x, current.y - gesture.y) > 7) gesture.moved = true;
      } else if (current.count >= 2 && previous.count >= 2 && previous.distance > 0) {
        zoomAt(view, current.distance / previous.distance, current.x, current.y);
        view.x += current.x - previous.x; view.y += current.y - previous.y;
        if (gesture) gesture.moved = true;
      }
      lastSnap = current;
      if (isMini) scheduleMiniRender(); else scheduleRender();
    });
    function endPointer(event, cancelled) {
      if (!pointers.has(event.pointerId)) return;
      const point = pointers.get(event.pointerId);
      pointers.delete(event.pointerId);
      try { element.releasePointerCapture(event.pointerId); } catch {}
      const current = snapshot();
      if (!current) {
        renderer.interaction(false);
        if (!cancelled && gesture && !gesture.moved && !gesture.multi && Date.now() - gesture.time < 500) {
          const now = Date.now();
          if (!isMini && now - lastTapTime < 320 && Math.hypot(point.x - lastTapX, point.y - lastTapY) < 30) {
            const view = getView();
            zoomAt(view, 1.8, point.x, point.y);
            lastTapTime = 0;
            scheduleRender();
          } else {
            lastTapTime = now; lastTapX = point.x; lastTapY = point.y;
            tap(point.x, point.y);
          }
        }
        gesture = null; lastSnap = null;
      } else {
        lastSnap = current;
        if (gesture) gesture.multi = true;
      }
    }
    element.addEventListener('pointerup', event => endPointer(event, false));
    element.addEventListener('pointercancel', event => endPointer(event, true));
    element.addEventListener('wheel', event => {
      if (!state.map) return;
      event.preventDefault();
      const point = position(event), view = getView();
      zoomAt(view, Math.exp(-event.deltaY * 0.0015), point.x, point.y);
      renderer.settle();
      if (isMini) scheduleMiniRender(); else scheduleRender();
    }, { passive: false });
  }

  /* ---------- Mini window ---------- */
  function applyMiniGeometry() {
    miniEl.style.left = state.mini.x + 'px'; miniEl.style.top = state.mini.y + 'px';
    miniEl.style.width = state.mini.width + 'px'; miniEl.style.height = state.mini.height + 'px';
  }
  function clampMini() {
    const vw = window.innerWidth, vh = window.innerHeight;
    state.mini.width = Math.max(150, Math.min(state.mini.width, vw - 8));
    state.mini.height = Math.max(140, Math.min(state.mini.height, vh - 8));
    state.mini.x = Math.max(4, Math.min(state.mini.x, vw - state.mini.width - 4));
    state.mini.y = Math.max(4, Math.min(state.mini.y, vh - state.mini.height - 4));
    applyMiniGeometry();
  }
  function saveMiniGeometry() {
    if (!state.mini.open) return;
    writeStored(MINI_KEY, { x: state.mini.x, y: state.mini.y, width: state.mini.width, height: state.mini.height });
  }
  function openMini() {
    if (!state.map) return;
    const saved = readStored(MINI_KEY, null);
    const vw = window.innerWidth, vh = window.innerHeight;
    const defaultWidth = Math.min(220, Math.round(vw * 0.48));
    state.mini.width = saved?.width || defaultWidth;
    state.mini.height = saved?.height || defaultWidth;
    state.mini.x = Number.isFinite(saved?.x) ? saved.x : vw - state.mini.width - 12;
    state.mini.y = Number.isFinite(saved?.y) ? saved.y : vh - state.mini.height - 150;
    state.mini.open = true; miniEl.hidden = false;
    $('mini-toggle').setAttribute('aria-pressed', 'true'); $('mini-toggle').textContent = '收起小窗';
    clampMini(); resizeMini(); fitMini(); scheduleMiniRender();
  }
  function closeMini() {
    if (!state.mini.open) return;
    saveMiniGeometry();
    state.mini.open = false; miniEl.hidden = true;
    $('mini-toggle').setAttribute('aria-pressed', 'false'); $('mini-toggle').textContent = '小窗';
  }
  function resizeMini() {
    if (miniEl.hidden || !state.mini.open) return;
    const rect = miniCanvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
    const oldWidth = state.mini.cw, oldHeight = state.mini.ch;
    const wasFit = state.map && Math.abs(state.mini.view.scale - (state.mini.view.fitScale || 0)) < 0.01;
    state.mini.cw = width; state.mini.ch = height; state.mini.dpr = capDpr();
    miniCanvas.width = Math.round(width * state.mini.dpr); miniCanvas.height = Math.round(height * state.mini.dpr);
    if (state.map) {
      const map = state.map;
      const fitScale = Math.max(0.02, Math.min((width - 20) / map.width, (height - 20) / map.height));
      if (wasFit || !oldWidth || !oldHeight) fitMini();
      else {
        const tileX = (oldWidth / 2 - state.mini.view.x) / state.mini.view.scale;
        const tileY = map.height - (oldHeight / 2 - state.mini.view.y) / state.mini.view.scale;
        state.mini.view.x = width / 2 - tileX * state.mini.view.scale;
        state.mini.view.y = height / 2 - (map.height - tileY) * state.mini.view.scale;
        state.mini.view.fitScale = fitScale;
        scheduleMiniRender();
      }
    }
  }
  function attachMiniControls() {
    let drag = null, resize = null;
    const bar = $('mini-bar'), handle = $('mini-resize');
    bar.addEventListener('pointerdown', event => {
      if (event.target.closest('button') || !state.mini.open) return;
      drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: state.mini.x, y: state.mini.y };
      bar.setPointerCapture(event.pointerId); event.preventDefault();
    });
    bar.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      state.mini.x = drag.x + event.clientX - drag.startX;
      state.mini.y = drag.y + event.clientY - drag.startY;
      clampMini();
    });
    const endDrag = event => {
      if (!drag || drag.id !== event.pointerId) return;
      drag = null;
      try { bar.releasePointerCapture(event.pointerId); } catch {}
      saveMiniGeometry();
    };
    bar.addEventListener('pointerup', endDrag); bar.addEventListener('pointercancel', endDrag);
    handle.addEventListener('pointerdown', event => {
      if (!state.mini.open) return;
      resize = { id: event.pointerId, startX: event.clientX, startY: event.clientY, width: state.mini.width, height: state.mini.height };
      handle.setPointerCapture(event.pointerId); event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (!resize || resize.id !== event.pointerId) return;
      const vw = window.innerWidth, vh = window.innerHeight;
      state.mini.width = Math.max(150, Math.min(vw - state.mini.x - 4, resize.width + event.clientX - resize.startX));
      state.mini.height = Math.max(140, Math.min(vh - state.mini.y - 4, resize.height + event.clientY - resize.startY));
      applyMiniGeometry();
    });
    const endResize = event => {
      if (!resize || resize.id !== event.pointerId) return;
      resize = null;
      try { handle.releasePointerCapture(event.pointerId); } catch {}
      saveMiniGeometry();
    };
    handle.addEventListener('pointerup', endResize); handle.addEventListener('pointercancel', endResize);
    new ResizeObserver(resizeMini).observe(miniCanvas);
  }
  function toggleMini() { if (state.mini.open) closeMini(); else openMini(); }

  /* ---------- Import, export, capture ---------- */
  async function importTextFromFile(file) {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isPng = head.length >= 8
      && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
      && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a;
    if (!isPng) return file.text();
    const embedded = window.MapPngExport?.readJson?.(new Uint8Array(await file.arrayBuffer()));
    if (!embedded) throw Error('该 PNG 中没有荒野图志存档数据。请使用本工具导出的原始 PNG（不要经聊天软件二次压缩）。');
    return embedded;
  }
  async function handleImportFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    openSheet('sheet-library');
    let imported = 0; const errors = [];
    libraryNotice(`正在导入 ${files.length} 个文件…`);
    for (const file of files) {
      try {
        if (file.size > 80 * 1024 * 1024) throw Error('文件超过 80 MB 限制');
        const parsed = await storeLogic.parseImport(await importTextFromFile(file));
        await dbSaveImport(parsed);
        imported++;
      } catch (error) { errors.push(`${file.name}：${errorText(error)}`); }
    }
    $('import-file').value = '';
    await refreshArchives();
    if (imported) {
      libraryNotice(errors.length ? `已导入 ${imported} 个文件；部分失败：${errors.join('；')}` : `已导入 ${imported} 个文件。点击存档图层即可查看。`);
      toast(`已导入 ${imported} 个文件`);
      if (!state.map && imported === 1 && state.archives.length) {
        const archive = state.archives[0], layer = archive.layers[0];
        if (layer) await openArchiveLayer(archive, layer);
      }
    } else {
      libraryNotice('导入失败：' + errors.join('；'), 'error');
      toast('导入失败');
    }
  }
  function applyCaptureUi() {
    const serverAvailable = !!state.capture.available;
    const available = serverAvailable || !!nativeBridge;
    $('root-manager-button').hidden = true;
    $('scan-button').hidden = !available; $('empty-scan').hidden = !available;
    $('native-scan').hidden = !nativeBridge;
    const scanLabel = nativeBridge ? '一键读取当前地图' : '扫描本机游戏';
    $('scan-button').textContent = scanLabel; $('empty-scan').textContent = scanLabel;
    const hint = $('capture-hint');
    const status = state.capture.status, profile = status?.capture?.profile;
    const modeNote = status?.capture?.mode === 'terrain-only'
      ? ' 本机一键采集当前读取完整地形，物件标记可通过桌面 JSON 导入。'
      : status?.capture?.mode === 'terrain-and-world-prefab-markers'
        ? ' 本机一键采集读取完整地形和全局物件标记（不含仅当前场景动态物件）。'
        : '';
    if (nativeBridge) {
      hint.hidden = false;
      const structure = profile?.label ? `当前结构：${profile.label}${profile.verified === false ? '（结构尚未在手机上实测）' : ''}。` : '';
      const kernelSu = status?.capture?.rootManager === 'kernelsu';
      const rootNote = kernelSu
        ? (status?.capture?.rootDetected === true
          ? '已检测到 KernelSU 授权。若读取仍提示未授权，请打开 KernelSU → 超级用户 → 荒野图志，确认超级用户开关已开启。'
          : '检测到 KernelSU。MuMu 安卓 15 需要手动授权：打开 KernelSU → 超级用户 → 荒野图志 → 开启超级用户，再返回点读取。')
        : status?.capture?.rootDetected === false
          ? '未检测到 su 命令，请确认手机已 Root；点击读取时会再次检查并请求授权。'
          : '读取需要 Root 权限，首次点击会请求授权。';
      hint.textContent = `进入目标地图后点「${scanLabel}」。${rootNote}${structure}${modeNote}`;
      $('root-manager-button').hidden = !kernelSu;
    } else if (status) {
      hint.hidden = false;
      hint.textContent = serverAvailable
        ? `实时采集可用${profile?.label ? ' · ' + profile.label : ''}${profile?.verified === false ? '（结构尚未在手机上实测）' : ''}。进入目标地图后点「${scanLabel}」。${modeNote}`
        : `实时采集不可用：${state.capture.reason || '未检测到本机采集服务'}。导入桌面存档仍可正常使用。`;
    } else {
      hint.hidden = true;
    }
  }
  async function loadCaptureStatus() {
    if (navigator.onLine === false) {
      state.capture = { available: false, status: null, reason: '当前处于离线状态' };
      applyCaptureUi();
      return;
    }
    try {
      const response = await fetch('/api/mobile/status', { cache: 'no-store' });
      if (!response.ok) throw Error('未发现采集服务');
      const data = await response.json();
      if (data?.app !== 'fullmapvision-mobile') throw Error('接口不匹配');
      state.capture = { available: !!data.capture?.supported, status: data, reason: data.capture?.reason || '' };
    } catch {
      state.capture = { available: false, status: null, reason: '未检测到手机本机的采集服务（静态打开网页时不可用）' };
    }
    applyCaptureUi();
  }
  async function scanDevice() {
    if (state.captureBusy) return;
    state.captureBusy = true;
    const scanButton = $('scan-button'), emptyScan = $('empty-scan');
    const nativeScan = $('native-scan');
    scanButton.disabled = true; scanButton.textContent = '正在读取…';
    if (nativeScan) { nativeScan.disabled = true; nativeScan.textContent = '读取中'; }
    emptyScan.disabled = true;
    openSheet('sheet-library');
    libraryNotice('正在读取手机游戏内当前地图，请保持游戏停留在目标地图，不要切换世界。');
    const started = Date.now();
    try {
      const response = await fetch('/api/mobile/capture', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' });
      let data; try { data = await response.json(); } catch { throw Error('采集服务返回异常'); }
      if (!response.ok) throw Object.assign(Error(data.message || '采集失败'), { code: data.error });
      if (!data.map) throw Error('采集结果缺少地图');
      const map = data.map;
      if (!Array.isArray(map.entities)) map.entities = [];
      const archiveId = await storeLogic.archiveIdForMap(map, map.source?.deviceId);
      const archive = {
        id: archiveId,
        nameOverride: null,
        gameName: storeLogic.cleanName(map.source?.gameArchiveName) || null,
        gameNameSource: map.source?.archiveNameSource || null,
      };
      await dbSaveImport({ archive, maps: [map] });
      await refreshArchives();
      const found = state.archives.find(item => item.id === archiveId);
      const layer = found?.layers.find(item => item.id === map.id) || found?.layers[0];
      libraryNotice(`采集完成：${map.width} × ${map.height} 格，${num(map.entities.length)} 个物件，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒。`);
      toast('采集完成，结果已保存在本机');
      if (found && layer) await openArchiveLayer(found, layer);
    } catch (error) {
      const rootManager = state.capture.status?.capture?.rootManager;
      const detail = (error.code === 'ROOT_REQUIRED' || error.code === 'ROOT_UNAVAILABLE')
        ? (nativeBridge
            ? (rootManager === 'kernelsu'
              ? 'KernelSU 尚未授权本应用。请打开 KernelSU → 超级用户 → 荒野图志 → 开启超级用户，再返回点击读取。'
              : '未获得 Root 权限或未找到可用的 su，请确认手机已 Root 并允许本应用授权。')
            : '需要以 root 运行本机采集服务（Termux 中执行 su -c）。')
        : errorText(error);
      libraryNotice('采集未完成：' + detail.replace(/[。.!！\s]+$/, '') + '。已有地图继续保留。', 'error');
      toast('扫描未完成');
    } finally {
      state.captureBusy = false;
      const scanLabel = nativeBridge ? '一键读取当前地图' : '扫描本机游戏';
      scanButton.disabled = false; scanButton.textContent = scanLabel;
      emptyScan.disabled = false; emptyScan.textContent = scanLabel;
      if (nativeScan) { nativeScan.disabled = false; nativeScan.textContent = '读取'; }
    }
  }

  /* ---------- Resize and init ---------- */
  function resizeMain() {
    const rect = stage.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
    const oldWidth = state.width, oldHeight = state.height;
    const wasFit = state.map && Math.abs(state.view.scale - (state.view.fitScale || 0)) < 0.01;
    state.width = width; state.height = height; state.dpr = capDpr();
    canvas.width = Math.round(width * state.dpr); canvas.height = Math.round(height * state.dpr);
    if (state.map) {
      const map = state.map;
      const fitScale = Math.max(0.02, Math.min((width - 72) / map.width, (height - 72) / map.height));
      if (wasFit) fitMap();
      else if (oldWidth > 1 && oldHeight > 1) {
        const tileX = (oldWidth / 2 - state.view.x) / state.view.scale;
        const tileY = map.height - (oldHeight / 2 - state.view.y) / state.view.scale;
        state.view.x = width / 2 - tileX * state.view.scale;
        state.view.y = height / 2 - (map.height - tileY) * state.view.scale;
        state.view.fitScale = fitScale;
        scheduleRender();
      } else { state.view.fitScale = fitScale; scheduleRender(); }
    } else scheduleRender();
  }
  function updateNetBadge() { $('net-badge').hidden = navigator.onLine !== false; }
  function applyInstallUi() {
    $('install-button').hidden = !deferredInstallPrompt;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const hint = $('install-hint');
    if (ios && !standalone) { hint.textContent = 'Safari：点分享按钮 → 添加到主屏幕，可全屏离线使用。'; hint.hidden = false; }
    else hint.hidden = true;
  }
  function bindEvents() {
    $('open-library').addEventListener('click', () => openSheet('sheet-library'));
    $('import-button').addEventListener('click', () => $('import-file').click());
    $('empty-import').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', event => handleImportFiles(event.target.files));
    $('archive-search').addEventListener('input', event => { state.archiveQuery = event.target.value; renderArchives(); });
    $('scan-button').addEventListener('click', scanDevice);
    $('empty-scan').addEventListener('click', scanDevice);
    $('native-scan').addEventListener('click', scanDevice);
    $('root-manager-button').addEventListener('click', () => {
      if (!nativeBridge?.openRootManager?.()) toast('未找到 KernelSU，请手动打开 KernelSU 授权');
    });
    $('mini-toggle').addEventListener('click', toggleMini);
    $('system-pip').addEventListener('click', () => nativeBridge?.enterPictureInPicture?.());
    $('native-settings-button').addEventListener('click', () => nativeBridge?.openCaptureSettings?.());
    $('mini-close').addEventListener('click', closeMini);
    $('mini-fit').addEventListener('click', fitMini);
    $('mini-zoom-in').addEventListener('click', () => { zoomAt(state.mini.view, 1.4, state.mini.cw / 2, state.mini.ch / 2); scheduleMiniRender(); });
    $('mini-zoom-out').addEventListener('click', () => { zoomAt(state.mini.view, 1 / 1.4, state.mini.cw / 2, state.mini.ch / 2); scheduleMiniRender(); });
    $('open-filters').addEventListener('click', () => openSheet('sheet-filters'));
    $('open-display').addEventListener('click', () => openSheet('sheet-display'));
    $('zoom-in').addEventListener('click', () => { zoomAt(state.view, 1.4, state.width / 2, state.height / 2); mainRenderer.settle(); scheduleRender(); });
    $('zoom-out').addEventListener('click', () => { zoomAt(state.view, 1 / 1.4, state.width / 2, state.height / 2); mainRenderer.settle(); scheduleRender(); });
    $('fit-map').addEventListener('click', fitMap);
    $('copy-coord').addEventListener('click', copyPoint);
    $('copy-point').addEventListener('click', copyPoint);
    $('point-chip').addEventListener('click', () => openSheet('sheet-point'));
    $('point-chip').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openSheet('sheet-point'); } });
    $('retry-map').addEventListener('click', () => { if (state.layerMeta) openLayer(state.layerMeta); });
    $('export-png').addEventListener('click', exportPng);
    $('entity-search').addEventListener('input', event => {
      state.query = event.target.value.trim().toLocaleLowerCase(); state.typesLimit = 80; state.resultsLimit = 60;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => { renderFilters(); renderResults(); scheduleRender(); scheduleMiniRender(); }, 120);
    });
    $('default-types').addEventListener('click', () => resetSelection('default'));
    $('select-all-types').addEventListener('click', () => resetSelection('all'));
    $('clear-all-types').addEventListener('click', () => resetSelection('none'));
    $('more-types').addEventListener('click', () => { state.typesLimit += 80; renderFilters(); });
    $('more-results').addEventListener('click', () => { state.resultsLimit += 60; renderResults(); });
    for (const key of Object.keys(state.layers)) {
      const input = $('layer-' + key);
      if (input) input.addEventListener('change', () => { state.layers[key] = input.checked; scheduleRender(); scheduleMiniRender(); });
    }
    document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', closeSheet));
    $('backdrop').addEventListener('click', closeSheet);
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && activeSheet) closeSheet(); });
    $('install-button').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try { await deferredInstallPrompt.userChoice; } catch {}
      deferredInstallPrompt = null; applyInstallUi();
    });
    window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstallPrompt = event; applyInstallUi(); });
    window.addEventListener('online', updateNetBadge); window.addEventListener('offline', updateNetBadge);
    window.addEventListener('resize', () => { resizeMain(); if (state.mini.open) { clampMini(); resizeMini(); } });
    window.addEventListener('orientationchange', () => setTimeout(() => { resizeMain(); if (state.mini.open) { clampMini(); resizeMini(); } }, 120));
    window.visualViewport?.addEventListener('resize', () => { if (!activeSheet) resizeMain(); });
    new ResizeObserver(resizeMain).observe(stage);
    attachGestures(canvas, { renderer: mainRenderer, getView: () => state.view, getWidth: () => state.width, getHeight: () => state.height, isMini: false });
    attachGestures(miniCanvas, { renderer: miniRenderer, getView: () => state.mini.view, getWidth: () => state.mini.cw, getHeight: () => state.mini.ch, isMini: true });
    attachMiniControls();
  }
  function registerServiceWorker() {
    if (nativeBridge) return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  async function init() {
    bindEvents();
    if (nativeBridge) {
      $('native-settings-button').hidden = false;
      $('empty-description').textContent = '导入存档 JSON / PNG，或点「一键读取当前地图」直接读取游戏内当前存档。';
      const emptySmall = document.querySelector('#map-empty small');
      if (emptySmall) emptySmall.textContent = '数据只保存在本机应用内 · 可离线读取';
      document.body.classList.add('native-app');
      window.__nativeCaptureStatusChanged = () => loadCaptureStatus();
      window.__setPipMode = active => {
        document.body.classList.toggle('pip-mode', !!active);
        if (active) { if (activeSheet) closeSheet(); if (state.mini.open) closeMini(); }
        resizeMain();
      };
      applyCaptureUi();
    }
    resizeMain();
    updateNetBadge();
    renderSourceFilter();
    applyInstallUi();
    await Promise.allSettled([loadCaptureStatus(), loadArt(), refreshArchives({ autoOpen: true }).catch(error => { toast(errorText(error)); })]);
    renderDisplay();
    registerServiceWorker();
  }
  init();
})();
