/**
 * Home/VPN mode: same original app calculations + the original office API2
 * and strict PDF reporting historian, routed via local dev proxy.
 * An authorized corporate VPN/network route is required for these services.
 */
export const environment = {
  production: false,
  API_URL: '/fleet-api',
  API2_URL: '/api2',
  REPORT_API_URL: '/report-historian',
};
