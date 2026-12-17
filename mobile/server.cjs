'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const ADMIN_CODES = ['INVALID_REQUEST', 'CAPTURE_PROFILE_NOT_FOUND', 'CAPTURE_PROFILE_INVALID', 'CAPTURE_DISABLED'];
const BUSY_CODES = ['GAME_NOT_RUNNING', 'WORLD_NOT_READY', 'CAPTURE_BUSY', 'GAME_VERSION_UNSUPPORTED', 'CAPTURE_UNSUPPORTED'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function readConfig() {
  let value = {};
  try { value = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('config.json 无法读取：' + error.message); }
  return value;
}
function json(res, code, value) {
  const data = JSON.stringify(value);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store' });
  res.end(data);
}
async function readBody(req, limit = 4096) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(Error('请求内容过长'), { code: 'INVALID_REQUEST' });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function publicBuild() {
  try { return JSON.parse(fs.readFileSync(path.join(DIST, 'build.json'), 'utf8')); } catch { return null; }
}
function captureAvailability(config) {
  const { captureSupport } = require('./collector/capture.cjs');
  const { resolveProfile, publicProfile } = require('./collector/profile.cjs');
  const support = captureSupport();
  let profile = null, reason = support.reason;
  try {
    profile = publicProfile(resolveProfile(config, config.capture?.profile));
    if ((config.capture?.enabled === false)) reason = '实时采集已在 config.json 中关闭';
  } catch (error) { reason = error.message; }
  return { supported: support.supported && !(config.capture?.enabled === false) && !!profile, reason: support.supported ? reason : support.reason, profile };
}

function createMobileServer(options = {}) {
  const config = options.config || readConfig();
  const distDir = path.resolve(options.distDir || DIST);
  const platformStart = options.platform || process.platform;
  const { captureOnDevice, captureSupport } = require('./collector/capture.cjs');
  const { resolveProfile, publicProfile } = require('./collector/profile.cjs');
  let server;

  async function handleCapture(req, res) {
    let body = '';
    try { body = await readBody(req); } catch (error) { return json(res, 400, { error: error.code || 'INVALID_REQUEST', message: error.message }); }
    let parsed = {};
    if (body.trim()) { try { parsed = JSON.parse(body); } catch { return json(res, 400, { error: 'INVALID_REQUEST', message: '请求内容不是有效 JSON。' }); } }
    if (parsed.profile != null && typeof parsed.profile !== 'string') return json(res, 400, { error: 'INVALID_REQUEST', message: '采集配置名无效。' });
    try {
      resolveProfile(config, parsed.profile || config.capture?.profile);
      const result = await captureOnDevice({ config, profileName: parsed.profile });
      return json(res, 200, { map: result.map, probe: { width: result.probe.width, height: result.probe.height, levelType: result.probe.levelType } });
    } catch (error) {
      const code = error.code || 'CAPTURE_FAILED';
      const status = ADMIN_CODES.includes(code) ? 400 : BUSY_CODES.includes(code) ? 409 : code === 'ROOT_REQUIRED' ? 403 : code === 'PROC_UNAVAILABLE' ? 503 : code === 'GAME_PROCESS_MISMATCH' || code === 'WORLD_CHANGED' ? 409 : 500;
      if (status >= 500 && code !== 'CAPTURE_UNSUPPORTED') console.error(new Date().toISOString(), error.stack || error);
      return json(res, status, { error: code, message: error.message || '采集失败，请稍后再试。' });
    }
  }

  server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const expected = '127.0.0.1:' + server.address().port;
      if (req.headers.host !== expected && req.headers.host !== 'localhost:' + server.address().port) return json(res, 403, { error: 'INVALID_HOST', message: '请通过本机地址访问。' });
      if (req.headers.origin && !['http://' + expected, 'http://localhost:' + server.address().port].includes(req.headers.origin)) return json(res, 403, { error: 'INVALID_ORIGIN', message: '请求来源不受支持。' });
      const url = new URL(req.url, 'http://' + expected);
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { return json(res, 400, { error: 'INVALID_REQUEST', message: '请求路径无效。' }); }
      if (pathname === '/api/mobile/status') {
        if (req.method !== 'GET') return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '状态接口仅供读取。' });
        const capture = captureAvailability(config);
    return json(res, 200, { app: 'fullmapvision-mobile', version: '0.6.1', platform: platformStart, build: publicBuild(), distReady: fs.existsSync(path.join(distDir, 'index.html')), capture });
      }
      if (pathname === '/api/mobile/capture') {
        if (req.method !== 'POST') return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '请使用扫描按钮开始采集。' });
        return handleCapture(req, res);
      }
      if (pathname.startsWith('/api/')) return json(res, 404, { error: 'NOT_FOUND', message: '接口不存在。' });
      if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '不支持该请求方式。' });
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('手机版尚未构建。请在项目目录运行：npm --prefix mobile run build');
      }
      let relative = pathname === '/' ? '/index.html' : pathname;
      const file = path.resolve(distDir, '.' + relative);
      if (file !== distDir && !file.startsWith(distDir + path.sep)) return json(res, 404, { error: 'NOT_FOUND', message: '文件不存在。' });
      let stats;
      try { stats = fs.statSync(file); } catch { return json(res, 404, { error: 'NOT_FOUND', message: '文件不存在。' }); }
      if (!stats.isFile()) return json(res, 404, { error: 'NOT_FOUND', message: '文件不存在。' });
      const ext = path.extname(file).toLowerCase();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': stats.size,
        'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=3600',
      };
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch {} }).pipe(res);
    } catch (error) {
      const status = error.code === 'INVALID_REQUEST' ? 400 : 500;
      if (status === 500) console.error(new Date().toISOString(), error.stack || error);
      if (!res.headersSent) json(res, status, { error: error.code || 'READ_FAILED', message: error.message || '读取失败，请刷新后重试。' });
      else res.end();
    }
  });
  server.captureAvailable = () => captureAvailability(config);
  return server;
}

if (require.main === module) {
  const config = readConfig();
  const port = Number(process.env.FULLMAP_MOBILE_PORT || config.port || 47832);
  const server = createMobileServer({ config });
  server.on('error', error => { console.error('启动失败：' + error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    const capture = server.captureAvailable();
    console.log('荒野图志手机版已启动：http://127.0.0.1:' + server.address().port);
    console.log('实时采集：' + (capture.supported ? '可用（' + (capture.profile?.label || '默认配置') + '）' : '不可用 - ' + (capture.reason || '未知')));
    if (!fs.existsSync(path.join(DIST, 'index.html'))) console.log('尚未构建前端，请先运行：npm run build');
    console.log('关闭此进程即可停止。游戏内存仅以只读方式访问。');
  });
}

module.exports = { createMobileServer, readConfig };
