import capabilities from "../../../config/output-formats.json";

export function protocolPrefix(node) {
  const scheme = node.original_link?.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1] || node.type?.replace("://", "");
  return scheme ? scheme.toLowerCase() + "://" : "";
}

export const FORMAT_PROTOCOL_SUPPORT = Object.fromEntries(
  capabilities.formats.map((format) => [format.key, format.protocols]),
);

// This matrix describes node export only; complete settings and chain support
// are declared separately by scope and chainProtocols.
export const FORMAT_ORDER = capabilities.formats
  .filter(format => format.scope !== "legacy-conversion")
  .map(format => format.key);

export const PROTOCOL_LABELS = {
  "ss://": "Shadowsocks",
  "ssr://": "ShadowsocksR",
  "vmess://": "VMess",
  "vless://": "VLESS",
  "trojan://": "Trojan",
  "anytls://": "AnyTLS",
  "socks://": "SOCKS",
  "hysteria2://": "Hysteria2",
  "hy2://": "HY2",
  "tuic://": "TUIC",
  "snell://": "Snell",
};

export function getAllProtocols() {
  const set = new Set();
  Object.values(FORMAT_PROTOCOL_SUPPORT).forEach((arr) =>
    arr.forEach((p) => set.add(p)),
  );
  return Array.from(set);
}

export function buildFormatMatrix() {
  const protocols = getAllProtocols();
  return protocols.map((protocol) => {
    const row = { protocol, label: PROTOCOL_LABELS[protocol] || protocol };
    FORMAT_ORDER.forEach((client) => {
      row[client] = FORMAT_PROTOCOL_SUPPORT[client].includes(protocol);
    });
    return row;
  });
}
