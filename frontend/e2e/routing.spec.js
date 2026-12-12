import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import { expect, test } from "@playwright/test";

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

for (const width of [375, 1440]) {
  test(`routing stays on one page through template selection, exceptions and import at ${width}px`, async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    const path = `routing-flow-${width}`, endpoint = `/api/subscriptions/${path}/workspace`;
    await call(context, "post", "/api/subscriptions", { path, name: "分流流程测试" });
    try {
      await call(context, "post", endpoint + "/nodes", { content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#香港节点" });
      await page.addInitScript(path => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        localStorage.setItem("app.theme", "light");
      }, path);
      await page.goto("/");
      await page.getByRole("button", { name: "分流设置", exact: true }).click();
      const routing = page.locator(".ws-routing");
      await expect(routing.getByRole("heading", { name: "当前模板", exact: true })).toBeVisible();
      await expect(page.getByLabel("模板设置步骤")).toHaveCount(0);
      await routing.getByRole("button", { name: "选择模板", exact: true }).click();
      const picker = page.getByRole("dialog", { name: "选择分流模板", exact: true });
      await picker.locator('[data-builtin="miaomiaowu-fake-ip"]').getByRole("button", { name: "使用模板", exact: true }).click();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
      await expect(page.getByLabel("DNS 保护状态")).toHaveCount(0);
      await expect(routing.locator(".ws-routing-advanced")).toHaveCount(0);
      await expect(page.locator(".ws-template-setup h4")).toHaveText("妙妙屋 V3 · Fake IP");
      await expect(page.getByRole("dialog", { name: "设置分组节点" })).toBeHidden();
      await expect(page.getByLabel("自定义分流规则")).not.toBeVisible();

      await routing.getByRole("button", { name: "添加网站", exact: true }).click();
      const website = page.getByRole("dialog", { name: "添加网站设置", exact: true });
      await website.getByLabel("网站域名或网址").fill("https://exception.example/path");
      await website.locator(".el-select").click();
      await page.getByRole("option", { name: "直接连接", exact: true }).click();
      await website.getByRole("button", { name: "保存网站设置", exact: true }).click();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      const exception = "DOMAIN-SUFFIX,exception.example,DIRECT";
      expect((await call(context, "get", endpoint)).settings.rules).toContain(exception);

      await routing.getByRole("button", { name: "更换模板", exact: true }).click();
      await expect(picker).toContainText("用于当前订阅「分流流程测试」");
      await expect(picker.getByLabel("模板用于哪个订阅")).toHaveCount(0);
      await expect(picker.getByLabel("高级管理")).toHaveCount(0);
      await picker.getByRole('textbox', { name: '搜索模板', exact: true }).fill('Redir Host');
      await picker.locator('[data-builtin="miaomiaowu-redirhost"]').first().getByRole("button", { name: "使用模板", exact: true }).click();
      await expect(picker).not.toBeVisible();
      await expect(routing).toBeVisible();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await expect(page.locator(".ws-template-setup h4")).toHaveText("妙妙屋 V3 · Redir Host");
      expect((await call(context, "get", endpoint)).settings.rules).toContain(exception);

      const before = (await call(context, "get", endpoint)).settings.templateId;
      await routing.getByRole("button", { name: "更换模板", exact: true }).click();
      await picker.getByRole("button", { name: "Close this dialog", exact: true }).click();
      await expect(picker).not.toBeVisible();
      expect((await call(context, "get", endpoint)).settings.templateId).toBe(before);
      await page.screenshot({ path: testInfo.outputPath("routing.png"), fullPage: true, animations: "disabled" });

      await routing.getByRole("button", { name: "更换模板", exact: true }).click();
      await picker.getByRole("button", { name: "导入模板", exact: true }).click();
      const importer = page.getByRole("dialog", { name: "导入模板", exact: true });
      await expect(importer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(importer).toBeHidden();
      await expect(picker).toBeVisible();
      await picker.getByRole("button", { name: "导入模板", exact: true }).click();
      await importer.getByText("粘贴内容", { exact: true }).click();
      await importer.getByLabel("导入模板名称").fill("原地导入测试");
      await importer.getByLabel("模板内容", { exact: true }).fill("[custom]\ncustom_proxy_group=出口`select`.*\nruleset=出口,[]FINAL\nenable_rule_generator=true");
      await importer.getByRole("button", { name: "开始导入", exact: true }).click();
      await importer.getByRole("button", { name: "保存并使用", exact: true }).click();
      await expect(importer).toBeHidden();
      await expect(picker).not.toBeVisible();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await expect(page.locator(".ws-template-setup h4")).toHaveText("原地导入测试");
      const summary = page.getByLabel("当前模板信息");
      await expect(summary).toHaveText("未匹配的流量 → 出口");
      await expect(summary).not.toContainText("地区节点");
      await expect(summary).not.toContainText("视频和应用");
      await expect(summary).not.toContainText("广告");
      await routing.getByRole("button", { name: "编辑模板", exact: true }).click();
      const templateEditor = page.getByRole("dialog", { name: "编辑本地模板", exact: true });
      await expect(templateEditor.getByLabel("模板名称")).toHaveValue("原地导入测试");
      const displayedName = width === 375 ? "原地导入测试 · 已编辑" : "原地导入测试";
      await templateEditor.getByLabel("模板名称").fill(displayedName);
      await templateEditor.getByRole("button", { name: width === 375 ? "保存模板" : "取消", exact: true }).click();
      await expect(routing).toBeVisible();
      await expect(page.locator(".ws-template-setup h4")).toHaveText(displayedName);
      const row = routing.locator(".ws-website-list li").filter({ hasText: "exception.example" });
      await row.getByRole("button", { name: "测试", exact: true }).click();
      const tester = page.getByRole("dialog", { name: "测试网站分流" });
      await expect(tester.getByLabel("规则测试结果")).toContainText("直接连接");
      await tester.getByRole("button", { name: "关闭", exact: true }).click();
      await routing.getByRole("button", { name: "测试网站", exact: true }).click();
      await tester.getByLabel("测试域名或 IP").fill("other.example");
      await tester.getByRole("button", { name: "检查匹配", exact: true }).click();
      await expect(tester.getByLabel("规则测试结果")).toContainText("出口");
      await tester.getByRole("button", { name: "关闭", exact: true }).click();
      await page.screenshot({ path: testInfo.outputPath("actual-template-summary.png"), fullPage: true, animations: "disabled" });
      const output = await context.request.get(`/${path}/mihomo`);
      expect(output.ok()).toBe(true);
      const content = await output.text();
      expect(content).toContain(exception);
      expect(content).not.toContain("dns-hijack");
      expect(content.indexOf(exception)).toBeLessThan(content.indexOf("MATCH,出口"));
      const exportDialog = await openExport(page, "mihomo");
      await expect(exportDialog.getByRole("button", { name: "复制链接", exact: true })).toBeEnabled();
      await closeOutput(exportDialog);
      await page.reload();
      await page.getByRole("button", { name: "分流设置", exact: true }).click();
      await expect(page.locator(".ws-template-setup h4")).toHaveText(displayedName);
      await expect(page.locator(".ws-website-list")).toContainText("exception.example");
    } finally {
      await context.request.delete(`/api/subscriptions/${path}`);
    }
  });
}
