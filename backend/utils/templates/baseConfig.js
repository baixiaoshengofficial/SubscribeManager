const publishedKeys = new Set([
  "port", "socks-port", "mixed-port", "redir-port", "tproxy-port",
  "hosts", "dns", "tun", "sniffer", "profile", "tcp-concurrent", "unified-delay",
  "find-process-mode", "global-client-fingerprint", "geodata-mode", "geodata-loader",
]);

const safeBaseKeys = [
  ...publishedKeys,
  "allow-lan", "bind-address", "mode", "log-level", "ipv6", "external-controller", "secret",
];

function publishedBaseConfig(base) {
  return Object.fromEntries(Object.entries(base || {}).filter(([key]) => publishedKeys.has(key)));
}

module.exports = { safeBaseKeys, publishedBaseConfig };
