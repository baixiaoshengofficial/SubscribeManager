import { expect, test } from "@playwright/test";
import { openExport, closeOutput, selectFormat } from "./output-helpers.js";
async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

test("exports filter unsupported protocols, validate before copying and keep chain choices valid", async ({page, context}) => {
  const path = "export-validation", endpoint = "/api/subscriptions/" + path;
  let release;
  try {
    await call(context, "post", "/api/auth/login", {username:"admin",password:"admin"});
    await call(context, "post", "/api/subscriptions", {path,name:"导出校验"});
    await call(context, "post", endpoint + "/workspace/nodes", {content:"vless://00000000-0000-4000-8000-000000000001@vless.example.com:443?security=tls#VLESS"});
    await call(context, "post", endpoint + "/workspace/nodes", {content:"hy2://example@hy2.example.com:443#HY2"});
    await page.addInitScript(path => {
      localStorage.setItem("sm-workspace-subscription",path);
      localStorage.setItem("app.lang","zh-CN");
      localStorage.setItem("sm-export-format","surge");
    }, path);
    await page.goto("/");
    const dialog = await openExport(page);
    const copy = dialog.getByRole("button",{name:"复制链接",exact:true});
    const address = dialog.getByRole("textbox",{name:"订阅链接",exact:true});
    await expect(copy).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    const surge = await context.request.get("/" + path + "/surge");
    expect(surge.ok()).toBe(true);
    expect(await surge.text()).toContain("HY2 = hysteria2");
    expect(await surge.text()).not.toContain("VLESS");
    const retained = await call(context,"get",endpoint + "/workspace");
    expect(retained.nodes.map(node=>node.name)).toEqual(["VLESS","HY2"]);
    await dialog.locator(".el-select").click();
    await expect(page.getByRole("option").filter({hasText:"Surge 节点列表"})).toBeEnabled();
    await expect(page.getByRole("option").filter({hasText:"SS 节点链接"})).toHaveAttribute("aria-disabled","true");
    await page.keyboard.press("Escape");
    let started;
    const requested = new Promise(resolve => {started=resolve;});
    const allowed = new Promise(resolve => {release=resolve;});
    await page.route("**" + endpoint + "/workspace/output/universal", async route => {
      started(); await allowed; await route.continue();
    }, {times:1});
    await selectFormat(page,dialog,"universal");
    await requested;
    await expect(copy).toBeDisabled();
    await expect(address).toHaveValue("");
    release();
    await expect(copy).toBeEnabled();
    await expect(address).toHaveValue(new URL("/" + path,page.url()).href);
    await page.route("**" + endpoint + "/workspace/output/v2ray", route => route.fulfill({status:503,json:{message:"暂时无法生成"}}), {times:1});
    await selectFormat(page,dialog,"v2ray");
    await expect(dialog.getByRole("alert")).toContainText("暂时无法生成");
    await expect(copy).toBeDisabled();
    await dialog.getByRole("button",{name:"重试",exact:true}).click();
    await expect(copy).toBeEnabled();
    await closeOutput(dialog);

    await call(context,"post",endpoint + "/workspace/nodes",{content:"ss://YWVzLTEyOC1nY206ZXhhbXBsZQ@ss.example.com:443#SS"});
    await page.reload();
    await page.getByRole("navigation",{name:"订阅页面",exact:true}).getByRole("button",{name:/链式代理/}).click();
    await page.getByRole("button",{name:"新建代理链",exact:true}).first().click();
    const state = await call(context,"get",endpoint + "/workspace");
    const ids = Object.fromEntries(state.nodes.map(node=>[node.name,node.id]));
    for (const [index,name] of ["SS","VLESS"].entries()) {
      await page.locator(".ws-stage").nth(index).locator(".el-select").first().click();
      const list = page.getByRole("listbox",{name:`代理链 1 第 ${index+1} 跳节点`,exact:true});
      await expect(list.locator(`[data-node-id="${ids.HY2}"]`)).toHaveAttribute("aria-disabled","true");
      await list.locator(`[data-node-id="${ids[name]}"]`).click();
      await page.keyboard.press("Escape");
    }
    await expect(page.locator(".ws-save-state")).toHaveText("已保存");
    await expect.poll(async () => (await call(context,"get",endpoint + "/workspace")).output.current).toBe(true);
    const output = await context.request.get("/" + path + "/mihomo");
    expect(await output.text()).toContain("dialer-proxy");
  } finally {
    release?.();
    await context.request.delete(endpoint);
  }
});
