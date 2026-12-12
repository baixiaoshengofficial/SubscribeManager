function ruleDestination(template, set, rule) {
  const target = template.ruleSetTargets?.[set.id] || rule.target;
  return target === "PROXY" ? "代理选择" : target;
}

module.exports = { ruleDestination };
