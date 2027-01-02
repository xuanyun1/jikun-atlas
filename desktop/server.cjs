'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { loadConfig: loadCaptureConfig, publicProfile, resolveProfile, saveProfile } = require('./lib/capture-profile.cjs');
const ROOT = __dirname;
const APP = 'fullmapvision';

function readConfig(configPath = path.join(ROOT, 'config.json')) {
  let value = {};
  try { value = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('config.json 无法读取：' + error.message); }
  return { ...value, port: Number(process.env.FULLMAP_PORT || value.port || 47831) };
}

function createApp(options = {}) {
  const configPath = options.configPath || path.join(ROOT, 'config.json');
  const config = options.config || readConfig(configPath);
  const maps = options.maps || require('./lib/maps.cjs');
  const devices = options.devices || require('./lib/devices.cjs');
  const snapshots = options.snapshots || require('./lib/snapshots.cjs');
  const {createArchiveStore}=require('./lib/archives.cjs');
  const archives=options.archives||createArchiveStore({snapshots});
  // Read the capture profile from disk on every use so a saved setting takes
  // effect for the next scan without restarting the server.
  function captureProfileState() {
    const current = loadCaptureConfig(configPath);
    const profile = resolveProfile(current);
    const capture = current.capture || {};
    const view = publicProfile(profile);
    return { ...view, profile: view, enabled: capture.enabled !== false, package: capture.package || 'com.tencent.dontstarve', profiles: Object.keys(capture.profiles || {}) };
  }
  function localizeMap(map){
    let catalog;try{catalog=require('./public/entity-catalog.js');}catch{return map;}
    const observedAt=map.entityScope?.capturedAt||map.capturedAt;
    return {...map,entities:(map.entities||[]).map(entity=>{const entry=catalog.get(entity.prefab||entity.iconName||entity.type),current=entity.source==='loaded-scene-object',boss=entity.isBoss||entity.nativeKind==='boss',category=boss?'boss':entity.isCreature&&entry.category!=='boss'?'creature':entry.category;return{...entity,label:catalog.labelFor(entity),name:catalog.labelFor(entity),typeLabel:catalog.labelFor(entity),category,defaultSelected:boss||entry.defaultSelected,observationType:current?'current-scan':'cached-layout',...(current?{observedAt:entity.observedAt||observedAt}:{cachedAt:observedAt})};}),palette:Object.fromEntries(Object.entries(map.palette||{}).map(([code,item])=>[code,typeof item==='object'?{...item,label:catalog.groundLabel(item.name||Number(code))}:item]))};
  }
  if (maps.configure) maps.configure({
    apkPath: config.apkPath ? path.resolve(ROOT, config.apkPath) : undefined,
    bundlePath: config.bundlePath ? path.resolve(ROOT, config.bundlePath) : undefined,
  });
  let latestScan = null;
  let scannedAt = 0;
  let scanPromise;
  let resourceSource = null;
  const deviceOptions = { ...config, root: ROOT, runtimeDir: path.join(ROOT, '.runtime') };
  async function scan(force = false) {
    if (scanPromise) return scanPromise;
    if (!force && latestScan && Date.now() - scannedAt < 30000) return latestScan;
    scanPromise = Promise.resolve().then(() => devices.discoverDevices(deviceOptions)).then(async result => {
      latestScan = { devices: [], diagnostics: [], ...result, scannedAt: new Date().toISOString() };
      if (config.autoReadDeviceResources !== false) {
        const installed = latestScan.devices.find(device => device.installed && device.diskPath);
        if (installed) {
          try {
            const { ensureDeviceBundle } = require('./lib/device-resources.cjs');
            const resource = await ensureDeviceBundle(installed, path.join(ROOT, '.runtime'));
            maps.configure({ bundlePath: resource.bundlePath, source: resource.source });
            resourceSource = resource.source;
          } catch (error) {
            latestScan.diagnostics.push({ code: 'DEVICE_RESOURCES_UNAVAILABLE', message: '当前设备地图资源读取失败，继续使用已有的本地资源副本。', detail: error.message });
          }
        }
      }
      latestScan.resourceSource = resourceSource;
      scannedAt = Date.now();
      return latestScan;
    }).finally(() => { scanPromise = undefined; });
    return scanPromise;
  }
  const {createMonitor}=require('./lib/monitor.cjs');
  const monitor=createMonitor({discover:()=>scan(true),snapshots,enrich:async(session,result)=>{
    const {captureDetails}=require('./lib/capture-details.cjs');
    return captureDetails(session,result);
  }});
  const json = (res, code, value) => {
    const data = JSON.stringify(value);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' });
    res.end(data);
  };
  async function readBody(req, limit = 4096) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(Error('请求内容过长'), { code: 'INVALID_REQUEST' });
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const expected = '127.0.0.1:' + server.address().port;
      if (req.headers.host !== expected && req.headers.host !== 'localhost:' + server.address().port) {
        return json(res, 403, { error: 'INVALID_HOST', message: '请通过本机地址访问。' });
      }
      if (req.headers.origin && !['http://' + expected, 'http://localhost:' + server.address().port].includes(req.headers.origin)) {
        return json(res, 403, { error: 'INVALID_ORIGIN', message: '请求来源不受支持。' });
      }
      const url = new URL(req.url, 'http://' + expected);
      const pathname = decodeURIComponent(url.pathname);
      if (pathname.startsWith('/api/')) {
        if (!['GET', 'POST'].includes(req.method)) return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持该请求方式。' });
        const archiveAction=pathname.match(/^\/api\/archives\/([a-f0-9]{24})\/(rename|delete|export)$/);
        if (req.method === 'POST' && !['/api/rescan', '/api/stop', '/api/capture','/api/scan','/api/monitor','/api/import','/api/capture-profile'].includes(pathname)&&!(archiveAction&&archiveAction[2]!=='export')) return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '此接口仅供读取。' });
        if(pathname==='/api/archives')return json(res,200,{archives:archives.listArchives()});
        if(archiveAction){
          const [,id,action]=archiveAction;
          if(action==='export'){
            if(req.method!=='GET')return json(res,405,{error:'METHOD_NOT_ALLOWED',message:'导出使用读取请求。'});
            const bundle=archives.exportArchive(id);bundle.maps=bundle.maps.map(localizeMap);
            const name=encodeURIComponent(bundle.archive.name+'.json').replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
            res.setHeader('Content-Disposition',`attachment; filename="archive-${id}.json"; filename*=UTF-8''${name}`);return json(res,200,bundle);
          }
          if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED',message:'请使用存档操作按钮。'});
          if(action==='delete')return json(res,200,archives.deleteArchive(id));
          const text=await readBody(req);
          let body;try{body=JSON.parse(text);}catch{throw Object.assign(Error('重命名内容无效'),{code:'INVALID_REQUEST'});}
          return json(res,200,{archive:archives.renameArchive(id,body.name)});
        }
        if(pathname==='/api/import') {
          if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED',message:'请选择要导入的存档文件。'});
          const text=await readBody(req,80*1024*1024);
          let bundle;try{bundle=JSON.parse(text);}catch{throw Object.assign(Error('导入的文件不是有效的 JSON'),{code:'INVALID_REQUEST'});}
          return json(res,200,archives.importBundle(bundle));
        }
        if(pathname==='/api/monitor') {
          if(req.method==='GET')return json(res,200,monitor.status());
          const body=await readBody(req);
          let settings;try{settings=JSON.parse(body);}catch{throw Object.assign(Error('自动采集设置无效'),{code:'INVALID_REQUEST'});}
          return json(res,200,monitor.configure(settings));
        }
        if(pathname==='/api/capture-profile') {
          if(req.method==='GET')return json(res,200,captureProfileState());
          const text=await readBody(req);
          let body;try{body=JSON.parse(text||'{}');}catch{throw Object.assign(Error('采集结构设置无效'),{code:'INVALID_REQUEST'});}
          saveProfile(configPath,body);
          return json(res,200,captureProfileState());
        }
        if (pathname === '/api/stop') {
          if (req.method !== 'POST' || !options.controlToken || req.headers['x-fullmap-control'] !== options.controlToken) {
            return json(res, 403, { error: 'CONTROL_DENIED', message: '请使用项目中的停止脚本。' });
          }
          json(res, 200, { stopped: true });
          setTimeout(() => { server.close(); server.closeAllConnections(); }, 100);
          return;
        }
        if (pathname === '/api/status') {
          let catalog = [];
          const diagnostics = [];
          try { catalog = await maps.listMaps(); } catch (e) { diagnostics.push(e.message); }
      return json(res, 200, { app: APP, version: '0.6.7', ready: catalog.length > 0, templateCount: catalog.length, resourceSource, diagnostics, ...(maps.getStatus ? { catalog: maps.getStatus() } : {}) });
        }
        if (pathname === '/api/devices' || pathname === '/api/rescan') return json(res, 200, snapshots.decorateDevices(await scan(pathname === '/api/rescan')));
        if (pathname === '/api/snapshots') return json(res, 200, {worlds:snapshots.listSnapshots()});
        if (pathname === '/api/capture'||pathname==='/api/scan') {
          if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED',message:'请点击采集按钮开始读取。'});
          const text=await readBody(req);
          let body;try{body=JSON.parse(text||'{}');}catch{throw Object.assign(Error('请求内容无效'),{code:'INVALID_REQUEST'});}
          monitor.configure({enabled:false});
          const result=await scan(pathname==='/api/scan');
          const candidates=body.deviceId?result.devices.filter(d=>d.id===body.deviceId):result.devices.filter(d=>d.installed).sort((a,b)=>Number(!!b.running)-Number(!!a.running));
          if(!candidates.length)throw Object.assign(Error('未发现可采集的游戏设备'),{code:'DEVICE_NOT_FOUND'});
          const captureProfile=resolveProfile(loadCaptureConfig(configPath));
          let captured,lastError;for(const device of candidates)try{captured=await snapshots.captureDevice(device,{profile:captureProfile});break;}catch(error){lastError=error;if(!['GAME_NOT_RUNNING','WORLD_NOT_READY'].includes(error.code)||body.deviceId)throw error;}
          if(!captured)throw lastError;
          const archive=archives.registerScan(captured.world);
          return json(res,200,{...captured,map:localizeMap(captured.map),archive,archives:archives.listArchives(),devices:result.devices.map(d=>({id:d.id,name:d.name,installed:d.installed,running:d.running}))});
        }
        if (pathname === '/api/maps') {
          let catalog = await maps.listMaps();
          const search = (url.searchParams.get('search') || '').slice(0,200).toLowerCase();
          if (search) catalog = catalog.filter(m => (m.name + ' ' + (m.label || '') + ' ' + m.id).toLowerCase().includes(search));
          return json(res, 200, { maps: catalog });
        }
        const mapMatch = pathname.match(/^\/api\/maps\/([^/]+)$/);
        if (mapMatch) return json(res, 200, localizeMap(await maps.getMap(mapMatch[1])));
        const worldMatch = pathname.match(/^\/api\/worlds\/([^/]+)\/([^/]+)$/);
        if (worldMatch) {
          try{return json(res,200,localizeMap(snapshots.readSnapshot(worldMatch[1],worldMatch[2])));}catch(error){if(error.code!=='WORLD_NOT_FOUND')throw error;}
          return json(res,200,await devices.readWorld(worldMatch[1],worldMatch[2],deviceOptions));
        }
        return json(res, 404, { error: 'NOT_FOUND', message: '接口不存在。' });
      }
      if (!['GET','HEAD'].includes(req.method)) return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持该请求方式。' });
      const allowed = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/map-render-index.js':'map-render-index.js','/map-renderer.js':'map-renderer.js','/map-export.js':'map-export.js','/entity-groups.js':'entity-groups.js', '/entity-sources.js':'entity-sources.js', '/entity-custom-names.js':'entity-custom-names.js', '/entity-toadstool.js':'entity-toadstool.js', '/entity-links.js':'entity-links.js', '/entity-highlights.js':'entity-highlights.js', '/entity-filter-policy.js':'entity-filter-policy.js','/entity-catalog.js':'entity-catalog.js', '/entity-shields.js':'entity-shields.js', '/styles.css': 'styles.css', '/favicon.ico': null };
      if(pathname.startsWith('/game-assets/')) {
        const relative=pathname.slice('/game-assets/'.length);
        if(!relative||relative.split('/').some(part=>!part||part==='.'||part==='..'||!/^[a-zA-Z0-9_.-]+$/.test(part))||!/[.](?:png|webp|jpg|json)$/.test(relative))return json(res,404,{error:'NOT_FOUND',message:'文件不存在。'});
        const asset=path.join(ROOT,'public','game-assets',...relative.split('/'));
        const data=fs.readFileSync(asset),ext=path.extname(asset);
        res.writeHead(200,{'Content-Type':ext==='.json'?'application/json; charset=utf-8':ext==='.webp'?'image/webp':ext==='.jpg'?'image/jpeg':'image/png','Content-Length':data.length,'Cache-Control':ext==='.json'?'no-cache':'public, max-age=3600'});
        return res.end(req.method==='HEAD'?undefined:data);
      }
      if (!Object.hasOwn(allowed, pathname)) return json(res, 404, { error: 'NOT_FOUND', message: '文件不存在。' });
      if (allowed[pathname] === null) { res.writeHead(204); return res.end(); }
      const file = path.join(ROOT, 'public', allowed[pathname]);
      const data = fs.readFileSync(file);
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)], 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      const missing = ['MAP_NOT_FOUND', 'WORLD_NOT_FOUND','ARCHIVE_NOT_FOUND', 'DEVICE_NOT_FOUND', 'CAPTURE_PROFILE_NOT_FOUND', 'ENOENT', 'NOT_FOUND'].includes(error.code) || /map not found|unknown map/i.test(error.message);
      const unsupported = /UNSUPPORTED|UNREADABLE|NO_LOCAL_WORLD/.test(error.code || '');
      const code = missing ? 404 : error.code==='CAPTURE_BUSY' ? 409 : unsupported ? 422 : error instanceof URIError || error.code==='INVALID_REQUEST' || error.code==='CAPTURE_PROFILE_INVALID' ? 400 : 500;
      if (code === 500) console.error(new Date().toISOString(), error.stack || error);
      json(res, code, { error: error.code || 'READ_FAILED', message: error.message || '读取失败，请刷新后重试。' });
    }
  });
  server.scanDevices = scan;
  server.monitor=monitor;
  server.on('close',()=>monitor.close());
  return server;
}

if (require.main === module) {
  const config = readConfig();
  const runtimeDir = path.join(ROOT, '.runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const controlToken = crypto.randomBytes(32).toString('hex');
  const server = createApp({ config, controlToken });
  server.on('error', error => { console.error('启动失败：' + error.message); process.exitCode = 1; });
  server.listen(config.port, '127.0.0.1', () => {
    fs.writeFileSync(path.join(runtimeDir, 'control-token'), controlToken, { mode: 0o600 });
    console.log('荒野图志已启动：http://127.0.0.1:' + server.address().port);
    console.log('关闭此进程即可停止。游戏源文件仅以只读方式访问。');
  });
}
module.exports = { createApp, readConfig };
