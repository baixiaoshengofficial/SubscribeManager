const ApiError = require("../../utils/ApiError");
function parseCustomRules(text, targets) {
  const customRules = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  // Limit the first adapter to explicitly supported local rule types and targets.
  const ruleKinds = new Set([
    "DOMAIN",
    "DOMAIN-SUFFIX",
    "DOMAIN-KEYWORD",
    "IP-CIDR",
    "IP-CIDR6",
    "DST-PORT",
  ]);
  for (const rule of customRules) {
    const parts = rule.split(",");
    if (
      parts.length < 3 ||
      parts.length > 4 ||
      !ruleKinds.has(parts[0]) ||
      !parts[1] ||
      !targets.has(parts[2]) ||
      (parts[3] && parts[3] !== "no-resolve")
    )
      throw new ApiError(400, `暂不支持这条规则或目标：${rule}`);
  }
  return customRules;
}
module.exports = { parseCustomRules };
