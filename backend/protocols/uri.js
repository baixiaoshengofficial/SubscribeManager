function uriHost(server) {
  const host = String(server).replace(/^\[|\]$/g, "");
  return host.includes(":") ? `[${host}]` : host;
}
function normalizeScheme(link) {
  return link.replace(/^[a-z][a-z0-9+.-]*:\/\//i, (scheme) =>
    scheme.toLowerCase(),
  );
}
function enabledFlag(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

module.exports = { uriHost, normalizeScheme, enabledFlag };
