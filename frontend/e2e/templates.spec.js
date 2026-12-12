import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import { createRequire } from "node:module";
import http from "node:http";
import { expect, test } from "@playwright/test";
const require = createRequire(import.meta.url);
const legacyRules = require("../../backend/tests/fixtures/legacyUrlRules.json");
let server,
  origin,
  missing = true,
  ruleReads = 0;
async function api(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
async function seed(page, context, path, name) {
  await api(context, "post", "/api/auth/login", {
    username: "admin",
    password: "admin",
  });
  await api(context, "post", "/api/subscriptions", { name, path });
  for (const node of ["香港测试", "日本测试"])
    await api(context, "post", `/api/subscriptions/${path}/workspace/nodes`, {
      content: `ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@node.example.com:443#${encodeURIComponent(node)}`,
    });
  await page.addInitScript((path) => {
    localStorage.setItem("sm-workspace-subscription", path);
    localStorage.setItem("app.lang", "zh-CN");
  }, path);
  await page.goto("/");
  await expect(page.locator(".ws-node")).toHaveCount(2);
}
async function openLibrary(page) {
  if (!(await page.locator(".ws-library").isVisible()))
    await page.getByRole("button", { name: /规则与模板/ }).click();
  await expect(page.locator(".ws-library")).toBeVisible();
}
async function tab(page, name) {
  await page.locator('.ws-library').getByRole('button', { name, exact: true }).click();
}
async function openPicker(page) {
  const section = page.locator(".ws-routing");
  if (!(await section.isVisible()))
    await page.getByRole("button", { name: "分流设置", exact: true }).click();
  await section.getByRole("button", { name: /^(选择模板|更换模板)$/ }).click();
  const picker = page.getByRole("dialog", { name: "选择分流模板", exact: true });
  await expect(picker).toBeVisible();
  return picker;
}
async function useTemplate(page, search, selector) {
  const picker = await openPicker(page);
  await picker.getByRole("textbox", { name: "搜索模板", exact: true }).fill(search);
  await picker.locator(selector).first().getByRole("button", { name: "使用模板", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
}
async function output(context, path) {
  const response = await context.request.get(`/${path}/mihomo`);
  expect(response.ok()).toBe(true);
  return response.text();
}
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    ruleReads++;
    if (req.url === "/missing.list" && missing) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(
      req.url === "/legacy.list"
        ? legacyRules.map((rule) => `URL-REGEX,${rule.value}`).join("\n")
        : req.url === "/missing.list"
          ? "DOMAIN-SUFFIX,retry.example"
          : "DOMAIN-SUFFIX,file-import.example",
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test("one searchable catalog exposes builtin source details and publishes the selected template", async ({ page, context }) => {
  const path = "redir-template-browser";
  await seed(page, context, path, "内置 Redir Host");
  await openLibrary(page);
  await expect(page.getByRole('navigation', { name: '规则与模板页面' }).getByRole('button')).toHaveText(['模板', '规则集']);
  await expect(page.getByRole('button', { name: '选模板', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '我的模板', exact: true })).toHaveCount(0);
  expect(await page.locator('.ws-template-card').count()).toBeLessThanOrEqual(8);
  await page.getByRole('textbox', { name: '搜索模板', exact: true }).fill('Redir Host');
  const card = page.locator('[data-builtin="miaomiaowu-redirhost"]').first();
  await card.getByRole('button', { name: '模板操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '查看详情', exact: true }).click();
  const details = page.getByRole('dialog', { name: '模板详情', exact: true });
  await expect(details).toContainText('MIT');
  await expect(details).toContainText('沿用原版的规则顺序');
  await details.getByRole('button', { name: 'Close this dialog', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(card.getByRole("button", { name: "使用模板", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "返回订阅", exact: true }).click();
  await useTemplate(page, "Redir Host", '[data-builtin="miaomiaowu-redirhost"]');
  await expect(page.locator('.ws-routing')).toBeVisible();
  await expect(page.locator('.ws-save-state')).toHaveText('已保存');
  const config = await output(context, path);
  expect(config).toContain('enhanced-mode: redir-host');
  expect(config).not.toContain('dns-hijack');
  expect(config).not.toContain('URL-REGEX');
  expect(ruleReads).toBe(0);
});

test("editing a builtin rule updates the subscriptions that use it", async ({
  page,
  context,
}) => {
  const path = "builtin-template-browser";
  await seed(page, context, path, "模板浏览器");
  await useTemplate(page, "Redir Host", '[data-builtin="miaomiaowu-redirhost"]');
  await expect(page.locator(".ws-routing")).toBeVisible();
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  expect(ruleReads).toBe(0);
  await expect(page.getByRole("dialog", { name: "设置分组节点" })).toBeHidden();
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  const before = await output(context, path);
  expect(before).not.toContain("dns-hijack");
  expect(before).toContain("GEOSITE,private,🎯 全球直连");
  await expect(
    page.getByRole("button", { name: "导出链接", exact: true }),
  ).toBeVisible();
  await openLibrary(page);
  await page.locator('[data-builtin="miaomiaowu-redirhost"]').getByRole("button", { name: "编辑模板", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑本地模板", exact: true });
  await editor.getByRole("button", { name: "分流规则", exact: true }).click();
  await editor.locator(".template-rule-item").first().getByRole("button", { name: /^编辑 / }).click();
  const text = page.getByRole("dialog", { name: "编辑规则集" }).getByLabel("规则集内容");
  await text.fill(
    "DOMAIN-SUFFIX,browser-edit.example,REJECT\n" + (await text.inputValue()),
  );
  await page
    .getByRole("dialog", { name: "编辑规则集" })
    .getByRole("button", { name: "保存规则集", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "编辑规则集" })).toBeHidden();
  await editor.getByRole("button", { name: "保存模板", exact: true }).click();
  await expect(editor).toBeHidden();
  expect(await output(context, path)).not.toBe(before);
  expect(await output(context, path)).toContain("browser-edit.example");
  await page.locator(".ws-sub-item").filter({ hasText: "模板浏览器" }).click();
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  expect(await output(context, path)).toContain("browser-edit.example");
  await page.getByRole("button", { name: "分流设置", exact: true }).click();
  await page.getByRole("button", { name: "测试网站", exact: true }).click();
  const tester = page.getByRole("dialog", { name: "测试网站分流" });
  await tester.getByLabel("测试域名或 IP", { exact: true }).fill("browser-edit.example");
  await tester.getByRole("button", { name: "检查匹配", exact: true }).click();
  await expect(tester.getByLabel("规则测试结果")).toContainText("拦截");
  await tester.getByRole("button", { name: "关闭", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await openLibrary(page);
  // A closing dropdown can still be finishing its desktop-position transition.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("file and paste imports give plain-language progress, retry and a save-and-check action", async ({
  page,
  context,
}) => {
  const path = "import-template-browser";
  const endpoint = `/api/subscriptions/${path}/workspace`;
  await seed(page, context, path, "导入绑定");
  const state = await api(
    context,
    "get",
    `/api/subscriptions/${path}/workspace`,
  );
  await api(context, "put", `/api/subscriptions/${path}/workspace`, {
    revision: state.revision,
    settings: {
      ...state.settings,
      chains: [
        {
          id: "bound-route",
          name: "测试链路",
          enabled: true,
          stages: [
            { nodeIds: [state.nodes[0].id], strategy: "select" },
            { nodeIds: [state.nodes[1].id], strategy: "select" },
          ],
        },
      ],
    },
  });
  await page.getByRole("button", { name: "刷新订阅", exact: true }).click();
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: "导入模板", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "导入模板", exact: true });
  await page.getByText("上传文件", { exact: true }).click();
  await page.getByLabel("导入模板名称").fill("文件导入 INI");
  const ini = `[custom]\nruleset=区域节点,${origin}/rules.list\nruleset=区域节点,${origin}/missing.list\nruleset=区域节点,[]FINAL\ncustom_proxy_group=区域节点\`select\`美国\nenable_rule_generator=true\noverwrite_original_rules=true`;
  await page.getByLabel("选择模板文件").setInputFiles({
    name: "fixture.ini",
    mimeType: "text/plain",
    buffer: Buffer.from(ini),
  });
  await page.getByRole("button", { name: "开始导入", exact: true }).click();
  const report = page.locator('[aria-label="模板导入报告"]');
  await expect(report).toContainText("没有读到");
  expect(
    await report.locator(".ws-import-details").evaluate((el) => el.open),
  ).toBe(false);
  missing = false;
  await importer
    .getByRole("button", { name: "重新下载未完成的文件", exact: true })
    .click();
  await expect(report).toContainText("模板已读入");
  await importer.getByRole("button", { name: "保存并使用", exact: true }).click();
  await page.getByRole("button", { name: "分配节点", exact: true }).click();
  const groups = page.getByRole("dialog", { name: "设置分组节点" });
  await groups.getByRole("combobox", { name: "区域节点 的节点与链路" }).press("ArrowDown");
  await page.getByRole("option", { name: "测试链路", exact: true }).click();
  await page.keyboard.press("Escape");
  await groups.getByRole("button", { name: "完成", exact: true }).click();
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  await expect(page.locator(".ws-setup-attention")).toHaveCount(0);
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  const content = await output(context, path);
  expect(content).toContain("dialer-proxy");
  expect(content).toContain("file-import.example");
  expect(content).toContain("retry.example");
  await openLibrary(page);
  await tab(page, "导入模板");
  const usedTemplate = (await api(context, "get", endpoint)).settings.templateId;
  await page.getByText("粘贴内容", { exact: true }).click();
  await page.getByLabel("导入模板名称").fill("粘贴导入 TOML");
  await page
    .getByRole("textbox", { name: "模板内容", exact: true })
    .fill(
      'version = 1\n[custom]\nenable_rule_generator = true\n[[custom_groups]]\nname = "应用分流"\ntype = "select"\nrule = [".*"]\n[[rulesets]]\ngroup = "应用分流"\nruleset = "[]DOMAIN-SUFFIX,paste.example"\n[[rulesets]]\ngroup = "应用分流"\nruleset = "[]FINAL"',
    );
  await page.getByRole("button", { name: "开始导入", exact: true }).click();
  await expect(report).toContainText("模板已读入");
  await importer
    .getByRole("button", { name: "保存模板", exact: true })
    .click();
  await expect(report).toContainText("模板已保存");
  await expect(importer.getByRole("button", { name: "使用此模板", exact: true })).toHaveCount(0);
  expect((await api(context, "get", endpoint)).settings.templateId).toBe(usedTemplate);
  await importer.getByRole("button", { name: "导入另一个模板", exact: true }).click();
  await expect(page.getByLabel("导入模板名称")).toHaveValue("");
  await expect(page.getByLabel("模板内容", { exact: true })).toHaveValue("");
  await importer.getByRole("button", { name: "取消", exact: true }).click();
  await expect(importer).toBeHidden();
  await expect(page.locator(".ws-library")).toContainText("粘贴导入 TOML");
  await page.getByRole("textbox", { name: "搜索模板", exact: true }).fill("文件导入 INI");
  await expect(page.locator(".ws-library")).toContainText("文件导入 INI");
});

test("imported legacy rules convert automatically while missing regional nodes remain an actionable setting", async ({
  page,
  context,
}) => {
  const path = "automatic-import-browser";
  await seed(page, context, path, "自动转换验证");
  const response = await api(context, "post", "/api/template-library/imports", {
    name: "自动转换模板",
    text: `[custom]\nruleset=美国出口,${origin}/legacy.list\nruleset=美国出口,[]FINAL\ncustom_proxy_group=美国出口\`select\`美国`,
  });
  await expect
    .poll(
      async () =>
        (
          await api(
            context,
            "get",
            "/api/template-library/imports/" + response.id,
          )
        ).status,
    )
    .toBe("ready");
  const report = await api(
    context,
    "get",
    "/api/template-library/imports/" + response.id,
  );
  expect(report.result.unsupportedCount).toBe(0);
  expect(report.result.convertedRules).toHaveLength(8);
  await api(
    context,
    "post",
    "/api/template-library/imports/" + response.id + "/commit",
    {},
  );
  await useTemplate(page, "自动转换模板", ".ws-template-card");
  await page.getByRole("button", { name: "分配节点", exact: true }).click();
  const binding = page.getByRole("dialog", { name: "设置分组节点" });
  await binding.getByRole("button", { name: "跟随默认代理", exact: true }).click();
  await page.getByRole("button", { name: "确认跟随默认代理", exact: true }).click();
  await binding.getByRole("button", { name: "完成", exact: true }).click();
  await expect(page.locator(".ws-setup-attention")).toHaveCount(0);
  await expect(page.locator(".ws-rule-adaptation")).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "确认停用并继续检查", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  const content = await output(context, path);
  expect(content).toContain("DOMAIN,www.amazon.com,美国出口");
  expect(content).toContain("DST-PORT,25/465/587/110/995/143/993,美国出口");
  expect(content).not.toContain("URL-REGEX");
});

test("manually added legacy rules are converted without exposing conversion records on the routing page", async ({
  page,
  context,
}) => {
  const path = "automatic-manual-browser";
  await seed(page, context, path, "新增规则验证");
  const set = await api(context, "post", "/api/template-library/rulesets", {
    name: "手动新增规则",
    text: legacyRules
      .map((rule) => `URL-REGEX,${rule.value},代理组`)
      .join("\n"),
  });
  const resource = await api(
    context,
    "get",
    "/api/template-library/rulesets/" + set.id,
  );
  expect(resource.rules).toHaveLength(8);
  expect(
    resource.rules.every(
      (rule) => rule.type !== "URL-REGEX" && rule.enabled && rule.compatibility,
    ),
  ).toBe(true);
  await api(context, "post", "/api/template-library/templates", {
    name: "手动新增模板",
    ruleSetIds: [set.id],
    policyGroups: [{ name: "代理组", type: "select", selectors: [".*"] }],
    defaultPolicy: "代理组",
  });
  await useTemplate(page, "手动新增模板", ".ws-template-card");
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  await expect(page.locator(".ws-setup-attention")).toHaveCount(0);
  await expect(page.locator(".ws-compatibility-details")).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  await page.reload();
  await page.getByRole("button", { name: "分流设置", exact: true }).click();
  await expect(page.locator(".ws-setup-attention")).toHaveCount(0);
  await expect(page.locator(".ws-compatibility-details")).toHaveCount(0);
  expect((await api(context, "get", `/api/subscriptions/${path}/workspace`)).routing.adaptedRules).toHaveLength(8);
  expect(await output(context, path)).not.toContain("URL-REGEX");
});

test("the library works without subscriptions, then a new subscription can choose a template and export", async ({
  page,
  context,
}) => {
  await api(context, "post", "/api/auth/login", {
    username: "admin",
    password: "admin",
  });
  // Isolate the first-use page from other test subscriptions while creation,
  // persistence and configuration generation still use the real API.
  let first = true;
  await page.route("**/api/subscriptions", (route) => {
    if (first && route.request().method() === "GET") {
      first = false;
      return route.fulfill({ json: { success: true, data: [] } });
    }
    return route.continue();
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "把节点整理成自己的订阅" }),
  ).toBeVisible();
  await openLibrary(page);
  await page.getByRole("textbox", { name: "搜索模板", exact: true }).fill("Fake IP");
  const preset = page.locator('[data-builtin="miaomiaowu-fake-ip"]').first();
  await expect(preset).toBeVisible();
  await expect(preset.getByRole("button", { name: "使用模板", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "新建订阅", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "新建订阅", exact: true }).click();
  await page.getByRole("dialog").getByLabel("订阅名称").fill("第一次使用");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "创建订阅", exact: true })
    .click();
  await page
    .getByRole("button", { name: "＋ 添加节点", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("节点链接")
    .fill("ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@node.example.com:443#香港节点");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "添加节点", exact: true })
    .click();
  await expect(page.locator(".el-overlay:visible")).toHaveCount(0);
  await useTemplate(page, "Fake IP", '[data-builtin="miaomiaowu-fake-ip"]');
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const exportDialog = await openExport(page, "mihomo");
  await exportDialog.getByRole("button", { name: "复制链接", exact: true }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/sub-[a-z0-9-]+\/mihomo$/);
  const response = await context.request.get(url);
  expect(response.ok()).toBe(true);
  expect(await response.text()).not.toContain("dns-hijack");
});

test("website settings use a form, update the real subscription and preserve advanced rules", async ({
  page,
  context,
}) => {
  const path = "website-form-browser";
  await seed(page, context, path, "网站设置测试");
  const endpoint = `/api/subscriptions/${path}/workspace`;
  let state = await api(context, "get", endpoint);
  const advancedRule = "IP-CIDR,198.51.100.0/24,DIRECT,no-resolve";
  await api(context, "put", endpoint, {
    revision: state.revision,
    settings: { ...state.settings, rules: "# retained\n" + advancedRule },
  });
  await page.reload();
  await useTemplate(page, "Fake IP", '[data-builtin="miaomiaowu-fake-ip"]');
  await expect(page.getByLabel("当前模板信息")).toContainText("未匹配的流量");
  state = await api(context, "get", endpoint);
  const selectedTemplate = await api(context, "get", `/api/template-library/templates/${state.settings.templateId}`);
  await expect(page.getByLabel("当前模板信息")).toContainText(selectedTemplate.defaultPolicy);
  await page.getByRole("button", { name: "添加网站", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("网站域名或网址")
    .fill("https://video.example.com/watch?id=123");
  await dialog
    .getByRole("button", { name: "保存网站设置", exact: true })
    .click();
  const row = page
    .locator(".ws-website-list li")
    .filter({ hasText: "video.example.com" });
  await expect(row).toContainText("走代理");
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  await expect
    .poll(() => output(context, path))
    .toContain("DOMAIN-SUFFIX,video.example.com,代理选择");
  state = await api(context, "get", endpoint);
  expect(state.settings.rules).toContain("# retained\n" + advancedRule);
  await row.getByRole("button", { name: "编辑", exact: true }).click();
  await dialog.locator(".el-select").click();
  await page.getByRole("option", { name: "直接连接", exact: true }).click();
  await dialog
    .getByRole("button", { name: "保存网站设置", exact: true })
    .click();
  await expect(row).toContainText("直接连接");
  await expect
    .poll(() => output(context, path))
    .toContain("DOMAIN-SUFFIX,video.example.com,DIRECT");
  await page.reload();
  await page.getByRole("button", { name: "分流设置", exact: true }).click();
  await expect(row).toContainText("直接连接");
  await row.getByRole("button", { name: "删除", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect
    .poll(() => output(context, path))
    .not.toContain("DOMAIN-SUFFIX,video.example.com");
  expect((await api(context, "get", endpoint)).settings.rules).toBe(
    "# retained\n" + advancedRule,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "添加网站", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "保存网站设置", exact: true }),
  ).toBeInViewport();
  const dialogBox = await dialog.locator(".el-dialog").boundingBox();
  expect(dialogBox.x).toBeGreaterThanOrEqual(0);
  expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(390);
  await dialog.getByLabel("网站域名或网址").fill("1.2.3.4");
  await dialog
    .getByRole("button", { name: "保存网站设置", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("网站域名");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "查看原始规则", exact: true }).click();
  await expect(page.getByLabel("自定义分流规则")).toHaveValue(
    "# retained\n" + advancedRule,
  );
  await page.getByLabel("自定义分流规则").fill("# retained\n" + advancedRule + "\nDOMAIN-SUFFIX,raw-edit.example,REJECT");
  await expect.poll(() => output(context, path)).toContain("DOMAIN-SUFFIX,raw-edit.example,REJECT");
  await page.getByRole("dialog", { name: "原始规则", exact: true }).getByRole("button", { name: "完成", exact: true }).click();
});

test("the library has no subscription selector and applying in one subscription never changes another", async ({
  page,
  context,
}) => {
  const first = "template-target-first",
    second = "template-target-second";
  await seed(page, context, first, "第一个订阅");
  const before = await api(
    context,
    "get",
    `/api/subscriptions/${first}/workspace`,
  );
  await api(context, "post", "/api/subscriptions", {
    name: "第二个订阅",
    path: second,
  });
  await api(context, "post", `/api/subscriptions/${second}/workspace/nodes`, {
    content: "ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@node.example.com:443#HongKong",
  });
  await page.getByRole("button", { name: "刷新订阅", exact: true }).click();
  await openLibrary(page);
  const library = page.locator(".ws-library");
  await expect(library.getByLabel("模板用于哪个订阅")).toHaveCount(0);
  await expect(library.getByRole("button", { name: "使用模板", exact: true })).toHaveCount(0);
  await expect(library.getByRole("button", { name: "查看分流", exact: true })).toHaveCount(0);
  await page.locator(".ws-sub-item").filter({ hasText: "第二个订阅" }).click();
  await expect(page.locator(".ws-page-heading h1")).toHaveText("第二个订阅");
  await useTemplate(page, "Redir Host", '[data-builtin="miaomiaowu-redirhost"]');
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  const firstAfter = await api(context, "get", `/api/subscriptions/${first}/workspace`);
  expect(firstAfter.settings).toEqual(before.settings);
  expect(firstAfter.revision).toBe(before.revision);
  const chosen = await api(context, "get", `/api/subscriptions/${second}/workspace`);
  expect(chosen.settings.templateId).toBeTruthy();
  const picker = await openPicker(page);
  await expect(picker).toContainText("用于当前订阅「第二个订阅」");
  await expect(picker.locator(".ws-template-card").first()).toHaveAttribute("data-template-id", chosen.settings.templateId);
  await expect(picker.locator(".ws-template-card").first()).toContainText("当前使用");
});
