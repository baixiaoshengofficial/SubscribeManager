const {
  proposalFor,
  unsupportedReason,
  normalizeRule,
} = require("../utils/templates/ruleCompatibility");
const rules = require("./fixtures/legacyUrlRules.json");
const proposals = rules.map(proposalFor).filter(Boolean);
test("all eight legacy expressions have native replacements and unknown patterns are never discarded", () => {
  expect(proposals).toHaveLength(8);
  const unresolved = rules.filter((rule) => !proposalFor(rule));
  expect(unresolved).toHaveLength(0);
  for (const rule of unresolved) expect(unsupportedReason(rule)).toBeTruthy();
  expect(
    proposalFor({ type: "URL-REGEX", value: "https://arbitrary.example/path" }),
  ).toBeNull();
  expect(
    proposalFor({
      ...rules.find((rule) => proposalFor(rule)),
      options: ["src"],
    }),
  ).toBeNull();
});
test.each(rules)(
  "converts $value once and retains the original expression and destination",
  (rule) => {
    const converted = normalizeRule(rule);
    expect(converted.unsupported).toBe(false);
    expect(converted.type).not.toBe("URL-REGEX");
    expect(converted.target).toBe(rule.target);
    expect(converted.enabled).toBe(true);
    expect(converted.compatibility.original.value).toBe(rule.value);
    expect(normalizeRule(converted)).toEqual(converted);
  },
);
test("fixed HTTP hosts can be converted, while malformed host patterns remain available for correction", () => {
  expect(
    normalizeRule({
      type: "URL-REGEX",
      value: "^https://legacy.example/video",
      target: "PROXY",
      enabled: true,
    }),
  ).toMatchObject({
    type: "DOMAIN",
    value: "legacy.example",
    target: "PROXY",
    enabled: true,
  });
  expect(
    proposalFor({
      type: "URL-REGEX",
      value: "^https://(foo|bar).example/path",
    }),
  ).toBeNull();
  expect(
    normalizeRule({
      type: "URL-REGEX",
      value: "^http://legacy.example/video",
      target: "DIRECT",
      enabled: true,
    }),
  ).toMatchObject({ type: "DOMAIN", value: "legacy.example" });
  const raw = rules[0];
  expect(
    normalizeRule({
      ...raw,
      enabled: false,
      disabledReason: "Mihomo 不支持 URL-REGEX；旧版内置停用项",
    }).enabled,
  ).toBe(true);
  expect(
    normalizeRule({ ...raw, enabled: false, disabledReason: "用户停用" })
      .enabled,
  ).toBe(false);
});
test.each([
  [
    "百度相关服务",
    ["api.baidu.com", "api.map.baidu.com", "ulog.imap.n.shifen.com"],
    ["evilbaidu.com", "api.baidu.com.evil.com", "example.com/api.baidu.com"],
  ],
  [
    "360 相关域名",
    ["360.cn", "s.360.com", "image.qhimg.com", "yunpan.cn"],
    ["fake360.com", "360.com.evil.com", "example.com/360.cn"],
  ],
  [
    "360 与 so 域名",
    ["360.cn", "www.so.com"],
    ["qihoo.com", "notso.com", "so.com.evil.com"],
  ],
  [
    "Xbox 资源域名",
    ["assets1.xboxlive.com", "assets123.xboxlive.cn"],
    [
      "assets.xboxlive.com",
      "assets1.xboxlive.com.evil.com",
      "example.com/assets1.xboxlive.com",
    ],
  ],
])(
  "%s keeps the reviewed host boundaries and original destination",
  (label, yes, no) => {
    const proposal = proposals.find((item) => item.label === label);
    const original = rules.find((rule) => rule.id === proposal.id);
    expect(proposal.target).toBe(original.target);
    expect(proposal.change).toContain("不再");
    expect(proposal.replacement.type).toBe("DOMAIN-REGEX");
    const regex = new RegExp(proposal.replacement.value);
    for (const host of yes) expect(regex.test(host)).toBe(true);
    for (const host of no) expect(regex.test(host)).toBe(false);
  },
);
