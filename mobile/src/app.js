'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const catalog = window.MapEntityCatalog || {};
  const groupsApi = window.MapEntityGroups;
  const shieldsApi = window.MapEntityShields || null;
  const sourcesApi = window.MapEntitySources || null;
  const customNamesApi = window.MapCustomNames || null;
  const toadstoolApi = window.MapToadstoolState || null;
  const linksApi = window.MapEntityLinks || null;
  const highlightsApi = window.MapEntityHighlights || null;
  const storeLogic = window.MapStoreLogic;
  const nativeBridge = window.FullmapAndroid || null;
  const n = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const num = value => n(value).toLocaleString('zh-CN');
  const coord = value => (Math.round(n(value) * 10) / 10).toFixed(1).replace(/\.0$/, '');
  const DEFAULT_PREFAB = new Set(['sculpture_knighthead', 'sculpture_bishophead', 'sculpture_rooknose', 'sculpture_knight', 'sculpture_bishop', 'sculpture_rook', 'sculpture_knightbody', 'sculpture_bishopbody', 'sculpture_rookbody', 'multiplayer_portal', 'dragonfly_spawner', 'cave_entrance', 'cave_entrance_open', 'cave_entrance_open_cave', 'cave_entrance_ruins']);
  const PREF_KEY = 'fullmapvision.mobile.selection.v1';
  const LAST_KEY = 'fullmapvision.mobile.last';
  const MINI_KEY = 'fullmapvision.mobile.mini';
  const ARCHIVE_ORDER_KEY = 'fullmapvision.mobile.archiveOrder.v1';
  const FIXED_ICONS_KEY = 'fullmapvision.fixedIcons';
  /* ---------- Contextual, illustrated help tips ---------- */
  function tipSvg(body) {
    return `<svg viewBox="0 0 320 148" xmlns="http://www.w3.org/2000/svg" role="presentation">${body}</svg>`;
  }
  function helpArtRead() {
    return tipSvg(`
      <defs><linearGradient id="tipRead" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0c978a"/><stop offset="1" stop-color="#2d7fc5"/></linearGradient></defs>
      <rect x="22" y="10" width="100" height="128" rx="22" fill="#fff" stroke="#cbdfea" stroke-width="2"/>
      <rect x="52" y="20" width="40" height="6" rx="3" fill="#e5eef6"/>
      <rect x="32" y="38" width="80" height="29" rx="10" fill="url(#tipRead)"/>
      <text x="72" y="57" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">一键读取</text>
      <rect x="32" y="77" width="80" height="46" rx="10" fill="#e8f4f2"/>
      <path d="M36 101 51 90l13 8 15-12 17 12v14H36Z" fill="#8bcbbb"/>
      <circle cx="88" cy="89" r="7" fill="#fff" stroke="#1b988c" stroke-width="3"/>
      <path d="M136 66h34m-10-10 10 10-10 10" fill="none" stroke="#1e9e91" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="188" y="27" width="108" height="94" rx="18" fill="#fff" stroke="#cbdfea" stroke-width="2"/>
      <rect x="200" y="38" width="84" height="24" rx="8" fill="#eef5fb"/>
      <text x="242" y="54" text-anchor="middle" font-size="11" font-weight="600" fill="#315878">JSON / PNG</text>
      <rect x="200" y="72" width="58" height="7" rx="3.5" fill="#d9e7f3"/>
      <rect x="200" y="86" width="75" height="7" rx="3.5" fill="#e8f0f8"/>
      <rect x="200" y="100" width="48" height="7" rx="3.5" fill="#e8f0f8"/>
      <circle cx="289" cy="28" r="15" fill="#17a491"/>
      <path d="M282 28h14m-5-5 5 5-5 5" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    `);
  }
  function helpArtMap() {
    return tipSvg(`
      <rect x="18" y="10" width="204" height="128" rx="22" fill="#e9f4fb" stroke="#c6dbeb" stroke-width="2"/>
      <rect x="37" y="30" width="52" height="38" rx="9" fill="#d9efe7"/>
      <rect x="96" y="30" width="60" height="38" rx="9" fill="#cbe5f8"/>
      <rect x="163" y="30" width="40" height="38" rx="9" fill="#e7e1fb"/>
      <rect x="37" y="76" width="52" height="41" rx="9" fill="#e7e1fb"/>
      <rect x="96" y="76" width="60" height="41" rx="9" fill="#d9efe7"/>
      <rect x="163" y="76" width="40" height="41" rx="9" fill="#cbe5f8"/>
      <circle cx="126" cy="68" r="15" fill="#fff" stroke="#1da192" stroke-width="3"/>
      <path d="M126 59v18m-9-9h18" stroke="#1da192" stroke-width="3" stroke-linecap="round"/>
      <circle cx="257" cy="53" r="25" fill="#fff" stroke="#c5d9e9" stroke-width="2"/>
      <text x="257" y="62" text-anchor="middle" font-size="27" font-weight="700" fill="#2479ba">＋</text>
      <circle cx="284" cy="97" r="18" fill="#fff" stroke="#c5d9e9" stroke-width="2"/>
      <text x="284" y="105" text-anchor="middle" font-size="23" font-weight="700" fill="#2479ba">−</text>
      <rect x="222" y="122" width="80" height="21" rx="10.5" fill="#0f7d74"/>
      <text x="262" y="137" text-anchor="middle" font-size="10" font-weight="600" fill="#fff">拖动 · 捏合</text>
    `);
  }
  function helpArtFilter() {
    const check = x => `<rect x="${x}" y="58" width="13" height="13" rx="4" fill="#17988c"/><path d="m${x + 3.2} 64.5 2.8 2.8 4.6-5.2" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    return tipSvg(`
      <rect x="16" y="8" width="288" height="34" rx="17" fill="#fff" stroke="#c5daea" stroke-width="2"/>
      <circle cx="38" cy="25" r="7" fill="none" stroke="#2782ad" stroke-width="2.5"/>
      <path d="m43 30 6 6" stroke="#2782ad" stroke-width="2.5" stroke-linecap="round"/>
      <text x="57" y="30" font-size="13" font-weight="600" fill="#1e354d">樱花树</text>
      <rect x="16" y="51" width="288" height="27" rx="10" fill="#e1f4ef" stroke="#b9e0d5" stroke-width="1.5"/>
      ${check(28)}
      <text x="50" y="70" font-size="12" font-weight="600" fill="#1a3b37">樱花树 · 资源</text>
      <rect x="16" y="82" width="288" height="27" rx="10" fill="#e1f4ef" stroke="#b9e0d5" stroke-width="1.5"/>
      ${check(28).replace('y="58"', 'y="89"').replace('64.5', '95.5').replace(' 2.8 2.8', '2.8 2.8')}
      <text x="50" y="101" font-size="12" font-weight="600" fill="#1a3b37">樱花树 · 特殊地标</text>
      <rect x="16" y="113" width="288" height="27" rx="10" fill="#fff" stroke="#d6e6f1" stroke-width="1.5"/>
      <rect x="28" y="120" width="13" height="13" rx="4" fill="none" stroke="#96b2c6" stroke-width="1.8"/>
      <text x="50" y="132" font-size="12" fill="#446380">樱花地面</text>
    `);
  }
  function helpArtExport() {
    return tipSvg(`
      <rect x="30" y="9" width="184" height="130" rx="20" fill="#fff" stroke="#c8dfec" stroke-width="2"/>
      <rect x="43" y="22" width="158" height="55" rx="12" fill="#d9efe7"/>
      <rect x="43" y="22" width="80" height="27" rx="10" fill="#cbe5f8"/>
      <rect x="124" y="65" width="77" height="12" rx="6" fill="#dff1e8"/>
      <rect x="43" y="88" width="110" height="8" rx="4" fill="#dce9f5"/>
      <rect x="43" y="102" width="76" height="8" rx="4" fill="#e9f1f8"/>
      <rect x="43" y="116" width="92" height="8" rx="4" fill="#e9f1f8"/>
      <rect x="145" y="99" width="56" height="29" rx="10" fill="#0e8b80"/>
      <text x="173" y="118" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">PNG</text>
      <circle cx="270" cy="65" r="31" fill="#fff" stroke="#c5d9e9" stroke-width="2"/>
      <path d="M270 48v27m-10-9 10 10 10-10M258 83h24" fill="none" stroke="#1e8f87" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="281" cy="109" r="16" fill="#17a491"/>
      <path d="m274 109 5 5 9-10" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    `);
  }
  function helpArtOrder() {
    return tipSvg(`
      <rect x="20" y="13" width="280" height="34" rx="14" fill="#e3f4ef" stroke="#b7dfd3" stroke-width="1.5"/>
      <g fill="#6b9d95"><circle cx="42" cy="23" r="2.4"/><circle cx="49" cy="23" r="2.4"/><circle cx="42" cy="30" r="2.4"/><circle cx="49" cy="30" r="2.4"/><circle cx="42" cy="37" r="2.4"/><circle cx="49" cy="37" r="2.4"/></g>
      <text x="67" y="36" font-size="13" font-weight="600" fill="#17384a">我的地图</text>
      <rect x="228" y="23" width="52" height="16" rx="8" fill="#cdebe2"/>
      <text x="254" y="35" text-anchor="middle" font-size="10" font-weight="600" fill="#177b72">2 层</text>
      <rect x="20" y="59" width="280" height="34" rx="14" fill="#fff" stroke="#d5e5f0" stroke-width="1.5"/>
      <g fill="#88a7b8"><circle cx="42" cy="69" r="2.4"/><circle cx="49" cy="69" r="2.4"/><circle cx="42" cy="76" r="2.4"/><circle cx="49" cy="76" r="2.4"/><circle cx="42" cy="83" r="2.4"/><circle cx="49" cy="83" r="2.4"/></g>
      <text x="67" y="82" font-size="13" font-weight="600" fill="#24475e">沙盒世界</text>
      <rect x="228" y="68" width="52" height="16" rx="8" fill="#e8f1f9"/>
      <text x="254" y="80" text-anchor="middle" font-size="10" font-weight="600" fill="#537893">1 层</text>
      <rect x="20" y="105" width="280" height="34" rx="14" fill="#fff" stroke="#d5e5f0" stroke-width="1.5"/>
      <g fill="#88a7b8"><circle cx="42" cy="115" r="2.4"/><circle cx="49" cy="115" r="2.4"/><circle cx="42" cy="122" r="2.4"/><circle cx="49" cy="122" r="2.4"/><circle cx="42" cy="129" r="2.4"/><circle cx="49" cy="129" r="2.4"/></g>
      <text x="67" y="128" font-size="13" font-weight="600" fill="#24475e">家园</text>
      <path d="M285 24v39M280 31l5-7 5 7M279 105l5 7 5-7" fill="none" stroke="#1a9c8e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    `);
  }
  const HELP_TIPS = {
    read: { eyebrow: '读取 · 导入', title: '把当前世界放进手机', art: helpArtRead(), copy: '<p>进入游戏目标世界后回到应用，点「一键读取当前地图」；也可以点「导入存档」选择桌面版导出的 JSON / PNG。</p><ul><li>读取需要 Root；MuMu 安卓 15 请先在 KernelSU 中授权本应用。</li><li>读取时不要退出游戏或切换世界。</li></ul>' },
    order: { eyebrow: '我的地图 · 编辑', title: '像歌单一样整理存档', art: helpArtOrder(), copy: '<p>点「编辑」后，拖动每行左侧的 <strong>⋮⋮</strong> 手柄就能调整顺序。</p><ul><li>顺序保存在本机，也支持用方向键移动。</li><li>编辑状态可重命名、导出 JSON 或删除本机副本。</li></ul>' },
    map: { eyebrow: '地图操作', title: '移动、缩放与点选', art: helpArtMap(), copy: '<p>单指拖动地图，双指捏合缩放；右下角的 <strong>＋ / − / 适应</strong> 也能缩放和回到全图。</p><ul><li>点标记或空地查看名称与坐标，可复制坐标。</li><li>地图右上角的图钉是「图标固定大小」，默认开启：图标和名称在缩放时保持屏幕大小；关闭后缩放时暂时随地图变化。它和「图层」里的同名开关同步，设置保存在本机。</li><li>上方页签切换主世界 / 地下；「ⓘ 存档信息」查看难度等详情。</li></ul>' },
    filter: { eyebrow: '筛选 · 类型搜索', title: '只显示你关心的物件', art: helpArtFilter(), copy: '<p>在搜索框输入名称，例如「樱花树」。<strong>搜索只查找类型，不会隐藏地图上已选的其他标记</strong>；可以直接继续勾选，搜索词留着也没关系。</p><ul><li>勾选复选框显示该类型；类目标签可整类开关。</li><li>「已加载场景」仅覆盖角色附近当前已加载的对象；「全局缓存」含远处物件、刷新点与预置位置，不代表当前存在或存活。</li><li>同时显示成对的两端时，虫洞、大触手与硕大的泥坑之间会用不同颜色的虚线标出固定连接；同色为一组，点选一端可查看另一端坐标。</li><li>骑士 / 主教 / 战车大理石雕像基座（暗影三基佬基座）会标成红色，通常三座相邻；点选基座可看到红色标记说明。</li><li>毒菌蟾蜍的刷新坑会区分「毒菌蟾蜍」「蟾蜍空坑」「蟾蜍坑（状态未知）」；仅推断为已刷新的坑默认勾选，其余可在「特殊地标」中开启。</li><li>点类型右侧「命名」（多内部变体请在详情里命名）或物件详情里的「自定义名称」可为大多数物件改名；蟾蜍坑状态不参与自定义命名。名称只保存在本机，清空并保存即恢复默认。</li><li>来源按钮显示各自记录数；下方结果可点击定位。</li></ul>' },
    export: { eyebrow: '图层 · 导出', title: '导出一张带信息的地图 PNG', art: helpArtExport(), copy: '<p>在「图层」里开关地形纹理、物件名称、地形名、道路和网格，再点「导出当前图层 PNG」。</p><ul><li>「图标固定大小」默认开启，图标和名称在缩放、拖动时保持屏幕大小；关闭后缩放时暂时随地图变化。它和地图右上角图钉是同一个开关。</li><li>PNG 带存档信息、元素盾、中文图例（含红色基座 / 固定连线统计），并内嵌完整存档 JSON，可再次导入。</li><li>导出当前图层的完整地图，不受当前缩放影响。</li></ul>' },
  };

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
    libraryEditing: false, archiveOrder: (() => { const value = readStored(ARCHIVE_ORDER_KEY, []); return Array.isArray(value) ? value.filter(id => typeof id === 'string').slice(0, 1000) : []; })(),
    types: [], selected: new Set(), links: [], prefs: sanitizePrefs(readStored(PREF_KEY, null)),
    customNames: (() => { try { return customNamesApi?.load?.(localStorage) || {}; } catch { return {}; } })(),
    query: '', source: 'all', point: null, request: 0,
    typesLimit: 80, resultsLimit: 60, searchTimer: 0,
    art: null, terrain: null, images: new Map(), groundCache: new Map(), regions: [],
    layers: { textures: true, labels: true, regions: true, routes: true, grid: false, fixedIcons: readStored(FIXED_ICONS_KEY, true) !== false },
    view: { x: 0, y: 0, scale: 1, fitScale: 1 }, width: 0, height: 0, dpr: 1, frame: 0,
    visibleCache: null, miniFrame: 0, exportBusy: false, captureBusy: false,
    capture: { available: false, status: null, reason: '' },
    mini: { open: false, x: 0, y: 0, width: 0, height: 0, cw: 0, ch: 0, dpr: 1, view: { x: 0, y: 0, scale: 1, fitScale: 1 } },
  };
  let groundCache = state.groundCache;
  let activeSheet = null, sheetTimer = 0, toastTimer = 0, helpReturnSheet = null, helpTipTrigger = null;
  let deferredInstallPrompt = null, persistRequested = false;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }
  function shieldBadge(entity) {
    const shield = entity?._shield;
    if (!shield) return null;
    const badge = node('span', 'shield-badge', shield.badge);
    badge.style.setProperty('--shield-color', shield.color);
    badge.title = `元素盾：${shield.label}`;
    return badge;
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
  const keyFor = entity => typeof entity === 'string' ? entity : String(entity?.prefab || entity?.iconName || entity?.type || 'unknown');
  function officialLabelFor(entity) {
    const value = catalog.labelFor?.(entity);
    if (value && /[\u3400-\u9fff]/.test(value)) return value;
    const old = entity?.label || entity?.name;
    return old && /[\u3400-\u9fff]/.test(old) && !/[a-zA-Z_]/.test(old) ? old : '未识别物件';
  }
  function labelFor(entity) {
    return customNamesApi?.labelFor?.(state.customNames, keyFor(entity)) || (toadstoolApi?.is?.(entity) ? toadstoolApi.labelFor(entity) : '') || officialLabelFor(entity);
  }
  function descriptor(entity) {
    const key = typeof entity === 'string' ? entity : keyFor(entity);
    const result = { ...(catalog.get?.(key) || { prefab: key, label: typeof entity === 'string' ? '未识别物件' : labelFor(entity), category: 'other', defaultSelected: DEFAULT_PREFAB.has(key), iconName: key }) };
    if (typeof entity === 'object' && entity) {
      if (toadstoolApi?.is?.(entity)) {
        result.label = customNamesApi?.labelFor?.(state.customNames, keyFor(entity)) || toadstoolApi.labelFor(entity);
        result.iconName = toadstoolApi.iconNameFor(entity);
        result.defaultSelected = toadstoolApi.defaultSelectedFor(entity);
      }
      if (entity.isBoss || entity.nativeKind === 'boss') { result.category = 'boss'; result.defaultSelected = true; }
      else if (entity.isCreature || entity.nativeKind === 'creature') { if (!/boss/.test(result.category)) result.category = 'creature'; }
    }
    return result;
  }
  function categoryName(value) {
    const names = { marble: '可疑大理石', 'marble-base': '大理石基座', base: '大理石基座', boss: '首领', 'boss-spawn': '首领刷新点', creature: '生物', spawn: '生物刷新点', resource: '常见物资', teleport: '传送与洞穴', landmark: '特殊地标', other: '其他物件', unknown: '其他物件' };
    return names[value] || (/[\u3400-\u9fff]/.test(value || '') ? value : '其他物件');
  }
  const observation = entity => sourcesApi?.observation?.(entity) || (entity?.observationType === 'current-scan' || entity?.source === 'loaded-scene-object' ? 'current-scan' : 'cached-layout');
  const isSpawn = entity => /boss-spawn|刷新点|生成点/.test(descriptor(entity).category || '') || /_spawner$/.test(keyFor(entity));
  const sourceLabel = entity => sourcesApi?.label?.(observation(entity)) || (observation(entity) === 'current-scan' ? '已加载场景（角色附近）' : '全局缓存位置');
  const sourceLabelFor = value => sourcesApi?.label?.(value) || (value === 'current-scan' ? '已加载场景（角色附近）' : value === 'cached-layout' ? '全局缓存位置' : '全部来源');
  const originLabel = entity => isSpawn(entity) ? '刷新点' : sourceLabel(entity);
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
  const difficultyLabel = value => ['轻松', '普通', '困难', '噩梦'][Number(value)] ?? (Number.isInteger(Number(value)) ? `未识别（${Number(value)}）` : '未记录');
  const worldTypeLabel = source => Number(source?.levelType) === 1 ? '沙盒世界' : Number(source?.levelType) === 3 ? '家园' : Number.isFinite(Number(source?.levelType)) ? `其他世界（${Number(source.levelType)}）` : '世界';
  const settingDifficultyLabel = source => Number(source?.levelType) === 3 ? '—（家园）' : difficultyLabel(source?.difficulty);
  function exportInfoLines() {
    if (!state.map) return [];
    const map = state.map, source = map.source || {};
    return [
      `世界类型：${worldTypeLabel(source)} · 难度：${settingDifficultyLabel(source)} · 图层：${layerLabel(layerKind(state.layerMeta || map))}`,
      `存档标识：${source.roomId || '未记录'} · 世界标识：${source.complexMapId || '未记录'} · 游戏版本：${source.gameVersion || '未记录'}`,
      `地图：${num(map.width)} × ${num(map.height)} 格 · 物件：${num(map.entities?.length || 0)} 项 · 采集：${time(map.entityScope?.capturedAt || map.capturedAt)}`,
    ];
  }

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
      entity._highlight = highlightsApi?.forEntity?.(entity) || null;
      entity._label = labelFor(entity);
      delete entity._labelWidth;
      if (entity._label === '未识别物件' && description.category === 'boss') entity._label = '未识别首领';
      else if (entity._label === '未识别物件' && description.category === 'creature') entity._label = '未识别生物';
      const shield = shieldsApi?.infoFor?.(entity.prefab || description.prefab);
      entity._shield = shield ? { key: shield.key, label: shield.label, badge: shield.badge, color: shield.color } : null;
      entity._position = getPosition(entity);
      entity._category = categoryName(description.category);
      entity._priority = rank(entity);
    }
    state.types = groupsApi.build(entities, { describe: entity => ({ ...entity._descriptor, label: entity._label }), source: observation });
    for (const type of state.types) {
      type.categoryId = type.category;
      type.categoryLabel = categoryName(type.category);
      type.category = type.categoryLabel;
      type.hasCustom = type.prefabs.some(p => !!customNamesApi?.labelFor?.(state.customNames, p));
      type.editablePrefab = type.prefabs.length === 1 && type.prefabs[0] !== 'toadstool_cap' ? type.prefabs[0] : null;
      type.searchText = [type.searchText, ...type.prefabs.map(p => officialLabelFor(p))].join(' ').toLocaleLowerCase();
      for (const entity of type.entities) {
        entity._key = type.key;
        entity._search = [entity._label, entity._category, ...type.prefabs].join(' ').toLocaleLowerCase();
      }
    }
    let unknown = 0;
    for (const type of state.types) if (type.label === '未识别物件') type.label = '未识别物件 ' + (++unknown);
    applyPrefs();
    state.links = linksApi?.build?.(entities) || [];
    state.visibleCache = null;
  }
  function applyPrefs() {
    state.selected = new Set(state.types.filter(type => groupsApi.enabled(type, state.prefs)).map(type => type.key));
  }
  function savePrefs() { writeStored(PREF_KEY, state.prefs); }
  function saveFixedIcons() { writeStored(FIXED_ICONS_KEY, !!state.layers.fixedIcons); }
  function syncFixedIcons() {
    const on = !!state.layers.fixedIcons, button = $('fixed-icons-toggle'), input = $('layer-fixedIcons');
    if (button) {
      button.setAttribute('aria-pressed', String(on));
      button.title = on ? '图标固定大小：已开启（点击切换为随地图缩放）' : '图标固定大小：已关闭（点击切换为固定大小）';
      button.setAttribute('aria-label', on ? '图标固定大小：已开启' : '图标固定大小：已关闭');
    }
    if (input) input.checked = on;
  }
  function entityVisible(entity) {
    return state.selected.has(entity._key) && (state.source === 'all' || observation(entity) === state.source);
  }
  function visibleEntities() {
    if (!state.map) return [];
    const cache = state.visibleCache;
    if (!cache || cache.map !== state.map || cache.selected !== state.selected || cache.source !== state.source) {
      const entities = state.map.entities.filter(entityVisible).sort((a, b) => rank(b) - rank(a) || a._label.localeCompare(b._label, 'zh-CN'));
      state.visibleCache = { map: state.map, selected: state.selected, source: state.source, entities };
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
    mainRenderer.render(mainContext, { ...state.view, width: state.width, height: state.height }, { layers: state.layers, links: state.links });
    drawPointMarker(mainContext, state.view, state.width, state.height);
  }
  function drawMini() {
    if (!state.mini.open || !state.map || !state.terrain || !state.mini.cw || !state.mini.ch) return;
    miniContext.setTransform(state.mini.dpr, 0, 0, state.mini.dpr, 0, 0);
    miniContext.clearRect(0, 0, state.mini.cw, state.mini.ch);
    visibleEntities();
    miniRenderer.render(miniContext, { ...state.mini.view, width: state.mini.cw, height: state.mini.ch }, { layers: state.layers, links: state.links });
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
    else if (id === 'sheet-save-info') { renderSaveInfo(); }
    else if (id === 'sheet-help') { $('help-try-cherry').hidden = !state.map; }
    else if (id === 'sheet-point') { renderPointSheet(); }
  }
  function openSheet(id) {
    if (id !== 'sheet-library' && id !== 'sheet-help' && !state.map) return;
    if (activeSheet === id) { prepareSheet(id); return; }
    if (id === 'sheet-help' && activeSheet && activeSheet !== 'sheet-help') helpReturnSheet = activeSheet;
    else if (id !== 'sheet-help' && activeSheet === 'sheet-help') helpReturnSheet = null;
    if (activeSheet === 'sheet-library' && id !== 'sheet-library') state.libraryEditing = false;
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
    if (activeSheet === 'sheet-library') state.libraryEditing = false;
    activeSheet = null;
    el.classList.remove('open'); $('backdrop').hidden = true;
    clearTimeout(sheetTimer);
    sheetTimer = setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 280);
  }
  function navigateBack() {
    const modal = $('modal');
    if (modal?.open) { modal.close(); return true; }
    const readme = $('readme-dialog');
    if (readme?.open) { readme.close(); return true; }
    if (closeHelpTip(false)) return true;
    if (state.libraryEditing && activeSheet === 'sheet-library') { state.libraryEditing = false; renderArchives(); return true; }
    if (activeSheet === 'sheet-help' && helpReturnSheet) { const back = helpReturnSheet; helpReturnSheet = null; openSheet(back); return true; }
    if (!activeSheet) {
      if (state.map) { openSheet('sheet-library'); return true; }
      return false;
    }
    if (activeSheet === 'sheet-library' && !state.map) return false;
    closeSheet();
    return true;
  }
  function positionHelpTip(anchor) {
    const layer = $('help-tip-layer'), card = $('help-tip-card');
    if (!layer || layer.hidden) return;
    const rect = card.getBoundingClientRect(), margin = 12, gap = 10;
    const at = anchor?.getBoundingClientRect();
    let left, top;
    if (at && at.width) {
      left = at.left + at.width / 2 - rect.width / 2;
      top = at.bottom + gap;
      if (top + rect.height > window.innerHeight - margin) top = at.top - gap - rect.height;
    } else {
      left = (window.innerWidth - rect.width) / 2;
      top = (window.innerHeight - rect.height) / 2;
    }
    left = Math.min(Math.max(margin, left), window.innerWidth - rect.width - margin);
    top = Math.min(Math.max(margin, top), window.innerHeight - rect.height - margin);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }
  function openHelpTip(key, trigger) {
    const tip = HELP_TIPS[key];
    if (!tip) return;
    helpTipTrigger = trigger || null;
    $('help-tip-eyebrow').textContent = tip.eyebrow;
    $('help-tip-title').textContent = tip.title;
    $('help-tip-copy').innerHTML = tip.copy;
    $('help-tip-art').innerHTML = tip.art;
    const layer = $('help-tip-layer');
    layer.hidden = false;
    positionHelpTip(trigger);
    $('help-tip-close').focus({ preventScroll: true });
  }
  function closeHelpTip(restoreFocus = true) {
    const layer = $('help-tip-layer');
    if (!layer || layer.hidden) return false;
    layer.hidden = true;
    const trigger = helpTipTrigger;
    helpTipTrigger = null;
    if (restoreFocus) trigger?.focus?.({ preventScroll: true });
    return true;
  }
  function showModal({ title, text = '', input = false, value = '', placeholder = '', maxLength = 64, confirmLabel = '确定', validate = null }) {
    return new Promise(resolve => {
      const modal = $('modal'), form = $('modal-form'), field = $('modal-field'), inputEl = $('modal-input'), errorEl = $('modal-error');
      $('modal-title').textContent = title;
      $('modal-text').textContent = text; $('modal-text').hidden = !text;
      field.hidden = !input; inputEl.value = value; inputEl.placeholder = placeholder; inputEl.maxLength = maxLength; errorEl.hidden = true;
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
  function normalizeArchiveOrder() {
    const known = new Set(state.archives.map(archive => archive.id));
    const order = [];
    for (const id of state.archiveOrder) if (known.has(id) && !order.includes(id)) order.push(id);
    for (const archive of state.archives) if (!order.includes(archive.id)) order.push(archive.id);
    const changed = order.length !== state.archiveOrder.length || order.some((id, index) => id !== state.archiveOrder[index]);
    state.archiveOrder = order;
    if (changed) writeStored(ARCHIVE_ORDER_KEY, order);
    const at = new Map(order.map((id, index) => [id, index]));
    state.archives.sort((a, b) => (at.get(a.id) ?? 9999) - (at.get(b.id) ?? 9999));
  }
  function moveArchiveBefore(id, targetId, after = false) {
    if (id === targetId) return false;
    const before = state.archives.map(archive => archive.id);
    const ids = [...before];
    const from = ids.indexOf(id);
    if (from < 0 || !ids.includes(targetId)) return false;
    ids.splice(from, 1);
    let at = ids.indexOf(targetId);
    if (at < 0) return false;
    if (after) at += 1;
    ids.splice(at, 0, id);
    if (ids.join(',') === before.join(',')) return false;
    const byId = new Map(state.archives.map(archive => [archive.id, archive]));
    state.archives = ids.map(key => byId.get(key));
    state.archiveOrder = ids;
    writeStored(ARCHIVE_ORDER_KEY, ids);
    renderArchives();
    return true;
  }
  function startArchiveDrag(event, archive, handle, card) {
    if (!state.libraryEditing || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    const list = $('archive-list'), body = list.closest('.sheet-body');
    const startY = event.clientY;
    let pointerY = startY, target = null, frame = 0, active = true;
    card.classList.add('dragging'); handle.classList.add('active');
    try { handle.setPointerCapture(event.pointerId); } catch {}
    function update() {
      frame = 0;
      if (!active) return;
      const bounds = body?.getBoundingClientRect();
      if (bounds) {
        if (pointerY < bounds.top + 110) body.scrollTop -= 10;
        else if (pointerY > bounds.bottom - 110) body.scrollTop += 10;
      }
      card.style.transform = `translateY(${pointerY - startY}px)`;
      target = null;
      list.querySelectorAll('.drop-before,.drop-after').forEach(other => other.classList.remove('drop-before', 'drop-after'));
      if (Math.abs(pointerY - startY) < 8) return;
      let best = Infinity;
      for (const other of list.querySelectorAll('.archive-card')) {
        if (other === card) continue;
        const rect = other.getBoundingClientRect(), middle = (rect.top + rect.bottom) / 2;
        const distance = Math.abs(pointerY - middle);
        if (distance < best) { best = distance; target = { id: other.dataset.archiveId, after: pointerY > middle }; }
      }
      if (target) {
        const marked = [...list.querySelectorAll('.archive-card')].find(other => other.dataset.archiveId === target.id);
        marked?.classList.add(target.after ? 'drop-after' : 'drop-before');
      }
    }
    function cleanup() {
      active = false;
      if (frame) cancelAnimationFrame(frame);
      card.style.transform = '';
      card.classList.remove('dragging'); handle.classList.remove('active');
      list.querySelectorAll('.drop-before,.drop-after').forEach(other => other.classList.remove('drop-before', 'drop-after'));
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      try { handle.releasePointerCapture(event.pointerId); } catch {}
    }
    function onMove(moveEvent) {
      if (moveEvent.pointerId !== event.pointerId) return;
      pointerY = moveEvent.clientY;
      if (!frame) frame = requestAnimationFrame(update);
    }
    function onUp(upEvent) {
      if (upEvent.pointerId !== event.pointerId) return;
      pointerY = upEvent.clientY;
      update();
      const chosen = target;
      cleanup();
      if (chosen && moveArchiveBefore(archive.id, chosen.id, chosen.after)) {
        toast('存档顺序已保存');
        requestAnimationFrame(() => document.querySelector(`.archive-card[data-archive-id="${archive.id}"] .drag-handle`)?.focus());
      }
    }
    function onCancel(cancelEvent) {
      if (cancelEvent.pointerId !== event.pointerId) return;
      cleanup(); renderArchives();
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
  }
  function handleArchiveDragKey(event, archive) {
    if (!state.libraryEditing || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const ids = [...document.querySelectorAll('#archive-list .archive-card')].map(card => card.dataset.archiveId);
    const at = ids.indexOf(archive.id), next = at + (event.key === 'ArrowUp' ? -1 : 1);
    if (next < 0 || next >= ids.length) return;
    event.preventDefault();
    if (moveArchiveBefore(archive.id, ids[next], event.key === 'ArrowDown')) {
      requestAnimationFrame(() => document.querySelector(`.archive-card[data-archive-id="${archive.id}"] .drag-handle`)?.focus());
    }
  }
  function renderArchives() {
    const list = $('archive-list');
    list.replaceChildren();
    const count = $('archive-count');
    if (count) count.textContent = num(state.archives.length);
    const editButton = $('library-edit');
    if (editButton) {
      editButton.disabled = !state.archives.length;
      editButton.textContent = state.libraryEditing ? '完成' : '编辑';
      editButton.setAttribute('aria-pressed', String(state.libraryEditing));
    }
    const editHint = $('archive-edit-hint');
    if (editHint) editHint.hidden = !state.libraryEditing;
    const orderHint = $('library-order-hint');
    if (orderHint) orderHint.textContent = state.libraryEditing ? '拖动左侧手柄排序' : '像歌单一样整理';
    const back = document.querySelector('#sheet-library .sheet-close');
    if (back) back.hidden = !state.map;
    const query = state.archiveQuery.toLocaleLowerCase();
    const found = state.archives.filter(archive => `${archive.name} ${archive.deviceName || ''}`.toLocaleLowerCase().includes(query));
    if (!found.length) {
      const empty = node('div', 'list-empty');
      empty.append(node('strong', '', state.archives.length ? '没有匹配的存档' : '还没有本地存档'), node('span', '', state.archives.length ? '换个名称或清空搜索框试试。' : '点上方「一键读取当前地图」或「导入存档」开始收集。'));
      list.append(empty);
      return;
    }
    for (const archive of found) {
      const card = node('article', 'archive-card');
      card.dataset.archiveId = archive.id;
      if (state.archive?.id === archive.id) card.classList.add('active');
      if (state.libraryEditing) card.classList.add('editing');
      const main = node('div', 'archive-main');
      if (state.libraryEditing) {
        const handle = node('button', 'drag-handle');
        handle.type = 'button'; handle.title = '拖动调整顺序；方向键也可移动';
        handle.setAttribute('aria-label', `拖动排序：${archive.name}`);
        handle.append(node('span', 'drag-dots', '⋮⋮'));
        handle.addEventListener('pointerdown', event => startArchiveDrag(event, archive, handle, card));
        handle.addEventListener('keydown', event => handleArchiveDragKey(event, archive));
        main.append(handle);
      }
      const open = node('button', 'archive-open');
      open.type = 'button'; open.setAttribute('aria-label', `打开 ${archive.name}`);
      const cover = node('span', 'archive-cover');
      cover.setAttribute('aria-hidden', 'true');
      cover.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg>';
      const info = node('span', 'archive-info');
      info.append(node('span', 'archive-name', archive.name), node('span', 'archive-meta', `${archive.deviceName || '本地离线存档'} · ${time(archive.capturedAt, true)} · ${num(archive.entityCount)} 个物件`));
      open.append(cover, info, node('span', 'archive-chevron', '›'));
      open.addEventListener('click', () => {
        if (state.libraryEditing) return;
        const layer = archive.layers.find(item => item.id === state.layerMeta?.id) || archive.layers[0];
        if (layer) openArchiveLayer(archive, layer);
      });
      main.append(open);
      card.append(main);
      const layers = node('div', 'layer-row');
      for (const layer of archive.layers) {
        const button = node('button', 'layer-chip');
        button.type = 'button';
        button.disabled = state.libraryEditing;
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
      if (state.libraryEditing) {
        const actions = node('div', 'archive-actions');
        const rename = node('button', '', '重命名'); rename.type = 'button';
        rename.addEventListener('click', () => renameArchive(archive));
        const exportJson = node('button', '', '导出 JSON'); exportJson.type = 'button';
        exportJson.addEventListener('click', () => exportArchiveJson(archive));
        const remove = node('button', 'danger', '删除本机副本'); remove.type = 'button';
        remove.addEventListener('click', () => deleteArchive(archive));
        actions.append(rename, exportJson, remove);
        card.append(actions);
      }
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
    normalizeArchiveOrder();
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
    state.archive = archive; state.layerMeta = layer; state.libraryEditing = false;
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
    state.point = null; state.terrain = null; state.links = []; state.visibleCache = null;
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
    const counts = sourcesApi?.counts?.(state.map?.entities || []) || { all: 0, 'current-scan': 0, 'cached-layout': 0 };
    for (const [key, fallback] of [['all', '全部来源'], ['current-scan', '已加载场景'], ['cached-layout', '全局缓存']]) {
      const button = node('button', '');
      button.type = 'button';
      button.dataset.source = key;
      button.classList.toggle('active', state.source === key);
      button.setAttribute('aria-pressed', String(state.source === key));
      const shortLabel = sourcesApi?.shortLabel?.(key) || fallback;
      button.setAttribute('aria-label', `${shortLabel}：${num(counts[key])} 项`);
      button.title = key === 'current-scan' ? '只包含角色附近当前已加载的对象' : key === 'cached-layout' ? '包含远处物件、刷新点与预置位置，不代表当前存在或存活' : '当前图层的全部来源记录';
      button.append(document.createTextNode(shortLabel), node('span', 'source-count', num(counts[key])));
      button.addEventListener('click', () => {
        state.source = key; state.resultsLimit = 60;
        renderSourceFilter(); renderResults(); scheduleRender(); scheduleMiniRender();
      });
      box.append(button);
    }
    const note = $('source-note');
    if (note) note.textContent = state.map
      ? `已加载场景仅覆盖角色附近当前已加载的对象（${num(counts['current-scan'])} 项）；全局缓存包含远处物件、刷新点与预置位置（${num(counts['cached-layout'])} 项），不代表当前存在或存活。`
      : '打开地图后可区分角色附近的已加载场景与全局缓存。';
  }
  function applyEntityCustomName(prefab, rawName) {
    if (!customNamesApi) return { ok: false, error: '自定义名称模块尚未加载，请刷新页面后重试。' };
    const key = keyFor(prefab), official = officialLabelFor(key), clean = customNamesApi.cleanName(rawName);
    const next = clean && clean !== official ? customNamesApi.set(state.customNames, key, clean) : customNamesApi.remove(state.customNames, key);
    if (!customNamesApi.save(localStorage, next)) return { ok: false, error: '当前浏览器未允许保存本地数据，名称未修改。' };
    const selectedBefore = new Set();
    for (const type of state.types) if (state.selected.has(type.key)) for (const p of type.prefabs) selectedBefore.add(p);
    state.customNames = next;
    prepareEntities();
    const renamed = state.types.find(type => type.prefabs.includes(key));
    if (renamed) { groupsApi.setEnabled(state.prefs, renamed, renamed.prefabs.some(p => selectedBefore.has(p))); applyPrefs(); }
    updateFilters();
    if (state.point?.entity) renderPointChip();
    if (activeSheet === 'sheet-point') {
      if (state.point?.entity) renderPointSheet();
      else closeSheet();
    }
    const applied = customNamesApi.labelFor(state.customNames, key);
    return { ok: true, reset: !applied, label: applied || official };
  }
  async function openEntityNameDialog(prefab) {
    const key = keyFor(prefab);
    if (!key || !customNamesApi || !state.map) { toast('打开地图后才能命名物件。'); return; }
    const current = customNamesApi.labelFor(state.customNames, key), official = officialLabelFor(key);
    const type = state.types.find(item => item.prefabs.includes(key));
    const value = await showModal({
      title: current ? '编辑自定义名称' : '自定义名称',
      text: `将替换「${current || type?.label || official}」在筛选、地图标签、结果与 PNG 中的显示名；仅保存在当前设备，不会修改游戏或存档。留空并保存可恢复默认名称（${official}）。内部标识：${key}。`,
      input: true, value: current, placeholder: official, maxLength: customNamesApi.MAX_NAME_LENGTH, confirmLabel: '保存名称',
      validate: name => customNamesApi.validateName(name),
    });
    if (value === null) return;
    const result = applyEntityCustomName(key, value);
    if (!result.ok) { toast(result.error); return; }
    toast(result.reset ? '已恢复默认名称' : `已保存自定义名称「${result.label}」`);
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
      checkbox.dataset.entityType = type.prefabs[0]; checkbox.dataset.groupKey = type.key;
      checkbox.addEventListener('change', () => { groupsApi.setEnabled(state.prefs, type, checkbox.checked); updateFilters(); });
      row.append(checkbox);
      const image = iconElement(iconUrl(type.iconName));
      if (image) row.append(image);
      row.append(node('span', 'filter-name', type.label));
      if (type.hasCustom) row.append(node('span', 'custom-name-tag', '自定义'));
      row.append(node('span', 'filter-count', `${num(type.count)}${type.current ? ' · 已加载 ' + num(type.current) : ''}`));
      if (type.editablePrefab) {
        const edit = node('button', 'name-edit', '命名');
        edit.type = 'button';
        edit.title = `自定义名称：${type.label}`;
        edit.setAttribute('aria-label', `自定义名称：${type.label}`);
        edit.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); openEntityNameDialog(type.editablePrefab); });
        row.append(edit);
      }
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
      const title = node('strong', '', entity._label);
      const shield = shieldBadge(entity);
      if (shield) title.append(shield);
      body.append(title, node('small', '', `X ${coord(entity._position.x)} · Z ${coord(entity._position.z)}`));
      const origin = node('span', 'origin', originLabel(entity));
      origin.title = `${sourceLabel(entity)}${isSpawn(entity) ? ' · 刷新点' : ''}`;
      button.append(body, origin);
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
    const rename = $('rename-point-entity');
    if (rename) rename.hidden = !entity || !!toadstoolApi?.is?.(entity);
    $('point-kind').textContent = entity ? '物件' : '地图坐标';
    $('point-label').textContent = entity ? entity._label : '所选位置';
    $('point-source').textContent = entity ? `${sourceLabel(entity)}${isSpawn(entity) ? ' · 刷新点' : ''} · ${time(originTime(entity))}${observation(entity) === 'current-scan' ? '，来自客户端本次已加载的数据' : '，来自全局缓存，不代表当前仍存在或存活'} · 地图朝向仍待游戏内对照` : '手指点击或双指缩放定位；地图朝向仍待游戏内对照';
    if (entity && toadstoolApi?.is?.(entity)) $('point-source').textContent += ' ' + toadstoolApi.stateNote(entity, time);
    const pointLink = entity && linksApi?.forEntity?.(state.links, entity);
    if (pointLink) $('point-source').textContent += ' ' + linksApi.noteFor(pointLink, entity);
    const highlightNote = entity && highlightsApi?.noteFor?.(entity);
    if (highlightNote) $('point-source').textContent += ' ' + highlightNote;
    const shield = entity?._shield, shieldEl = $('point-shield');
    if (shieldEl) {
      shieldEl.hidden = !shield;
      shieldEl.textContent = shield ? `元素盾：${shield.label}（${shield.badge}）` : '';
      if (shield) shieldEl.style.setProperty('--shield-color', shield.color);
    }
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
  function renderSaveInfo() {
    const box = $('save-info-content');
    box.replaceChildren();
    if (!state.map || !state.archive) return;
    const map = state.map, source = map.source || {}, archive = state.archive;
    const layer = layerLabel(layerKind(state.layerMeta || map));
    const hero = node('section', 'save-info-hero');
    hero.append(node('span', 'eyebrow', '当前地图所在存档'), node('h3', 'save-info-name', archive.name));
    const tags = node('div', 'save-info-tags');
    tags.append(node('span', 'info-tag mode', worldTypeLabel(source)), node('span', 'info-tag layer', layer), node('span', 'info-tag difficulty', `难度：${settingDifficultyLabel(source)}`));
    hero.append(tags, node('p', 'hint', `采集于 ${time(map.entityScope?.capturedAt || map.capturedAt)} · 游戏版本 ${source.gameVersion || '未记录'}`));
    box.append(hero);

    const addSection = (title, rows, note = '') => {
      const section = node('section', 'save-info-section');
      section.append(node('h4', '', title));
      const list = node('dl', 'info-list save-info-list');
      for (const [label, value] of rows) {
        const row = node('div');
        row.append(node('dt', '', label), node('dd', '', value));
        list.append(row);
      }
      section.append(list);
      if (note) section.append(node('p', 'hint', note));
      box.append(section);
    };
    addSection('存档设置', [
      ['世界类型', worldTypeLabel(source)],
      ['当前图层', layer],
      ['难度', settingDifficultyLabel(source)],
    ], '当前版本可读取世界类型与难度；资源数量、季节等更细的自定义项暂未采集。');
    addSection('地图与采集', [
      ['地图尺寸', `${num(map.width)} × ${num(map.height)} 格`],
      ['物件数据', `${num(map.entities?.length || 0)} 项`],
      ['存档标识', source.roomId || '未记录'],
      ['世界标识', source.complexMapId || '未记录'],
      ['地形采集', time(map.capturedAt)],
      ['物件采集', time(map.entityScope?.capturedAt || map.capturedAt)],
      ['采集方式', source.type === 'runtime-snapshot' ? '游戏内存只读采集' : '导入的本地快照'],
      ['采集设备', source.deviceName || source.deviceId || '本地快照'],
    ], '世界标识在再次进入同一个世界后可能变化；存档标识用于关联当前地图。');
    addSection('本机副本', [
      ['本机名称', archive.name],
      ['游戏内名称', archive.gameName || '未记录'],
      ['此存档图层', `${archive.layers.length} 层 · ${num(archive.entityCount)} 个物件`],
      ['最近采集', time(archive.capturedAt)],
      ['导出格式', 'JSON 包 · 含存档信息的 PNG'],
    ]);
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
        sourceLabel: sourceLabelFor(state.source), infoLines: exportInfoLines(),
        capturedAt: state.map.entityScope?.capturedAt || state.map.capturedAt, layers: { ...state.layers }, links: state.links,
      };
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
          mainRenderer.render(context, { x: 0, y: 0, width: rect.width, height: rect.height, scale: rect.scale }, { scene, layers: data.layers, entities: data.visibleEntities, exporting: true, links: data.links });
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
    $('import-button').className = available ? 'secondary-btn' : 'primary-btn';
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
      const managerNames = { kernelsu: 'KernelSU', magisk: 'Magisk', apatch: 'APatch' };
      const managerName = managerNames[status?.capture?.rootManager] || null;
      const suCommandFound = status?.capture?.rootDetected === true;
      const rootNote = managerName
        ? (suCommandFound
          ? `检测到 ${managerName} 与 su 命令；是否已授权会在点击读取时验证。若提示未授权，请打开 ${managerName} → 超级用户 → 荒野图志，确认已允许本应用。`
          : `检测到 ${managerName}，但未找到 su 命令。请先在 ${managerName} → 超级用户 → 荒野图志中开启授权，再返回点击读取。`)
        : suCommandFound
          ? '检测到 su 命令；是否已授权会在点击读取时验证。若提示未授权，请在 Root 管理器中允许本应用。'
          : '未检测到 su 命令，请确认手机已 Root；点击读取时会再次检查并请求授权。';
      hint.textContent = `进入目标地图后点「${scanLabel}」。${rootNote}${structure}${modeNote}`;
      const managerButton = $('root-manager-button');
      managerButton.hidden = !managerName;
      if (managerName) managerButton.textContent = `打开 ${managerName} 授权`;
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
      if (found && layer) {
        await openArchiveLayer(found, layer);
      }
      libraryNotice(`采集完成：${map.width} × ${map.height} 格，${num(map.entities.length)} 个物件，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒。`);
      toast('采集完成，结果已保存在本机');
    } catch (error) {
      const rootManager = state.capture.status?.capture?.rootManager;
      const managerName = ({ kernelsu: 'KernelSU', magisk: 'Magisk', apatch: 'APatch' })[rootManager];
      const detail = (error.code === 'ROOT_REQUIRED' || error.code === 'ROOT_UNAVAILABLE')
        ? (nativeBridge
            ? (managerName
              ? `${managerName} 尚未向本应用授予 su 权限。请打开 ${managerName} → 超级用户 → 荒野图志 → 开启超级用户，再返回点击读取。`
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
    $('open-help').addEventListener('click', () => openSheet('sheet-help'));
    document.querySelectorAll('[data-help]').forEach(button => button.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      openHelpTip(button.dataset.help, button);
    }));
    $('help-tip-close').addEventListener('click', () => closeHelpTip());
    $('help-tip-done').addEventListener('click', () => closeHelpTip());
    $('help-tip-layer').addEventListener('click', event => { if (event.target === $('help-tip-layer')) closeHelpTip(); });
    $('help-tip-more').addEventListener('click', () => { closeHelpTip(false); openSheet('sheet-help'); });
    window.addEventListener('resize', () => { if (!$('help-tip-layer').hidden) positionHelpTip(helpTipTrigger); });
    $('help-try-cherry').addEventListener('click', () => {
      if (!state.map) return;
      state.query = '樱花树'; state.typesLimit = 80; state.resultsLimit = 60;
      $('entity-search').value = '樱花树';
      openSheet('sheet-filters');
    });
    $('library-edit').addEventListener('click', () => { state.libraryEditing = !state.libraryEditing; renderArchives(); });
    $('open-save-info').addEventListener('click', () => openSheet('sheet-save-info'));
    $('save-info-display').addEventListener('click', () => openSheet('sheet-display'));
    $('save-info-close').addEventListener('click', closeSheet);
    $('import-button').addEventListener('click', () => $('import-file').click());
    $('empty-import').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', event => handleImportFiles(event.target.files));
    $('archive-search').addEventListener('input', event => { state.archiveQuery = event.target.value; renderArchives(); });
    $('scan-button').addEventListener('click', scanDevice);
    $('empty-scan').addEventListener('click', scanDevice);
    $('native-scan').addEventListener('click', scanDevice);
  $('root-manager-button').addEventListener('click', () => {
    if (!nativeBridge?.openRootManager?.()) toast('未找到 Root 管理器，请手动打开授权');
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
    $('fixed-icons-toggle').addEventListener('click', () => { state.layers.fixedIcons = !state.layers.fixedIcons; saveFixedIcons(); syncFixedIcons(); scheduleRender(); scheduleMiniRender(); });
    $('zoom-in').addEventListener('click', () => { zoomAt(state.view, 1.4, state.width / 2, state.height / 2); mainRenderer.settle(); scheduleRender(); });
    $('zoom-out').addEventListener('click', () => { zoomAt(state.view, 1 / 1.4, state.width / 2, state.height / 2); mainRenderer.settle(); scheduleRender(); });
    $('fit-map').addEventListener('click', fitMap);
    $('copy-coord').addEventListener('click', copyPoint);
    $('copy-point').addEventListener('click', copyPoint);
    $('rename-point-entity').addEventListener('click', () => { const entity = state.point?.entity; if (entity) openEntityNameDialog(keyFor(entity)); });
    $('point-chip').addEventListener('click', () => openSheet('sheet-point'));
    $('point-chip').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openSheet('sheet-point'); } });
    $('retry-map').addEventListener('click', () => { if (state.layerMeta) openLayer(state.layerMeta); });
    $('export-png').addEventListener('click', exportPng);
    $('entity-search').addEventListener('input', event => {
      state.query = event.target.value.trim().toLocaleLowerCase(); state.typesLimit = 80; state.resultsLimit = 60;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(renderFilters, 120);
    });
    $('default-types').addEventListener('click', () => resetSelection('default'));
    $('select-all-types').addEventListener('click', () => resetSelection('all'));
    $('clear-all-types').addEventListener('click', () => resetSelection('none'));
    $('more-types').addEventListener('click', () => { state.typesLimit += 80; renderFilters(); });
    $('more-results').addEventListener('click', () => { state.resultsLimit += 60; renderResults(); });
    for (const key of Object.keys(state.layers)) {
      const input = $('layer-' + key);
      if (input) input.addEventListener('change', () => { state.layers[key] = input.checked; if (key === 'fixedIcons') { saveFixedIcons(); syncFixedIcons(); } scheduleRender(); scheduleMiniRender(); });
    }
    document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => navigateBack()));
    $('backdrop').addEventListener('click', closeSheet);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') navigateBack(); });
    window.__fmvHandleBack = navigateBack;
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
    syncFixedIcons();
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
    await Promise.allSettled([loadCaptureStatus(), loadArt(), refreshArchives().catch(error => { toast(errorText(error)); })]);
    if (!state.map) openSheet('sheet-library');
    renderDisplay();
    registerServiceWorker();
  }
  $('open-readme').addEventListener('click', () => $('readme-dialog').showModal());
  $('readme-close').addEventListener('click', () => $('readme-dialog').close());
  $('readme-close-bottom').addEventListener('click', () => $('readme-dialog').close());
  init();
})();
