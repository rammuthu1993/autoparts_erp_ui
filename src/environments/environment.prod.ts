export const environment = {
  production: true,
  // Empty string uses same-origin reverse proxy (/api/v1/...) in HTTPS/production deployments.
  // Can be overridden at runtime via window.__AUTOPARTS_CONFIG__?.apiBaseUrl.
  apiBaseUrl: '',
};
