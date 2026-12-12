// Rebuild offline packs from reviewed upstream repositories. --refresh moves
// upstream-lock.json to current branch heads; a normal build reuses that lock.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const core = require("../backend/utils/templates/subconverterImporter");
const { downloadText } = require("../backend/utils/templates/download");
const directory = path.join(__dirname, "../backend/resources/builtin");
const sources = path.join(directory, "sources");
const lockPath = path.join(directory, "upstream-lock.json");
const refresh = process.argv.includes("--refresh");
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const repos = {
  "ACL4SSR/ACL4SSR": { branch: "master", license: "CC-BY-SA-4.0" },
  "blackmatrix7/ios_rule_script": { branch: "master", license: "GPL-2.0" },
  "iluobei/miaomiaowu": { branch: "main", license: "MIT" },
  "iluobei/Custom_OpenClash_Rules": { branch: "main", license: "CC-BY-SA-4.0" },
  "vernesong/OpenClash": { branch: "master", license: "MIT" },
  "tindy2013/subconverter": { branch: "master", license: "GPL-3.0" },
};
let lock, catalog = JSON.parse(fs.readFileSync(path.join(directory, "catalog.json"), "utf8"));
const manifest = [], cache = new Map();
function address(value) {
  const url = new URL(core.normalizeUrl(value));
  if (url.hostname !== "raw.githubusercontent.com") throw new Error("Unreviewed dependency: " + value);
  const parts = url.pathname.split("/").filter(Boolean), repo = parts.slice(0, 2).join("/");
  const definition = repos[repo];
  if (!definition) throw new Error("Unreviewed repository: " + repo);
  const relative = parts.slice(parts[2] === "refs" && parts[3] === "heads" ? 5 : 3).join("/");
  return { repo, relative, url: `https://raw.githubusercontent.com/${repo}/${definition.branch}/${relative}`, pinned: `https://raw.githubusercontent.com/${repo}/${lock.repos[repo].commit}/${relative}` };
}
async function source(value) {
  const info = address(value);
  if (cache.has(info.url)) return cache.get(info.url);
  const task = (async () => {
    const file = `upstream-${sha(info.pinned).slice(0, 16)}-${info.relative.split("/").pop()}`;
    const location = path.join(sources, file);
    const text = fs.existsSync(location) ? fs.readFileSync(location, "utf8") : await downloadText(info.pinned);
    if (!fs.existsSync(location)) fs.writeFileSync(location, text);
    const metadata = { repo: info.repo, path: info.relative, url: info.url, snapshotUrl: info.pinned, commit: lock.repos[info.repo].commit, committedAt: lock.repos[info.repo].committedAt, sha256: sha(text), bytes: Buffer.byteLength(text), file, license: repos[info.repo].license };
    manifest.push(metadata);
    return { text, metadata, ...info };
  })();
  cache.set(info.url, task);
  return task;
}
const miaomiaoRoot = "https://raw.githubusercontent.com/iluobei/miaomiaowu/main/";
async function buildTemplate(metadata) {
  const { id } = metadata;
  const root = await source(miaomiaoRoot + "rule_templates/" + metadata.upstreamFile);
  const { text } = root;
  const file = metadata.upstreamFile;
  const config = core.parseConfig(text, "yaml", file);
  const snapshotAt = lock.repos[root.repo].snapshotAt || lock.snapshotAt;
  const result = await core.resolveConfig(config, {
    baseUrl: root.url, name: metadata.name, id: () => crypto.randomUUID(),
    load: async url => (await source(url)).text,
  });
  if (result.status !== "ready" || result.ruleSets.some(set => set.rules.some(rule => rule.unsupported)))
    throw new Error(id + ": " + JSON.stringify(result.issues));
  const ids = new Map();
  for (const [index, set] of result.ruleSets.entries()) {
    const nextId = `${id}-set-${index}`;
    ids.set(set.id, nextId); set.id = nextId;
    set.rules.forEach((rule, n) => { rule.id = `${nextId}-rule-${n}`; });
    if (set.source.url) {
      const loaded = await source(set.source.url);
      Object.assign(set.source, { url: loaded.url, updateUrl: loaded.url, snapshot: loaded.text, sha256: sha(loaded.text), repo: loaded.repo, commit: loaded.metadata.commit, license: loaded.metadata.license, retrievedAt: snapshotAt });
    } else set.source.license = repos[root.repo].license;
  }
  const template = result.template;
  template.id = `builtin-tpl-${id}`;
  template.ruleSetIds = template.ruleSetIds.map(value => ids.get(value));
  template.policyGroups.forEach((group, index) => { group.id = `${id}-group-${index}`; });
  template.description = metadata.description;
  template.importOrigin = { ...template.importOrigin, importedAt: snapshotAt, originalText: text, originalSha256: sha(text), sourceCommit: root.metadata.commit, fileName: file };
  for (const snapshot of template.snapshots) {
    const loaded = await source(snapshot.url);
    Object.assign(snapshot, { url: loaded.url, sha256: sha(snapshot.text), importedAt: snapshotAt });
  }
  const pack = { schema: 1, kind: "template", id, revision: lock.revision, template, ruleSets: result.ruleSets };
  const body = JSON.stringify(pack);
  fs.writeFileSync(path.join(directory, id + ".json"), body);
  const adaptations = ["沿用原版的规则顺序和应用分组；代理链在订阅里设置。"];
  if (id === "miaomiaowu-redirhost") adaptations.push("修正原版配置中未定义的解析出口名称。");
  adaptations.push("远程规则保存为可更新的本地快照。");
  Object.assign(metadata, {
    file: id + '.json', templateId: template.id, revision: pack.revision, updatedAt: snapshotAt.slice(0, 10),
    sourceUrl: `https://github.com/${root.repo}/blob/${root.metadata.commit}/${root.relative}`,
    updateUrl: root.url, ruleCount: result.ruleCount, groupCount: result.groupCount, ruleSetCount: result.ruleSets.length,
    adaptations,
    notes: ["点击模板卡片可编辑或更新，生成订阅使用本地规则。", ...(result.runtimeRequirements.length ? ["GEOIP / GEOSITE 使用客户端地理数据库。"] : [])],
    sha256: sha(body), bytes: Buffer.byteLength(body),
    sourceFiles: [{ name: file, file: root.metadata.file, url: root.pinned }],
  });
  console.log(`${id}: ${result.ruleCount} rules, ${result.groupCount} groups`);
}
async function buildRule(meta) {
  const previous = JSON.parse(fs.readFileSync(path.join(directory, meta.file), 'utf8'));
  const set = previous.ruleSets[0], loaded = await source(set.source.url);
  set.rules = core.parseRuleContent(loaded.text, meta.target || set.rules[0]?.target || 'PROXY');
  if (set.rules.some(rule => rule.unsupported)) throw new Error('Unsupported rule in ' + meta.id);
  set.rules.forEach((rule, index) => { rule.id = `${meta.id}-rule-${index}`; });
  Object.assign(set.source, { url: loaded.url, updateUrl: loaded.url, target: meta.target || set.rules[0]?.target, snapshot: loaded.text, sha256: sha(loaded.text), repo: loaded.repo, commit: loaded.metadata.commit, license: loaded.metadata.license, retrievedAt: lock.snapshotAt });
  previous.revision = lock.revision;
  const body = JSON.stringify(previous);
  fs.writeFileSync(path.join(directory, meta.file), body);
  Object.assign(meta, { updatedAt: lock.snapshotAt.slice(0, 10), count: set.rules.length, sha256: sha(body), bytes: Buffer.byteLength(body) });
}
(async () => {
  fs.mkdirSync(sources, { recursive: true });
  if (refresh || !fs.existsSync(lockPath)) {
    lock = { snapshotAt: new Date().toISOString(), revision: catalog.revision + 1, repos: {} };
    for (const [repo, info] of Object.entries(repos)) {
      const response = await fetch(`https://api.github.com/repos/${repo}/commits/${info.branch}`, { headers: { 'User-Agent': 'SubscribeManager-BuiltinBuilder' } });
      if (!response.ok) throw new Error(`GitHub ${repo}: HTTP ${response.status}`);
      const commit = await response.json();
      lock.repos[repo] = { branch: info.branch, commit: commit.sha, committedAt: commit.commit.committer.date };
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  } else lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.revision ||= catalog.revision;
  for (const [repo, file, output] of [ ['ACL4SSR/ACL4SSR', 'LICENCE', 'ACL4SSR-LICENCE'], ['blackmatrix7/ios_rule_script', 'LICENSE', 'blackmatrix7-LICENSE'], ['vernesong/OpenClash', 'LICENSE', 'OpenClash-LICENSE'], ['tindy2013/subconverter', 'LICENSE', 'subconverter-LICENSE'], ['iluobei/Custom_OpenClash_Rules', 'LICENCE', 'Custom-OpenClash-Rules-LICENSE'] ]) {
    const loaded = await source(`https://raw.githubusercontent.com/${repo}/${repos[repo].branch}/${file}`);
    fs.writeFileSync(path.join(sources, output), loaded.text);
  }
  await source('https://raw.githubusercontent.com/vernesong/OpenClash/master/luci-app-openclash/root/usr/share/openclash/res/sub_ini.list');
  await source('https://raw.githubusercontent.com/tindy2013/subconverter/master/base/config/ACL4SSR_Online_Mini.ini');
  await source(miaomiaoRoot + 'README.md');
  for (const meta of catalog.templates) await buildTemplate(meta);
  for (const meta of catalog.ruleSets) await buildRule(meta);
  catalog.revision = lock.revision;
  catalog.updatedAt = catalog.templates.reduce((latest, item) => item.updatedAt > latest ? item.updatedAt : latest, lock.snapshotAt.slice(0, 10));
  fs.writeFileSync(path.join(directory, 'catalog.json'), JSON.stringify(catalog));
  fs.writeFileSync(path.join(directory, 'source-manifest.json'), JSON.stringify(manifest.sort((a,b)=>a.url.localeCompare(b.url))));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
