const { testRules, condition } = require("../utils/templates/ruleTester");
const snapshot = {
  template: { defaultPolicy: "PROXY" },
  ruleSets: [
    {
      name: "本地规则",
      rules: [
        {
          type: "DOMAIN-SUFFIX",
          value: "ads.example",
          target: "REJECT",
          enabled: false,
        },
        { type: "DOMAIN-SUFFIX", value: "example.com", target: "服务节点" },
        {
          type: "IP-CIDR",
          value: "192.168.0.0/16",
          target: "DIRECT",
          options: ["no-resolve"],
        },
      ],
    },
  ],
};
test("matches enabled rules in order and resolves the template fallback", () => {
  expect(testRules(snapshot, { value: "www.example.com" })).toMatchObject({
    index: 1,
    target: "服务节点",
  });
  expect(testRules(snapshot, { value: "192.168.1.2" })).toMatchObject({
    index: 2,
    target: "DIRECT",
  });
  expect(testRules(snapshot, { value: "other.example" })).toMatchObject({
    status: "default",
    target: "代理选择",
  });
});
test("IPv6 and logical port conditions can be checked without network requests", () => {
  expect(condition("IP-CIDR6", "2001:db8::/32", { host: "2001:db8::1" })).toBe(
    true,
  );
  expect(
    condition("AND", "((NETWORK,UDP),(DST-PORT,443))", {
      host: "example.com",
      network: "udp",
      port: 443,
    }),
  ).toBe(true);
  expect(
    condition("AND", "((NETWORK,UDP),(DST-PORT,443))", {
      host: "example.com",
      network: "tcp",
    }),
  ).toBe(false);
});
test("cannot skip unknown client-dependent rules to claim a later match", () => {
  const data = {
    template: { defaultPolicy: "DIRECT" },
    ruleSets: [
      {
        name: "地理规则",
        rules: [
          { type: "GEOSITE", value: "cn", target: "DIRECT" },
          { type: "DOMAIN-SUFFIX", value: "example.com", target: "PROXY" },
        ],
      },
    ],
  };
  expect(testRules(data, { value: "www.example.com" })).toMatchObject({
    status: "unknown",
    index: 1,
  });
});

test("a website lookup reads the actual exported exception and default in order", () => {
  const { testPublishedRules } = require("../utils/templates/ruleTester");
  const content = `
rules:
  - DOMAIN,login.example.com,REJECT
  - DOMAIN-SUFFIX,example.com,DIRECT
  - MATCH,海外出口
`;
  expect(testPublishedRules(content, { value: "https://login.example.com/session" })).toMatchObject({ target: "REJECT", index: 1 });
  expect(testPublishedRules(content, { value: "example.com" })).toMatchObject({ target: "DIRECT", index: 2 });
  expect(testPublishedRules(content, { value: "other.example" })).toMatchObject({ target: "海外出口", rule: "MATCH" });
});
