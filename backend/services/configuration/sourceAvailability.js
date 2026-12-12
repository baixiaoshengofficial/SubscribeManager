// Keep the saved chain and binding selections so returning nodes can be used
// again. Build outputs from the currently available paths.
function hasDistinctPath(stages) {
  const owners = new Map();
  function assign(index, seen) {
    for (const id of stages[index].nodeIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (!owners.has(id) || assign(owners.get(id), seen)) {
        owners.set(id, index);
        return true;
      }
    }
    return false;
  }
  return stages.every((_, index) => assign(index, new Set()));
}

function withAvailableSources(snapshot) {
  const unavailable = (node) => node.source_missing || node.source_excluded;
  const missing = [...snapshot.nodes, ...snapshot.inventory].filter(unavailable);
  if (!missing.length) return snapshot;

  const unavailableNodeIds = new Set(missing.map((node) => node.id));
  const unavailableChainIds = new Set();
  const chains = snapshot.settings.chains.map((chain) => {
    if (!chain.enabled || !chain.stages.some((stage) => stage.nodeIds.some((id) => unavailableNodeIds.has(id))))
      return chain;
    const stages = chain.stages.map((stage) => ({
      ...stage, nodeIds: stage.nodeIds.filter((id) => !unavailableNodeIds.has(id)),
    }));
    if (hasDistinctPath(stages)) return { ...chain, stages };
    unavailableChainIds.add(chain.id);
    return { ...chain, enabled: false };
  });
  return {
    ...snapshot,
    nodes: snapshot.nodes.filter((node) => !unavailable(node)),
    inventory: snapshot.inventory.filter((node) => !unavailable(node)),
    settings: { ...snapshot.settings, chains },
    sourceOmissions: { nodes: missing, nodeIds: unavailableNodeIds, chainIds: unavailableChainIds },
  };
}

module.exports = { withAvailableSources };
