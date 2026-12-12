export function automaticChainName(chain) {
  return chain.autoName ?? /^代理链 \d+(?: 副本)?$/.test(chain.name);
}

export function chainName(chain, inventory) {
  if (!automaticChainName(chain)) return chain.name;
  const byId = new Map(inventory.map((node) => [node.id, node.name]));
  return chain.stages.map((stage, index) => {
    const names = [...new Set(stage.nodeIds.map((id) => byId.get(id) || "已删除节点"))];
    if (!names.length) return index === 0 ? "前置待选" : index === chain.stages.length - 1 ? "落地待选" : `第 ${index + 1} 跳待选`;
    if (names.length === 1) return names[0];
    return `{${names.slice(0, 2).join(" / ")}${names.length > 2 ? ` / …共${names.length}个` : ""}}`;
  }).join(" → ");
}
