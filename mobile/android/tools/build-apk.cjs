'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ANDROID_DIR = path.resolve(__dirname, '..');
const MOBILE_DIR = path.resolve(ANDROID_DIR, '..');
const PROJECT_DIR = path.resolve(MOBILE_DIR, '..');
const BUILD = path.join(ANDROID_DIR, 'build');
const ASSETS = path.join(BUILD, 'assets');
const OUTPUT = path.join(ANDROID_DIR, 'fullmapvision-mobile.apk');
const MANIFEST = path.join(ANDROID_DIR, 'AndroidManifest.xml');
const MIN_SDK = '26';
const TARGET_SDK = '34';

function fail(message) {
  console.error('Android 构建失败：' + message);
  process.exit(1);
}
function log(...values) { console.log(...values); }
function exists(target) { try { return fs.existsSync(target); } catch { return false; } }
function findJdkHome() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  for (const base of ['D:/AndroidBuildTools/jdk17', 'C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium', 'C:/Program Files/Microsoft']) {
    if (!exists(base)) continue;
    candidates.push(base);
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory()) candidates.push(path.join(base, entry.name));
    }
  }
  const found = candidates.find(candidate => exists(path.join(candidate, 'bin', 'javac.exe')) && exists(path.join(candidate, 'bin', 'java.exe')));
  if (!found) fail('未找到 JDK 17+。请设置 JAVA_HOME 指向已安装的 JDK 17 或更新版本。');
  return found;
}
function findSdkRoot() {
  const candidates = [process.env.ANDROID_SDK_ROOT, process.env.ANDROID_HOME, 'D:/AndroidBuildTools/sdk'];
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  const found = candidates.filter(Boolean).find(candidate => exists(path.join(candidate, 'platforms')) && exists(path.join(candidate, 'build-tools')));
  if (!found) fail('未找到 Android SDK。请设置 ANDROID_SDK_ROOT，并安装 platforms;android-34 与 build-tools;34.0.0。');
  return found;
}
function versionParts(value) { return value.split(/[.-]/).map(part => parseInt(part, 10) || 0); }
function compareVersions(a, b) {
  const left = versionParts(a), right = versionParts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const delta = (left[i] || 0) - (right[i] || 0);
    if (delta) return delta;
  }
  return 0;
}
function findBuildTools(sdk) {
  const base = path.join(sdk, 'build-tools');
  const dirs = fs.readdirSync(base).filter(name => exists(path.join(base, name, 'aapt2.exe')) && exists(path.join(base, name, 'lib', 'd8.jar')) && exists(path.join(base, name, 'lib', 'apksigner.jar'))).sort(compareVersions);
  if (!dirs.length) fail('Android SDK 缺少 build-tools（需要 aapt2、d8、apksigner、zipalign）。');
  return path.join(base, dirs[dirs.length - 1]);
}
function findPlatform(sdk) {
  const base = path.join(sdk, 'platforms');
  const dirs = fs.readdirSync(base).filter(name => exists(path.join(base, name, 'android.jar'))).sort(compareVersions);
  if (!dirs.length) fail('Android SDK 缺少平台 android.jar。');
  const preferred = dirs.find(name => name === 'android-' + TARGET_SDK) || dirs.filter(name => /^android-\d+$/.test(name)).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])).pop() || dirs[dirs.length - 1];
  return path.join(base, preferred, 'android.jar');
}
function run(command, args, environment) {
  log('>', path.basename(command), args.filter(value => !String(value).includes(path.sep) || value.length < 90).slice(0, 8).join(' '));
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: PROJECT_DIR, env: environment });
  if (result.error) fail(path.basename(command) + ' 无法执行：' + result.error.message);
  if (result.status !== 0) fail(path.basename(command) + ' 退出码 ' + result.status);
}
function capture(command, args, environment) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', cwd: PROJECT_DIR, env: environment });
  if (result.error) fail(path.basename(command) + ' 无法执行：' + result.error.message);
  if (result.status !== 0) fail(path.basename(command) + ' 退出码 ' + result.status + '\n' + (result.stderr || ''));
  return result.stdout;
}
function runQuiet(command, args, environment, label) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', cwd: PROJECT_DIR, env: environment });
  if (result.error) fail(path.basename(command) + ' 无法执行：' + result.error.message);
  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    fail((label || path.basename(command)) + ' 退出码 ' + result.status);
  }
}
function listFiles(directory) {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(full)); else result.push(full);
  }
  return result;
}
function posix(value) { return value.split(path.sep).join('/'); }

function main() {
  const jdk = findJdkHome();
  const sdk = findSdkRoot();
  const buildTools = findBuildTools(sdk);
  const androidJar = findPlatform(sdk);
  const java = path.join(jdk, 'bin', 'java.exe');
  const javac = path.join(jdk, 'bin', 'javac.exe');
  const jar = path.join(jdk, 'bin', 'jar.exe');
  const keytool = path.join(jdk, 'bin', 'keytool.exe');
  const aapt2 = path.join(buildTools, 'aapt2.exe');
  const zipalign = path.join(buildTools, 'zipalign.exe');
  const d8Jar = path.join(buildTools, 'lib', 'd8.jar');
  const apksignerJar = path.join(buildTools, 'lib', 'apksigner.jar');
  const environment = { ...process.env, JAVA_HOME: jdk, ANDROID_SDK_ROOT: sdk, PATH: path.join(jdk, 'bin') + path.delimiter + (process.env.PATH || '') };
  log('JDK:', jdk);
  log('SDK:', sdk);
  log('build-tools:', buildTools);

  // 1. Rebuild the shared PWA and embed it as assets/www.
  run(process.execPath, [path.join(MOBILE_DIR, 'scripts', 'prepare.cjs')], environment);
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(path.join(ASSETS, 'www'), { recursive: true });
  fs.cpSync(path.join(MOBILE_DIR, 'dist'), path.join(ASSETS, 'www'), { recursive: true, force: true });
  fs.copyFileSync(path.join(MOBILE_DIR, 'config.json'), path.join(ASSETS, 'config.json'));
  fs.copyFileSync(path.join(PROJECT_DIR, 'desktop', 'lib', 'ground-definitions.json'), path.join(ASSETS, 'ground-definitions.json'));
  fs.copyFileSync(path.join(ANDROID_DIR, 'assets', 'probe.sh'), path.join(ASSETS, 'probe.sh'));
  const iconDir = path.join(ANDROID_DIR, 'res', 'mipmap-xxxhdpi');
  fs.mkdirSync(iconDir, { recursive: true });
  fs.copyFileSync(path.join(MOBILE_DIR, 'assets', 'icons', 'icon-192.png'), path.join(iconDir, 'ic_launcher.png'));

  // 2. Compile and link Android resources.
  const resZip = path.join(BUILD, 'res.zip');
  const genDir = path.join(BUILD, 'gen');
  run(aapt2, ['compile', '--dir', posix(path.join(ANDROID_DIR, 'res')), '-o', posix(resZip)], environment);
  run(aapt2, ['link', '-o', posix(path.join(BUILD, 'app-linked.apk')), '-I', posix(androidJar), '--manifest', posix(MANIFEST), '--java', posix(genDir), '--min-sdk-version', MIN_SDK, '--target-sdk-version', TARGET_SDK, posix(resZip)], environment);

  // 3. Compile Java, dex it and add classes.dex to the APK.
  const classes = path.join(BUILD, 'classes');
  fs.mkdirSync(classes, { recursive: true });
  const sources = [
    ...listFiles(path.join(ANDROID_DIR, 'java')).filter(file => file.endsWith('.java')),
    path.join(genDir, 'com', 'fullmapvision', 'mobile', 'R.java'),
  ];
  runQuiet(javac, ['-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options', '-classpath', androidJar, '-d', classes, ...sources], environment, 'javac');
  const classesJar = path.join(BUILD, 'classes.jar');
  run(jar, ['cf', classesJar, '-C', classes, '.'], environment);
  const dexDir = path.join(BUILD, 'dex');
  fs.mkdirSync(dexDir, { recursive: true });
  run(java, ['-cp', d8Jar, 'com.android.tools.r8.D8', '--min-api', MIN_SDK, '--lib', androidJar, '--output', dexDir, classesJar], environment);
  const apkUnaligned = path.join(BUILD, 'app-unaligned.apk');
  const dexFile = path.join(dexDir, 'classes.dex');
  const toolClasses = path.join(BUILD, 'tool-classes');
  fs.mkdirSync(toolClasses, { recursive: true });
  run(javac, ['-encoding', 'UTF-8', '-d', toolClasses, path.join(__dirname, 'PackageTool.java')], environment);
  run(java, ['-cp', toolClasses, 'PackageTool', path.join(BUILD, 'app-linked.apk'), dexFile, ASSETS, apkUnaligned], environment);

  // 4. Align, sign and verify.
  const apkAligned = path.join(BUILD, 'app-aligned.apk');
  run(zipalign, ['-f', '-p', '4', apkUnaligned, apkAligned], environment);
  const keystore = path.join(ANDROID_DIR, 'debug.keystore');
  if (!exists(keystore)) {
    runQuiet(keytool, ['-genkeypair', '-keystore', keystore, '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Android Debug,O=Android,C=US', '-storetype', 'PKCS12', '-noprompt'], environment, 'keytool');
  }
  if (exists(OUTPUT)) fs.rmSync(OUTPUT);
  run(java, ['-jar', apksignerJar, 'sign', '--ks', keystore, '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', OUTPUT, apkAligned], environment);
  run(java, ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', OUTPUT], environment);
  const badging = capture(aapt2, ['dump', 'badging', OUTPUT], environment);
  for (const line of badging.split(/\r?\n/).filter(value => /^(package:|sdkVersion:|targetSdkVersion:|application-label:|launchable-activity:|uses-permission:)/.test(value))) log(line);
  log('APK 已生成：' + OUTPUT + '（' + (fs.statSync(OUTPUT).size / 1024 / 1024).toFixed(1) + ' MB）');
}

try { main(); }
catch (error) { fail(error.stack || String(error)); }
