const yaml = require("js-yaml");
const { outputFormat } = require("../services/outputFormats");
const { compileMihomo } = require("../services/configuration/mihomoCompiler");

const uuid = "00000000-0000-4000-8000-000000000001";
const encode = value => Buffer.from(value).toString("base64");
const links = {
  ss: `ss://${encode("aes-128-gcm:example")}@ss.example.com:443#SS`,
  vmess: `vmess://${encode(JSON.stringify({ v: "2", ps: "VMess", add: "vmess.example.com", port: "443", id: uuid, aid: "0", net: "tcp", tls: "tls" }))}`,
  vless: `vless://${uuid}@vless.example.com:443?security=tls#VLESS`,
  trojan: "trojan://example@trojan.example.com:443#Trojan",
  anytls: "anytls://example@anytls.example.com:443#AnyTLS",
  socks5: "socks5://user:example@socks.example.com:1080#SOCKS",
  hysteria2: "hysteria2://example@hy2.example.com:443#HY2",
  tuic: `tuic://${uuid}:example@tuic.example.com:443#TUIC`,
};
function snapshot(type, position, chained = true) {
  return {
    nodes: [
      { id: 1, name: "节点一", enabled: 1, original_link: links.ss },
      { id: 2, name: "节点二", enabled: 1, original_link: links[type] },
    ],
    inventory: [],
    settings: {
      rules: "", dns: false,
      chains: chained ? [{ id: "route", enabled: true, autoName: true, stages: (position === "entry" ? [2, 1] : [1, 2]).map(id => ({ nodeIds: [id], strategy: "select" })) }] : [],
    },
  };
}

test("only the workspace output declares preservation of current settings and chains", () => {
  expect(outputFormat("mihomo").scope).toBe("workspace");
  expect(outputFormat("clash").scope).toBe("legacy-conversion");
  for (const key of ["surge", "shadowsocks", "universal", "v2ray"]) {
    expect(outputFormat(key).scope).toBe("nodes");
    expect(outputFormat(key).chainProtocols).toEqual([]);
  }
  expect(outputFormat("loon")).toBeUndefined();
});

test.each(Object.keys(links))("basic %s node converts outside a chain", type => {
  const config = yaml.load(compileMihomo(snapshot(type, "exit", false)));
  expect(config.proxies.find(proxy => proxy.name.startsWith("节点二"))).toMatchObject({ type });
});

test.each(Object.keys(links).flatMap(type => ["entry", "exit"].map(position => [type, position])))(
  "%s as chain %s follows declared capabilities",
  (type, position) => {
    const state = snapshot(type, position);
    if (["hysteria2", "tuic"].includes(type)) {
      expect(() => compileMihomo(state)).toThrow("暂不支持加入 Mihomo 代理链");
      return;
    }
    const config = yaml.load(compileMihomo(state));
    const exit = config.proxies.find(proxy => proxy["dialer-proxy"]);
    expect(exit.type).toBe(position === "exit" ? type : "ss");
    const entry = config.proxies.find(proxy => proxy.name === exit["dialer-proxy"]);
    expect(entry["dialer-proxy"]).toBeUndefined();
    expect(entry.type).toBe(position === "entry" ? type : "ss");
  },
);
