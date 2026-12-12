const ApiError = require("../../utils/ApiError");
const { routeName, chainName } = require("./chainNames");
const fail = (message) => {
  throw new ApiError(400, message);
};

// Candidate expansion, membership and stable names belong to the graph. The
// target adapter supplies its node codec and owns serialization.
function buildProxyGraph(
  snapshot,
  {
    mapNode,
    definitions = [],
    clientName = "目标客户端",
    validateChainNode = () => {},
    nodeName = (node) => node.name,
  },
) {
  const byId = new Map(
    [...snapshot.inventory, ...snapshot.nodes].map((node) => [node.id, node]),
  );
  const proxies = [];
  const groups = [];
  const convertedNodes = new Map();
  const desiredNodeNames = new Set([...byId.values()].map(nodeName));
  const usedNames = new Set([
    ...definitions.map((group) => group.name),
    "DIRECT", "REJECT", "代理选择",
  ]);
  function readableName(label) {
    let name = label, copy = 2;
    while (usedNames.has(name) || desiredNodeNames.has(name)) name = `${label}（${copy++}）`;
    usedNames.add(name);
    return name;
  }
  function baseName(proxy, node) {
    const label = proxy.name;
    const qualifiers = [node.source_name, node.subscription_name, proxy.server, `${proxy.server}:${proxy.port}`];
    for (const candidate of [label, ...qualifiers.filter(Boolean).map(value => `${label} · ${value}`)]) {
      if (!usedNames.has(candidate) && (candidate === label || !desiredNodeNames.has(candidate))) {
        usedNames.add(candidate);
        return candidate;
      }
    }
    return readableName(label);
  }
  const convert = (node) => {
    if (!node || node.enabled === 0)
      fail(`节点 ${node?.name || "已删除"} 不可用，请调整代理链或启用节点`);
    let result;
    try {
      result = convertedNodes.get(node.id) || mapNode(node);
    } catch {
      /* Report the node without exposing its credentials. */
    }
    if (
      !result ||
      !result.server ||
      !Number.isInteger(result.port) ||
      result.port < 1 ||
      result.port > 65535
    )
      fail(`节点“${node.name}”无法转换为 ${clientName} 配置`);
    if (/[\r\n]/.test(node.name)) fail("节点名称不能包含换行");
    if (
      snapshot.settings.chains.some(
        (chain) =>
          chain.enabled &&
          chain.stages.some((stage) => stage.nodeIds.includes(node.id)),
      )
    )
      validateChainNode(result, node);
    convertedNodes.set(node.id, result);
    return { ...result, name: nodeName(node) };
  };
  const baseNames = new Map();
  function baseProxy(node) {
    if (baseNames.has(node?.id)) return baseNames.get(node.id);
    const proxy = convert(node);
    proxy.name = baseName(proxy, node);
    proxies.push(proxy);
    baseNames.set(node.id, proxy.name);
    return proxy.name;
  }
  for (const node of snapshot.nodes.filter((n) => n.enabled !== 0)) baseProxy(node);
  const destinations = proxies.map((p) => p.name);
  if (!destinations.length) fail("至少需要一个启用的节点");
  const chainNames = new Map(snapshot.settings.chains.filter((chain) => chain.enabled)
    .map((chain) => [chain.id, readableName(chainName(chain, byId))]));
  let serial = 0;
  for (const chain of snapshot.settings.chains.filter((c) => c.enabled)) {
    const groupName = chainNames.get(chain.id);
    // Build backwards: each exit selects an upstream group with that exit excluded.
    // A node can be reused in other routes and other roles, never twice in one path.
    function build(index, used) {
      const stage = chain.stages[index];
      const options = [];
      const hops = Array.from({ length: index + 1 }, () => new Set());
      for (const id of stage.nodeIds) {
        if (used.has(id)) continue;
        if (++serial > 5000)
          fail("代理链组合过多，这版最多生成 5000 个链路节点，请减少候选节点");
        const node = byId.get(id);
        const proxy = convert(node);
        let upstream;
        if (index > 0) {
          upstream = build(index - 1, new Set([...used, id]));
          if (!upstream) continue;
        }
        const prefix = upstream ? upstream.hops.map((names) => new Set(names)) : [];
        prefix.push(new Set([node.name]));
        prefix.forEach((names, hop) => names.forEach((name) => hops[hop].add(name)));
        if (upstream) {
          proxy.name = readableName(`${node.name}（经 ${routeName(prefix.slice(0, -1))}）`);
          proxy.via = upstream.name;
          proxies.push(proxy);
          options.push(proxy.name);
        } else options.push(baseProxy(node));
      }
      if (!options.length) return null;
      // A fixed route is itself an outbound. Only an actual choice needs a
      // selector; the final outbound keeps the public chain name for bindings.
      if (options.length === 1) {
        if (index === chain.stages.length - 1) {
          const exit = proxies.find(proxy => proxy.name === options[0]);
          usedNames.delete(exit.name);
          exit.name = groupName;
          return { name: groupName, hops };
        }
        return { name: options[0], hops };
      }
      const name =
        index === chain.stages.length - 1
          ? groupName
          : readableName(`${routeName([...hops, ...[...used].reverse().map(id => [byId.get(id).name])])} · 第 ${index + 1} 跳`);
      if (++serial > 5000) fail("代理链组合过多，这版最多生成 5000 个链路节点，请减少候选节点");
      const group = { name, kind: stage.strategy, members: options, hidden: true };
      if (stage.strategy !== "select")
        Object.assign(group, {
          url: "https://www.gstatic.com/generate_204",
          interval: 300,
        });
      groups.push(group);
      return { name, hops };
    }
    if (!build(chain.stages.length - 1, new Set()))
      fail(
        `代理链“${chain.name}”没有可用路径；每跳需选择节点，且同一路径不能重复使用节点`,
      );
    destinations.push(groupName);
  }
  if (!definitions.some(group => group.name === "代理选择"))
    groups.unshift({ name: "代理选择", kind: "select", members: destinations });
  for (const definition of definitions) {
    const members = definition.members.map((member) => {
      if (member.startsWith("node:")) {
        return baseProxy(byId.get(Number(member.slice(5))));
      }
      if (member.startsWith("chain:")) return chainNames.get(member.slice(6));
      if (member.startsWith("group:")) return member.slice(6);
      return member;
    });
    const group = {
      name: definition.name,
      kind: definition.type,
      members,
      ...(definition.hidden ? { hidden: true } : {}),
    };
    if (definition.type !== "select") {
      group.url = definition.url || "https://www.gstatic.com/generate_204";
      group.interval = definition.interval || 300;
    }
    if (definition.type === "load-balance")
      group.algorithm = definition.strategy || "consistent-hashing";
    if (definition.tolerance != null) group.tolerance = definition.tolerance;
    if (definition.timeout != null) group.timeout = definition.timeout;
    if (definition.lazy != null) group.lazy = definition.lazy;
    if (definition.disable_udp != null)
      group.disableUdp = definition.disable_udp;
    groups.push(group);
  }
  const names = new Set();
  for (const entry of [...proxies, ...groups]) {
    if (names.has(entry.name)) fail(`存在重名的节点或分组：${entry.name}`);
    names.add(entry.name);
  }
  for (const entry of [...proxies, ...groups])
    for (const target of entry.members || (entry.via ? [entry.via] : []))
      if (!names.has(target) && !["DIRECT", "REJECT"].includes(target))
        fail(`分组或链路引用的目标不存在：${target}`);
  return { proxies, groups, destinations };
}
module.exports = { buildProxyGraph };
