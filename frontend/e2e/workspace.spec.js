import http from "node:http";
import { expect, test } from "@playwright/test";
const subPath = "workspace-browser-test";
const endpoint = `/api/subscriptions/${subPath}`;
const link = (name) =>
  `ss://YWVzLTEyOC1nY206ZGVtby1vbmx5@node.example.com:443#${encodeURIComponent(name)}`;
let provider, providerUrl;
async function api(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
async function state(context) {
  return api(context, "get", `${endpoint}/workspace`);
}
async function start(page, context, names = ["香港一", "香港二", "美国一"]) {
  await api(context, "post", "/api/auth/login", {
    username: "admin",
    password: "admin",
  });
  const subs = await api(context, "get", "/api/subscriptions");
  if (subs.some((s) => s.path === subPath))
    await api(context, "delete", endpoint);
  await api(context, "post", "/api/subscriptions", {
    name: "浏览器体验测试",
    path: subPath,
  });
  for (const name of names)
    await api(context, "post", `${endpoint}/workspace/nodes`, {
      content: link(name),
    });
  await api(context, "post", `${endpoint}/groups`, { name: "落地节点" });
  await page.addInitScript((path) => {
    localStorage.setItem("sm-workspace-subscription", path);
    localStorage.setItem("app.lang", "zh-CN");
  }, subPath);
  await page.goto("/");
  await expect(page.locator(".ws-node")).toHaveCount(names.length);
  await expect(page.locator(".el-loading-mask:visible")).toHaveCount(0);
}
async function drag(page, source, target, after = false) {
  await expect(source).toBeEnabled();
  await source.scrollIntoViewIfNeeded();
  let box = await source.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 12,
    box.y + box.height / 2 + 8,
    { steps: 6 },
  );
  await expect(page.locator(".ws-drag-preview")).toHaveCount(1);
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  box = await target.boundingBox();
  await page.mouse.move(
    box.x + box.width / 2,
    box.y + (after ? box.height - 4 : 6),
    { steps: 20 },
  );
  await page.waitForTimeout(250);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/layout") && r.request().method() === "PUT",
  );
  await page.mouse.up();
  expect((await response).ok()).toBe(true);
  await expect(page.locator(".node-grip").first()).toBeEnabled();
}

test.beforeAll(async () => {
  provider = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end([link("来源节点一"), link("来源节点二")].join("\n"));
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  providerUrl = `http://127.0.0.1:${provider.address().port}/subscription`;
});
test.afterAll(async () => {
  await new Promise((resolve) => provider.close(resolve));
});

test("the node speed dialog runs every mode and keeps results after reload", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await start(page, context, ["慢节点", "快节点", "另一节点"]);
  const [slow, fast, untouched] = (await state(context)).nodes;
  const row = id => page.locator(`[data-node-id="${id}"]`);
  const measure = page.getByRole("button", { name: "节点测速", exact: true });
  const speed = page.getByRole("dialog", { name: "节点测速", exact: true });
  const startTest = speed.getByRole("button", { name: "开始测速" });
  const closeSpeed = speed.getByRole("button", { name: "关闭", exact: true });
  await measure.click();
  await expect(startTest).toBeDisabled();
  await speed.getByRole("button", { name: "管理测速端" }).click();
  await expect(page.getByRole("heading", { name: "Agent 管理" })).toBeVisible();
  await expect(page.getByText("Agent 仅用于从设备发起节点测速。")).toBeVisible();
  await expect(page.getByText(/^当前安装包 v\d+\.\d+\.\d+$/)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#/agents");
  await page.getByRole("button", { name: "添加 Agent" }).click();
  const add = page.getByRole("dialog", { name: "添加 Agent" });
  await add.getByRole("textbox", { name: "Agent 名称" }).fill("家里");
  await add.getByRole("button", { name: "创建并安装" }).click();
  const dialog = page.getByRole("dialog", { name: "安装 Agent" });
  await dialog.getByRole("combobox", { name: "设备系统" }).press("Enter");
  await page.getByRole("option", { name: "Windows", exact: true }).click();
  const installCommand = dialog.getByRole("textbox", { name: "Agent 安装命令" });
  await expect(installCommand).toHaveValue(/Invoke-WebRequest.*install\.ps1/);
  await dialog.getByRole("combobox", { name: "设备系统" }).press("Enter");
  await page.getByRole("option", { name: "OpenWrt", exact: true }).click();
  await expect(installCommand).toHaveValue(/wget -qO .*install\.sh.*--server /);
  await expect(dialog.getByRole("textbox", { name: "内网测速地址" })).toHaveCount(0);
  await expect(installCommand).not.toHaveValue(/--allow-private/);
  const ticket = (await installCommand.inputValue()).match(/--token '([^']+)'\)$/)[1];
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const endpoint = new URL("/api/latency-device/socket", page.url());
  endpoint.protocol = "ws:";
  const socket = new WebSocket(endpoint, {
    protocols: ["sm-home-test-v1", "key." + ticket],
    headers: { "X-Subscribe-Manager-Agent-Tests": "tcp,icmp,download,download-multi,chunked-download" },
  });
  const nextJob = () => new Promise((resolve, reject) => {
    socket.addEventListener("message", event => resolve(JSON.parse(event.data)), { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  try {
    await expect(dialog.getByText("已上线", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(dialog).toBeHidden();
    const agents = page.getByRole("list", { name: "Agent 列表" });
    await agents.getByRole("button", { name: "编辑", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "编辑 Agent" });
    await edit.getByRole("textbox", { name: "Agent 名称" }).fill("客厅路由器");
    await edit.getByRole("button", { name: "保存", exact: true }).click();
    await expect(agents).toContainText("客厅路由器");
    await expect(agents).toContainText("版本未上报");
    await page.getByRole("textbox", { name: "搜索 Agent" }).fill("不存在的 Agent");
    await expect(page.getByText("没有找到匹配的 Agent。")).toBeVisible();
    await page.getByRole("textbox", { name: "搜索 Agent" }).clear();
    await page.getByRole("button", { name: "返回订阅", exact: true }).click();
    await row(slow.id).locator(".el-checkbox").click();
    await row(fast.id).locator(".el-checkbox").click();
    await measure.click();
    const incoming = nextJob();
    await startTest.click();
    const job = await incoming;
    expect(job.type).toBe("run");
    expect(job.targets.map(target => target.nodeId)).toEqual([slow.id, fast.id]);
    expect(job.targets.every(target => target.proxy.server === "node.example.com")).toBe(true);
    socket.send(JSON.stringify({
      type: "result", id: job.id, results: [
        {nodeId: slow.id, status: "ok", ms: 175}, {nodeId: fast.id, status: "ok", ms: 18},
      ],
    }));
    await expect(row(slow.id).locator(".ws-node-latency")).toHaveAttribute("data-tone", "yellow");
    await expect(row(fast.id)).toContainText("18 ms");
    await expect(row(untouched.id).locator(".ws-node-latency")).toHaveCount(0);
    await expect(speed.getByRole("list", { name: "测速结果" })).toContainText("18 ms");
    await speed.getByText("全部节点（3）", { exact: true }).click();
    await expect(speed.getByRole("listitem")).toHaveCount(3);
    await speed.getByText("TCP 延迟", { exact: true }).click();
    const allIncoming = nextJob();
    await startTest.click();
    const allJob = await allIncoming;
    expect(allJob.method).toBe("tcp");
    expect(allJob.targets.map(target => target.nodeId)).toEqual([slow.id, fast.id, untouched.id]);
    socket.send(JSON.stringify({
      type: "result", id: allJob.id,
      results: allJob.targets.map(target => ({nodeId: target.nodeId, status: "ok", ms: 23})),
    }));
    await expect(startTest).toBeEnabled();
    await closeSpeed.click();
    await page.getByRole("button", { name: "按来源", exact: true }).click();
    await page.getByRole("button", { name: "节点排序", exact: true }).click();
    await page.getByRole("menuitem", { name: "代理延迟从低到高", exact: true }).click();
    await expect(page.locator(".ws-node-info strong")).toHaveText(["快节点", "慢节点", "另一节点"]);
    await row(fast.id).getByRole("button", { name: "节点操作" }).click();
    await page.getByRole("menuitem", { name: "测速", exact: true }).click();
    await expect(speed.getByRole("listitem")).toHaveCount(1);
    for (const [label, method, data, text] of [
      ["TCP 延迟", "tcp", { ms: 7 }, "TCP 7 ms"],
      ["ICMP Ping", "icmp", { ms: 9 }, "Ping 9 ms"],
      ["单线程", "download", { bytesPerSecond: 2_500_000 }, "单线程 2.50 MB/s"],
      ["多线程（8 路）", "download-multi", { bytesPerSecond: 5_000_000 }, "多线程 5.00 MB/s"],
    ]) {
      await expect(startTest).toBeEnabled();
      if (method === "download") await speed.getByText("下载速度", { exact: true }).click();
      await speed.getByText(label, { exact: true }).click();
      if (method === "download-multi") {
        await speed.getByRole("combobox", { name: "每个节点的流量上限" }).press("Enter");
        await page.getByRole("option", { name: "1 GB", exact: true }).click();
      }
      const request = nextJob();
      await startTest.click();
      const next = await request;
      expect(next.method).toBe(method);
      if (method === "download-multi") expect(next.downloadBytes).toBe(1_000_000_000);
      expect(next.targets.map(target => target.nodeId)).toEqual([fast.id]);
      socket.send(JSON.stringify({
        type: "result", id: next.id, results: [{ nodeId: fast.id, status: "ok", ...data }],
      }));
      await expect(row(fast.id)).toContainText(text);
    }
    expect(await speed.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await closeSpeed.click();
    await page.reload();
    await expect(row(fast.id)).toContainText("18 ms");
    await expect(row(fast.id)).toContainText("单线程 2.50 MB/s");
    await expect(row(fast.id)).toContainText("多线程 5.00 MB/s");
    await page.getByRole("button", { name: "节点排序", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "ICMP Ping从低到高" })).toBeEnabled();
    const sorted = page.waitForRequest(request => request.url().endsWith("/workspace/node-order"));
    await page.getByRole("menuitem", { name: "TCP 延迟从低到高" }).click();
    expect((await sorted).postDataJSON()).toMatchObject({ by: "tcp", testerId: expect.any(String) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  } finally { socket.close(); }
});

for (const width of [320, 1440]) {
  test(`node sorting saves the order across reloads at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await start(page, context, ["Z10", "Alpha", "Z2"]);
    const sort = page.getByRole("button", { name: "节点排序", exact: true });
    await sort.press("Enter");
    const chain = page.getByRole("menuitem", { name: "按代理链顺序" });
    await expect(chain).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");

    const initial = await state(context);
    const [z10, alpha, z2] = initial.nodes;
    await api(context, "put", `${endpoint}/workspace`, {
      revision: initial.revision,
      settings: { ...initial.settings, chains: [{
        id: "sort-chain", name: "测试链", enabled: true,
        stages: [z10, z2].map(node => ({ strategy: "select", nodeIds: [node.id] })),
      }] },
    });
    await page.reload();
    const views = page.getByRole("group", { name: "节点查看方式" });
    await expect(views.getByRole("button")).toHaveText(["按分组", "按来源"]);
    await views.getByRole("button", { name: "按来源", exact: true }).click();
    const names = page.locator("[data-node-id] .ws-node-info strong");
    async function apply(method, order) {
      await sort.press("Enter");
      await page.getByRole("menuitem", { name: method, exact: true }).click();
      await expect(names).toHaveText(order);
      await expect(sort).toBeEnabled();
    }
    await apply("名称 A–Z", ["Alpha", "Z2", "Z10"]);
    await apply("最近添加", ["Z2", "Alpha", "Z10"]);
    await apply("按代理链顺序", ["Z10", "Z2", "Alpha"]);
    const search = page.getByRole("textbox", { name: "搜索节点" });
    await search.fill("Alpha");
    await expect(sort).toBeDisabled();
    await search.clear();
    await expect(names).toHaveText(["Z10", "Z2", "Alpha"]);
    await expect(page.locator(".node-grip").first()).toBeEnabled();
    await page.reload();
    await expect(names).toHaveText(["Z10", "Z2", "Alpha"]);
    expect((await state(context)).nodes.map(node => node.id)).toEqual([z10.id, z2.id, alpha.id]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("default group selection, node and group drag, source ordering, filtering and reload persistence", async ({
  page,
  context,
}) => {
  await start(page, context);
  let current = await state(context);
  const initialDefault = current.groups[0].id;
  const landing = current.groups[1].id;
  await page
    .getByRole("button", { name: "＋ 添加节点", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("dialog").locator(".el-select").first(),
  ).toContainText("默认分组");
  await page.getByRole("dialog").getByLabel("节点链接").fill(link("日本一"));
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "添加节点", exact: true })
    .click();
  await expect(page.locator(".ws-node")).toHaveCount(4);
  await expect(page.locator(".el-overlay:visible")).toHaveCount(0);
  current = await state(context);
  expect(current.nodes[3].group_id).toBe(initialDefault);
  const movedId = current.nodes[0].id;
  await drag(
    page,
    page.locator(`[data-node-id="${movedId}"] .node-grip`),
    page.locator(`[data-container-id="${landing}"]`),
  );
  expect(
    (await state(context)).nodes.find((n) => n.id === movedId).group_id,
  ).toBe(landing);
  await drag(
    page,
    page.locator(`[data-group-id="${landing}"] .group-grip`),
    page.locator(`[data-group-id="${initialDefault}"]`),
  );
  current = await state(context);
  expect(current.groups[0].id).toBe(landing);
  expect(current.groups.find((g) => g.is_default).id).toBe(initialDefault);
  await page.getByLabel("搜索节点").fill("香港");
  await expect(page.locator(".node-grip").first()).toBeDisabled();
  await page.getByLabel("搜索节点").fill("");
  await api(context, "put", `${endpoint}/groups/${landing}`, {
    is_default: true,
  });
  await page.reload();
  await page
    .getByRole("button", { name: "＋ 添加节点", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("dialog").locator(".el-select").first(),
  ).toContainText("落地节点");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "取消", exact: true })
    .click();
  await api(context, "post", `${endpoint}/workspace/import`, {
    importUrls: [providerUrl],
    group_id: landing,
  });
  const expectedIds = (await state(context)).nodes.map(node => node.id).sort((a, b) => a - b);
  const rows = page.locator(".ws-node[data-node-id]");
  const displayedIds = () => rows.evaluateAll(elements =>
    elements.map(element => Number(element.dataset.nodeId)).sort((a, b) => a - b),
  );
  await page.reload();
  await expect(page.getByRole("button", { name: "按分组", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(displayedIds).toEqual(expectedIds);
  await page.getByRole("button", { name: "按来源", exact: true }).click();
  await expect.poll(displayedIds).toEqual(expectedIds);
  await expect(page.locator('[data-group-id="manual"] .ws-node')).toHaveCount(4);
  const source = page.locator(".ws-node-group").filter({
    has: page.locator(".ws-group-header strong", { hasText: "127.0.0.1" }),
  });
  await expect(source.locator(".ws-node")).toHaveCount(2);
  const firstId = Number(
    await source.locator(".ws-node").first().getAttribute("data-node-id"),
  );
  await drag(
    page,
    source.locator(".node-grip").first(),
    source.locator(".ws-node").last(),
    true,
  );
  current = await state(context);
  expect(
    current.nodes.filter((n) => n.source_name === "127.0.0.1").at(-1).id,
  ).toBe(firstId);
  expect(
    current.nodes
      .filter((n) => n.source_name === "127.0.0.1")
      .every((n) => n.group_id === landing),
  ).toBe(true);
  await page.reload();
  expect((await state(context)).groups.find((g) => g.is_default).id).toBe(
    landing,
  );
});

test("chain editing saves directly to the subscription without an apply step", async ({
  page,
  context,
}) => {
  await start(page, context);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.getByRole("button", { name: "链式代理", exact: false }).click();
  await page
    .getByRole("button", { name: "新建代理链", exact: true })
    .first()
    .click();
  await page.getByLabel("代理链名称").fill("香港到美国");
  await page.locator(".ws-stage").nth(0).locator(".el-select").first().click();
  await page
    .getByRole("listbox", { name: "代理链 1 第 1 跳节点", exact: true })
    .getByRole("option", { name: "香港一", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await page.locator(".ws-stage").nth(1).locator(".el-select").first().click();
  await page
    .getByRole("listbox", { name: "代理链 1 第 2 跳节点", exact: true })
    .getByRole("option", { name: "美国一", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  let current = await state(context);
  expect(current.settings.chains[0].stages[0].nodeIds).toHaveLength(1);
  expect(current.settings.chains[0].stages[1].nodeIds).toHaveLength(1);
  await expect(page.locator(".ws-output-status")).toContainText("订阅内容已更新");
  const first = await context.request.get(`/${subPath}/mihomo`);
  expect(first.ok()).toBe(true);
  const original = await first.text();
  expect(original).toContain("dialer-proxy");
  expect(original).not.toContain("dns-hijack");
  await page.getByLabel("代理链名称").fill("直接修改");
  await expect(page.locator(".ws-save-state")).toHaveText("已保存");
  const stillApplied = await context.request.get(`/${subPath}/mihomo`);
  expect(await stillApplied.text()).not.toBe(original);
  expect(await stillApplied.text()).toContain("直接修改");
  await page.reload();
  await page.getByRole("button", { name: "链式代理", exact: false }).click();
  await expect(page.getByLabel("代理链名称")).toHaveValue("直接修改");
  expect(errors).toEqual([]);
});

test("logging out immediately after editing saves the latest settings before ending the session", async ({
  page,
  context,
}) => {
  await start(page, context);
  const current = await state(context);
  await api(context, "put", `${endpoint}/workspace`, {
    revision: current.revision,
    settings: {
      ...current.settings,
      chains: [
        {
          id: "logout-route",
          name: "原名称",
          enabled: true,
          stages: [
            { nodeIds: [current.nodes[0].id], strategy: "select" },
            { nodeIds: [current.nodes[1].id], strategy: "select" },
          ],
        },
      ],
    },
  });
  await page.reload();
  await page.getByRole("button", { name: "链式代理", exact: false }).click();
  await page.getByLabel("代理链名称").fill("退出前的修改");
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page.getByTestId("login-submit")).toBeVisible();
  await api(context, "post", "/api/auth/login", {
    username: "admin",
    password: "admin",
  });
  expect((await state(context)).settings.chains[0].name).toBe("退出前的修改");
});

test("mobile touch dragging moves nodes between groups without horizontal overflow", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await start(page, context);
  let current = await state(context);
  const id = current.nodes[0].id,
    targetId = current.groups[1].id;
  const session = await context.newCDPSession(page);
  const source = page.locator(`[data-node-id="${id}"] .node-grip`);
  await expect(source).toBeEnabled();
  await source.scrollIntoViewIfNeeded();
  let box = await source.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: x + 12, y: y + 12 }],
  });
  await expect(page.locator(".ws-drag-preview")).toHaveCount(1);
  const target = page.locator(`[data-container-id="${targetId}"]`);
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  box = await target.boundingBox();
  for (let step = 1; step <= 15; step++) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: x + ((box.x + box.width / 2 - x) * step) / 15,
          y: y + ((box.y + box.height / 2 - y) * step) / 15,
        },
      ],
    });
    await page.waitForTimeout(20);
  }
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/layout") && r.request().method() === "PUT",
  );
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  expect((await response).ok()).toBe(true);
  current = await state(context);
  expect(current.nodes.find((n) => n.id === id).group_id).toBe(targetId);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await context.close();
});
