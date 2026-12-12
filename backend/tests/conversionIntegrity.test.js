const { ProtocolFactory } = require("../protocols/ProtocolFactory");
const {
  convertSubscription,
} = require("../utils/converters/subscriptionConverter");
const factory = new ProtocolFactory();
const auth = (value) => Buffer.from(value).toString("base64");

test.each(["aes-128-gcm", "aes-256-gcm", "chacha20-ietf-poly1305"])(
  "SS IPv6 round trips retain the %s cipher and literal password bytes",
  (method) => {
    const password = "p:a%2Fss@word";
    const link = `ss://${auth(method + ":" + password)}@[2001:db8::1]:443#IPv6`;
    const parsed = factory.parseNode(link);
    expect(parsed).toMatchObject({
      server: "2001:db8::1",
      port: 443,
      method,
      password,
    });
    for (const format of ["universal", "shadowsocks"])
      expect(
        factory.parseNode(factory.convertNodeFormat(parsed, format)),
      ).toMatchObject({ server: "2001:db8::1", method, password });
    const proxy = factory.convertNodeFormat(parsed, "clash");
    expect(proxy.cipher).toBe(method);
  },
);
test("SIP002 plugin parameters survive parsing, native conversion and URI export", () => {
  const plugin = "obfs-local;obfs=tls;obfs-host=cdn.example.com";
  const parsed = factory.parseNode(
    `ss://${auth("aes-128-gcm:password")}@example.com:443/?plugin=${encodeURIComponent(plugin)}#Plugin`,
  );
  const proxy = factory.convertNodeFormat(parsed, "clash");
  expect(proxy).toMatchObject({
    plugin: "obfs",
    "plugin-opts": { mode: "tls", host: "cdn.example.com" },
  });
  expect(
    factory.parseNode(factory.convertNodeFormat(parsed, "universal")),
  ).toMatchObject({ plugin: "obfs", pluginOpts: proxy["plugin-opts"] });
});
test("SOCKS5 alias, packed authentication and IPv6 survive URI export", () => {
  const link = `socks5://${auth("user:password:more")}@[2001:db8::2]:1080#SOCKS`;
  const parsed = factory.parseNode(link);
  expect(parsed).toMatchObject({
    username: "user",
    password: "password:more",
    server: "2001:db8::2",
    port: 1080,
  });
  expect(
    factory.parseNode(factory.convertNodeFormat(parsed, "universal")),
  ).toMatchObject({
    username: "user",
    password: "password:more",
    server: "2001:db8::2",
  });
});
test('Base64-wrapped HY2 links use the registered alias instead of becoming unknown input', () => {
  const { tryDecodeNodeContent, getNodeType } = require('../utils/validators/nodeParser');
  const link = 'hy2://password@example.com:443#HY2';
  expect(tryDecodeNodeContent(auth(link))).toBe(link);
  expect(getNodeType(link)).toBe('hy2');
  expect(factory.parseNode(link)).toMatchObject({ type: 'hysteria2://', password: 'password' });
});
test("a malformed node does not disappear into a successful partial conversion or expose its credentials", async () => {
  const content = `ss://${auth("aes-128-gcm:password")}@example.com:443#Valid\nunknown://private-credential@example.com:443`;
  await expect(convertSubscription(content, "clash")).rejects.toMatchObject({
    statusCode: 400,
  });
  await expect(convertSubscription(content, "clash")).rejects.not.toThrow(
    "private-credential",
  );
});
test.each(["trojan", "hysteria2", "anytls", "tuic"])(
  "%s credentials are decoded exactly once and IPv6 remains valid on export",
  (type) => {
    const { cleanNodeLink } = require("../utils/validators/nodeParser");
    const password = "p:a%2Fss@word";
    const credentials =
      (type === "tuic" ? "00000000-0000-4000-8000-000000000001:" : "") +
      encodeURIComponent(password);
    const original = `${type.toUpperCase()}://${credentials}@[2001:db8::3]:443#Credentials`;
    const link = cleanNodeLink(original);
    expect(link).toBe(original);
    const parsed = factory.parseNode(link);
    expect(parsed).toMatchObject({ password, server: "2001:db8::3" });
    const exported = factory.convertNodeFormat(parsed, "universal");
    expect(factory.parseNode(exported)).toMatchObject({
      password,
      server: "2001:db8::3",
    });
  },
);

test("the default Clash profile uses bundled rules offline and does not expose a controller", async () => {
  const yaml = require("js-yaml");
  const https = require("node:https");
  const network = jest.spyOn(https, "request").mockImplementation(() => {
    throw Error("Unexpected network access");
  });
  try {
    const text = await convertSubscription(
      `ss://${auth("aes-128-gcm:password")}@example.com:443#Offline`,
      "clash",
    );
    const config = yaml.load(text);
    expect(config.rules).toContain("DOMAIN-SUFFIX,lan,🎯 全球直连");
    expect(config["proxy-groups"].find(group => group.name === "🎯 全球直连").proxies[0]).toBe("DIRECT");
    expect(config.rules.length).toBeGreaterThan(1000);
    expect(config.dns).toBeUndefined();
    expect(config.tun).toBeUndefined();
    expect(config.proxies[0].name).toBe("Offline");
    expect(config["external-controller"]).toBeUndefined();
    expect(network).not.toHaveBeenCalled();
    require("node:fs").writeFileSync(
      "/tmp/sm-refactor-offline-clash.yaml",
      text,
    );
  } finally {
    network.mockRestore();
  }
});
test("filtering a Snell record never removes unrelated VLESS nodes before it", () => {
  const { filterSnellNodes } = require("../utils/converters/linkFilter");
  const first =
    "vless://00000000-0000-4000-8000-000000000001@example.com:443#VLESS";
  const last = `ss://${auth("aes-128-gcm:password")}@example.com:443#SS`;
  expect(
    filterSnellNodes(
      `${first}\nExample=snell,example.com,443,psk=secret\n${last}`,
    ),
  ).toBe(`${first}\n${last}`);
  const labeled = last + "#snell://example";
  expect(
    filterSnellNodes(`${labeled}\nExample = snell,example.com,443,psk=secret`),
  ).toBe(labeled);
});
test("subscription paths cannot shadow static assets or the version endpoint", () => {
  const { validateSubscriptionPath } = require("../utils/helpers");
  expect(validateSubscriptionPath("assets")).toBe(false);
  expect(validateSubscriptionPath("version")).toBe(false);
  expect(validateSubscriptionPath("daily-preview")).toBe(true);
});
test("node-only generation is deterministic and contains no default rule snapshot", async () => {
  const { ConversionService } = require("../services/conversionService");
  const service = new ConversionService();
  const content = `ss://${auth("aes-128-gcm:password")}@example.com:443#Stable`;
  const first = await service.convert(content, "clash", {
    useDefaultTemplate: false,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await service.convert(content, "clash", {
    useDefaultTemplate: false,
  });
  expect(first).toBe(second);
  const yaml = require("js-yaml");
  expect(yaml.load(first).rules).toEqual(["MATCH,节点选择"]);
  expect(yaml.load(first).dns).toBeUndefined();
});

test("Surge exports compatible nodes while preserving unsupported nodes in other formats", async () => {
  const valid = `ss://${auth("aes-128-gcm:password")}@example.com:443#SS`;
  const unsupported = "vless://00000000-0000-4000-8000-000000000001@example.com:443#VLESS";
  const mixed = valid + "\n" + unsupported;
  expect(await convertSubscription(mixed, "surge")).toBe(await convertSubscription(valid, "surge"));
  expect(await convertSubscription(mixed, "clash", null, { nodesOnly: true })).toContain("type: vless");
  await expect(convertSubscription(unsupported, "surge")).rejects.toThrow("没有 Surge 支持的可导出节点");
  await expect(convertSubscription(unsupported, "shadowsocks")).rejects.toThrow("没有可导出的 SS 节点");
  expect(await convertSubscription(valid + "\n" + unsupported, "shadowsocks")).toMatch(/^ss:\/\//);
});
