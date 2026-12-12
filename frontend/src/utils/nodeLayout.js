import { chainName } from './chainNames';

export const sourceGroupId = node => node.source_id ? `source:${node.source_id}` : 'manual';

export function buildNodeGroups(data, inputChains, mode, search) {
  const q = search.toLowerCase();
  const chains = inputChains
    .map(chain => ({ ...chain, displayName: chainName(chain, data.inventory) }))
    .filter(chain => !q || `${chain.displayName} 链式代理`.toLowerCase().includes(q));
  const nodes = data.nodes.filter((n) =>
    `${n.name} ${n.type} ${n.source_name || ''}`.toLowerCase().includes(q),
  );
  if (mode === 'source') {
    const groups = new Map((data.sources || []).map((source) => {
      const id = `source:${source.id}`;
      return [id, { id, name: source.name, source, nodes: [], chains: [] }];
    }));
    for (const node of nodes) {
      const id = sourceGroupId(node);
      if (!groups.has(id))
        groups.set(id, { id, name: node.source_name || '自行添加', nodes: [], chains: [] });
      groups.get(id).nodes.push(node);
    }
    if (chains.length) {
      if (!groups.has('manual')) groups.set('manual', { id: 'manual', name: '自行添加', nodes: [], chains: [] });
      groups.get('manual').chains = chains;
    }
    return [...groups.values()].filter(group => !q || group.nodes.length || group.chains.length || group.name.toLowerCase().includes(q));
  }
  const counts = new Map(), matching = new Map();
  for (const node of data.nodes) counts.set(node.group_id, (counts.get(node.group_id) || 0) + 1);
  for (const node of nodes) {
    if (!matching.has(node.group_id)) matching.set(node.group_id, []);
    matching.get(node.group_id).push(node);
  }
  return data.groups.map(group => ({
    ...group,
    total: counts.get(group.id) || 0,
    nodes: matching.get(group.id) || [],
    chains: group.is_default ? chains : [],
  }));
}

export function droppedGroupOrder(groupIds, id, target) {
  const groups = groupIds.filter(value => value !== id);
  const at = groups.indexOf(Number(target.id));
  if (at < 0) return null;
  groups.splice(at + Number(Boolean(target.after)), 0, id);
  return groups;
}

export function droppedNodeOrder(nodes, selected, mode, id, target) {
  const source = nodes.find(node => node.id === id);
  if (!source) return null;
  const sourceKey = sourceGroupId(source);
  const targetNode = target.kind === 'node' ? nodes.find(node => node.id === target.id) : null;
  if (target.kind === 'node' && !targetNode) return null;
  if (mode === 'source' && (targetNode ? sourceGroupId(targetNode) : target.group) !== sourceKey) return null;
  const selectedIds = new Set(selected.includes(id) ? selected : [id]);
  const moving = nodes.filter(node => selectedIds.has(node.id) && (mode !== 'source' || sourceGroupId(node) === sourceKey));
  const movingIds = new Set(moving.map(node => node.id));
  if (targetNode && movingIds.has(targetNode.id)) return null;
  const remaining = nodes.filter(node => !movingIds.has(node.id));
  const groupId = mode === 'group' ? Number(target.group) : null;
  const matches = mode === 'group'
    ? node => node.group_id === groupId
    : node => sourceGroupId(node) === sourceKey;
  const at = targetNode
    ? remaining.findIndex(node => node.id === targetNode.id) + Number(Boolean(target.after))
    : remaining.reduce((last, node, index) => matches(node) ? index : last, -1) + 1;
  remaining.splice(at, 0, ...moving.map(node => groupId ? { ...node, group_id: groupId } : node));
  return remaining;
}
