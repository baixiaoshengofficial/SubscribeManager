import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
const yaml = createRequire(import.meta.url)("../../backend/node_modules/js-yaml");
async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
for (const width of [375, 1440]) {
  test(`inline address edits update all links and compiled chains have readable names at ${width}px`, async ({ page, context }, testInfo) => {
    const original = `address-chain-${width}`, renamed = original + "-changed", occupied = original + "-taken";
    await page.setViewportSize({ width, height: 900 });
    await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    await call(context, "post", "/api/subscriptions", { name: "地址与链路", path: original });
    await call(context, "post", "/api/subscriptions", { name: "其他订阅", path: occupied });
    try {
      for (const name of ["A", "B"])
        await call(context, "post", `/api/subscriptions/${original}/workspace/nodes`, { content: `ss://YWVzLTEyOC1nY206ZGVtbw@${name.toLowerCase()}.example.com:443#${name}` });
      await page.addInitScript(path => {
        if (!localStorage.getItem("sm-workspace-subscription")) localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        localStorage.setItem("app.theme", "light");
      }, original);
      await page.goto("/");
      const seeded = await call(context, "get", `/api/subscriptions/${original}/workspace`);
      await page.getByRole("button", { name: /链式代理/ }).click();
      await page.getByRole("button", { name: "新建代理链", exact: true }).first().click();
      for (const [index, name] of ["A", "B"].entries()) {
        await page.locator(".ws-stage").nth(index).locator(".el-select").first().click();
        await page.getByRole("listbox", { name: `代理链 1 第 ${index + 1} 跳节点`, exact: true }).locator(`[data-node-id="${seeded.nodes.find(node => node.name === name).id}"]`).click();
        await page.keyboard.press("Escape");
      }
      await expect(page.getByRole("textbox", { name: "代理链名称", exact: true })).toHaveValue("A → B");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      const state = await call(context, "get", `/api/subscriptions/${original}/workspace`);
      expect(state.settings.chains[0]).toMatchObject({ name: "A → B", autoName: true });
      const output = yaml.load(await (await context.request.get(`/${original}/mihomo`)).text());
      expect(output["proxy-groups"].find(group => group.name === "代理链")).toBeUndefined();
      expect(output["proxy-groups"].find(group => group.name === "代理选择").proxies).toContain("A → B");
      expect(output["proxy-groups"].some(group => group.name === "A → B")).toBe(false);
      expect(output.proxies.find(proxy => proxy.name === "A → B")["dialer-proxy"]).toBe("A");
      expect(output.tun).toBeUndefined();
      expect(output["proxy-groups"].some(group => group.name === "DNS 代理")).toBe(false);
      expect(JSON.stringify(output)).not.toContain(state.settings.chains[0].id);
      await page.getByRole("textbox", { name: "代理链名称", exact: true }).fill("工作用链路");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await page.getByRole("button", { name: "自动命名", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "代理链名称", exact: true })).toHaveValue("A → B");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await page.screenshot({ path: testInfo.outputPath("readable-chain.png"), fullPage: true, animations: "disabled" });

      await page.getByRole("button", { name: "订阅设置", exact: true }).click();
      await expect(page.getByRole("button", { name: "更改订阅地址", exact: true })).toHaveCount(0);
      const address = page.getByRole("textbox", { name: "访问路径", exact: true });
      await address.fill(occupied);
      expect((await call(context, "get", `/api/subscriptions/${original}`)).path).toBe(original);
      await address.press("Enter");
      await expect(page.locator(".ws-main").getByRole("alert")).toContainText("已被使用");
      expect((await context.request.get(`/${original}/mihomo`)).ok()).toBe(true);
      await address.fill(renamed);
      await address.press("Tab");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      await expect(page.locator(".ws-subscription-address")).toContainText(renamed);
      await expect(address).toBeEnabled();
      expect((await context.request.get(`/api/subscriptions/${original}`)).status()).toBe(404);
      const after = await call(context, "get", `/api/subscriptions/${renamed}/workspace`);
      expect(after.nodes.map(node => node.id)).toEqual(state.nodes.map(node => node.id));
      expect(after.settings.chains[0].id).toBe(state.settings.chains[0].id);
      const exportDialog = await openExport(page);
      for (const key of outputFormats) {
        await selectFormat(page, exportDialog, key);
        await expect(exportDialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new RegExp("/" + renamed));
      }
      const renamedOutput = yaml.load(await (await context.request.get(`/${renamed}/mihomo`)).text());
      expect(renamedOutput["proxy-groups"].find(group => group.name === "代理链")).toBeUndefined();
      expect(renamedOutput["proxy-groups"].find(group => group.name === "代理选择").proxies).toContain("A → B");
      expect(renamedOutput.proxies.some(proxy => proxy.name === "A → B" && proxy["dialer-proxy"] === "A")).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("updated-links.png"), fullPage: true, animations: "disabled" });
      await closeOutput(exportDialog);
      await page.reload();
      await expect(page.locator(".ws-node-info strong")).toHaveText(["A", "B", "A → B"]);
      expect(await page.evaluate(() => localStorage.getItem("sm-workspace-subscription"))).toBe(renamed);
      await page.getByRole("button", { name: /链式代理/ }).click();
      await expect(page.getByRole("textbox", { name: "代理链名称", exact: true })).toHaveValue("A → B");
    } finally {
      for (const path of [original, renamed, occupied]) await context.request.delete(`/api/subscriptions/${path}`).catch(() => {});
    }
  });
}
