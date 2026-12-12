import { expect, test } from "@playwright/test";

test("visually edits a template, attaches and orders rules, then publishes on mobile", async ({ page, context }, testInfo) => {
  const path = "visual-template-editor";
  const endpoint = "/api/subscriptions/" + path;
  async function post(url, data) {
    const response = await context.request.post(url, { data });
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  }
  async function select(dialog, label, option) {
    await dialog.getByRole("combobox", { name: label, exact: true }).press("ArrowDown");
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await post("/api/auth/login", { username: "admin", password: "admin" });
  await post("/api/subscriptions", { name: "可视化编辑测试", path });
  for (const [name, server] of [["香港 A", "hk"], ["美国 B", "us"]]) {
    await post(endpoint + "/workspace/nodes", {
      name, content: `ss://YWVzLTEyOC1nY206dGVzdA@${server}.example:443#${encodeURIComponent(name)}`,
    });
  }
  await post("/api/template-library/rulesets", { name: "视频原始列表", text: "DOMAIN-SUFFIX,video.example,DIRECT" });
  await page.addInitScript(path => {
    localStorage.setItem("app.lang", "zh-CN");
    localStorage.setItem("sm-workspace-subscription", path);
  }, path);
  await page.goto("/");
  await page.getByRole("button", { name: "规则与模板", exact: true }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "模板库操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建模板", exact: true }).click();

  const editor = page.getByRole("dialog", { name: "新建模板", exact: true });
  await editor.getByRole("textbox", { name: "模板名称", exact: true }).fill("测试可视化模板");
  await editor.getByRole("button", { name: "策略组", exact: true }).click();
  await editor.getByRole("button", { name: "添加策略组", exact: true }).click();
  await editor.getByRole("textbox", { name: "策略组名称", exact: true }).fill("香港专线");
  await select(editor, "匹配节点", "按名称筛选");
  const keyword = editor.getByRole("combobox", { name: "包含关键词", exact: true });
  await keyword.press("ArrowDown");
  await keyword.fill("香港");
  await page.getByRole("option", { name: "香港", exact: true }).click();
  await keyword.press("Escape");
  await expect(editor.getByRole("complementary", { name: "节点匹配预览" })).toHaveCount(0);
  await editor.getByRole("button", { name: "分流规则", exact: true }).click();
  await select(editor, "添加已有规则集", "视频原始列表");
  await select(editor, "规则集 1 去向", "香港专线");
  await editor.getByRole("button", { name: "新建规则集", exact: true }).click();
  const ruleDialog = page.getByRole("dialog", { name: "新建规则集", exact: true });
  await ruleDialog.getByRole("textbox", { name: "规则集名称", exact: true }).fill("本地例外");
  await ruleDialog.getByText("用表单添加规则", { exact: true }).click();
  await select(ruleDialog, "规则匹配方式", "完整域名");
  await ruleDialog.getByRole("textbox", { name: "规则匹配内容", exact: true }).fill("local.video.example");
  await select(ruleDialog, "规则流量去向", "拒绝");
  await ruleDialog.getByRole("button", { name: "添加到列表", exact: true }).click();
  await expect(ruleDialog.getByRole("textbox", { name: "规则集内容", exact: true })).toHaveValue("DOMAIN,local.video.example,REJECT");
  await ruleDialog.getByRole("button", { name: "保存规则集", exact: true }).click();
  await expect(ruleDialog).toBeHidden();
  const rules = editor.getByRole("region", { name: "模板分流规则" });
  await expect(rules.getByRole("listitem")).toHaveCount(2);
  await rules.getByRole("button", { name: "规则集 2 操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "上移", exact: true }).click();
  await expect(rules.getByRole("listitem").first()).toContainText("本地例外");
  await editor.getByRole("button", { name: "保存模板", exact: true }).click();
  await expect(editor).toBeHidden();
  const template = page.locator(".ws-template-card").filter({ hasText: "测试可视化模板" });
  await expect(template).toBeVisible();
  await expect(template.getByRole("button", { name: "使用模板", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "返回订阅", exact: true }).click();
  await page.getByRole("button", { name: "分流设置", exact: true }).click();
  await page.getByRole("button", { name: "选择模板", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "选择分流模板", exact: true });
  await picker.locator(template).getByRole("button", { name: "使用模板", exact: true }).click();
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  await page.getByRole("button", { name: "编辑模板", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "编辑本地模板", exact: true });
  await edit.getByRole("button", { name: "策略组", exact: true }).click();
  const preview = edit.getByRole("complementary", { name: "节点匹配预览" });
  await expect(preview).toContainText("匹配 1 个节点");
  await expect(preview).toContainText("香港 A");
  await expect(preview).not.toContainText("美国 B");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: testInfo.outputPath("visual-template-mobile.png"), fullPage: true });
  await edit.getByRole("button", { name: "取消", exact: true }).click();
  const response = await context.request.get("/" + path + "/mihomo");
  expect(response.ok()).toBe(true);
  const yaml = await response.text();
  expect(yaml).toContain("DOMAIN,local.video.example,REJECT");
  expect(yaml).toContain("DOMAIN-SUFFIX,video.example,香港专线");
  expect(yaml.indexOf("DOMAIN,local.video.example")).toBeLessThan(yaml.indexOf("DOMAIN-SUFFIX,video.example"));
});
