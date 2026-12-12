const { enabledFlag } = require("./uri");

function surgeParameters(fields) {
  const values = Object.create(null);
  const positional = [];
  for (const field of fields) {
    const index = field.indexOf("=");
    if (index < 0) {
      positional.push(field.trim());
      continue;
    }
    const key = field.slice(0, index).trim();
    if (key) values[key] = field.slice(index + 1).trim();
  }
  return { values, positional };
}

function surgeTransport(values) {
  const host = values["ws-headers"]?.match(/^Host:\s*(.+)$/i)?.[1];
  return {
    "skip-cert-verify": enabledFlag(values["skip-cert-verify"]),
    alpn: values.alpn?.split(":"),
    ...(values.ws === "true" ? {
      network: "ws",
      "ws-opts": { path: values["ws-path"], headers: { Host: host } },
    } : {}),
  };
}

module.exports = { surgeParameters, surgeTransport };
