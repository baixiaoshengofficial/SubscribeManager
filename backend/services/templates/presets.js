const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { withTransaction } = require("../../utils/database/operations");
const ApiError = require("../../utils/ApiError");
const registry = require("../ruleSetRegistry");
const { writeResource } = require("./resources");
const { ruleSets: bundledRuleSets, templates } = require("../../resources/builtin/catalog.json");
const builtinDir = path.resolve(__dirname, "../../resources/builtin");
const sha = text => createHash("sha256").update(text).digest("hex");
const now = () => new Date().toISOString();

function readBuiltin(meta) {
  const raw = fs.readFileSync(path.join(builtinDir, meta.file), "utf8");
  if (sha(raw) !== meta.sha256) throw new ApiError(500, "内置文件校验失败");
  return JSON.parse(raw);
}
function builtinOrigin(meta) {
  return { id: meta.id, revision: meta.revision, addedAt: now(), license: meta.license, sourceUrl: meta.sourceUrl };
}
async function seedMissingRuleSets(db, ruleSets) {
  for (const set of ruleSets) {
    if (!await db.get("SELECT id FROM local_rule_sets WHERE id = ?", [set.id]))
      await writeResource(db, "ruleset", set);
  }
}
async function provisionBuiltins() {
  await withTransaction(async (db) => {
    const initialized = new Set((await db.all("SELECT kind, id FROM seeded_library_resources"))
      .map(row => row.kind + ":" + row.id));
    for (const meta of templates) {
      if (initialized.has("template:" + meta.id)) continue;
      if (!await db.get("SELECT id FROM local_templates WHERE id = ?", [meta.templateId])) {
        const { template, ruleSets } = readBuiltin(meta);
        template.builtin = builtinOrigin(meta);
        const shared = await registry.findReusable(db, ruleSets);
        registry.remapTemplateRules(template, shared);
        await seedMissingRuleSets(db, ruleSets.filter(set => !shared.has(set.id)));
        await writeResource(db, "template", template);
      }
      await db.run("INSERT INTO seeded_library_resources (kind, id) VALUES ('template', ?)", [meta.id]);
    }
    const pending = bundledRuleSets.filter(meta => !initialized.has("ruleset:" + meta.id));
    if (pending.length) {
      const legacy = new Set((await db.all(
        "SELECT DISTINCT json_extract(body, '$.source.builtinRule') AS id FROM local_rule_sets WHERE json_extract(body, '$.source.builtinRule') IS NOT NULL",
      )).map(row => row.id));
      for (const meta of pending) {
        if (!legacy.has(meta.id)) await seedMissingRuleSets(db, readBuiltin(meta).ruleSets);
        await db.run("INSERT INTO seeded_library_resources (kind, id) VALUES ('ruleset', ?)", [meta.id]);
      }
    }
    if (!initialized.has("migration:shared-rule-sets")) {
      await registry.consolidate(db, writeResource);
      await db.run("INSERT INTO seeded_library_resources (kind, id) VALUES ('migration', 'shared-rule-sets')");
    }
  });
}

module.exports = { provisionBuiltins };
