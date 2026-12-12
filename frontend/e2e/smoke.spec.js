import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import http from "node:http";
import { expect, test } from "@playwright/test";
const subscriptionPath = "smoke-test";
const nodeContent =
  "ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@example.com:8388#Smoke%20Node";
let providerServer,
  providerUrl,
  converterRequests = [];
async function fillInput(page, testId, value) {
  const root = page.getByTestId(testId);
  const nativeInput = await root.evaluate((element) =>
    ["INPUT", "TEXTAREA"].includes(element.tagName),
  );
  await (nativeInput ? root : root.locator("input, textarea")).fill(value);
}
async function login(page) {
  await page.goto("/");
  await fillInput(page, "login-username", "admin");
  await fillInput(page, "login-password", "admin");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("workspace")).toBeVisible();
}
async function addNode(page, content) {
  await page
    .getByRole("button", { name: "＋ 添加节点", exact: true })
    .first()
    .click();
  await page.getByRole("dialog").getByLabel("节点链接").fill(content);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "添加节点", exact: true })
    .click();
  await expect(page.locator(".el-overlay:visible")).toHaveCount(0);
}

test.beforeAll(async () => {
  providerServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    if (req.url.startsWith("/sub?")) {
      converterRequests.push(new URL(req.url, "http://example.com"));
      res.end(
        "proxies: []\nproxy-groups:\n  - name: Custom Preview\n    type: select\n    proxies: [DIRECT]\nrules: [MATCH,DIRECT]",
      );
    } else if (req.url.startsWith("/template.ini")) {
      res.end("[custom]\nenable_rule_generator=true\n");
    } else
      res.end(
        [
          nodeContent,
          "ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@airport.example.com:8388#Airport%20Node",
        ].join("\n"),
      );
  });
  await new Promise((resolve) =>
    providerServer.listen(0, "127.0.0.1", resolve),
  );
  providerUrl = `http://127.0.0.1:${providerServer.address().port}`;
});
test.afterAll(async () => {
  await new Promise((resolve) => providerServer.close(resolve));
});

test("one workspace handles subscription creation, nodes, imports, batch actions and every output format", async ({
  page,
  context,
  request,
}) => {
  await login(page);
  await expect(page.locator("body")).not.toContainText("旧版");
  await page
    .getByRole("button", { name: "新建订阅", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("订阅名称").fill("Smoke Test");
  await dialog.getByLabel("访问路径").fill(subscriptionPath);
  await dialog.getByRole("button", { name: "创建订阅", exact: true }).click();
  await expect(page.locator(".ws-page-heading h1")).toHaveText("Smoke Test");
  await addNode(page, nodeContent);
  await addNode(
    page,
    "ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@manual.example.com:8388#Manual%20Node",
  );
  await expect(page.locator(".ws-node")).toHaveCount(2);
  await page.getByRole("button", { name: "导入订阅", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("订阅地址")
    .fill(`${providerUrl}/subscription?token=e2e-only`);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "开始导入" })
    .click();
  await expect(page.locator(".el-overlay:visible")).toHaveCount(0);
  await expect(page.locator(".ws-node")).toHaveCount(3);
  await page.getByRole("button", { name: "按来源", exact: true }).click();
  await expect(page.locator(".ws-node-group")).toHaveCount(2);
  const nodes = (
    await (
      await context.request.get(`/api/subscriptions/${subscriptionPath}/nodes`)
    ).json()
  ).data;
  expect(nodes.filter((node) => node.source_name === "127.0.0.1")).toHaveLength(
    2,
  );
  expect(nodes.every((node) => !Object.hasOwn(node, "source_url"))).toBe(true);
  const smoke = nodes.find((node) => node.name === "Smoke Node");
  await page
    .locator(`[data-node-id="${smoke.id}"]`)
    .getByRole("button", { name: "节点操作" })
    .click();
  await page.getByRole("menuitem", { name: "编辑节点", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("节点名称", { exact: true })
    .fill("Renamed Smoke Node");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "保存节点", exact: true })
    .click();
  await expect(page.locator(".el-overlay:visible")).toHaveCount(0);
  await expect(page.locator(`[data-node-id="${smoke.id}"]`)).toContainText(
    "Renamed Smoke Node",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page
    .locator(`[data-node-id="${smoke.id}"]`)
    .getByRole("button", { name: "节点操作" })
    .click();
  await page
    .getByRole("menuitem", { name: "复制节点链接", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#Renamed%20Smoke%20Node");
  await page.getByRole("button", { name: "全选", exact: true }).click();
  await page
    .locator(".ws-selection")
    .getByRole("button", { name: "停用", exact: true })
    .click();
  await expect(page.locator(".ws-node.is-disabled")).toHaveCount(3);
  await page
    .locator(".ws-selection")
    .getByRole("button", { name: "启用", exact: true })
    .click();
  await expect(page.locator(".ws-node.is-disabled")).toHaveCount(0);
  await page
    .locator(".ws-selection")
    .getByRole("button", { name: "取消选择" })
    .click();
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  await openPreview(page, "universal");
  await expect(page.locator(".ws-config")).toContainText(
    "#Renamed%20Smoke%20Node",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /close/i })
    .click();
  for (const url of [
    `/${subscriptionPath}`,
    `/${subscriptionPath}/surge`,
    `/${subscriptionPath}/clash`,
    `/${subscriptionPath}/mihomo`,
  ]) {
    const response = await request.get(url);
    expect(response.ok(), url).toBe(true);
    expect(await response.text()).toContain("Smoke");
  }
  const encoded = await request.get(`/${subscriptionPath}/v2ray`);
  expect(Buffer.from(await encoded.text(), "base64").toString()).toContain(
    "Smoke",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("retired conversion choices migrate to current output while existing links and settings remain compatible", async ({
  page,
  context,
}) => {
  await context.request.post("/api/auth/login", {
    data: { username: "admin", password: "admin" },
  });
  const originalPath = "unified-settings-test",
    nextPath = "unified-settings-renamed";
  await context.request.post("/api/subscriptions", {
    data: { name: "设置测试", path: originalPath },
  });
  await context.request.post(
    `/api/subscriptions/${originalPath}/workspace/nodes`,
    { data: { content: nodeContent } },
  );
  const initial = (await (await context.request.get(`/api/subscriptions/${originalPath}/workspace`)).json()).data;
  const configured = await context.request.put(`/api/subscriptions/${originalPath}/workspace`, { data: {
    revision: initial.revision,
    settings: initial.settings,
    preferences: { name: "设置测试", subconvert_url: providerUrl, custom_template: `${providerUrl}/template.ini`, use_default_template: true },
  } });
  expect(configured.ok()).toBe(true);
  await page.addInitScript(path => {
    localStorage.setItem("sm-workspace-subscription", path);
    localStorage.setItem("sm-output-format", "clash");
    localStorage.setItem("sm-export-client", "manual");
  }, originalPath);
  await page.goto("/");
  const exportDialog = await openExport(page);
  await expect(exportDialog.locator(".ws-export-summary")).toHaveCount(0);
  await expect(exportDialog.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new RegExp(`/${originalPath}/auto$`));
  expect(await page.evaluate(() => localStorage.getItem("sm-output-format"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("sm-export-format"))).toBe("auto");
  expect(await page.evaluate(() => localStorage.getItem("sm-export-client"))).toBeNull();
  await selectFormat(page, exportDialog, "mihomo");
  await exportDialog.locator(".el-select").last().click();
  await expect(page.getByRole("option", { name: "旧转换 YAML", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(exportDialog.locator(".ws-output-conversion")).toHaveCount(0);
  await closeOutput(exportDialog);
  await openPreview(page);
  await expect(page.locator(".ws-config")).toContainText("Smoke Node");
  await expect(page.locator(".ws-config")).not.toContainText("Custom Preview");
  const legacy = await context.request.get(`/${originalPath}/clash`);
  expect(legacy.ok()).toBe(true);
  expect(await legacy.text()).toContain("Custom Preview");
  expect(converterRequests.at(-1).searchParams.get("config")).toBe(
    `${providerUrl}/template.ini`,
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /close/i })
    .click();
  await page.getByRole("button", { name: "订阅设置", exact: true }).click();
  await page.getByLabel("订阅名称", { exact: true }).fill("已修改名称");
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  await page.getByRole("textbox", { name: "访问路径", exact: true }).fill(nextPath);
  await page.getByRole("textbox", { name: "访问路径", exact: true }).press("Enter");
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  await expect(page.locator(".ws-subscription-address")).toContainText(nextPath);
  await expect(page.locator(".ws-page-heading h1")).toHaveText("已修改名称");
  const saved = (
    await (await context.request.get(`/api/subscriptions/${nextPath}`)).json()
  ).data;
  expect(saved.subconvert_url).toBe(providerUrl);
  expect(saved.custom_template).toBe(`${providerUrl}/template.ini`);
  const changedExport = await openExport(page);
  await expect(changedExport.getByRole("textbox", { name: "订阅链接", exact: true })).toHaveValue(new RegExp(`/${nextPath}/mihomo$`));
  await closeOutput(changedExport);
  await page.getByRole("button", { name: "节点", exact: true }).click();
  await page.getByRole("button", { name: "全选", exact: true }).click();
  await page
    .locator(".ws-selection")
    .getByRole("button", { name: "删除", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除节点", exact: true })
    .click();
  await expect(page.locator(".ws-node")).toHaveCount(0);
  await page.getByRole("button", { name: "订阅设置", exact: true }).click();
  await page.getByRole("button", { name: "删除订阅", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "删除订阅", exact: true })
    .click();
  await expect
    .poll(async () =>
      (await context.request.get(`/api/subscriptions/${nextPath}`)).status(),
    )
    .toBe(404);
  await expect(page.locator("body")).not.toContainText("旧版");
});

test("enables browser credential autocomplete only for trusted origins", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByTestId("login-username")).toHaveAttribute(
    "autocomplete",
    "username",
  );
  await expect(page.getByTestId("login-password")).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
});
