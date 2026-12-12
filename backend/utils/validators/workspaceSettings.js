const ApiError = require("../ApiError");

function fail(message) {
  throw new ApiError(400, message);
}

function validateChains(chains) {
  const ids = new Set();
  for (const chain of chains) {
    if (
      !chain ||
      typeof chain.id !== "string" ||
      ids.has(chain.id) ||
      typeof chain.name !== "string" ||
      !chain.name.trim() ||
      chain.name.length > 80 ||
      (chain.autoName !== undefined && typeof chain.autoName !== "boolean") ||
      typeof chain.enabled !== "boolean" ||
      !Array.isArray(chain.stages) ||
      chain.stages.length < 2 ||
      chain.stages.length > 5
    )
      fail("每条代理链需要 2–5 跳，并填写名称");
    ids.add(chain.id);
    for (const stage of chain.stages) {
      if (
        !stage ||
        !["select", "url-test", "fallback"].includes(stage.strategy) ||
        !Array.isArray(stage.nodeIds) ||
        stage.nodeIds.length > 100 ||
        stage.nodeIds.some((id) => !Number.isSafeInteger(id)) ||
        new Set(stage.nodeIds).size !== stage.nodeIds.length
      )
        fail("代理链节点或选择方式不正确");
    }
  }
}

function validateWorkspaceSettings(settings) {
  if (
    !settings ||
    !Array.isArray(settings.chains) ||
    settings.chains.length > 30 ||
    typeof settings.rules !== "string" ||
    settings.rules.length > 200000 ||
    (settings.dns !== undefined && typeof settings.dns !== "boolean")
  )
    fail("配置格式不正确");
  if (
    settings.templateId != null &&
    (typeof settings.templateId !== "string" ||
      settings.templateId.length > 100)
  )
    fail("请选择有效的本地模板");
  if (
    settings.bindings !== undefined &&
    (!settings.bindings ||
      typeof settings.bindings !== "object" ||
      Array.isArray(settings.bindings) ||
      Object.keys(settings.bindings).length > 100 ||
      Object.values(settings.bindings).some(
        (members) =>
          !Array.isArray(members) ||
          members.length > 1000 ||
          members.some(
            (member) => typeof member !== "string" || member.length > 200,
          ),
      ))
  )
    fail("模板分组绑定格式不正确");
  if (
    settings.disabledTemplateRuleIds !== undefined &&
    (!Array.isArray(settings.disabledTemplateRuleIds) ||
      settings.disabledTemplateRuleIds.length > 1000 ||
      settings.disabledTemplateRuleIds.some(
        (id) => typeof id !== "string" || id.length > 100,
      ))
  )
    fail("已确认停用的模板规则列表不正确");
  if (settings.templateRuleAdaptations !== undefined) {
    const value = settings.templateRuleAdaptations;
    if (
      !value ||
      Array.isArray(value) ||
      !Number.isSafeInteger(value.version) ||
      !Array.isArray(value.ruleIds) ||
      value.ruleIds.length > 1000 ||
      value.ruleIds.some((id) => typeof id !== "string" || id.length > 100)
    )
      fail("模板规则适配选择格式不正确");
  }
  validateChains(settings.chains);
}

module.exports = { validateWorkspaceSettings };
