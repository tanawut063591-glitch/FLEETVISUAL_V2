'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { create, route } = require('./proxy-factory.cjs');
const { loadTargets, resolveTargets } = require('./home-targets.cjs');
const defaults = require('../home-settings.example.json');
const workspace = require('../angular.json');

test('home-public and office development configurations both proxy the same gateway', () => {
  const serve = workspace.projects['solaris-app'].architect.serve;
  const home = require('../' + serve.configurations['home-public'].proxyConfig);
  const office = require('../' + serve.options.proxyConfig);
  const expected = new URL(loadTargets().gatewayApiUrl);
  for (const proxies of [home, office]) {
    const gateway = proxies['/gateway/**'];
    assert.equal(gateway.target, expected.origin);
    assert.equal(gateway.changeOrigin, true);
    assert.equal(typeof gateway.rewrite, 'function');
    assert.equal(gateway.rewrite('/gateway/settings/user-access'),
      expected.pathname.replace(/\/+$/, '') + '/settings/user-access');
    assert.equal(gateway.pathRewrite, undefined);
  }
});

test('gateway rewriting preserves account IDs, query values, and configured base path', () => {
  const config = resolveTargets(defaults, { gatewayApiUrl: 'https://gateway.example.test/api/v1/' });
  for (const mode of ['public', 'vpn', 'office']) {
    const gateway = create(mode, config)['/gateway/**'];
    assert.equal(gateway.target, 'https://gateway.example.test');
    assert.equal(gateway.secure, true);
    assert.equal(gateway.rewrite('/gateway/settings/accounts/a%2Fb?next=https://example.test//a'),
      '/api/v1/settings/accounts/a%2Fb?next=https://example.test//a');
    assert.equal(gateway.rewrite('/gateway'), '/api/v1/');
  }
});

test('route strips only a complete prefix and preserves URL-encoded paths', () => {
  const proxy = route('/gateway', 'http://localhost:8999');
  assert.equal(proxy.rewrite('/gateway/settings/user-access/user%20one'), '/settings/user-access/user%20one');
  assert.equal(proxy.rewrite('/gateway2/settings/user-access'), '/gateway2/settings/user-access');
  assert.equal(proxy.rewrite('/gateway?value=a//b'), '/?value=a//b');
  assert.equal(proxy.secure, false);
});

test('existing public, VPN, and office data routes retain their destinations', () => {
  const config = resolveTargets(defaults, {});
  const home = create('public', config);
  const vpn = create('vpn', config);
  const office = create('office', config);
  assert.equal(home['/fleet-api/**'].target, 'https://fleetvisual.com');
  assert.equal(home['/api2/**'].rewrite('/api2/getdata?path=a//b'), '/api/getdata?path=a//b');
  assert.equal(home['/report-historian/**'], undefined);
  assert.equal(vpn['/api2/**'].target, 'http://192.168.14.11:8900');
  for (const proxies of [vpn, office]) {
    assert.equal(proxies['/report-historian/**'].target, 'http://192.168.14.41:8900');
    assert.equal(proxies['/report-historian/**'].rewrite('/report-historian/report'), '/report');
  }
  assert.equal(office['/api2/**'], undefined);
});

test('gateway overrides accept HTTP(S) and reject credentials or URL query data', () => {
  assert.equal(resolveTargets(defaults, { gatewayApiUrl: 'http://localhost:8999/' }).gatewayApiUrl,
    'http://localhost:8999');
  for (const gatewayApiUrl of [
    'ftp://gateway.example.test',
    'https://user:secret@gateway.example.test',
    'https://gateway.example.test?token=value',
    'https://gateway.example.test#fragment',
    'not a URL',
    8999,
  ]) {
    assert.throws(() => resolveTargets(defaults, { gatewayApiUrl }));
  }
  assert.throws(() => resolveTargets(defaults, { unknownTarget: 'https://example.test' }), /Unknown key/);
  assert.throws(() => create('unsupported', defaults), /Unsupported proxy mode/);
});

test('installed Angular proxy loader matches and rewrites nested user-access requests', async () => {
  const path = require('node:path');
  const { loadProxyConfiguration } = require('../node_modules/@angular/build/src/utils/load-proxy-config.js');
  for (const file of ['tools/proxy.home-public.cjs', 'tools/proxy.office.cjs']) {
    const normalized = await loadProxyConfiguration(path.join(__dirname, '..'), file);
    const gatewayEntry = Object.entries(normalized).find(([pattern]) =>
      new RegExp(pattern).test('/gateway/settings/user-access/example'));
    assert.ok(gatewayEntry, file + ' must match nested user-access URLs');
    assert.equal(gatewayEntry[1].rewrite('/gateway/settings/user-access/example'),
      new URL(loadTargets().gatewayApiUrl).pathname.replace(/\/+$/, '') + '/settings/user-access/example');
  }
});
