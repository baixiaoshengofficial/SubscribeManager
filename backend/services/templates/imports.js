const { randomUUID: uuid, createHash } = require("node:crypto");
const { dbQuery, dbRun, withTransaction } = require("../../utils/database/operations");
const core = require("../../utils/templates/subconverterImporter");
const { normalizeRule } = require("../../utils/templates/ruleCompatibility");
const { downloadText } = require("../../utils/templates/download");
const ApiError = require("../../utils/ApiError");
const registry = require("../ruleSetRegistry");
const { summary, getResource, writeResource, validName } = require("./resources");
const active = new Map();
const now = () => new Date().toISOString();
const sha = text => createHash("sha256").update(text).digest("hex");
const fail = (message, status = 400) => { throw new ApiError(status, message); };

function jobReport(row) {
  const result = row.result ? JSON.parse(row.result) : null;
  if (result)
    result.ruleSets.forEach((set) => {
      set.rules = set.rules.map(normalizeRule);
    });
  return {
    id: row.id,
    status: row.status,
    error: row.error,
    templateId: row.template_id,
    updatedAt: row.updated_at,
    progress: row.progress ? JSON.parse(row.progress) : [],
    result: result
      ? {
          status: result.status,
          ruleCount: result.ruleCount,
          groupCount: result.groupCount,
          unsupportedCount: result.ruleSets.reduce(
            (sum, set) =>
              sum +
              set.rules.filter(
                (rule) => rule.enabled !== false && rule.unsupported,
              ).length,
            0,
          ),
          convertedRules: result.ruleSets
            .flatMap((set) => set.rules)
            .filter((rule) => rule.compatibility)
            .map((rule) => ({
              id: rule.id,
              ...rule.compatibility,
              target: rule.target,
              replacement: { type: rule.type, value: rule.value },
            })),
          missingFileCount: result.resources.filter(
            (resource) => resource.status === "failed",
          ).length,
          issues: result.issues,
          runtimeRequirements: result.runtimeRequirements,
          resources: result.resources,
          name: result.template.name,
        }
      : null,
  };
}
async function getImport(id) {
  const [row] = await dbQuery("SELECT * FROM template_imports WHERE id = ?", [
    id,
  ]);
  if (!row) fail("导入记录不存在", 404);
  return jobReport(row);
}
async function listImports() {
  return (
    await dbQuery(
      "SELECT id, status, error, template_id, updated_at, json_extract(input, '$.name') AS name FROM template_imports ORDER BY updated_at DESC LIMIT 20",
    )
  ).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    error: row.error,
    templateId: row.template_id,
    updatedAt: row.updated_at,
  }));
}
async function runImport(id, injectedLoad) {
  const [row] = await dbQuery("SELECT * FROM template_imports WHERE id = ?", [
    id,
  ]);
  const input = JSON.parse(row.input),
    previous = row.result ? JSON.parse(row.result) : null;
  const cached = new Map(
    (previous?.template.snapshots || []).map((item) => [item.url, item.text]),
  );
  const controller = new AbortController();
  active.set(id, controller);
  const deadline = setTimeout(() => controller.abort(), 120000);
  let progress = [],
    bytes = 0,
    total = 0,
    running = 0,
    pendingProgress = Promise.resolve();
  const waiting = [];
  const load = async (url) => {
    if (cached.has(url)) return cached.get(url);
    if (++total > 150) throw new Error("模板引用资源超过 150 个");
    if (running >= 6) await new Promise((resolve) => waiting.push(resolve));
    running++;
    try {
      const text = await (injectedLoad || downloadText)(url, {
        signal: controller.signal,
      });
      bytes += Buffer.byteLength(text);
      if (bytes > 64 * 1024 * 1024) throw new Error("引用资源总量超过 64 MB");
      return text;
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  try {
    await dbRun(
      "UPDATE template_imports SET status = ?, error = NULL, updated_at = ? WHERE id = ?",
      ["running", now(), id],
    );
    const sourceUrl = input.url ? core.normalizeUrl(input.url) : "";
    const text = input.text || (await load(sourceUrl));
    const parsed = core.parseConfig(
      text,
      input.format || "auto",
      input.fileName || sourceUrl,
    );
    const result = await core.resolveConfig(parsed, {
      load,
      baseUrl: sourceUrl,
      name: input.name || input.fileName || "导入模板",
      id: uuid,
      signal: controller.signal,
      onProgress: ({ resources }) => {
        progress = resources.map(({ text: _text, ...item }) => item);
        pendingProgress = pendingProgress.then(() =>
          dbRun("UPDATE template_imports SET progress = ? WHERE id = ?", [
            JSON.stringify(progress),
            id,
          ]),
        );
      },
    });
    result.template.importOrigin.originalText = text;
    result.template.importOrigin.originalSha256 = sha(text);
    result.template.importOrigin.fileName =
      input.fileName || sourceUrl.split("/").pop();
    for (const snapshot of result.template.snapshots)
      snapshot.sha256 = sha(snapshot.text);
    for (const set of result.ruleSets) {
      const snapshot = result.template.snapshots.find(
        (s) => s.url === set.source.url,
      );
      if (snapshot)
        set.source = {
          ...set.source,
          sha256: snapshot.sha256,
          snapshot: snapshot.text,
          retrievedAt: now(),
          license: /raw\.githubusercontent\.com\/ACL4SSR\//i.test(snapshot.url)
            ? "CC-BY-SA-4.0"
            : /raw\.githubusercontent\.com\/blackmatrix7\//i.test(snapshot.url)
              ? "GPL-2.0"
              : "来源未声明，保留原文和来源地址",
        };
    }
    await pendingProgress;
    await dbRun(
      "UPDATE template_imports SET status = ?, result = ?, progress = ?, updated_at = ? WHERE id = ?",
      [
        result.status === "ready" ? "ready" : "incomplete",
        JSON.stringify(result),
        JSON.stringify(progress),
        now(),
        id,
      ],
    );
  } catch (error) {
    await pendingProgress.catch(() => {});
    await dbRun(
      "UPDATE template_imports SET status = ?, error = ?, updated_at = ? WHERE id = ?",
      ["failed", error.message, now(), id],
    );
  } finally {
    clearTimeout(deadline);
    active.delete(id);
  }
}
async function startImport(input, injectedLoad) {
  validName(input.name || "导入模板");
  if (!input.url && !input.text) fail("请选择文件、填写地址或粘贴模板");
  if (input.url) {
    try {
      core.normalizeUrl(input.url);
    } catch (error) {
      fail(error.message);
    }
  }
  if (
    input.text &&
    (typeof input.text !== "string" ||
      Buffer.byteLength(input.text) > 2 * 1024 * 1024)
  )
    fail("模板文件不得超过 2 MB");
  if (!["auto", "ini", "toml", "yaml", undefined].includes(input.format))
    fail("仅支持 INI、TOML 或妙妙屋 V3 YAML");
  const id = uuid();
  await dbRun(
    "INSERT INTO template_imports (id, status, input, updated_at) VALUES (?, ?, ?, ?)",
    [id, "queued", JSON.stringify(input), now()],
  );
  const task = runImport(id, injectedLoad);
  task.catch(() => {});
  return { id, task };
}
async function retryImport(id, injectedLoad) {
  await withTransaction(async (db) => {
    const report = await getImport(id);
    if (active.has(id) || ["queued", "running"].includes(report.status))
      fail("此导入正在进行", 409);
    await db.run(
      "UPDATE template_imports SET status = ?, error = NULL, updated_at = ? WHERE id = ?",
      ["queued", now(), id],
    );
  });
  const task = runImport(id, injectedLoad);
  task.catch(() => {});
  return { id, task };
}
async function commitImport(id) {
  return withTransaction(async (db) => {
    const row = await db.get("SELECT * FROM template_imports WHERE id = ?", [
      id,
    ]);
    if (!row || !row.result || !["ready", "incomplete"].includes(row.status))
      fail("导入尚未完成，或没有可保存的结果");
    const result = JSON.parse(row.result),
      template = result.template;
    if (row.template_id && row.committed_hash === sha(row.result))
      return summary(await getResource("template", row.template_id));
    if (row.template_id) {
      const previous = await getResource("template", row.template_id);
      template.id = previous.id;
      template.revision = previous.revision + 1;
    }
    template.policyGroups ||= [];
    const shared = await registry.findReusable(db, result.ruleSets);
    registry.remapTemplateRules(template, shared);
    for (const set of result.ruleSets) {
      if (shared.has(set.id)) continue;
      const existing = await db.get(
        "SELECT revision FROM local_rule_sets WHERE id = ?",
        [set.id],
      );
      if (existing) set.revision = existing.revision + 1;
      await writeResource(db, "ruleset", set);
    }
    await writeResource(db, "template", template);
    await db.run(
      "UPDATE template_imports SET template_id = ?, committed_hash = ? WHERE id = ?",
      [template.id, sha(row.result), id],
    );
    return summary(template);
  });
}

module.exports = { startImport, getImport, listImports, retryImport, commitImport, runImport };
