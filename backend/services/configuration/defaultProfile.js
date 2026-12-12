const preset = require("../../resources/builtin/acl-daily.json");
const { compileMihomo } = require("./mihomoCompiler");

// The compatibility Clash endpoint uses the same offline compiler and bundled
// rule model as workspaces. It never downloads a second set of default rules.
function compileDefaultProfile(proxies) {
  const snapshot = {
    nodes: proxies.map((proxy, index) => ({
      id: index + 1,
      name: proxy.name,
      enabled: 1,
      proxy,
    })),
    inventory: [],
    settings: { chains: [], rules: "", templateId: preset.template.id },
    localTemplate: { template: preset.template, ruleSets: preset.ruleSets },
  };
  return compileMihomo(snapshot, {
    mapNode: (node) => node.proxy,
    nodeName: (node) => node.name,
  });
}
module.exports = { compileDefaultProfile };
