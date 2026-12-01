"use strict";
const { loadTargets } = require('./home-targets.cjs');

// Use Vite's rewrite callback directly so all development modes share the
// same prefix and backend base-path handling.
function route(prefix, endpoint) {
  const targetUrl = new URL(endpoint);
  const basePath = targetUrl.pathname.replace(/\/+$/, '');
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const from = new RegExp('^' + escape(prefix) + '(?=/|$)');
  return {
    target: targetUrl.origin,
    changeOrigin: true,
    secure: targetUrl.protocol === 'https:',
    ws: false,
    rewrite: (incomingPath) => {
      const queryIndex = incomingPath.indexOf('?');
      const pathname = queryIndex < 0 ? incomingPath : incomingPath.slice(0, queryIndex);
      const query = queryIndex < 0 ? '' : incomingPath.slice(queryIndex);
      const remaining = pathname.replace(from, '');
      // Normalize only the URL path; do not corrupt possible // inside query data.
      return (basePath + (remaining || '/')).replace(/\/{2,}/g, '/') + query;
    },
  };
}
function create(mode, config = loadTargets()) {
  if (!['public', 'vpn', 'office'].includes(mode)) throw new Error('Unsupported proxy mode');
  if (mode === 'office') {
    return {
      '/gateway/**': route('/gateway', config.gatewayApiUrl),
      '/report-historian/**': route('/report-historian', config.vpnReportHistorianUrl),
    };
  }
  const api2 = mode === 'vpn' ? config.vpnApi2Url : config.publicApi2Url;
  const proxies = {
    '/fleet-api/**': route('/fleet-api', config.publicApiUrl),
    '/api2/**': route('/api2', api2),
    '/gateway/**': route('/gateway', config.gatewayApiUrl),
  };
  if (mode === 'vpn') {
    proxies['/report-historian/**'] = route('/report-historian', config.vpnReportHistorianUrl);
  }
  return proxies;
}
module.exports = { route, create };
