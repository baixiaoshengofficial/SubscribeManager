const yaml = require("js-yaml");
const { compileMihomo } = require("../services/configuration/mihomoCompiler");

function snapshot(template = {}, settings = {}) {
  return {
    subscription: { id: 1 },
    nodes: ["香港 HK", "台湾 TW", "美国 US"].map((name, index) => ({ id: index + 1, name, enabled: 1 })),
    inventory: [],
    settings: { chains: [], rules: "", templateId: "local", ...settings },
    localTemplate: {
      template: { defaultPolicy: "PROXY", policyGroups: [], ...template },
      ruleSets: [],
    },
  };
}
const compile = state => yaml.load(compileMihomo(state, {
  mapNode: node => ({ type: "ss", server: `node${node.id}.example.com`, port: 443, cipher: "aes-128-gcm", password: "example" }),
}));

test.each([undefined, false, true])("legacy dns=%s cannot activate TUN, create a DNS group or override ordered rules", dns => {
  const state = snapshot({}, { dns, rules: "DST-PORT,53,DIRECT" });
  const before = JSON.stringify(state);
  const config = compile(state);
  expect(config.dns).toBeUndefined();
  expect(config.tun).toBeUndefined();
  expect(config["proxy-groups"].map(group => group.name)).toEqual(["代理选择"]);
  expect(config.rules[0]).toBe("DST-PORT,53,DIRECT");
  expect(config.rules).not.toContain("DST-PORT,853,REJECT");
  expect(JSON.stringify(state)).toBe(before);
});

test.each([
  { dns: { enable: true, nameserver: ["https://dns.example/dns-query"], "nameserver-policy": { "+.example.com": "223.5.5.5" } } },
  { tun: { enable: false, stack: "system" } },
  { tun: { enable: true, stack: "mixed", "auto-route": true } },
  { dns: { enable: false }, tun: { enable: false } },
])("explicit source DNS and TUN fields remain independent: %j", baseConfig => {
  const state = snapshot({ baseConfig });
  const before = JSON.stringify(state);
  const config = compile(state);
  expect(config.dns).toEqual(baseConfig.dns);
  expect(config.tun).toEqual(baseConfig.tun);
  expect(config.rules).not.toContain("DST-PORT,53,REJECT");
  expect(JSON.stringify(state)).toBe(before);
});

test("template routing uses its own selectors and includes chains by exit region without changing rule priority", () => {
  const group = (name, selectors) => ({ name, type: "select", selectors });
  const state = snapshot({
    defaultPolicy: "漏网之鱼",
    policyGroups: [
      group("手动切换", [".*"]), group("节点选择", ["[]手动切换"]),
      group("香港节点", ["HK"]), group("台湾节点", ["TW"]),
      group("漏网之鱼", ["[]节点选择", "[]DIRECT"]),
    ],
  }, {
    chains: [{ id: "hk-tw", autoName: true, enabled: true, stages: [{ nodeIds: [1], strategy: "select" }, { nodeIds: [2], strategy: "select" }] }],
    rules: "DOMAIN,custom.example,DIRECT",
  });
  state.localTemplate.ruleSets = [{ name: "应用", rules: [{ type: "DOMAIN-SUFFIX", value: "app.example", target: "节点选择" }] }];
  const config = compile(state);
  const groups = new Map(config["proxy-groups"].map(group => [group.name, group]));
  expect(groups.has("代理选择")).toBe(false);
  expect(groups.has("DNS 代理")).toBe(false);
  expect(groups.get("手动切换").proxies).toContain("香港 HK → 台湾 TW");
  expect(groups.get("台湾节点").proxies).toContain("香港 HK → 台湾 TW");
  expect(groups.get("香港节点").proxies).not.toContain("香港 HK → 台湾 TW");
  expect(groups.get("节点选择").proxies).toEqual(["手动切换"]);
  expect(groups.get("漏网之鱼").proxies).toEqual(["节点选择", "DIRECT"]);
  expect(groups.has("代理链")).toBe(false);
  expect(config.proxies.find(proxy => proxy.name === "香港 HK → 台湾 TW")["dialer-proxy"]).toBe("香港 HK");
  expect(config.rules.slice(0, 2)).toEqual(["DOMAIN,custom.example,DIRECT", "DOMAIN-SUFFIX,app.example,节点选择"]);
  expect(config.rules.at(-1)).toBe("MATCH,漏网之鱼");
});

test("explicit template bindings remain authoritative rather than receiving chains automatically", () => {
  const state = snapshot({ policyGroups: [{ name: "应用", type: "select", selectors: [".*"] }] }, {
    bindings: { 应用: ["node:1"] },
    chains: [{ id: "route", name: "自定义线路", enabled: true, stages: [{ nodeIds: [1], strategy: "select" }, { nodeIds: [2, 3], strategy: "select" }] }],
  });
  expect(compile(state)["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["香港 HK"]);
});

test.each(["ATT|HGC|Alice|home", "ATT|HGC|HKBN|Alice|home"])(
  "residential selectors only match providers configured by the template (%s)",
  providers => {
    const state = snapshot({
      policyGroups: [{
        name: "🏡 家宽节点",
        type: "select",
        selectors: [`(?i)(家宽|住宅|(^|[^A-Za-z])(${providers})([^A-Za-z]|$))`],
        nodeFilter: { exclude: ["中转"] },
      }],
    });
    state.nodes = ["香港 HKBN", "台湾 HiNet", "香港 HGC", "NHKBN", "hinetlab", "中转 HKBN"].map(
      (name, index) => ({ id: index + 1, name, enabled: 1 }),
    );
    const members = () => compile(state)["proxy-groups"].find(group => group.name === "🏡 家宽节点").proxies;
    expect(members()).toEqual(providers.includes("HKBN") ? ["香港 HKBN", "香港 HGC"] : ["香港 HGC"]);
    state.settings.bindings = { "🏡 家宽节点": ["node:4"] };
    expect(members()).toEqual(["NHKBN"]);
  },
);

test("an actual template selector named 代理选择 is kept without a duplicate synthetic selector", () => {
  const config = compile(snapshot({ policyGroups: [{ name: "代理选择", type: "select", selectors: [".*"] }] }));
  expect(config["proxy-groups"].filter(group => group.name === "代理选择")).toHaveLength(1);
  expect(config.rules.at(-1)).toBe("MATCH,代理选择");
});

test("an explicitly configured DNS selector is preserved and may refer to the fallback selector", () => {
  const config = compile(snapshot({
    defaultPolicy: "DIRECT",
    baseConfig: { dns: { enable: true, nameserver: ["https://dns.example/dns-query#DNS 代理"] } },
    policyGroups: [{ name: "DNS 代理", type: "select", selectors: ["[]PROXY"] }],
  }));
  expect(config["proxy-groups"].find(group => group.name === "DNS 代理").proxies).toEqual(["代理选择"]);
  expect(config["proxy-groups"].find(group => group.name === "代理选择")).toBeDefined();
  expect(config.tun).toBeUndefined();
});

test("a DNS resolver explicitly using 代理选择 keeps that selector even when default traffic is direct", () => {
  const config = compile(snapshot({ defaultPolicy: "DIRECT", baseConfig: { dns: { enable: true, nameserver: ["https://dns.example/dns-query#代理选择"] } } }));
  expect(config["proxy-groups"].find(group => group.name === "代理选择")).toBeDefined();
});

const fixedChain = (id, entry, exit) => ({
  id, enabled: true, autoName: true,
  stages: [entry, exit].map(id => ({ nodeIds: [id], strategy: "select" })),
});

test("legacy chain groups expand into individually selectable chain nodes", () => {
  const state = snapshot({
    defaultPolicy: "应用", chainGroup: "代理链",
    policyGroups: [
      { name: "代理链", type: "select", selectors: ["[]REJECT"] },
      { name: "手动切换", type: "select", selectors: [".*", "[]代理链"] },
      { name: "应用", type: "select", selectors: ["[]手动切换", "[]DIRECT", "[]代理链"] },
      { name: "直连", type: "select", selectors: ["[]DIRECT"] },
      { name: "拦截", type: "select", selectors: ["[]REJECT", "[]DIRECT"] },
      { name: "自动测速", type: "url-test", selectors: [".*"] },
    ],
  }, { chains: [fixedChain("hk-tw", 1, 2), fixedChain("tw-us", 2, 3), { ...fixedChain("off", 3, 1), enabled: false }] });
  const config = compile(state), groups = new Map(config["proxy-groups"].map(group => [group.name, group]));
  const names = ["香港 HK → 台湾 TW", "台湾 TW → 美国 US"];
  expect(groups.has("代理链")).toBe(false);
  expect(groups.get("应用").proxies).toEqual(["手动切换", "DIRECT", ...names]);
  expect(groups.get("手动切换").proxies).toEqual(["香港 HK", "台湾 TW", "美国 US", ...names]);
  expect(groups.get("直连").proxies).toEqual(["DIRECT"]);
  expect(groups.get("拦截").proxies).toEqual(["REJECT", "DIRECT"]);
  expect(groups.get("自动测速").proxies).not.toContain("代理链");
  for (const name of names) {
    expect(groups.has(name)).toBe(false);
    expect(config.proxies.find(proxy => proxy.name === name)["dialer-proxy"]).toBeDefined();
  }
  require("node:fs").writeFileSync("/tmp/sm-chain-selector-fixed.yaml", yaml.dump(config));
});

test("legacy semantic bindings resolve directly to chains regardless of the old selector name", () => {
  const state = snapshot({
    defaultPolicy: "应用", chainGroup: "线路出口",
    policyGroups: [
      { name: "代理链", type: "select", selectors: ["[]DIRECT"] },
      { name: "线路出口", type: "select", selectors: ["[]REJECT"] },
      { name: "应用", type: "select", selectors: [".*"] },
    ],
  }, { chains: [fixedChain("route", 1, 2)], bindings: { 应用: ["system:chains"] } });
  let config = compile(state);
  expect(config["proxy-groups"].find(group => group.name === "代理链").proxies).toEqual(["DIRECT"]);
  expect(config["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["香港 HK → 台湾 TW"]);
  expect(config["proxy-groups"].find(group => group.name === "线路出口")).toBeUndefined();
  state.localTemplate.template.chainGroup = "改名后的线路";
  state.localTemplate.template.policyGroups[1].name = "改名后的线路";
  config = compile(state);
  expect(config["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["香港 HK → 台湾 TW"]);
});

test("the shared selector can be targeted by custom rules and template selectors", () => {
  const state = snapshot({
    defaultPolicy: "代理链", chainGroup: "代理链",
    policyGroups: [{ name: "代理链", type: "select", selectors: ["[]REJECT"] }, { name: "应用", type: "select", selectors: ["[]代理链"] }],
  }, { chains: [fixedChain("route", 1, 2)], rules: "DOMAIN,chain.example,代理链" });
  const config = compile(state);
  expect(config.rules[0]).toBe("DOMAIN,chain.example,代理链");
  expect(config.rules.at(-1)).toBe("MATCH,代理链");
  expect(config["proxy-groups"].find(group => group.name === "代理链").hidden).toBe(true);
  expect(config["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["代理链"]);
});

test("disabling all chains removes the automatic selector without breaking ordinary routing", () => {
  const state = snapshot({ policyGroups: [{ name: "手动切换", type: "select", selectors: [".*"] }] }, { chains: [{ ...fixedChain("off", 1, 2), enabled: false }] });
  const config = compile(state);
  expect(config["proxy-groups"].some(group => group.name === "代理链")).toBe(false);
  expect(config["proxy-groups"].find(group => group.name === "手动切换").proxies).toEqual(["香港 HK", "台湾 TW", "美国 US"]);
  state.settings.bindings = { 手动切换: ["system:chains"] };
  expect(compile(state)["proxy-groups"].find(group => group.name === "手动切换").proxies).toEqual(["代理选择"]);
});

test("a route with multiple exits keeps its strategy and is directly selectable", () => {
  const chain = fixedChain("multiple", 1, 2);
  chain.stages[1] = { nodeIds: [2, 3], strategy: "fallback" };
  const config = compile(snapshot({}, { chains: [chain], templateId: null }));
  const name = "香港 HK → {台湾 TW / 美国 US}";
  expect(config["proxy-groups"].find(group => group.name === "代理链")).toBeUndefined();
  expect(config["proxy-groups"].find(group => group.name === "代理选择").proxies).toContain(name);
  const route = config["proxy-groups"].find(group => group.name === name);
  expect(route.type).toBe("fallback");
  expect(route.hidden).toBe(true);
  expect(route.proxies).toEqual(["台湾 TW（经 香港 HK）", "美国 US（经 香港 HK）"]);
  require("node:fs").writeFileSync("/tmp/sm-chain-selector-multiple.yaml", yaml.dump(config));
});


test("an inlined legacy group keeps its original fallback when no chain is enabled", () => {
  const state = snapshot({ chainGroup: "链路", policyGroups: [
    { name: "链路", type: "select", selectors: ["[]REJECT"] },
    { name: "应用", type: "select", selectors: ["[]DIRECT", "[]链路"] },
  ] });
  const config = compile(state);
  expect(config["proxy-groups"].find(group => group.name === "链路")).toBeUndefined();
  expect(config["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["DIRECT", "REJECT"]);
});

test("the default profile lists each chain as a node and generates no aggregate group", () => {
  const settings = { templateId: null, chains: [fixedChain("route", 1, 2)] };
  const config = compile(snapshot({}, settings));
  expect(config["proxy-groups"]).toEqual([{ name: "代理选择", type: "select",
    proxies: ["香港 HK", "台湾 TW", "美国 US", "香港 HK → 台湾 TW"] }]);
  expect(config.proxies.find(proxy => proxy.name === "香港 HK → 台湾 TW")["dialer-proxy"]).toBe("香港 HK");
  const legacy = compile(snapshot({}, { ...settings, rules: "DOMAIN,chain.example,代理链" }));
  expect(legacy.rules[0]).toBe("DOMAIN,chain.example,代理链");
  expect(legacy["proxy-groups"].find(group => group.name === "代理链")).toMatchObject({
    hidden: true, proxies: ["香港 HK → 台湾 TW"],
  });
});

test("base configuration preserves template options and excludes controller credentials", () => {
  const { publishedBaseConfig } = require("../utils/templates/baseConfig");
  const dns = { enable: true };
  expect(publishedBaseConfig({
    dns, "external-controller": "example.test:9090", secret: "example",
    "allow-lan": true, "bind-address": "*", unknown: "unused",
  })).toEqual({ dns });
  expect(publishedBaseConfig()).toEqual({});
});
