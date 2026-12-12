import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openExport, openPreview, closeOutput, selectFormat } from "./output-helpers.js";
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
for (const width of [375, 1440]) {
  test(`one export and one preview entry cover all tabs, clipboard, downloads and late responses at ${width}px`, async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    const path = `unified-output-${width}`, endpoint = `/api/subscriptions/${path}`;
    await call(context, "post", "/api/subscriptions", { path, name: "统一导出测试" });
    const release = deferred(), started = deferred();
    try {
      await call(context, "post", endpoint + "/workspace/nodes", { content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#香港节点" });
      await page.addInitScript(path => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        localStorage.setItem("app.theme", "light");

      }, path);
      await page.goto("/");
      const tabs = page.getByRole("navigation", { name: "订阅页面", exact: true });
      await expect(tabs.getByRole("button")).toHaveCount(4);
      for (const name of ["节点", "链式代理", "分流设置", "订阅设置"]) {
        await tabs.getByRole("button", { name: new RegExp("^" + name) }).click();
        await expect(page.getByRole("button", { name: "导出链接", exact: true })).toHaveCount(1);
        await expect(page.getByRole("button", { name: "预览配置", exact: true })).toHaveCount(1);
        await expect(page.getByRole("button", { name: /复制.*Mihomo|复制.*订阅|查看内容|其他客户端格式/ })).toHaveCount(0);
      }
      await expect(tabs.getByRole("button", { name: "订阅链接", exact: true })).toHaveCount(0);
      let dialog = await openExport(page);
      await expect(dialog.getByRole("combobox", { name: "使用的客户端", exact: true })).toHaveCount(0);
      await expect(dialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new URL(`/${path}/auto`, page.url()).href);
      await expect(dialog.locator(".ws-export-summary")).toHaveCount(0);
      await selectFormat(page, dialog, "v2ray");
      await expect(dialog.locator(".ws-export-summary")).toContainText("节点链接（Base64）");
      await expect(dialog.locator(".ws-export-summary")).toContainText("仅节点，由客户端管理分流和代理链");
      await expect(dialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new URL(`/${path}/v2ray`, page.url()).href);
      await closeOutput(dialog);
      dialog = await openPreview(page);
      await expect(dialog.locator(".ws-config")).toHaveText(await (await context.request.get(`/${path}/v2ray`)).text());
      await closeOutput(dialog);
      dialog = await openExport(page, "auto");
      await dialog.getByRole("button", { name: "复制链接", exact: true }).click();
      const url = await page.evaluate(() => navigator.clipboard.readText());
      expect(url).toBe(new URL(`/${path}/auto`, page.url()).href);
      const expected = await (await context.request.get(url)).text();
      const asNodes = await context.request.get(url, { headers: { "User-Agent": "v2rayN/7.0" } });
      expect(asNodes.headers()["x-subscription-format"]).toBe("v2ray");
      expect(Buffer.from(await asNodes.text(), "base64").toString()).toContain("ss://");
      expect(asNodes.headers().vary).toContain("User-Agent");
      const asSurge = await context.request.get(url, { headers: { "User-Agent": "Surge iOS/5" } });
      expect(asSurge.headers()["x-subscription-format"]).toBe("surge");
      expect(await asSurge.text()).toContain("香港节点 = ss");
      expect(expected).toContain("name: 香港节点\n");
      expect(expected).not.toMatch(/香港节点 · \d+/);
      await page.screenshot({ path: testInfo.outputPath("export.png"), animations: "disabled" });
      await closeOutput(dialog);
      dialog = await openPreview(page);
      await expect(dialog.locator(".ws-config")).toContainText("香港节点");
      expect(await dialog.locator(".ws-config").textContent()).toBe(expected);
      const downloading = page.waitForEvent("download");
      await dialog.getByRole("button", { name: "下载文件", exact: true }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe(`${path}.yaml`);
      expect(await readFile(await download.path(), "utf8")).toBe(expected);
      await selectFormat(page, dialog, "universal");
      const plain = await (await context.request.get(`/${path}`)).text();
      await expect(dialog.locator(".ws-config")).toHaveText(plain);
      await closeOutput(dialog);
      dialog = await openExport(page);
      await expect(dialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new URL(`/${path}`, page.url()).href);
      await closeOutput(dialog);

      await page.route(`**${endpoint}/workspace/output/mihomo`, async route => {
        started.resolve();
        await release.promise;
        await route.continue();
      });
      dialog = await openPreview(page, "mihomo");
      await started.promise;
      await selectFormat(page, dialog, "v2ray");
      const encoded = await (await context.request.get(`/${path}/v2ray`)).text();
      await expect(dialog.locator(".ws-config")).toHaveText(encoded);
      const lateResponse = page.waitForResponse(response => response.url().endsWith("/workspace/output/mihomo"));
      release.resolve();
      await (await lateResponse).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(dialog.locator(".ws-config")).toHaveText(encoded);
      await page.screenshot({ path: testInfo.outputPath("preview.png"), animations: "disabled" });
      await closeOutput(dialog);
      await page.reload();
      dialog = await openExport(page);
      expect(await page.evaluate(() => localStorage.getItem("sm-export-format"))).toBe("v2ray");
      await expect(dialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new URL(`/${path}/v2ray`, page.url()).href);
    } finally {
      release.resolve();
      await context.request.delete(endpoint);
    }
  });
}
