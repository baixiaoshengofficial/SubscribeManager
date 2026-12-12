const ApiError = require("../utils/ApiError");

// An automatic URL negotiates an existing serializer; it is not another
// client format. Explicit URLs always take precedence over client identity.
function resolveOutputFormat(format, userAgent = "") {
  if (format !== "auto") return format;
  const agent = String(userAgent).slice(0, 2048);
  if (/(?:^|[\s;(])(?:loon|quantumultx?|stash|surfboard|sing-box)(?:[\s/;)]|$)/i.test(agent))
    throw new ApiError(400, "当前尚未提供此客户端的自动导出，请选择固定格式");
  if (/surge/i.test(agent)) return "surge";
  if (/mihomo|clash|flclash|metacubex/i.test(agent)) return "mihomo";
  if (/v2rayn|v2rayng|shadowrocket/i.test(agent)) return "v2ray";
  if (/shadowsocks/i.test(agent)) return "shadowsocks";
  // Browsers and unidentified agents receive the complete workspace profile.
  return "mihomo";
}

module.exports = { resolveOutputFormat };
