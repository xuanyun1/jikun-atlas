'use strict';
const fs = require('node:fs');

function parseRva(value, label) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value)) return BigInt(value);
  throw Object.assign(Error(`采集配置中的 ${label} 不是有效的十六进制 RVA`), { code: 'CAPTURE_PROFILE_INVALID' });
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
    expectedSegmentSize: Number.isFinite(Number(source.expectedSegmentSize)) && Number(source.expectedSegmentSize) > 0 ? Number(source.expectedSegmentSize) : 109932544,
    verified: source.verified === true,
    note: source.note || '',
  };
  if (!/^[A-Za-z0-9_.-]+$/.test(profile.libraryName)) throw Object.assign(Error('采集配置中的 libraryName 无效'), { code: 'CAPTURE_PROFILE_INVALID' });
  return profile;
}

function loadConfig(configPath) {
  let value;
  try { value = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
  catch (error) { throw Object.assign(Error('采集配置无法读取：' + error.message), { code: 'CAPTURE_CONFIG_INVALID' }); }
  return value;
}

module.exports = { parseRva, publicProfile, resolveProfile, loadConfig };
