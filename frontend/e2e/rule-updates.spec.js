import { expect, test } from "@playwright/test";
import http from "node:http";
let server, origin, phase = "old", release;
const config = () => `[custom]\ncustom_proxy_group=出口\`select\`.*\nruleset=出口,${origin}/proxy.list\nruleset=出口,[]FINAL\n;${phase}`;
async function api(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
async function library(page) {
  await page.getByRole("button", { name: /规则与模板/ }).first().click();
  await expect(page.locator(".ws-library")).toBeVisible();
  await page.locator(".ws-library").getByRole("button", { name: "模板", exact: true }).click();
}
test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/template.ini") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      if (phase === "held") release = () => res.end(config());
      else res.end(config());
    } else if (phase === "failed") {
      res.writeHead(503); res.end("unavailable");
    } else {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`DOMAIN,${req.url === '/replacement.list' && phase === "third" ? 'replacement' : phase}.example`);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { release?.(); await new Promise(resolve => server.close(resolve)); });
for (const width of [375, 1440]) {
  test(`source updates survive reload, preserve working rules on failure and update editable list URLs at ${width}px`, async ({ page, context }) => {
    phase = "old"; release = null;
    const path = `source-update-${width}`;
    await page.setViewportSize({ width, height: 900 });
    await api(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
    await api(context, "post", "/api/subscriptions", { name: "规则更新", path });
    let template, setIds = [];
    try {
      await api(context, "post", `/api/subscriptions/${path}/workspace/nodes`, { content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example" });
      const imported = await api(context, "post", "/api/template-library/imports", { name: "可更新模板", url: origin + "/template.ini" });
      await expect.poll(async () => (await api(context, "get", `/api/template-library/imports/${imported.id}`)).status).toBe("ready");
      template = await api(context, "post", `/api/template-library/imports/${imported.id}/commit`);
      setIds = template.ruleSetIds;
      const endpoint = `/api/subscriptions/${path}/workspace`, state = await api(context, "get", endpoint);
      await api(context, "put", endpoint, { revision: state.revision, settings: { ...state.settings, templateId: template.id } });
      await page.addInitScript(path => { localStorage.setItem("sm-workspace-subscription", path); localStorage.setItem("app.lang", "zh-CN"); }, path);
      await page.goto("/");
      await expect(page.locator(".ws-node")).toHaveCount(1);
      const routingTab = page.getByRole("button", { name: "分流设置", exact: true });
      await routingTab.click();
      const actions = page.locator(".ws-template-setup .ws-template-primary-actions");
      await expect(actions.getByRole("button")).toHaveText(["更换模板", "更新模板"]);
      const updateFromRouting = actions.getByRole("button", { name: "更新模板", exact: true });
      await expect(updateFromRouting).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      phase = "held";
      await updateFromRouting.click();
      await expect(updateFromRouting).toBeDisabled();
      await expect.poll(() => Boolean(release)).toBe(true);
      await library(page);
      const card = page.locator(`[data-template-id="${template.id}"]`);
      const update = card.getByRole("button", { name: "更新模板", exact: true });
      await expect(update).toBeDisabled();
      const returnToSubscription = width === 375
        ? page.getByRole("button", { name: "返回订阅", exact: true })
        : page.locator(".ws-sub-list").getByRole("button", { name: /规则更新/ });
      await returnToSubscription.click();
      await expect(updateFromRouting).toBeDisabled();
      await page.reload();
      await routingTab.click();
      await expect(updateFromRouting).toBeDisabled();
      phase = "new"; release(); release = null;
      await expect(updateFromRouting).toBeEnabled();
      await expect(page.locator(".el-message--success")).toContainText("模板已更新");
      const updated = await api(context, "get", `/api/template-library/templates/${template.id}/export`);
      expect(updated.template.ruleSetIds).toEqual(setIds);
      expect(updated.ruleSets[0].rules[0].value).toBe("new.example");
      expect(await (await context.request.get(`/${path}/mihomo`)).text()).toContain("DOMAIN,new.example,出口");

      phase = "failed";
      await library(page);
      await update.click();
      await expect(page.locator(".el-message--error")).toContainText("原有内容仍可使用");
      await expect(update).toBeEnabled();
      const unchanged = await api(context, "get", `/api/template-library/templates/${template.id}/export`);
      expect(unchanged.ruleSets).toEqual(updated.ruleSets);
      expect(unchanged.template.revision).toBe(updated.template.revision);
      expect(await (await context.request.get(`/${path}/mihomo`)).text()).toContain("DOMAIN,new.example,出口");

      phase = "third";
      await page.locator(".ws-library").getByRole("button", { name: "规则集", exact: true }).click();
      const set = page.locator(`[data-ruleset-id="${setIds[0]}"]`);
      await set.getByRole("button", { name: "编辑规则", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "编辑规则集", exact: true });
      await expect(dialog.getByRole("textbox", { name: "规则集更新地址", exact: true })).toHaveValue(origin + "/proxy.list");
      await dialog.getByRole("textbox", { name: "规则集更新地址", exact: true }).fill(origin + "/replacement.list");
      await dialog.getByRole("button", { name: "保存规则集", exact: true }).click();
      await expect(dialog).not.toBeVisible();
      await set.getByRole("button", { name: "更新规则", exact: true }).click();
      await expect.poll(async () => (await api(context, "get", `/api/template-library/rulesets/${setIds[0]}`)).rules[0].value).toBe("replacement.example");
      expect(await (await context.request.get(`/${path}/mihomo`)).text()).toContain("DOMAIN,replacement.example,出口");
      await expect(set.getByRole("button", { name: "更新规则", exact: true })).toBeEnabled();

      phase = "fourth";
      await page.locator(".ws-library").getByRole("button", { name: "模板", exact: true }).click();
      await card.getByRole("button", { name: "编辑模板", exact: true }).click();
      const editor = page.getByRole("dialog", { name: "编辑本地模板", exact: true });
      await editor.getByRole("button", { name: "分流规则", exact: true }).click();
      const updateRule = editor.locator(".template-rule-item").first().getByRole("button", { name: /^更新 / });
      await updateRule.click();
      await expect.poll(async () => (await api(context, "get", `/api/template-library/rulesets/${setIds[0]}`)).rules[0].value).toBe("fourth.example");
      await expect(updateRule).toBeEnabled();
      expect(await (await context.request.get(`/${path}/mihomo`)).text()).toContain("DOMAIN,fourth.example,出口");
    } finally {
      release?.(); release = null;
      await context.request.delete(`/api/subscriptions/${path}`).catch(() => {});
      if (template) await context.request.delete(`/api/template-library/templates/${template.id}`).catch(() => {});
      for (const id of setIds) await context.request.delete(`/api/template-library/rulesets/${id}`).catch(() => {});
    }
  });
}
