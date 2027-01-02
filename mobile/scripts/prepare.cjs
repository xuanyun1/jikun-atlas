'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DESKTOP_PUBLIC = path.resolve(ROOT, '..', 'desktop', 'public');
const DIST = path.join(ROOT, 'dist');
const SHARED = ['entity-catalog.js', 'entity-shields.js', 'entity-groups.js', 'entity-sources.js', 'entity-custom-names.js', 'entity-toadstool.js', 'entity-links.js', 'entity-highlights.js', 'map-render-index.js', 'map-renderer.js', 'map-export.js'];
const REQUIRED_ICONS = ['icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png'];

function fail(message) { console.error('构建失败：' + message); process.exitCode = 1; throw Error(message); }
function copyDir(source, target) {
  if (!fs.existsSync(source)) fail('缺少目录：' + path.relative(ROOT, source));
  fs.cpSync(source, target, { recursive: true, force: true });
}
function hashFiles(files) {
  const hash = crypto.createHash('sha256');
  for (const file of files.sort()) {
    hash.update(path.relative(ROOT, file));
    hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex').slice(0, 12);
}
function listFiles(directory) {
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full)); else out.push(full);
  }
  return out;
}

try {
  if (!fs.existsSync(path.join(ROOT, 'src', 'index.html'))) fail('缺少 mobile/src/index.html');
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  copyDir(path.join(ROOT, 'src'), DIST);
  copyDir(path.join(ROOT, 'assets'), path.join(DIST, 'assets'));
  for (const name of REQUIRED_ICONS) {
    if (!fs.existsSync(path.join(DIST, 'assets', 'icons', name))) fail('缺少图标：assets/icons/' + name + '（可运行 python scripts/make-icons.py）');
  }
  fs.mkdirSync(path.join(DIST, 'shared'), { recursive: true });
  for (const name of SHARED) {
    const source = path.join(DESKTOP_PUBLIC, name);
    if (!fs.existsSync(source)) fail('缺少桌面共享模块：desktop/public/' + name);
    fs.copyFileSync(source, path.join(DIST, 'shared', name));
  }
  copyDir(path.join(DESKTOP_PUBLIC, 'game-assets'), path.join(DIST, 'game-assets'));

  const version = hashFiles([...listFiles(path.join(ROOT, 'src')), ...SHARED.map(name => path.join(DESKTOP_PUBLIC, name))]);
  const swPath = path.join(DIST, 'sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');
  if (!sw.includes('__BUILD_VERSION__')) fail('src/sw.js 缺少 __BUILD_VERSION__ 占位符');
  fs.writeFileSync(swPath, sw.replaceAll('__BUILD_VERSION__', version), 'utf8');
  fs.writeFileSync(path.join(DIST, 'build.json'), JSON.stringify({ version, builtAt: new Date().toISOString(), shared: SHARED }, null, 2), 'utf8');
  console.log(`手机版构建完成：dist/（版本 ${version}）`);
} catch (error) {
  if (!process.exitCode) console.error(error.stack || error);
}
