import http from "node:http";
import { expect, test } from "@playwright/test";

const endpoint = "/api/subscriptions/source-refresh-e2e";
const link = (name, host) =>
  `ss://YWVzLTEyOC1nY206dGVzdA@${host}.example:443#${encodeURIComponent(name)}`;

test("imports successful sources, retries failures and updates nodes from the mobile sources view", async ({ page, context }, testInfo) => {
  let body = link("Tokyo", "original");
  let backupReady = false;
  const upstream = http.createServer((req, res) => {
    if (req.url === "/feed?token=fixture") return res.end(body);
    if (req.url === "/extra" && backupReady) return res.end(link("London", "extra"));
    res.writeHead(403).end();
  });
  await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${upstream.address().port}`;
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    const login = await context.request.post("/api/auth/login", {
      data: { username: "admin", password: "admin" },
    });
    expect(login.ok()).toBe(true);
    const created = await context.request.post("/api/subscriptions", {
      data: { name: "来源更新测试", path: "source-refresh-e2e" },
    });
    expect(created.ok()).toBe(true);
    await page.addInitScript(() => {
      localStorage.setItem("app.lang", "zh-CN");
      localStorage.setItem("sm-workspace-subscription", "source-refresh-e2e");
    });
    await page.goto("/");
    await expect(page.locator(".ws-page-heading h1")).toHaveText("来源更新测试");

    await page.getByRole("button", { name: "导入订阅", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("订阅地址").fill(`${address}/feed?token=fixture\n${address}/extra`);
    await dialog.getByRole("button", { name: "开始导入" }).click();
    await expect(dialog.getByRole("status")).toContainText("1 个地址导入失败");
    await expect(dialog.getByLabel("订阅地址")).toHaveValue(`${address}/extra`);
    backupReady = true;
    await dialog.getByRole("button", { name: "重试导入" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "按来源" })).toHaveAttribute("aria-pressed", "true");
    const sources = page.locator(".ws-node-group");
    await expect(sources).toHaveCount(2);
    const tokyo = sources.filter({ hasText: "Tokyo" });
    const london = sources.filter({ hasText: "London" });
    await expect(tokyo.getByRole("button", { name: "更新节点" })).toBeVisible();
    await expect(tokyo.locator(".ws-group-header")).toContainText("更新于");
    const tokyoNode = tokyo.locator(".ws-node");
    const originalId = await tokyoNode.getAttribute("data-node-id");

    body = [link("Tokyo", "rotated"), link("Sydney", "sydney")].join("\n");
    await tokyo.getByRole("button", { name: "更新节点" }).click();
    await expect(tokyo.getByText("Sydney", { exact: true })).toBeVisible();
    await expect(tokyo.locator(`[data-node-id="${originalId}"]`)).toContainText("rotated.example");
    await expect(london.getByText("London", { exact: true })).toBeVisible();
    const publicConfig = await context.request.get("/source-refresh-e2e/mihomo");
    expect(publicConfig.ok()).toBe(true);
    expect(await publicConfig.text()).toContain("rotated.example");

    await tokyo.getByRole("button", { name: "来源操作" }).click();
    await page.getByRole("menuitem", { name: "编辑来源" }).click();
    await expect(dialog.getByLabel("订阅地址")).toHaveValue("");
    await dialog.getByLabel("来源名称").fill("亚太线路");
    await dialog.getByRole("button", { name: "保存并更新" }).click();
    await expect(dialog).toBeHidden();
    await expect(tokyo.locator(".ws-group-header")).toContainText("亚太线路");
    body = link("Sydney", "sydney");
    const updatedSource = sources.filter({ hasText: "亚太线路" });
    await updatedSource.getByRole("button", { name: "更新节点" }).click();
    await expect(updatedSource.locator(`[data-node-id="${originalId}"]`)).toHaveCount(0);
    await expect(updatedSource.getByText("Sydney", { exact: true })).toBeVisible();
    await expect(london.getByText("London", { exact: true })).toBeVisible();
    const outputAfterRemoval = await context.request.get("/source-refresh-e2e/mihomo");
    expect(await outputAfterRemoval.text()).not.toContain("rotated.example");
    const workspace = await context.request.get(endpoint + "/workspace");
    expect(await workspace.text()).not.toContain("token=fixture");

    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.screenshot({ path: testInfo.outputPath("node-sources-mobile.png"), fullPage: true });
  } finally {
    await new Promise(resolve => upstream.close(resolve));
  }
});
