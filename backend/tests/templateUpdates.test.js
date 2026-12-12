jest.mock("../config", () => ({ databasePath: ":memory:" }));
const express = require("express");
const request = require("supertest");
const yaml = require("js-yaml");
const { initializeDatabase, getDB } = require("../database");
const { dbRun, dbQuery, NodeRepository } = require("../utils/database/operations");
const library = require("../services/templateLibraryService");
const updates = require("../services/templateUpdateService");
const workspace = require("../services/workspaceService");
const app = express();
app.use(express.json());
app.use("/library", require("../routes/templateRoutes"));
app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
const root = "https://rules.example/template.ini", list = "https://rules.example/proxy.list";
const ini = `[custom]\ncustom_proxy_group=出口\`select\`.*\nruleset=出口,${list}\nruleset=出口,[]FINAL`;
const toml = `version = 1\n[[custom_groups]]\nname="出口"\ntype="select"\nrule=[".*"]\n[[rulesets]]\ngroup="出口"\nruleset="${list}"\n[[rulesets]]\ngroup="出口"\nruleset="[]FINAL"`;
async function imported(text = ini, url = root) {
  const job = await library.startImport({ name: "我的规则", ...(url ? { url } : { text, fileName: "uploaded.ini" }) }, async address => address === url ? text : "DOMAIN,old.example\nDOMAIN,keep.example\nDOMAIN,remove.example");
  await job.task;
  const template = await library.commitImport(job.id);
  return library.templateSnapshot(template.id);
}
async function update(kind, resource, download) {
  const job = await updates.startUpdate(kind, resource.id, resource.revision, download);
  await job.task;
  return updates.getUpdate(job.id);
}
beforeAll(initializeDatabase);
afterAll(async () => { await getDB().close(); });
beforeEach(async () => {
  for (const table of ["nodes", "subscriptions", "local_templates", "local_rule_sets", "seeded_library_resources", "template_imports", "resource_updates"]) await dbRun("DELETE FROM " + table);
});

test.each(["ini", "toml"])("%s source updates retain IDs and refresh actual subscription output", async format => {
  const text = format === "ini" ? ini : toml;
  const before = await imported(text, root.replace('.ini', '.' + format));
  const subId = (await dbRun("INSERT INTO subscriptions (name,path) VALUES (?,?)", ["更新测试", "rules-update"])).lastID;
  await NodeRepository.create({ subscriptionId: subId, name: "Example", type: "ss", originalLink: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example" });
  const state = await workspace.readWorkspace("rules-update");
  await workspace.saveSettings("rules-update", { revision: state.revision, settings: { ...state.settings, templateId: before.template.id, bindings: { 出口: ['node:' + state.nodes[0].id] }, rules: 'DOMAIN,local.example,DIRECT' } });
  const originalState = await workspace.readWorkspace("rules-update"), urls = [];
  expect(originalState.output.current).toBe(true);
  const job = await update("template", before.template, async url => { urls.push(url); return url === list ? "DOMAIN,keep.example\nDOMAIN,new.example" : text; });
  expect(job.status).toBe("ready");
  expect(urls).toEqual(expect.arrayContaining([root.replace('.ini', '.' + format), list]));
  const after = await library.templateSnapshot(before.template.id);
  expect(after.template.ruleSetIds).toEqual(before.template.ruleSetIds);
  expect(after.ruleSets[0].rules.map(rule => rule.value)).toEqual(["keep.example", "new.example"]);
  expect(after.ruleSets[0].rules[0].id).toBe(before.ruleSets[0].rules[1].id);
  const newState = await workspace.readWorkspace("rules-update");
  expect(newState.settings).toEqual(originalState.settings);
  expect(newState.output.current).toBe(true);
  const output = yaml.load(await workspace.currentContent("rules-update"));
  expect(output.rules).toContain("DOMAIN,new.example,出口");
  expect(output.rules).toContain("DOMAIN,local.example,DIRECT");
  expect(output.rules).not.toContain("DOMAIN,old.example,出口");
  const unchanged = await update("template", after.template, async url => url === list ? "DOMAIN,keep.example\nDOMAIN,new.example" : text);
  expect(unchanged).toMatchObject({ status: "ready", result: { changed: 0 } });
  expect((await library.getResource("template", before.template.id)).revision).toBe(after.template.revision);
});

test("switching from a pinned INI to its branch refreshes group selectors and published members", async () => {
  const pinned = "https://raw.githubusercontent.com/example/rules/0123456789abcdef0123456789abcdef01234567/groups.ini";
  const branch = "https://github.com/example/rules/blob/main/groups.ini";
  const rawBranch = "https://raw.githubusercontent.com/example/rules/main/groups.ini";
  const oldIni = ini.replace("select`.*", "select`HINET");
  const currentIni = ini.replace("select`.*", "select`(?i)(🇭🇰|HKBN)`[]REJECT")
    .replace("[custom]", "[custom]\nadd_emoji=false\nremove_old_emoji=false");
  const before = await imported(oldIni, pinned);
  const subId = (await dbRun("INSERT INTO subscriptions (name,path) VALUES (?,?)", ["分组更新", "groups-update"])).lastID;
  for (const name of ["🇭🇰", "香港 HKBN", "台湾 HINET"]) {
    const link = "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#" + encodeURIComponent(name);
    await NodeRepository.create({ subscriptionId: subId, name, type: "ss", originalLink: link });
  }
  const state = await workspace.readWorkspace("groups-update");
  await workspace.saveSettings("groups-update", {
    revision: state.revision, settings: { ...state.settings, templateId: before.template.id },
  });
  const members = async () => yaml.load(await workspace.currentContent("groups-update"))["proxy-groups"][0].proxies;
  expect(await members()).toEqual(["台湾 HINET"]);

  const edited = await library.saveTemplate(before.template.id, { ...before.template, updateUrl: branch });
  const downloaded = [];
  const result = await update("template", edited, async address => {
    downloaded.push(address);
    return address === rawBranch ? currentIni : "DOMAIN,new.example";
  });
  expect(result.status).toBe("ready");
  expect(downloaded).toEqual([rawBranch, list]);
  const after = await library.getResource("template", edited.id);
  expect(after.policyGroups[0].selectors).toEqual(["(?i)(🇭🇰|HKBN)", "[]REJECT"]);
  expect(await members()).toEqual(["🇭🇰", "香港 HKBN", "REJECT"]);
});

test("rule updates keep local additions, removals, disabled choices and custom names", async () => {
  const before = await imported(), set = before.ruleSets[0];
  await library.saveRuleSet(set.id, { revision: set.revision, name: "我的自定义名称", description: "说明", text: "DOMAIN,old.example,出口\n# disabled: DOMAIN,keep.example,出口\nDOMAIN,mine.example,DIRECT" });
  const current = await library.getResource("ruleset", set.id);
  expect((await update("ruleset", current, async () => "DOMAIN,keep.example\nDOMAIN,remove.example\nDOMAIN,added.example")).status).toBe("ready");
  const after = await library.getResource("ruleset", set.id);
  expect(after.name).toBe("我的自定义名称");
  expect(after.rules.map(rule => rule.value)).toEqual(["keep.example", "added.example", "mine.example"]);
  expect(after.rules[0]).toMatchObject({ id: current.rules[1].id, enabled: false });
  expect(after.rules[2].target).toBe("DIRECT");
});

test.each([
  { format: "yaml", behavior: "domain", body: "payload:\n - '+.new.example'", value: "new.example", type: "DOMAIN-SUFFIX" },
  { format: "text", behavior: "ipcidr", body: "203.0.113.0/24", value: "203.0.113.0/24", type: "IP-CIDR" },
])("provider updates preserve parser metadata: $behavior", async provider => {
  const set = await library.saveRuleSet(null, { name: "Provider", text: "DOMAIN,old.example,PROXY", updateUrl: list });
  const full = await library.getResource("ruleset", set.id);
  full.source = { ...full.source, target: 'PROXY', behavior: provider.behavior, format: provider.format };
  await dbRun("UPDATE local_rule_sets SET body=? WHERE id=?", [JSON.stringify(full), set.id]);
  expect((await update("ruleset", full, async () => provider.body)).status).toBe("ready");
  expect((await library.getResource("ruleset", set.id)).rules[0]).toMatchObject({ type: provider.type, value: provider.value, target: "PROXY" });
});

test.each(["download", "html", "empty", "unconvertible"])("%s failures preserve every template and rule row", async failure => {
  const before = await imported();
  const rows = await dbQuery("SELECT * FROM local_rule_sets ORDER BY id"), templates = await dbQuery("SELECT * FROM local_templates ORDER BY id");
  const result = await update("template", before.template, async url => {
    if (url !== list) return ini;
    if (failure === "download") throw new Error("HTTP 503");
    return { html: "<!doctype html><html>error</html>", empty: "# empty", unconvertible: "UNKNOWN-RULE,bad.example" }[failure];
  });
  expect(result.status).toBe("failed");
  expect(await dbQuery("SELECT * FROM local_rule_sets ORDER BY id")).toEqual(rows);
  expect(await dbQuery("SELECT * FROM local_templates ORDER BY id")).toEqual(templates);
});

test("uploaded templates update their referenced lists without a remote root", async () => {
  const before = await imported(ini, ""), urls = [];
  expect((await update("template", before.template, async url => { urls.push(url); return "DOMAIN,new.example"; })).status).toBe("ready");
  expect(urls).toEqual([list]);
  expect((await library.templateSnapshot(before.template.id)).ruleSets[0].rules[0].value).toBe("new.example");
});

test("concurrent local edits win and a second click reuses the running job", async () => {
  const before = await imported();
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; }), gate = new Promise(resolve => { release = resolve; });
  const job = await updates.startUpdate("template", before.template.id, before.template.revision, async url => { started(); await gate; return url === list ? "DOMAIN,new.example" : ini; });
  await waiting;
  const second = await updates.startUpdate("template", before.template.id, before.template.revision, async () => { throw new Error("Must not start twice"); });
  expect(second.id).toBe(job.id);
  const set = before.ruleSets[0];
  await library.saveRuleSet(set.id, { revision: set.revision, name: set.name, text: "DOMAIN,local-edit.example,出口" });
  release(); await job.task;
  expect((await updates.getUpdate(job.id)).status).toBe("failed");
  expect((await library.getResource("ruleset", set.id)).rules[0].value).toBe("local-edit.example");
  expect((await library.getResource("template", before.template.id)).revision).toBe(before.template.revision);
});

test("routes validate revisions and origins, and support changing GitHub source addresses", async () => {
  const local = await library.saveRuleSet(null, { name: "本地规则", text: "DOMAIN,local.example,DIRECT" });
  await request(app).post(`/library/rulesets/${local.id}/update`).send({ revision: 0 }).expect(409);
  await request(app).post(`/library/rulesets/${local.id}/update`).send({ revision: local.revision }).expect(400);
  await request(app).post('/library/templates/missing/update').send({ revision: 1 }).expect(404);
  await request(app).get('/library/updates/missing').expect(404);
  const changed = await request(app).put(`/library/rulesets/${local.id}`).send({ revision: local.revision, name: local.name, text: 'DOMAIN,local.example,DIRECT', updateUrl: 'https://github.com/example/rules/blob/main/test.list' }).expect(200);
  expect(changed.body.data.source.updateUrl).toBe('https://raw.githubusercontent.com/example/rules/main/test.list');
  await request(app).put(`/library/rulesets/${local.id}`).send({ revision: changed.body.data.revision, name: local.name, text: 'DOMAIN,local.example,DIRECT', updateUrl: 'file:///etc/passwd' }).expect(400);
});

test("refreshing a template honors a rule list's edited update address and keeps its ID", async () => {
  const before = await imported(), set = before.ruleSets[0];
  await library.saveRuleSet(set.id, { revision: set.revision, name: set.name, text: library.textForRules(set), updateUrl: 'https://replacement.example/list' });
  const template = await library.getResource('template', before.template.id), urls = [];
  expect((await update('template', template, async url => { urls.push(url); return url === root ? ini : 'DOMAIN,changed.example'; })).status).toBe('ready');
  expect(urls).toContain('https://replacement.example/list');
  expect(urls).not.toContain(list);
  const after = await library.templateSnapshot(template.id);
  expect(after.template.ruleSetIds).toEqual(before.template.ruleSetIds);
  expect(after.ruleSets[0].rules[0].value).toBe('changed.example');
});

test("an update that would break a working subscription rolls back templates, lists and output together", async () => {
  const before = await imported();
  const subId = (await dbRun("INSERT INTO subscriptions (name,path) VALUES (?,?)", ['回退测试', 'rollback-update'])).lastID;
  await NodeRepository.create({ subscriptionId: subId, name: 'Example', type: 'ss', originalLink: 'ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example' });
  const edited = await library.saveTemplate(before.template.id, { ...before.template, policyGroups: [{ name: '出口', type: 'select', selectors: ['[]DIRECT'] }] });
  const state = await workspace.readWorkspace('rollback-update');
  await workspace.saveSettings('rollback-update', { revision: state.revision, settings: { ...state.settings, templateId: edited.id } });
  const output = await workspace.currentContent('rollback-update');
  const rows = await dbQuery('SELECT * FROM local_rule_sets ORDER BY id'), templates = await dbQuery('SELECT * FROM local_templates ORDER BY id');
  const result = await update('template', edited, async url => url === root ? ini.replaceAll('出口', '来源新分组') : 'DOMAIN,new.example');
  expect(result.status).toBe('failed');
  expect(result.error).toContain('已保留原内容');
  expect(await dbQuery('SELECT * FROM local_rule_sets ORDER BY id')).toEqual(rows);
  expect(await dbQuery('SELECT * FROM local_templates ORDER BY id')).toEqual(templates);
  expect(await workspace.currentContent('rollback-update')).toBe(output);
});

test("updating an imported template retains separately added local and remote rule sets", async () => {
  const before = await imported();
  const local = await library.saveRuleSet(null, { name: '自定义', text: 'DOMAIN,mine.example,DIRECT' });
  const remote = await library.saveRuleSet(null, { name: '单独添加的来源', text: 'DOMAIN,extra.example,DIRECT', updateUrl: 'https://extra.example/list' });
  const edited = await library.saveTemplate(before.template.id, { ...before.template, ruleSetIds: [...before.template.ruleSetIds, local.id, remote.id] });
  const result = await update('template', edited, async url => url === root ? ini : 'DOMAIN,new.example');
  expect(result.status).toBe('ready');
  const after = await library.templateSnapshot(edited.id);
  expect(after.template.ruleSetIds).toEqual([...before.template.ruleSetIds, local.id, remote.id]);
  expect(after.ruleSets.slice(1).map(set => set.rules[0].value)).toEqual(['mine.example','extra.example']);
});

test("local region groups, rule order and targets survive remote template updates", async () => {
  const twoRules = ini.replace("ruleset=出口,[]FINAL", "ruleset=出口,[]DOMAIN,other.example\nruleset=出口,[]FINAL");
  const before = await imported(twoRules);
  const reversed = [...before.template.ruleSetIds].reverse();
  expect(reversed).toHaveLength(2);
  const edited = await library.saveTemplate(before.template.id, {
    ...before.template, regionGroups: true, ruleSetIds: reversed, ruleSetTargets: { [reversed[0]]: "DIRECT" },
  });
  const result = await update("template", edited, url => Promise.resolve(url === root ? twoRules : "DOMAIN,next.example"));
  expect(result.status).toBe("ready");
  const after = await library.templateSnapshot(edited.id);
  expect(after.template.regionGroups).toBe(true);
  expect(after.template.ruleSetIds).toEqual(reversed);
  expect(after.template.ruleSetTargets).toEqual({ [reversed[0]]: "DIRECT" });
});

test("reordering upstream entries retains the old shared rule positions for the other template", async () => {
  const inline = "ruleset=出口,[]DOMAIN,other.example";
  const original = ini.replace("ruleset=出口,[]FINAL", inline + "\nruleset=出口,[]FINAL");
  const first = await imported(original);
  const second = await imported(original, "https://rules.example/second.ini");
  expect(first.template.ruleSetIds).toEqual(second.template.ruleSetIds);
  const reordered = ini.replace(`ruleset=出口,${list}`, inline + `\nruleset=出口,${list}`);

  const result = await update("template", first.template, async url => url === root ? reordered : "DOMAIN,new.example");

  expect(result.status).toBe("ready");
  const after = await library.templateSnapshot(first.template.id);
  expect(after.ruleSets.map(set => set.rules[0].value)).toEqual(["other.example", "new.example"]);
  expect(after.ruleSets.map(set => set.source.index)).toEqual([0, 1]);
  expect(new Set(after.template.ruleSetIds)).not.toEqual(new Set(first.template.ruleSetIds));
  expect(await library.templateSnapshot(second.template.id)).toEqual(second);
});

test("changing an INI template's update address to TOML refreshes the same template and rules", async () => {
  const before = await imported();
  const address = root.replace(".ini", ".toml");
  const edited = await library.saveTemplate(before.template.id, { ...before.template, updateUrl: address });
  const result = await update("template", edited, async url => url === address ? toml : "DOMAIN,new.example");
  expect(result.status).toBe("ready");
  const after = await library.templateSnapshot(before.template.id);
  expect(after.template.importOrigin).toMatchObject({ format: "toml", sourceUrl: address, fileName: "template.toml", defaultSourceUrl: root });
  expect(after.template.ruleSetIds).toEqual(before.template.ruleSetIds);
  expect(after.ruleSets[0].rules.map(rule => rule.value)).toEqual(["new.example"]);
  const restored = await library.saveTemplate(after.template.id, { ...after.template, updateUrl: root });
  expect(restored).toMatchObject({ updateUrl: "", defaultUpdateUrl: root });
  const calls = [];
  const refreshed = await update("template", restored, async url => {
    calls.push(url);
    return url === root ? ini : "DOMAIN,restored.example";
  });
  expect(refreshed.status).toBe("ready");
  expect(calls[0]).toBe(root);
});

test.each(["miaomiaowu-fake-ip", "miaomiaowu-redirhost"])("%s retains revisions when upstream snapshots are identical", async id => {
  await library.provisionBuiltins();
  const { template, ruleSets } = await library.templateSnapshot("builtin-tpl-" + id);
  const rootUrl = template.importOrigin.sourceUrl;
  const response = await request(app).get("/library/templates/" + template.id).expect(200);
  expect(response.body.data.defaultUpdateUrl).toBe(rootUrl);
  const snapshots = new Map(template.snapshots.map(snapshot => [snapshot.url, snapshot.text]));
  const result = await update("template", template, async url => url === rootUrl ? template.importOrigin.originalText : snapshots.get(url));
  expect(result).toMatchObject({ status: "ready", result: { changed: 0 } });
  expect(await library.templateSnapshot(template.id)).toEqual({ template, ruleSets });
});

test("the built-in update address is restored even after a refresh from a custom address", async () => {
  await library.provisionBuiltins();
  const id = "builtin-tpl-miaomiaowu-redirhost";
  const { template } = await library.templateSnapshot(id);
  const defaultUpdateUrl = template.importOrigin.sourceUrl;
  const customAddress = "https://replacement.example/redirhost.yaml";
  const custom = await library.saveTemplate(id, { ...template, updateUrl: customAddress });
  expect(custom).toMatchObject({ updateUrl: customAddress, defaultUpdateUrl });
  const snapshots = new Map(template.snapshots.map(snapshot => [snapshot.url, snapshot.text]));
  const calls = [];
  const download = async url => {
    calls.push(url);
    return url === customAddress || url === defaultUpdateUrl ? template.importOrigin.originalText : snapshots.get(url);
  };
  expect((await update("template", custom, download)).status).toBe("ready");
  expect(calls[0]).toBe(customAddress);
  const refreshed = await library.getResource("template", id);
  const restored = await library.saveTemplate(id, { ...refreshed, updateUrl: defaultUpdateUrl });
  expect(restored).toMatchObject({ updateUrl: "", defaultUpdateUrl });
  calls.length = 0;
  expect((await update("template", restored, download)).status).toBe("ready");
  expect(calls[0]).toBe(defaultUpdateUrl);
});

test("refreshing the bundled V3 YAML template uses local snapshots and honors a provider override twice", async () => {
  await library.provisionBuiltins();
  const before = await library.templateSnapshot("builtin-tpl-miaomiaowu-redirhost");
  const { template } = before;
  const { importOrigin, snapshots } = before.template;
  const provider = before.ruleSets.find(set => set.source.provider === "Custom_Direct_Domain");
  const override = "https://replacement.example/domain.yaml";
  await library.saveRuleSet(provider.id, {
    revision: provider.revision, name: provider.name, text: library.textForRules(provider), updateUrl: override,
  });
  const sources = new Map(snapshots.map(snapshot => [snapshot.url, snapshot.text]));
  sources.set(importOrigin.sourceUrl, importOrigin.originalText);
  for (const host of ["updated.example", "updated-again.example"]) {
    sources.set(override, "payload:\n  - +." + host);
    const previous = await library.getResource("template", template.id);
    const urls = [];
    const job = await update("template", previous, async url => {
      urls.push(url);
      return sources.get(url);
    });
    expect(job.status).toBe("ready");
    expect(urls).toContain(override);
    expect(urls).not.toContain(provider.source.url);
    const after = await library.templateSnapshot(template.id);
    expect(after.template.ruleSetIds).toEqual(before.template.ruleSetIds);
    expect(after.ruleSets.find(set => set.id === provider.id).rules.map(rule => rule.value)).toEqual([host]);
  }
});
