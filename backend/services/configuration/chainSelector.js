// Older workspaces stored a single reference to all enabled chains.
const CHAIN_SELECTOR_REFERENCE = "system:chains";

function customTargets(rules) {
  return rules.split(/\r?\n/).filter(line => !line.trim().startsWith("#"))
    .map(line => line.split(",")[2]?.trim());
}

module.exports = { customTargets, CHAIN_SELECTOR_REFERENCE };
