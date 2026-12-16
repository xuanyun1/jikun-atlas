'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { captureDetails } = require('../../desktop/lib/capture-details.cjs');
const { buildSnapshotMap } = require('../../desktop/lib/snapshots.cjs');
const { resolveProfile, publicProfile } = require('./profile.cjs');
const { findGamePid, createLocalReader } = require('./local-memory.cjs');
const { createMobileSession } = require('./probe.cjs');

function captureSupport({ platform = process.platform, getuid = process.getuid, procRoot = '/proc' } = {}) {
  if (!['android', 'linux'].includes(platform)) return { supported: false, reason: '请在手机本机的采集服务中运行（Termux + Node + Root）' };
  if (!fs.existsSync(path.join(procRoot, 'self', 'maps'))) return { supported: false, reason: '当前系统没有可读取的 /proc 内存映射' };
  if (typeof getuid === 'function' && getuid() !== 0) return { supported: false, reason: '需要以 root 身份运行采集服务（Termux：su -c 启动）' };
  return { supported: true, reason: null };
}

async function captureFromSession({ session, device, profile, details = captureDetails } = {}) {
  if (!session || !device || !profile) throw Error('采集参数不完整');
  const probe = await session.probe();
  const terrain = await session.terrain(probe);
  const extra = await details(session, terrain);
  const result = { ...terrain, ...extra };
  const map = buildSnapshotMap(device, result);
  const after = await session.probe();
  if (after.worldKey !== probe.worldKey) throw Object.assign(Error('采集期间世界已切换，请重试'), { code: 'WORLD_CHANGED' });
  return { map, probe: { worldKey: probe.worldKey, base: probe.base, width: probe.width, height: probe.height, levelType: probe.levelType } };
}

async function captureOnDevice({ config, profileName, findPid = findGamePid, readerFactory = createLocalReader, details } = {}) {
  const support = captureSupport();
  if (!support.supported) throw Object.assign(Error(support.reason), { code: 'CAPTURE_UNSUPPORTED' });
  const capture = config?.capture || {};
  if (capture.enabled === false) throw Object.assign(Error('实时采集已在 config.json 中关闭'), { code: 'CAPTURE_DISABLED' });
  const profile = resolveProfile(config, profileName || capture.profile);
  const pid = findPid({ procRoot: '/proc', packageName: capture.package || 'com.tencent.dontstarve' });
  const reader = readerFactory({ pid, packageName: capture.package || 'com.tencent.dontstarve' });
  try {
    const session = createMobileSession({ reader, profile, serial: config.deviceId || 'mobile-local', pid });
    return await captureFromSession({
      session,
      device: { id: config.deviceId || 'mobile-local', name: config.deviceName || '本机采集' },
      profile,
      details,
    });
  } finally {
    try { reader.close?.(); } catch {}
  }
}

module.exports = { captureSupport, captureFromSession, captureOnDevice };
