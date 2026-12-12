const { resolveOutputFormat } = require("../services/subscriptionNegotiation");

test.each([
  ["mihomo/v1.19", "mihomo"], ["Clash.Meta/1.18", "mihomo"],
  ["ClashVergeRev/2.4", "mihomo"], ["FlClash/0.8", "mihomo"],
  ["v2rayN/7.0", "v2ray"], ["v2rayNG/1.9", "v2ray"],
  ["Shadowrocket/2.2", "v2ray"], ["Surge iOS/5.0", "surge"],
  ["Shadowsocks/1.0", "shadowsocks"], ["Mozilla/5.0", "mihomo"],
  ["", "mihomo"], ["v2rayN/7.0 mihomo/1.19", "mihomo"],
])("automatic format for %s is %s", (agent, format) => {
  expect(resolveOutputFormat("auto", agent)).toBe(format);
});
test.each(["Loon/3.0", "QuantumultX/1.0", "Stash/3.0", "sing-box/1.12"])("unsupported native %s does not receive a falsely compatible output", agent => {
  expect(() => resolveOutputFormat("auto", agent)).toThrow("尚未提供");
  expect(resolveOutputFormat("v2ray", agent)).toBe("v2ray");
});
