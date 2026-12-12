import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import { expect, test } from "@playwright/test";

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

for (const width of [375, 1440]) {
  test(`ordinary edits autosave, links wait for persistence and address changes stay explicit at ${width}px`, async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    const path = `autosave-flow-${width}`, endpoint = `/api/subscriptions/${path}`;
    await call(context, "post", "/api/subscriptions", { path, name: "原订阅名称" });
    await call(context, "post", endpoint + "/workspace/nodes", { content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#香港节点" });
    const started = deferred(), release = deferred();
    let hold = true, failNext = false;
    await page.route(`**${endpoint}/workspace`, async route => {
      if (route.request().method() === "PUT") {
        if (hold) { hold = false; started.resolve(); await release.promise; }
        if (failNext) {
          failNext = false;
          return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "测试网络故障" }) });
        }
      }
      await route.continue();
    });
    try {
      await page.addInitScript(path => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        localStorage.setItem("app.theme", "light");
      }, path);
      await page.goto("/");
      await page.getByRole("button", { name: "订阅设置", exact: true }).click();
      await expect(page.getByRole("button", { name: "保存订阅设置", exact: true })).toHaveCount(0);
      await page.getByRole("textbox", { name: "订阅名称", exact: true }).fill("自动保存的新名称");
      let exportDialog = await openExport(page, "mihomo");
      await started.promise;
      await expect(page.locator(".ws-save-state")).toHaveText("正在保存…");
      await expect(exportDialog).toContainText("正在保存并更新订阅");
      await expect(exportDialog.getByRole("button", { name: "复制链接", exact: true })).toBeDisabled();
      expect((await call(context, "get", endpoint)).name).toBe("原订阅名称");
      release.resolve();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await expect(page.locator(".ws-page-heading h1")).toHaveText("自动保存的新名称");
      await expect(exportDialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new RegExp(`/${path}/mihomo$`));
      await expect(exportDialog.getByRole("button", { name: "复制链接", exact: true })).toBeEnabled();
      await closeOutput(exportDialog);
      expect((await call(context, "get", endpoint)).name).toBe("自动保存的新名称");

      await page.getByRole("button", { name: "订阅设置", exact: true }).click();
      const address = page.getByRole("textbox", { name: "访问路径", exact: true });
      await address.fill("uncommitted-address");
      expect((await call(context, "get", endpoint)).path).toBe(path);
      await address.press("Escape");
      await expect(address).toHaveValue(path);

      failNext = true;
      await page.getByRole("textbox", { name: "订阅名称", exact: true }).fill("失败后保留的修改");
      exportDialog = await openExport(page);
      await expect(page.locator(".ws-save-state")).toHaveText("保存未完成");
      await expect(page.locator(".ws-output-status")).toContainText("本次修改尚未更新到订阅");
      await expect(exportDialog.getByRole("alert")).toContainText("测试网络故障");
      expect((await call(context, "get", endpoint)).name).toBe("自动保存的新名称");
      await exportDialog.getByRole("button", { name: "重试", exact: true }).click();
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      expect((await call(context, "get", endpoint)).name).toBe("失败后保留的修改");
      await closeOutput(exportDialog);

      await page.getByRole("button", { name: "订阅设置", exact: true }).click();
      await page.getByRole("textbox", { name: "订阅名称", exact: true }).fill("");
      await expect(page.locator(".ws-save-state")).toHaveText("保存未完成");
      expect((await call(context, "get", endpoint)).name).toBe("失败后保留的修改");
      await page.getByRole("textbox", { name: "订阅名称", exact: true }).fill("最终名称");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await page.screenshot({ path: testInfo.outputPath("settings.png"), fullPage: true, animations: "disabled" });
      exportDialog = await openExport(page);
      await page.screenshot({ path: testInfo.outputPath("links.png"), fullPage: true, animations: "disabled" });
      await page.reload();
      await expect(page.locator(".ws-page-heading h1")).toHaveText("最终名称");
      expect((await context.request.get(`/${path}/mihomo`)).ok()).toBe(true);
    } finally {
      release.resolve();
      await context.request.delete(endpoint);
    }
  });
}
