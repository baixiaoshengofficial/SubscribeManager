function automaticChainName(chain) {
  return chain.autoName ?? /^代理链 \d+(?: 副本)?$/.test(chain.name);
}

function hopName(names) {
  const values = [...new Set(names)];
  if (values.length === 1) return values[0];
  return `{${values.slice(0, 2).join(" / ")}${values.length > 2 ? ` / …共${values.length}个` : ""}}`;
}

function routeName(hops) {
  return hops.map(hopName).join(" → ");
}

function chainName(chain, byId) {
  if (!automaticChainName(chain)) return chain.name;
  return routeName(chain.stages.map((stage, index) =>
    stage.nodeIds.map((id) => byId.get(id)?.name || "已删除节点").concat(stage.nodeIds.length ? [] : [index === 0 ? "前置待选" : index === chain.stages.length - 1 ? "落地待选" : `第 ${index + 1} 跳待选`]),
  ));
}

module.exports = { automaticChainName, hopName, routeName, chainName };
