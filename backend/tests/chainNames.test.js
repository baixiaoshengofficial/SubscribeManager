const { buildProxyGraph } = require("../services/configuration/proxyGraph");

const node = (id, name) => ({ id, name, enabled: 1 });
function snapshot(stages, extras = {}) {
  return {
    nodes: [node(1, "A"), node(2, "B"), node(3, "C")],
    inventory: [],
    settings: { chains: [{ id: "96b7f64f-1569-4e54-9a07-6cf36593f765", name: "自动命名", autoName: true, enabled: true, stages: stages.map(nodeIds => ({ nodeIds, strategy: "select" })), ...extras }] },
  };
}
const compile = (state, definitions = []) => buildProxyGraph(state, {
  definitions,
  mapNode: item => ({ type: "ss", server: `node${item.id}.example.com`, port: 443, cipher: "aes-128-gcm", password: "example" }),
});

test.each([
  [[[1], [2]], "A → B"],
  [[[1], [2], [3]], "A → B → C"],
  [[[1, 2], [3]], "{A / B} → C"],
])("generated route names describe the actual node order: %j", (stages, label) => {
  const state = snapshot(stages), graph = compile(state);
  expect(graph.groups.find(group => group.name === "代理选择").members).toContain(label);
  const exit = graph.proxies.find(proxy => proxy.name === label);
  expect(graph.groups.some(group => group.name === "代理链")).toBe(false);
  expect(graph.groups.some(group => group.name === label)).toBe(false);
  expect(exit.server).toBe(`node${stages.at(-1)[0]}.example.com`);
  expect(exit.via).toBeDefined();
  expect(JSON.stringify(graph)).not.toContain(state.settings.chains[0].id);
});

test("custom chain labels, automatic labels after node renames and colliding routes retain distinct valid references", () => {
  const state = snapshot([[1], [2]], { name: "工作线路", autoName: false });
  state.settings.chains.push({ ...state.settings.chains[0], id: "second-route" });
  const graph = compile(state, [{ name: "应用", type: "select", members: ["chain:second-route"] }]);
  const entries = [...graph.proxies, ...graph.groups];
  expect(new Set(entries.map(entry => entry.name)).size).toBe(entries.length);
  expect(graph.groups.find(group => group.name === "应用").members).toEqual(["工作线路（2）"]);
  expect(graph.proxies.find(proxy => proxy.name === "工作线路").via).toBe("A");
  const auto = snapshot([[1], [2]]);
  auto.nodes[0].name = "香港";
  expect(compile(auto).destinations).toContain("香港 → B");
});

test("legacy numbered chain labels become readable without changing manually named routes", () => {
  const state = snapshot([[1], [2]], { name: "代理链 1", autoName: undefined });
  expect(compile(state).destinations).toContain("A → B");
  state.settings.chains[0].name = "香港到美国";
  expect(compile(state).destinations).toContain("香港到美国");
});

test("single-candidate upstream hops do not create auxiliary selectors", () => {
  const graph = compile(snapshot([[1], [2], [3]]));
  expect(graph.groups.map(group => group.name)).toEqual(["代理选择"]);
  const exit = graph.proxies.find(proxy => proxy.name === "A → B → C");
  expect(exit.via).toBe("B（经 A）");
  expect(graph.proxies.find(proxy => proxy.name === exit.via).via).toBe("A");
});

test("multiple upstream candidates retain a selector named for the route and hop", () => {
  const graph = compile(snapshot([[1, 2], [3]]));
  const exit = graph.proxies.find(proxy => proxy.name === "{A / B} → C");
  const entrance = graph.groups.find(group => group.name === exit.via);
  expect(entrance.name).toBe("{A / B} → C · 第 1 跳");
  expect(entrance.members).toEqual(["A", "B"]);
});

test("unique node names preserve provider labels without appending database IDs", () => {
  const state = snapshot([[1], [2]]);
  state.nodes[0].name = "香港 01";
  const graph = compile(state);
  expect(graph.proxies.find(proxy => proxy.server === "node1.example.com" && !proxy.via).name).toBe("香港 01");
  expect(graph.proxies.find(proxy => proxy.server === "node2.example.com" && !proxy.via).name).toBe("B");
  expect(graph.proxies.some(proxy => / · \d+$/.test(proxy.name))).toBe(false);
});

test("duplicate and reserved node names keep valid bindings using readable qualifiers", () => {
  const state = snapshot([[1], [2]]);
  state.nodes = [
    { ...node(1, "香港"), source_name: "机场甲" },
    { ...node(2, "香港"), source_name: "机场乙" },
    node(3, "代理选择"),
    node(4, "香港 · 机场乙"),
  ];
  state.inventory = [{ ...node(5, "香港"), subscription_name: "跨订阅" }];
  const graph = compile(state, [{ name: "应用", type: "select", members: ["node:2", "node:5", "chain:" + state.settings.chains[0].id] }]);
  const byServer = new Map(graph.proxies.filter(proxy => !proxy.via).map(proxy => [proxy.server, proxy.name]));
  expect(byServer.get("node1.example.com")).toBe("香港");
  expect(byServer.get("node2.example.com")).toBe("香港 · node2.example.com");
  expect(byServer.get("node3.example.com")).toBe("代理选择 · node3.example.com");
  expect(byServer.get("node4.example.com")).toBe("香港 · 机场乙");
  expect(byServer.get("node5.example.com")).toBe("香港 · 跨订阅");
  expect(graph.groups.find(group => group.name === "应用").members).toContain(byServer.get("node2.example.com"));
  const names = [...graph.proxies, ...graph.groups].map(item => item.name);
  expect(new Set(names).size).toBe(names.length);
});
