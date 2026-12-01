"use strict";
// API targets are declared separately from browser code to keep IPs/ports
// configurable, and to keep the UI requests on localhost (same-origin).
const fs = require('node:fs');
const path = require('node:path');
const examplePath = path.join(__dirname, '..', 'home-settings.example.json');
const localPath = path.join(__dirname, '..', 'home-settings.local.json');
const allowed = new Set([
  'publicApiUrl', 'publicApi2Url', 'vpnApi2Url', 'vpnReportHistorianUrl', 'gatewayApiUrl',
]);
function loadTargets() {
  const example = JSON.parse(fs.readFileSync(examplePath, 'utf8'));
  const overrides = fs.existsSync(localPath)
    ? JSON.parse(fs.readFileSync(localPath, 'utf8'))
    : {};
  return resolveTargets(example, overrides);
}
function resolveTargets(example, overrides) {
  for (const key of Object.keys(overrides)) {
    if (!allowed.has(key)) throw new Error(`Unknown key in home-settings.local.json: ${key}`);
  }
  const targets = { ...example, ...overrides };
  for (const [key, raw] of Object.entries(targets)) {
    if (typeof raw !== 'string') throw new Error(`Expected URL string for ${key}`);
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`Invalid protocol for ${key}`);
    if (!u.hostname || u.username || u.password || u.search || u.hash) {
      throw new Error(`Invalid backend URL for ${key} (no credentials, query or hash)`);
    }
    targets[key] = u.href.replace(/\/+$/, '');
  }
  return targets;
}
module.exports = { loadTargets, resolveTargets };
