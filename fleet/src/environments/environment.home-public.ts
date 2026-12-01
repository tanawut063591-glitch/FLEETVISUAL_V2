/**
 * Home/public mode: same Angular UI; data comes from authorized public backend.
 * This mode does not promise PDF parity with the office reporting historian.
 */
export const environment = {
  production: false,
  API_URL: '/fleet-api',
  API2_URL: '/api2',
  // Avoid pretending a public historian is the office PDF historian.
  REPORT_API_URL: '/api2',
};
