const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
jest.mock("../config", () => ({ databasePath: ":memory:" }));
const { initializeDatabase, getDB } = require("../database");
const { dbRun, dbQuery, withTransaction, NodeRepository } = require("../utils/database/operations");
const library = require("../services/templateLibraryService");
const workspace = require("../services/workspaceService");
const core = require("../utils/templates/subconverterImporter");
const { buildTemplatePlan } = require("../utils/templates/templatePlan");
// These integration cases serialize and publish up to 90,000 local rules.
// Keep a bounded allowance for shared CI machines with CPU throttling.
jest.setTimeout(30000);
let subId;
const nodeLink = (name) =>
  "ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@node.example.com:443#" +
  encodeURIComponent(name);
beforeAll(async () => {
  await initializeDatabase();
});
afterAll(async () => {
  await getDB().close();
});
beforeEach(async () => {
  await dbRun("DELETE FROM nodes");
  await dbRun("DELETE FROM subscriptions");
  await dbRun("DELETE FROM local_templates");
  await dbRun("DELETE FROM local_rule_sets");
  await dbRun("DELETE FROM archived_rule_sets");
  await dbRun("DELETE FROM seeded_library_resources");
  await dbRun("DELETE FROM template_imports");
  subId = (
    await dbRun("INSERT INTO subscriptions (name, path) VALUES (?, ?)", [
      "模板测试",
      "template-test",
    ])
  ).lastID;
  await NodeRepository.create({
    subscriptionId: subId,
    name: "香港 HK",
    originalLink: nodeLink("香港 HK"),
    type: "ss",
  });
});
async function choose(id, bindings = {}) {
  const state = await workspace.readWorkspace("template-test");
  await workspace.saveSettings("template-test", {
    revision: state.revision,
    settings: { ...state.settings, templateId: id, bindings },
  });
  return workspace.readWorkspace("template-test", { includeTemplate: true });
}
async function loadSavedTemplateFixture(id) {
  const { template, ruleSets } = require("../resources/builtin/" + id + ".json");
  await withTransaction(async db => {
    for (const set of ruleSets) await library.writeResource(db, "ruleset", set);
    await library.writeResource(db, "template", template);
  });
  return { template, ruleSetIds: template.ruleSetIds };
}
const ini =
  "[custom]\nruleset=代理组,https://rules.example/list\nruleset=代理组,[]FINAL\ncustom_proxy_group=代理组`select`.*\nenable_rule_generator=true\noverwrite_original_rules=true";

test("templates do not force DNS, TUN or DNS selectors even with legacy flags", async () => {
  const installed = await loadSavedTemplateFixture("simple-proxy");
  let state = await choose(installed.template.id);
  const oldSettings = { ...state.settings, dns: false };
  await dbRun("UPDATE subscription_workspaces SET settings = ? WHERE subscription_id = ?", [JSON.stringify(oldSettings), subId]);
  state = await workspace.readWorkspace("template-test", { includeTemplate: true });
  expect(state.settings.dns).toBe(false);
  expect(state.routing.issues).toEqual([]);
  // Reading an older record resolves defaults without rewriting user data.
  expect(JSON.parse((await dbQuery("SELECT settings FROM subscription_workspaces WHERE subscription_id = ?", [subId]))[0].settings).dns).toBe(false);
  const config = yaml.load(workspace.compileMihomo({ ...state, settings: oldSettings }));
  expect(config.dns).toBeUndefined();
  expect(config.tun).toBeUndefined();
  expect(config["proxy-groups"].some(group => group.name === "DNS 代理")).toBe(false);
  expect(config.rules).not.toContain("DST-PORT,53,REJECT");
  const legacyConfig = yaml.load(workspace.compileMihomo({ ...state, settings: { ...oldSettings, dns: true } }));
  expect(legacyConfig).toEqual(config);
  state = await workspace.saveSettings("template-test", { revision: state.revision, settings: oldSettings });
  expect(state.settings.dns).toBe(false);
});

test("a custom subscription without a local template retains its existing DNS choice", async () => {
  const state = await workspace.readWorkspace("template-test");
  const saved = await workspace.saveSettings("template-test", { revision: state.revision, settings: { ...state.settings, dns: false } });
  expect(saved.settings.dns).toBe(false);
  const config = yaml.load(workspace.compileMihomo(saved));
  expect(config.dns).toBeUndefined();
  expect(config.tun).toBeUndefined();
});

test("imported native DNS survives import, local storage and compilation without activating TUN", async () => {
  const dns = { enable: true, nameserver: ["https://dns.example/dns-query"], "enhanced-mode": "redir-host" };
  const job = await library.startImport({
    name: "原配置",
    format: "ini",
    text: "[custom]\nclash_rule_base=https://rules.example/base.yaml\ncustom_proxy_group=代理选择`select`.*\nruleset=代理选择,[]FINAL",
  }, async () => yaml.dump({ dns, tun: { enable: false, stack: "system" } }));
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("ready");
  const saved = await library.commitImport(job.id);
  const state = await choose(saved.id);
  expect(state.routing.issues).toEqual([]);
  const config = yaml.load(await workspace.currentContent("template-test"));
  expect(config.dns).toEqual(dns);
  expect(config.tun).toEqual({ enable: false, stack: "system" });
  expect(config["proxy-groups"].map(group => group.name)).toEqual(["代理选择"]);
  expect(config.rules.at(-1)).toBe("MATCH,代理选择");
});

test("all bundled templates verify checksums and provision as editable local resources", async () => {
  await library.provisionBuiltins();
  const data = await library.listLibrary();
  expect(data.catalog.templates.map(item => item.id)).toEqual(["miaomiaowu-fake-ip", "miaomiaowu-redirhost"]);
  for (const meta of data.catalog.templates) {
    const snap = await library.templateSnapshot(meta.templateId);
    expect(snap.template.builtin.id).toBe(meta.id);
    expect(snap.ruleSets.reduce((sum, set) => sum + set.rules.length, 0)).toBe(
      meta.ruleCount,
    );
    expect(snap.ruleSets.every((set) => set.source.license)).toBe(true);
  }
  const [fakeIp, redirHost] = data.templates;
  expect(fakeIp.ruleSetIds).toEqual(redirHost.ruleSetIds);
  expect(data.ruleSets).toHaveLength(fakeIp.ruleSetIds.length + 13);
});

test("template imports reuse identical rule sets and preserve different contents, targets and explicit copies", async () => {
  async function importTemplate(name, contents = "DOMAIN,one.example", text = ini) {
    const job = await library.startImport({ name, format: "ini", text }, async () => contents);
    await job.task;
    return library.commitImport(job.id);
  }
  const first = await importTemplate("共同引用");
  const second = await importTemplate("相同来源");
  const changed = await importTemplate("另一份内容", "DOMAIN,two.example");
  const direct = await importTemplate("不同去向", undefined, ini.replace("ruleset=代理组,https", "ruleset=DIRECT,https"));
  const explicit = await library.duplicateResource("ruleset", first.ruleSetIds[0]);
  expect(second.ruleSetIds).toEqual(first.ruleSetIds);
  expect(changed.ruleSetIds).not.toEqual(first.ruleSetIds);
  expect(direct.ruleSetIds).not.toEqual(first.ruleSetIds);
  expect((await library.listLibrary()).ruleSets).toHaveLength(4);
  expect(await library.getResource("ruleset", explicit.id)).toHaveProperty("explicitCopy", true);
});

test("upgrading consolidates equivalent template references and archives obsolete snapshots without changing routing", async () => {
  const first = await loadSavedTemplateFixture("miaomiaowu-fake-ip");
  const second = await loadSavedTemplateFixture("miaomiaowu-redirhost");
  const id = second.template.id;
  const original = await library.getResource("ruleset", second.ruleSetIds[0]);
  const historical = { ...original, id: "superseded", rules: [
    { ...original.rules[0], id: "old-rule", value: "old.example" },
  ] };
  const edited = { ...historical, id: "local-edit", revision: 3, locallyEdited: true };
  await withTransaction(async db => {
    await library.writeResource(db, "ruleset", historical);
    await library.writeResource(db, "ruleset", edited);
  });
  const state = await choose(id);
  const settings = { ...state.settings, disabledTemplateRuleIds: [original.rules[0].id],
    templateRuleAdaptations: { version: 2, ruleIds: [original.rules[0].id] } };
  await dbRun("UPDATE subscription_workspaces SET settings = ? WHERE subscription_id = ?", [JSON.stringify(settings), subId]);
  const before = workspace.compileMihomo(state);
  await library.provisionBuiltins();
  await library.provisionBuiltins();
  const after = await workspace.readWorkspace("template-test", { includeTemplate: true });
  expect(workspace.compileMihomo(after)).toEqual(before);
  const keptRuleId = after.localTemplate.ruleSets[0].rules[0].id;
  expect(after.settings.disabledTemplateRuleIds).toEqual([keptRuleId]);
  expect(after.settings.templateRuleAdaptations.ruleIds).toEqual([keptRuleId]);
  expect((await library.templateSnapshot(id)).template.ruleSetIds).toEqual((await library.templateSnapshot(first.template.id)).template.ruleSetIds);
  expect((await dbQuery("SELECT replacement_id FROM archived_rule_sets WHERE id = 'superseded'"))).toHaveLength(1);
  expect(await library.getResource("ruleset", "local-edit")).toMatchObject({ rules: edited.rules });
});

test("bundled rule sets are added once to the normal rule library and respect existing edits and deletes", async () => {
  const saved = await library.saveRuleSet(null, { name: "我的直连规则", text: "DOMAIN,existing.example,DIRECT" });
  const legacy = { ...await library.getResource("ruleset", saved.id), source: { builtinRule: "UnBan" } };
  await withTransaction(db => library.writeResource(db, "ruleset", legacy));

  await library.provisionBuiltins();
  const { ruleSets } = await library.listLibrary();
  const bundled = ruleSets.filter(set => set.id.startsWith("builtin-rule-"));
  expect(bundled).toHaveLength(12);
  expect(bundled.some(set => set.id === "builtin-rule-unban")).toBe(false);
  const local = bundled.find(set => set.id === "builtin-rule-localareanetwork");
  expect(local.source.url).toMatch(/LocalAreaNetwork\.list$/);
  const revised = await library.saveRuleSet(local.id, {
    name: local.name, revision: local.revision, text: "DOMAIN,edited.example,DIRECT",
  });
  await library.deleteResource("ruleset", "builtin-rule-banad");

  await library.provisionBuiltins();
  expect(await library.getResource("ruleset", saved.id)).toMatchObject({
    name: legacy.name, revision: legacy.revision, rules: legacy.rules,
  });
  expect(await library.getResource("ruleset", revised.id)).toMatchObject({
    revision: revised.revision, rules: [{ value: "edited.example", target: "DIRECT" }],
  });
  await expect(library.getResource("ruleset", "builtin-rule-banad")).rejects.toMatchObject({ statusCode: 404 });
});

test("provisioned builtin templates and rules can be edited in place without reseeding old or existing data", async () => {
  const legacy = await loadSavedTemplateFixture("simple-proxy");
  await library.provisionBuiltins();
  const { catalog } = await library.listLibrary();
  const [first, second] = catalog.templates;
  const state = await choose(first.templateId);
  const { template, ruleSets } = state.localTemplate;
  expect(template.builtin.id).toBe(first.id);
  expect(ruleSets.reduce((count, set) => count + set.rules.length, 0)).toBe(first.ruleCount);
  const initialSecond = await library.templateSnapshot(second.templateId);
  const edited = await library.saveTemplate(template.id, { ...template, name: "编辑后的内置模板" });
  const [set] = ruleSets;
  const changedSet = await library.saveRuleSet(set.id, {
    revision: set.revision, name: set.name, text: library.textForRules(set) + "\nDOMAIN,custom.example,DIRECT",
  });
  await library.provisionBuiltins();
  const refreshed = await library.templateSnapshot(template.id);
  expect(refreshed.template).toMatchObject({ id: edited.id, name: edited.name, revision: edited.revision });
  expect(refreshed.ruleSets[0].revision).toBe(changedSet.revision);
  const sharedAfterEdit = await library.templateSnapshot(second.templateId);
  expect(sharedAfterEdit.template).toEqual(initialSecond.template);
  expect(sharedAfterEdit.ruleSets[0].revision).toBe(changedSet.revision);
  expect((await library.getResource("template", legacy.template.id)).name).toBe(legacy.template.name);
  expect((await workspace.readWorkspace("template-test")).settings.templateId).toBe(template.id);
  expect(await workspace.currentContent("template-test")).toContain("DOMAIN,custom.example,DIRECT");
  const copy = await library.duplicateResource("template", template.id);
  expect(copy.id).not.toBe(template.id);
  await expect(library.deleteResource("template", template.id)).rejects.toThrow("此模板正被订阅使用");
  expect((await library.listLibrary()).templates).toHaveLength(4);
  await choose(null);
  await library.deleteResource("template", template.id);
  await library.provisionBuiltins();
  await expect(library.getResource("template", template.id)).rejects.toMatchObject({ statusCode: 404 });
  expect((await library.templateSnapshot(copy.id)).ruleSets[0].revision).toBe(changedSet.revision);
});

test.each([
  ["miaomiaowu-fake-ip", "fake-ip"],
  ["miaomiaowu-redirhost", "redir-host"],
])("%s is usable with one subscription node and local rules", async (id, mode) => {
  await library.provisionBuiltins();
  const state = await choose("builtin-tpl-" + id);
  expect(state.routing.issues).toEqual([]);
  expect(state.output.current).toBe(true);
  const config = yaml.load(await workspace.currentContent("template-test"));
  expect(config.dns["enhanced-mode"]).toBe(mode);
  expect(config.dns.nameserver.join(" ")).not.toContain("#🚀 节点选择");
  expect(config.tun).toBeUndefined();
  expect(config["proxy-groups"].find(group => group.name === "🚀 手动选择").proxies).toContain("香港 HK");
  expect(config.rules).toContain("GEOSITE,github,🚀 GitHub");
  expect(config.rules).toContain("DST-PORT,1-79,🔀 非标端口");
  expect(config.rules.at(-1)).toBe("MATCH,🐟 漏网之鱼");
  expect(config["rule-providers"]).toBeUndefined();
});

test.each(["ini", "toml"])("%s imports inline legacy chain placeholders into the groups referencing them", async format => {
  const text = format === "ini"
    ? "[custom]\nsubscribemanager_chain_group=线路出口\ncustom_proxy_group=线路出口`select`[]REJECT\ncustom_proxy_group=手动切换`select`.*`[]线路出口\ncustom_proxy_group=应用`select`[]DIRECT`[]线路出口\ncustom_proxy_group=不加链路`select`.*\nruleset=应用,[]FINAL"
    : 'version = 1\n[custom]\nsubscribemanager_chain_group = "线路出口"\n[[custom_groups]]\nname = "线路出口"\ntype = "select"\nrule = ["[]REJECT"]\n[[custom_groups]]\nname = "手动切换"\ntype = "select"\nrule = [".*", "[]线路出口"]\n[[custom_groups]]\nname = "应用"\ntype = "select"\nrule = ["[]DIRECT", "[]线路出口"]\n[[custom_groups]]\nname = "不加链路"\ntype = "select"\nrule = [".*"]\n[[rulesets]]\ngroup = "应用"\nruleset = "[]FINAL"';
  const job = await library.startImport({ name: "链路源", text, format });
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("ready");
  const saved = await library.commitImport(job.id);
  let state = await choose(saved.id);
  expect(state.localTemplate.template.chainGroup).toBe("线路出口");
  const first = state.nodes[0].id;
  const second = await NodeRepository.create({ subscriptionId: subId, name: "台湾 TW", originalLink: nodeLink("台湾 TW"), type: "ss" });
  state = await workspace.saveSettings("template-test", { revision: state.revision, settings: { ...state.settings, chains: [{ id: "route", name: "香港到台湾", enabled: true, stages: [{ nodeIds: [first], strategy: "select" }, { nodeIds: [second.lastID], strategy: "select" }] }] } });
  expect(state.output.current).toBe(true);
  expect(state.routing.groups.some(group => group.name === "线路出口")).toBe(false);
  const config = yaml.load(await workspace.currentContent("template-test"));
  expect(config["proxy-groups"].find(group => group.name === "线路出口")).toBeUndefined();
  expect(config["proxy-groups"].find(group => group.name === "应用").proxies).toEqual(["DIRECT", "香港到台湾"]);
  expect(config["proxy-groups"].find(group => group.name === "不加链路").proxies).toContain("香港到台湾");
  expect(config["proxy-groups"].some(group => group.name === "代理链")).toBe(false);
});

test("chain group declarations must target a defined manual selector", () => {
  expect(() => core.parseConfig("[custom]\nsubscribemanager_chain_group=不存在\ncustom_proxy_group=出口`select`.*", "ini")).toThrow("已定义的 select 策略组");
});

test.each(["acl-auto", "acl-fallback", "acl-adblock", "acl-no-reject"])(
  "%s retains usable offline results with usable defaults and attribution without injected DNS or TUN",
  async (id) => {
    const installed = await loadSavedTemplateFixture(id);
    const state = await choose(installed.template.id);
    expect(state.routing.issues).toEqual([]);
    expect(state.routing.unsupportedCount).toBe(0);
    const text = workspace.compileMihomo(state);
    const config = yaml.load(text);
    expect(config["rule-providers"]).toBeUndefined();
    expect(config.dns).toBeUndefined();
    expect(config.tun).toBeUndefined();
    expect(config["proxy-groups"].some(group => group.name === "代理选择")).toBe(false);
    const groups = config["proxy-groups"];
    const main = groups.find((group) => group.name === "🚀 节点选择");
    const first = groups.find((group) => group.name === main.proxies[0]);
    expect(first.type).toBe(id === "acl-fallback" ? "fallback" : "url-test");
    expect(first.proxies).toEqual([config.proxies[0].name]);
    expect(config.proxies[0].name).toContain("香港 HK");
    expect(first.interval).toBeGreaterThan(0);
    const template = state.localTemplate.template;
    expect(template.importOrigin.sourceCommit).toMatch(/^[a-f0-9]{40}$/);
    expect(template.importOrigin.originalSha256).toHaveLength(64);
    expect(
      template.snapshots.every((snapshot) => snapshot.sha256.length === 64),
    ).toBe(true);
    const sets = state.localTemplate.ruleSets;
    expect(sets.every((set) => set.source.license === "CC-BY-SA-4.0")).toBe(
      true,
    );
    const sources = sets.map((set) => set.source.url).join(" ");
    if (id === "acl-no-reject")
      expect(sources).not.toMatch(/Ban(AD|ProgramAD|Easy)/);
    expect(
      sets.flatMap((set) => set.rules).filter((rule) => rule.unsupported),
    ).toHaveLength(0);
    expect(
      sets.flatMap((set) => set.rules).filter((rule) => rule.compatibility),
    ).toHaveLength(1);
    const converted = state.routing.adaptedRules[0];
    expect(config.rules).toContain(`DOMAIN,www.amazon.com,${converted.target}`);
    expect(text).not.toContain("URL-REGEX");
    if (id === "acl-adblock") {
      expect(sources).toContain("BanEasyList.list");
      expect(sources).toContain("BanEasyListChina.list");
      expect(sources).toContain("BanEasyPrivacy.list");
    }
    expect(await workspace.currentContent("template-test")).toBe(text);
    fs.writeFileSync(`/tmp/sm-presets-${id}.yaml`, text);
  },
);

test("simple builtin generates local rules without downloads; shared rule edits automatically refresh subscribed output", async () => {
  const installed = await loadSavedTemplateFixture("simple-proxy");
  let state = await choose(installed.template.id);
  const output = workspace.compileMihomo(state);
  const config = yaml.load(output);
  expect(config.rules).toContain("DOMAIN-SUFFIX,lan,DIRECT");
  expect(config.dns).toBeUndefined();
  expect(config["rule-providers"]).toBeUndefined();
  const set = state.localTemplate.ruleSets[0];
  await library.saveRuleSet(set.id, {
    name: set.name,
    revision: set.revision,
    text: library.textForRules(set) + "\nDOMAIN-SUFFIX,new.example,REJECT",
  });
  expect(await workspace.currentContent("template-test")).toContain(
    "new.example",
  );
  const changed = await workspace.readWorkspace("template-test");
  expect(changed.output.current).toBe(true);
  fs.writeFileSync("/tmp/sm-templates-simple.yaml", output);
});

test("INI imports download and snapshot dependencies, and TOML preserves equivalent groups and ordered rules", async () => {
  let calls = 0;
  const job = await library.startImport(
    { name: "INI 本地", text: ini, format: "ini" },
    async (url) => {
      calls++;
      expect(url).toBe("https://rules.example/list");
      return "DOMAIN-SUFFIX,example.com\nIP-CIDR,1.2.3.0/24,no-resolve";
    },
  );
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("ready");
  expect(calls).toBe(1);
  const saved = await library.commitImport(job.id);
  const snapshot = await library.templateSnapshot(saved.id);
  expect(snapshot.template.snapshots[0].sha256).toHaveLength(64);
  expect(snapshot.template.importOrigin.originalText).toBe(ini);
  expect(snapshot.ruleSets[0].rules.map((rule) => rule.type)).toEqual([
    "DOMAIN-SUFFIX",
    "IP-CIDR",
  ]);
  let state = await choose(saved.id);
  const config = yaml.load(workspace.compileMihomo(state));
  expect(config["proxy-groups"].some((group) => group.name === "代理组")).toBe(
    true,
  );
  expect(config.rules).toContain("DOMAIN-SUFFIX,example.com,代理组");
  expect(config.rules.at(-1)).toBe("MATCH,代理组");
  const toml =
    'version = 1\n[custom]\nenable_rule_generator = true\n[[custom_groups]]\nname = "代理组"\ntype = "select"\nrule = [".*"]\n[[rulesets]]\ngroup = "代理组"\nruleset = "https://rules.example/list"\n[[rulesets]]\ngroup = "代理组"\nruleset = "[]FINAL"';
  const imported = await library.startImport(
    { name: "TOML 本地", text: toml, format: "auto" },
    async () => "DOMAIN-SUFFIX,example.com\nIP-CIDR,1.2.3.0/24,no-resolve",
  );
  await imported.task;
  const second = await library.commitImport(imported.id);
  state = await choose(second.id);
  expect(
    yaml
      .load(workspace.compileMihomo(state))
      ["proxy-groups"].filter((group) => group.name === "代理组"),
  ).toHaveLength(1);
  expect(
    core.normalizeUrl(
      "https://github.com/baixiaoshengofficial/rules/blob/main/baixiaosheng.toml",
    ),
  ).toBe(
    "https://raw.githubusercontent.com/baixiaoshengofficial/rules/main/baixiaosheng.toml",
  );
});

test("incomplete dependencies persist reports, block application and can retry using successful snapshots", async () => {
  const text = ini.replace(
    "ruleset=代理组,[]FINAL",
    "ruleset=代理组,https://rules.example/missing\nruleset=代理组,[]FINAL",
  );
  let readyReads = 0;
  const job = await library.startImport(
    { name: "缺少依赖", text },
    async (url) => {
      if (url.endsWith("/missing")) throw Error("HTTP 404");
      readyReads++;
      return "DOMAIN-SUFFIX,example.com";
    },
  );
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("incomplete");
  const saved = await library.commitImport(job.id);
  let state = await choose(saved.id);
  expect(state.routing.issues.join(" ")).toContain("缺少依赖");
  expect(state.output.current).toBe(false);
  expect(state.output.error).toContain("缺少依赖");
  const retried = await library.retryImport(job.id, async (url) => {
    expect(url).toBe("https://rules.example/missing");
    return "DOMAIN-SUFFIX,retry.example";
  });
  await retried.task;
  await library.commitImport(job.id);
  expect(readyReads).toBe(1);
  state = await workspace.readWorkspace("template-test", {
    includeTemplate: true,
  });
  expect(state.routing.issues).toHaveLength(0);
  expect(workspace.compileMihomo(state)).toContain("retry.example");
});

test("missing regional groups require per-subscription binding and never silently become DIRECT", async () => {
  const job = await library.startImport(
    { name: "美国地区", text: ini.replace("`select`.*", "`select`美国") },
    async () => "DOMAIN-SUFFIX,example.com",
  );
  await job.task;
  const saved = await library.commitImport(job.id);
  let state = await choose(saved.id);
  expect(state.routing.issues.join(" ")).toContain("没有匹配");
  const id = state.nodes[0].id;
  state = await choose(saved.id, { 代理组: ["node:" + id] });
  expect(buildTemplatePlan(state).issues).toHaveLength(0);
  expect(workspace.compileMihomo(state)).toContain("香港 HK");
  const resource = await library.getResource("template", saved.id);
  expect(resource.policyGroups[0].selectors).toEqual(["美国"]);
  state = await choose(saved.id, { 代理组: ["group:代理组"] });
  expect(state.routing.issues.join(" ")).toContain("循环");
});

test("unrecognized expressions remain intact and cause an actual parse error instead of being skipped", async () => {
  const job = await library.startImport(
    { name: "不能识别的表达式", text: ini },
    async () =>
      "URL-REGEX,(arbitrary|unknown)/some-path\nDOMAIN-SUFFIX,keep.example",
  );
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("incomplete");
  const saved = await library.commitImport(job.id);
  const state = await choose(saved.id);
  expect(state.routing.unsupportedCount).toBe(1);
  expect(() => workspace.compileMihomo(state)).toThrow("未能完成格式转换");
  expect(state.localTemplate.ruleSets[0].rules[0]).toMatchObject({
    type: "URL-REGEX",
    enabled: true,
  });
});

const providerUrl = "https://rules.example/ordered.list";
const orderedTemplates = {
  ini: [
    "[custom]",
    "custom_proxy_group=地区节点`fallback`(?i)香港`[]地区均衡`[]REJECT`https://test.example/204`60,5,50",
    "custom_proxy_group=地区均衡`load-balance`(?i)香港`https://test.example/204`300",
    `ruleset=地区节点,${providerUrl}`,
    "ruleset=DIRECT,[]DOMAIN,first.example",
    "ruleset=地区节点,[]FINAL",
  ].join("\n"),
  toml: `
[[custom_groups]]
name = "地区节点"
type = "fallback"
rule = ["(?i)香港", "[]地区均衡", "[]REJECT"]
url = "https://test.example/204"
interval = 60
timeout = 5
tolerance = 50
[[custom_groups]]
name = "地区均衡"
type = "load-balance"
rule = ["(?i)香港"]
url = "https://test.example/204"
strategy = "consistent-hashing"
[[rulesets]]
group = "地区节点"
ruleset = "${providerUrl}"
[[rulesets]]
group = "DIRECT"
ruleset = "[]DOMAIN,first.example"
[[rulesets]]
group = "地区节点"
ruleset = "[]FINAL"
`,
  yaml: `
proxy-groups:
  - name: 地区节点
    type: fallback
    proxies: [__PROXY_NODES__, 地区均衡, REJECT]
    filter: '(?i)香港'
    url: https://test.example/204
    interval: 60
    timeout: 5000
    tolerance: 50
  - name: 地区均衡
    type: load-balance
    include-all-proxies: true
    filter: '(?i)香港'
    url: https://test.example/204
    interval: 300
    strategy: consistent-hashing
rule-providers:
  ordered:
    type: http
    behavior: classical
    format: text
    url: ${providerUrl}
rules:
  - RULE-SET,ordered,地区节点
  - DOMAIN,first.example,DIRECT
  - MATCH,地区节点
`,
};

test.each(Object.entries(orderedTemplates))(
  "%s publishes the exact source rule order and each region's ordered members",
  async (format, text) => {
    await NodeRepository.create({
      subscriptionId: subId, name: "台湾 TW", originalLink: nodeLink("台湾 TW"), type: "ss",
    });
    const job = await library.startImport({ name: "分组顺序", text, format }, async url => {
      expect(url).toBe(providerUrl);
      return "DOMAIN,first.example\nAND,((NETWORK,UDP),(DST-PORT,443))\nIP-CIDR,198.51.100.0/24,no-resolve";
    });
    await job.task;
    expect((await library.getImport(job.id)).status).toBe("ready");
    const saved = await library.commitImport(job.id);
    const state = await choose(saved.id);
    expect(state.output.current).toBe(true);
    const config = yaml.load(await workspace.currentContent("template-test"));
    expect(config.rules).toEqual([
      "DOMAIN,first.example,地区节点",
      "AND,((NETWORK,UDP),(DST-PORT,443)),地区节点",
      "IP-CIDR,198.51.100.0/24,地区节点,no-resolve",
      "DOMAIN,first.example,DIRECT",
      "MATCH,地区节点",
    ]);
    expect(config["proxy-groups"]).toEqual([
      { name: "地区节点", type: "fallback", proxies: ["香港 HK", "地区均衡", "REJECT"], url: "https://test.example/204", interval: 60, timeout: 5000, tolerance: 50 },
      { name: "地区均衡", type: "load-balance", proxies: ["香港 HK"], url: "https://test.example/204", interval: 300, strategy: "consistent-hashing" },
    ]);
  },
);

test("import rejects rule parameters it would otherwise discard", () => {
  const yamlWithFlag = orderedTemplates.yaml.replace("RULE-SET,ordered,地区节点", "RULE-SET,ordered,地区节点,no-resolve");
  expect(() => core.parseConfig(yamlWithFlag, "yaml")).toThrow("暂不能完整转换的参数");
  expect(() => core.parseRule("FINAL,unexpected", "地区节点")).toThrow("兜底规则含未识别的参数");
});

test("editing uses revision checks, rule order survives disabled lines, and referenced resources cannot be deleted", async () => {
  const installed = await loadSavedTemplateFixture("simple-proxy");
  const template = await library.getResource("template", installed.template.id);
  const copied = await library.duplicateResource("template", template.id);
  expect(copied.id).not.toBe(template.id);
  await library.saveTemplate(template.id, { ...template, name: "我的修改" });
  await expect(
    library.saveTemplate(template.id, { ...template, name: "旧窗口" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(
    library.deleteResource("ruleset", template.ruleSetIds[0]),
  ).rejects.toThrow("被模板使用");
  await choose(template.id);
  await expect(library.deleteResource("template", template.id)).rejects.toThrow(
    "被订阅使用",
  );
  const rules = library.rulesFromText(
    "# disabled: DOMAIN-SUFFIX,a.example,DIRECT\nAND,((NETWORK,UDP),(DST-PORT,443)),REJECT\nMATCH,PROXY",
  );
  expect(rules.map((rule) => rule.type)).toEqual([
    "DOMAIN-SUFFIX",
    "AND",
    "MATCH",
  ]);
  expect(rules[0].enabled).toBe(false);
});

test("all eight Baixiaosheng legacy rules become active native rules without confirmation and preserve their order and targets", async () => {
  for (const name of [
    "香港 家宽 hkl",
    "台湾 twl",
    "日本 jpl",
    "新加坡 sgoracle",
    "美国 US",
    "加拿大 CA",
  ])
    await NodeRepository.create({
      subscriptionId: subId,
      name,
      originalLink: nodeLink(name),
      type: "ss",
    });
  const original = require("../resources/builtin/baixiaosheng.json");
  const { importOrigin, snapshots } = original.template;
  const sources = new Map(snapshots.map(snapshot => [snapshot.url, snapshot.text]));
  sources.set(importOrigin.sourceUrl, importOrigin.originalText);
  const job = await library.startImport({ name: original.template.name, url: importOrigin.sourceUrl }, async url => sources.get(url));
  await job.task;
  expect((await library.getImport(job.id)).status).toBe("ready");
  const imported = await library.commitImport(job.id);
  expect(imported.builtin).toBeUndefined();
  let state = await choose(imported.id);
  expect(state.localTemplate.template.policyGroups).toHaveLength(36);
  expect(state.routing.unsupportedCount).toBe(0);
  expect(state.routing.ignoredUnsupportedCount).toBe(0);
  expect(state.routing.adaptedRules).toHaveLength(8);
  expect(state.routing.issues).toEqual([]);
  for (let index = 0; index < original.ruleSets.length; index++) {
    const before = original.ruleSets[index].rules,
      after = state.localTemplate.ruleSets[index].rules;
    expect(after).toHaveLength(before.length);
    expect(
      after.map((rule) => [
        rule.compatibility?.original.type || rule.type,
        rule.compatibility?.original.value || rule.value,
        rule.target,
        rule.enabled,
      ]),
    ).toEqual(
      before.map((rule) => [rule.compatibility?.original.type || rule.type, rule.compatibility?.original.value || rule.value, rule.target, rule.enabled]),
    );
  }
  const output = workspace.compileMihomo(state),
    config = yaml.load(output);
  expect(config["proxy-groups"].map(group => group.name)).toEqual(state.localTemplate.template.policyGroups.map(group => group.name));
  const balanced = config["proxy-groups"].filter(
    (group) => group.type === "load-balance",
  );
  expect(balanced.length).toBeGreaterThan(0);
  expect(
    balanced.every((group) => group.strategy === "consistent-hashing"),
  ).toBe(true);
  expect(
    config["proxy-groups"].every((group) =>
      ["select", "url-test", "fallback", "load-balance"].includes(group.type),
    ),
  ).toBe(true);
  expect(config["find-process-mode"]).toBe("strict");
  expect(output).not.toContain("URL-REGEX");
  for (const rule of state.routing.adaptedRules)
    expect(config.rules).toContain(
      [rule.replacement.type, rule.replacement.value, rule.target].join(","),
    );
  expect(config.rules).toContain("DOMAIN,www.amazon.com,🌍 国外媒体");
  expect(config.rules).toContain(
    "DST-PORT,25/465/587/110/995/143/993,🎯 全球直连",
  );
  await workspace.saveSettings("template-test", {
    revision: state.revision,
    settings: { ...state.settings, rules: "DOMAIN,after.example,DIRECT" },
  });
  expect(await workspace.currentContent("template-test")).toContain(
    "after.example",
  );
  fs.writeFileSync("/tmp/sm-templates-baixiaosheng.yaml", output);
});

test("manual creation, INI and TOML imports store the same native rules and retain the original expression", async () => {
  const expression = "assets\\d+\\.xboxlive\\.(com|cn)";
  const manual = await library.saveRuleSet(null, {
    name: "手动录入",
    text: `URL-REGEX,${expression},代理组`,
  });
  const job = await library.startImport(
    { name: "INI转换", text: ini },
    async () => `URL-REGEX,${expression}`,
  );
  await job.task;
  expect((await library.getImport(job.id)).result.unsupportedCount).toBe(0);
  expect((await library.getImport(job.id)).result.convertedRules).toHaveLength(
    1,
  );
  const saved = await library.commitImport(job.id);
  const snapshot = await library.templateSnapshot(saved.id);
  const imported = snapshot.ruleSets[0].rules[0];
  const created = (await library.getResource("ruleset", manual.id)).rules[0];
  expect(created.type).toBe("DOMAIN-REGEX");
  expect(created.value).toBe(imported.value);
  expect(created.compatibility.original).toEqual(
    imported.compatibility.original,
  );
  const existing = await library.getResource("ruleset", manual.id);
  await library.saveRuleSet(existing.id, {
    name: existing.name,
    revision: existing.revision,
    text: library.textForRules(existing),
  });
  expect(
    (await library.getResource("ruleset", manual.id)).rules[0].compatibility
      .original,
  ).toEqual(created.compatibility.original);
  const toml =
    'version = 1\n[[custom_groups]]\nname = "代理组"\ntype = "select"\nrule = [".*"]\n[[rulesets]]\ngroup = "代理组"\nruleset = "https://rules.example/list"';
  const second = await library.startImport(
    { name: "TOML转换", text: toml },
    async () => `URL-REGEX,${expression}`,
  );
  await second.task;
  const template = await library.commitImport(second.id);
  expect(
    (await library.templateSnapshot(template.id)).ruleSets[0].rules[0].value,
  ).toBe(created.value);
});

test("saved daily and application templates compile their own local rule sets without remote providers", async () => {
  for (const id of ["acl-daily", "apps"]) {
    const installed = await loadSavedTemplateFixture(id);
    const state = await choose(installed.template.id);
    expect(state.routing.issues).toHaveLength(0);
    const content = workspace.compileMihomo(state);
    expect(yaml.load(content)["rule-providers"]).toBeUndefined();
    fs.writeFileSync("/tmp/sm-templates-" + id + ".yaml", content);
  }
});

test("previously stored rules are converted on read, old skip choices do not discard them, and editing keeps automatic conversion", async () => {
  const raw = require("./fixtures/legacyUrlRules.json")
    .find((rule) => rule.value === "assets\\d+\\.xboxlive\\.(com|cn)");
  const set = await library.saveRuleSet(null, {
    name: "旧数据",
    text: "DOMAIN,placeholder.example,代理组",
  });
  const original = { ...raw, id: "legacy-original", target: "代理组" };
  await dbRun("UPDATE local_rule_sets SET body=? WHERE id=?", [
    JSON.stringify({
      id: set.id,
      name: "旧数据",
      revision: 1,
      rules: [original],
    }),
    set.id,
  ]);
  const template = await library.saveTemplate(null, {
    name: "旧模板",
    ruleSetIds: [set.id],
    policyGroups: [{ name: "代理组", type: "select", selectors: [".*"] }],
    defaultPolicy: "代理组",
  });
  let state = await choose(template.id);
  const signature = state.signature;
  await workspace.saveSettings("template-test", {
    revision: state.revision,
    settings: {
      ...state.settings,
      disabledTemplateRuleIds: ["legacy-original"],
      templateRuleAdaptations: { version: 0, ruleIds: [] },
    },
  });
  state = await workspace.readWorkspace("template-test", {
    includeTemplate: true,
  });
  expect(state.routing.issues).toEqual([]);
  expect(state.routing.adaptedRules).toHaveLength(1);
  expect(workspace.compileMihomo(state)).toContain(
    "DOMAIN-REGEX,^assets[0-9]+\\.xboxlive\\.(com|cn)$,代理组",
  );
  const read = await library.getResource("ruleset", set.id);
  expect(read.rules[0].compatibility.original.value).toBe(raw.value);
  await library.saveRuleSet(read.id, {
    name: read.name,
    revision: read.revision,
    text: `URL-REGEX,${raw.value},代理组`,
  });
  state = await workspace.readWorkspace("template-test");
  expect(state.routing.issues).toEqual([]);
  expect(state.routing.adaptedRules).toHaveLength(1);
  expect(state.signature).not.toBe(signature);
});

test("confirmed missing-group fallback follows the default proxy and preserves template region conditions", async () => {
  const job = await library.startImport(
    { name: "缺少地区", text: ini.replace("`select`.*", "`select`美国") },
    async () => "DOMAIN-SUFFIX,example.com",
  );
  await job.task;
  const saved = await library.commitImport(job.id);
  let state = await choose(saved.id);
  expect(state.routing.emptyGroups).toEqual(["代理组"]);
  state = await choose(saved.id, { 代理组: ["group:代理选择"] });
  const config = yaml.load(workspace.compileMihomo(state));
  expect(
    config["proxy-groups"].find((group) => group.name === "代理组").proxies,
  ).toEqual(["代理选择"]);
  expect(
    (await library.getResource("template", saved.id)).policyGroups[0].selectors,
  ).toEqual(["美国"]);
});

test("visual node filters preview the same nodes emitted by Mihomo and respect optional groups", async () => {
  for (const [name, type, enabled] of [
    ["香港 [优选]", "ss", 1], ["香港 [优选] 测试", "ss", 1],
    ["香港普通", "ss", 1], ["香港 [优选] 停用", "ss", 0], ["美国", "ss", 1],
  ]) {
    const { lastID } = await NodeRepository.create({ subscriptionId: subId, name, originalLink: nodeLink(name), type });
    if (!enabled) await dbRun("UPDATE nodes SET enabled = 0 WHERE id = ?", [lastID]);
  }
  const selected = {
    name: "精选", type: "select", selectors: [".*"],
    nodeFilter: { include: ["[优选]"], exclude: ["测试"], protocols: ["ss"] },
  };
  const ignored = {
    name: "日本可选", type: "select", selectors: [".*"],
    nodeFilter: { include: ["日本"] }, omitWhenEmpty: true,
  };
  const set = await library.saveRuleSet(null, { name: "应用规则", text: "DOMAIN,app.example,DIRECT" });
  const template = await library.saveTemplate(null, {
    name: "可视化策略", ruleSetIds: [set.id], ruleSetTargets: { [set.id]: selected.name },
    policyGroups: [selected, ignored, { name: "出口", type: "select", selectors: ["[]精选", "[]日本可选"] }],
    defaultPolicy: "出口", regionGroups: true,
  });
  const preview = await library.previewGroup({ path: "template-test", ...selected });
  expect(preview).toEqual({ count: 1, nodes: [{ name: "香港 [优选]", type: "ss" }] });
  const state = await choose(template.id);
  const config = yaml.load(await workspace.currentContent("template-test"));
  expect(state.output.current).toBe(true);
  expect(config["proxy-groups"].find(group => group.name === "精选").proxies).toEqual(preview.nodes.map(node => node.name));
  expect(config["proxy-groups"].find(group => group.name === "出口").proxies).toEqual(["精选"]);
  expect(config["proxy-groups"].map(group => group.name)).toEqual(["精选", "出口", "香港节点", "美国节点"]);
  expect(config.rules).toContain("DOMAIN,app.example,精选");
  const { testRules } = require("../utils/templates/ruleTester");
  expect(testRules(await library.templateSnapshot(template.id), { value: "app.example" }).target).toBe("精选");
});

test("an empty optional group remains required when a rule explicitly targets it", async () => {
  const set = await library.saveRuleSet(null, { name: "应用规则", text: "DOMAIN,app.example,JP" });
  const template = await library.saveTemplate(null, {
    name: "需要日本节点", ruleSetIds: [set.id],
    policyGroups: [{ name: "JP", type: "select", selectors: ["JP"], omitWhenEmpty: true }],
  });
  const state = await choose(template.id);
  expect(state.routing.emptyGroups).toEqual(["JP"]);
  expect(state.output.current).toBe(false);
});

test("invalid resource data propagates separately from missing templates and rule sets", async () => {
  expect((await library.templateSnapshot("missing")).error).toContain("已删除");
  await dbRun("INSERT INTO local_templates (id, name, body, updated_at) VALUES ('broken', '损坏', ?, 'now')",
    [JSON.stringify({ ruleSetIds: ["bad-set"] })]);
  expect((await library.templateSnapshot("broken")).error).toContain("规则集已删除");
  await dbRun("INSERT INTO local_rule_sets (id, name, body, updated_at) VALUES ('bad-set', '规则', '{', 'now')");
  await expect(library.templateSnapshot("broken")).rejects.toBeInstanceOf(SyntaxError);
  await dbRun("UPDATE local_templates SET body = '{' WHERE id = 'broken'");
  await expect(library.templateSnapshot("broken")).rejects.toBeInstanceOf(SyntaxError);
});
