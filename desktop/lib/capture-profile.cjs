'use strict';
// Desktop capture-profile settings (#15), adapted from mobile/collector/profile.cjs.
// RVA strings follow Android CaptureProfile.validRva: 0x-prefixed hex, 1-16 digits.
// Settings are validated and written back atomically to desktop/config.json.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_EXPECTED_SEGMENT_SIZE = 109989888;
const RVA_PATTERN = /^0[xX][0-9a-fA-F]{1,16}$/;
const LIBRARY_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

function invalid(message) {
  return Object.assign(Error(message), { code: 'CAPTURE_PROFILE_INVALID' });
}

function parseRva(value, label = 'RVA') {
  const example = label === 'gameAppRva' ? '0x7421248' : label === 'worldPrefabManagerRva' ? '0x73b2108' : '0x7421248';
  if (typeof value === 'bigint' && value >= 0n && value <= 0xffffffffffffffffn) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && RVA_PATTERN.test(value)) return BigInt(value);
  throw invalid(`采集配置中的 ${label} 不是有效的十六进制 RVA（格式示例：${example}）`);
}

function validLibraryName(value) {
  return typeof value === 'string' && LIBRARY_PATTERN.test(value);
}

function publicProfile(profile) {
  return {
    name: profile.name,
    label: profile.label,
    libraryName: profile.libraryName,
    gameAppRva: '0x' + profile.gameAppRva.toString(16),
    worldPrefabManagerRva: '0x' + profile.worldPrefabManagerRva.toString(16),
    expectedSegmentSize: profile.expectedSegmentSize,
    verified: profile.verified,
    note: profile.note,
  };
}

function resolveProfile(config, name) {
  const capture = config?.capture || {};
  const key = name || capture.profile || 'default';
  const source = capture.profiles?.[key];
  if (!source) throw Object.assign(Error('未找到实时采集结构配置：' + key), { code: 'CAPTURE_PROFILE_NOT_FOUND' });
  const profile = {
    name: key,
    label: source.label || key,
    libraryName: source.libraryName || 'libil2cpp.so',
    gameAppRva: parseRva(source.gameAppRva, 'gameAppRva'),
    worldPrefabManagerRva: parseRva(source.worldPrefabManagerRva, 'worldPrefabManagerRva'),
    expectedSegmentSize: Number.isFinite(Number(source.expectedSegmentSize)) && Number(source.expectedSegmentSize) > 0 ? Number(source.expectedSegmentSize) : DEFAULT_EXPECTED_SEGMENT_SIZE,
    verified: source.verified === true,
    note: source.note || '',
  };
  if (!validLibraryName(profile.libraryName)) throw invalid('采集配置中的 libraryName 无效（仅支持字母、数字、_ . -，最长 64 个字符）');
  return profile;
}

function loadConfig(configPath) {
  let value;
  try { value = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
  catch (error) { throw Object.assign(Error('采集配置无法读取：' + error.message), { code: 'CAPTURE_CONFIG_INVALID' }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(Error('采集配置根节点不是对象'), { code: 'CAPTURE_CONFIG_INVALID' });
  return value;
}

function writeAtomic(filePath, text) {
  const target = path.resolve(filePath);
  const temporary = path.join(path.dirname(target), '.' + path.basename(target) + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) try { fs.unlinkSync(temporary); } catch {}
  }
}

// Merge only gameAppRva/worldPrefabManagerRva/libraryName into
// capture.profiles.default; every other config section and field is preserved.
function saveProfile(configPath, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('采集结构设置无效');
  const clean = value => typeof value === 'string' ? value.trim() : value;
  const gameAppRva = parseRva(clean(input.gameAppRva), 'gameAppRva');
  const worldPrefabManagerRva = parseRva(clean(input.worldPrefabManagerRva), 'worldPrefabManagerRva');
  const libraryName = clean(input.libraryName);
  if (!validLibraryName(libraryName)) throw invalid('采集配置中的 libraryName 无效（仅支持字母、数字、_ . -，最长 64 个字符）');
  const config = loadConfig(configPath);
  const capture = config.capture && typeof config.capture === 'object' && !Array.isArray(config.capture) ? config.capture : {};
  const profiles = capture.profiles && typeof capture.profiles === 'object' && !Array.isArray(capture.profiles) ? capture.profiles : {};
  const current = profiles.default && typeof profiles.default === 'object' && !Array.isArray(profiles.default) ? profiles.default : {};
  const next = {
    ...config,
    capture: {
      ...capture,
      profiles: {
        ...profiles,
        default: {
          ...current,
          gameAppRva: '0x' + gameAppRva.toString(16),
          worldPrefabManagerRva: '0x' + worldPrefabManagerRva.toString(16),
          libraryName,
        },
      },
    },
  };
  writeAtomic(configPath, JSON.stringify(next, null, 2) + '\n');
  return { config: next, profile: resolveProfile(next, 'default') };
}

module.exports = { parseRva, publicProfile, resolveProfile, loadConfig, saveProfile, validLibraryName, DEFAULT_EXPECTED_SEGMENT_SIZE };
