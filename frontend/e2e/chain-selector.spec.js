import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
const yaml = createRequire(import.meta.url)("../../backend/node_modules/js-yaml");

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

for (const width of [375, 1440]) {
  test(`fixed chains appear as nodes and can be bound individually at ${width}px`, async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    const path = `chain-selector-${width}`, endpoint = `/api/subscriptions/${path}/workspace`;
    let template;
    await call(context, "post", "/api/subscriptions", { path, name: "代理链分组测试" });
    try {
      for (const name of ["A", "B", "C"])
        await call(context, "post", endpoint + "/nodes", { content: `ss://YWVzLTEyOC1nY206ZGVtbw@${name.toLowerCase()}.example.com:443#${name}` });
      template = await call(context, "post", "/api/template-library/templates", {
        name: "链路模板", ruleSetIds: [], defaultPolicy: "应用", chainGroup: "代理链",
        policyGroups: [
          { name: "代理链", type: "select", selectors: ["[]REJECT"] },
          { name: "手动切换", type: "select", selectors: [".*", "[]代理链"] },
          { name: "应用", type: "select", selectors: ["[]手动切换", "[]DIRECT", "[]代理链"] },
          { name: "直连分组", type: "select", selectors: ["[]DIRECT"] },
        ],
      });
      let state = await call(context, "get", endpoint);
      const id = name => state.nodes.find(node => node.name === name).id;
      const chain = (name, entry, exit) => ({ id: name, name, autoName: true, enabled: true, stages: [entry, exit].map(name => ({ nodeIds: [id(name)], strategy: "select" })) });
      state = await call(context, "put", endpoint, { revision: state.revision, settings: { ...state.settings, templateId: template.id, chains: [chain("first", "A", "B"), chain("second", "B", "C")] } });
      expect(state.routing.groups.some(group => group.name === "代理链")).toBe(false);
      await page.addInitScript(path => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
      }, path);
      await page.goto("/");
      const routes = page.locator(".ws-chain-node");
      await expect(routes.locator("strong")).toHaveText(["A → B", "B → C"]);
      await expect(routes.first().locator("xpath=ancestor::section[contains(@class,'ws-node-group')]").locator(".ws-badge")).toHaveText("默认");
      await page.getByRole("button", { name: "按来源", exact: true }).click();
      await expect(routes.locator("strong")).toHaveText(["A → B", "B → C"]);
      await routes.last().getByRole("button", { name: "编辑" }).click();
      await expect(page.locator('.ws-chain[data-chain-id="second"] input[aria-label="代理链名称"]')).toBeFocused();
      await page.getByRole("button", { name: "分流设置", exact: true }).click();
      async function openBinding() {
        await page.getByRole("button", { name: "当前模板操作", exact: true }).click();
        await page.getByRole("menuitem", { name: "设置分组节点", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "设置分组节点" });
        await dialog.getByRole("combobox", { name: "要设置的分组" }).press("ArrowDown");
        await page.getByRole("option", { name: "应用", exact: true }).click();
        return dialog;
      }
      const binding = await openBinding();
      const memberSelect = binding.getByRole("combobox", { name: "应用 的节点与链路" });
      await memberSelect.press("ArrowDown");
      const members = page.locator(`[id="${await memberSelect.getAttribute("aria-controls")}"]`);
      await members.getByRole("option", { name: "手动切换", exact: true }).click();
      await members.getByRole("option", { name: "直接连接", exact: true }).click();
      await members.getByRole("option", { name: "B → C", exact: true }).click();
      await expect(members.getByRole("option", { name: "代理链", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      const saved = await call(context, "get", endpoint);
      expect(saved.settings.bindings.应用).toEqual(["chain:first"]);
      let response = await context.request.get(`/${path}/mihomo`);
      expect(response.ok()).toBe(true);
      const config = yaml.load(await response.text()), groups = new Map(config["proxy-groups"].map(group => [group.name, group]));
      expect(groups.has("代理链")).toBe(false);
      expect(groups.get("应用").proxies).toEqual(["A → B"]);
      expect(groups.get("手动切换").proxies).toEqual(["A", "B", "C", "A → B", "B → C"]);
      expect(groups.get("直连分组").proxies).toEqual(["DIRECT"]);
      expect(groups.has("A → B")).toBe(false);
      expect(config.proxies.find(proxy => proxy.name === "A → B")["dialer-proxy"]).toBe("A");
      expect(config.proxies.find(proxy => proxy.name === "B → C")["dialer-proxy"]).toBe("B");
      await page.screenshot({ path: testInfo.outputPath("chain-selector-binding.png"), fullPage: true, animations: "disabled" });
      await page.reload();
      await page.getByRole("button", { name: "分流设置", exact: true }).click();
      await expect(await openBinding()).toContainText("A → B");
    } finally {
      await context.request.delete(`/api/subscriptions/${path}`);
      if (template) await context.request.delete(`/api/template-library/templates/${template.id}`);
    }
  });
}
