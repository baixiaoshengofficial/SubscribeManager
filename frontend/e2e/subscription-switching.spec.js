import { expect, test } from "@playwright/test";

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

async function seed(context, prefix) {
  await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
  const subscriptions = [];
  for (const suffix of ["a", "b", "c"]) {
    const path = `${prefix}-${suffix}`;
    const subscription = await call(context, "post", "/api/subscriptions", { path, name: "同名订阅" });
    for (const name of [`${suffix}-入口`, `${suffix}-出口`]) {
      await call(context, "post", `/api/subscriptions/${path}/workspace/nodes`, {
        content: `ss://YWVzLTEyOC1nY206ZGVtbw@${suffix}.example.com:443#${encodeURIComponent(name)}`,
      });
    }
    const state = await call(context, "get", `/api/subscriptions/${path}/workspace`);
    subscriptions.push({ ...subscription, path, state });
  }
  return subscriptions;
}

async function open(page, path) {
  await page.addInitScript(path => {
    if (!localStorage.getItem("sm-workspace-subscription")) localStorage.setItem("sm-workspace-subscription", path);
    localStorage.setItem("app.lang", "zh-CN");
  }, path);
  await page.goto("/");
  await expect(page.locator(".ws-node[data-node-id]")).toHaveCount(2);
}

const item = (page, sub) => page.locator(`.ws-sub-item[data-subscription-id="${sub.state.subscription.id}"]`);

async function expectSelected(page, sub) {
  await expect(page.locator(".ws-sub-item.active")).toHaveCount(1);
  await expect(page.locator('.ws-sub-item[aria-current="page"]')).toHaveCount(1);
  await expect(item(page, sub)).toHaveClass(/active/);
  await expect(page.locator(".ws-node-info strong")).toHaveText(sub.state.nodes.map(node => node.name));
}

async function selectMobile(page, sub) {
  const ids = await page.locator(".ws-sub-item").evaluateAll(items =>
    items.map(item => Number(item.dataset.subscriptionId)),
  );
  const index = ids.indexOf(sub.state.subscription.id);
  expect(index).toBeGreaterThanOrEqual(0);
  await page.locator("#mobile-subscription").press("ArrowDown");
  await expect(page.getByRole("option")).toHaveCount(ids.length);
  await page.getByRole("option").nth(index).click();
}

test("switching subscriptions preserves identity, pending edits and address changes", async ({ page, context }) => {
  const subs = await seed(context, "switch-identity");
  const subscriptionCount = (await call(context, "get", "/api/subscriptions")).length;
  const renamed = subs[2].path + "-renamed";
  try {
    await open(page, subs[0].path);
    for (const sub of [subs[1], subs[2], subs[0], subs[2], subs[1], subs[0]]) {
      await item(page, sub).click();
      await expectSelected(page, sub);
      await expect(page.locator(".ws-sub-item")).toHaveCount(subscriptionCount);
      for (const original of subs) await expect(item(page, original)).toHaveCount(1);
    }
    await page.getByRole("button", { name: "订阅设置", exact: true }).click();
    await page.getByRole("textbox", { name: "订阅名称", exact: true }).fill("自动保存后切换");
    await item(page, subs[2]).click();
    await expectSelected(page, subs[2]);
    expect((await call(context, "get", `/api/subscriptions/${subs[0].path}`)).name).toBe("自动保存后切换");
    await expect(item(page, subs[0])).toContainText("自动保存后切换");

    await page.getByRole("button", { name: "订阅设置", exact: true }).click();
    const address = page.getByRole("textbox", { name: "访问路径", exact: true });
    await address.fill(renamed);
    await address.press("Enter");
    await expect(page.locator(".ws-save-state")).toHaveText("已保存");
    await expect(page.locator(".ws-subscription-address")).toContainText(renamed);
    await expect(page.locator(".ws-sub-item.active")).toHaveCount(1);
    await expect(item(page, subs[2])).toHaveClass(/active/);
    await item(page, subs[1]).click();
    await expectSelected(page, subs[1]);
    await item(page, subs[2]).click();
    await expectSelected(page, subs[2]);
    await expect(page.locator(".ws-sub-item")).toHaveCount(subscriptionCount);
    expect(await page.evaluate(() => localStorage.getItem("sm-workspace-subscription"))).toBe(renamed);

    await page.setViewportSize({ width: 375, height: 900 });
    await selectMobile(page, subs[0]);
    await expect(page.locator(".ws-node-info strong")).toHaveText(subs[0].state.nodes.map(node => node.name));
    await selectMobile(page, subs[1]);
    await expect(page.locator(".ws-node-info strong")).toHaveText(subs[1].state.nodes.map(node => node.name));
  } finally {
    for (const path of [...subs.map(sub => sub.path), renamed]) await context.request.delete(`/api/subscriptions/${path}`).catch(() => {});
  }
});

test("late subscription responses cannot override the latest selection", async ({ page, context }) => {
  const subs = await seed(context, "switch-race");
  const subscriptionCount = (await call(context, "get", "/api/subscriptions")).length;
  const delayedUrl = `/api/subscriptions/${subs[1].path}/workspace`;
  let release;
  try {
    await open(page, subs[0].path);
    for (const target of [subs[2], subs[0], subs[0]]) {
      let started;
      const waiting = new Promise(resolve => { started = resolve; });
      const gate = new Promise(resolve => { release = resolve; });
      await page.route(`**${delayedUrl}`, async route => {
        started();
        await gate;
        await route.continue();
      });
      await item(page, subs[1]).click();
      await waiting;
      await item(page, target).click();
      await expectSelected(page, target);
      const finished = page.waitForResponse(response => response.url().endsWith(delayedUrl));
      release();
      await finished;
      await page.unroute(`**${delayedUrl}`);
      // Follow with a read of the UI after the deferred response is processed.
      await expect(page.locator(".ws-main .el-loading-mask")).toHaveCount(0);
      await expectSelected(page, target);
      await expect(page.locator(".ws-sub-item")).toHaveCount(subscriptionCount);
    }
  } finally {
    release?.();
    for (const sub of subs) await context.request.delete(`/api/subscriptions/${sub.path}`).catch(() => {});
  }
});

test("returning from the library preserves the saved selection during startup", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const subs = await seed(context, "library-startup");
  const saved = subs[2];
  const endpoint = `/api/subscriptions/${saved.path}/workspace`;
  let requestStarted;
  let release;
  const waiting = new Promise(resolve => { requestStarted = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await page.route(`**${endpoint}`, async route => {
      requestStarted();
      await gate;
      await route.continue();
    }, { times: 1 });
    await page.addInitScript(savedPath => {
      localStorage.setItem("sm-workspace-subscription", savedPath);
      localStorage.setItem("app.lang", "zh-CN");
    }, saved.path);
    await page.goto("/");
    await waiting;
    await page.getByRole("button", { name: "规则与模板", exact: true }).click();
    await expect(page.locator(".ws-library")).toBeVisible();
    await page.getByRole("button", { name: "返回订阅", exact: true }).click();
    await expectSelected(page, saved);
    const finished = page.waitForResponse(response => response.url().endsWith(endpoint));
    release();
    await finished;
    await expectSelected(page, saved);
  } finally {
    release();
    for (const sub of subs) await context.request.delete(`/api/subscriptions/${sub.path}`).catch(() => {});
  }
});

for (const width of [375, 1440]) {
  test(`chain candidates belong to the current subscription at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    const subs = await seed(context, `chain-scope-${width}`);
    const endpoint = `/api/subscriptions/${subs[0].path}/workspace`;
    try {
      const first = subs[0].state.nodes[0], foreign = subs[1].state.nodes[0];
      const initial = subs[0].state;
      await call(context, "put", endpoint, {
        revision: initial.revision,
        settings: { ...initial.settings, chains: [{
          id: "legacy-reference", autoName: true, name: "自动命名", enabled: true,
          stages: [first.id, foreign.id].map(id => ({ nodeIds: [id], strategy: "select" })),
        }] },
      });
      await open(page, subs[0].path);
      await page.getByRole("button", { name: /链式代理/ }).click();
      await expect(page.getByRole("textbox", { name: "代理链名称", exact: true })).toHaveValue(`${first.name} → ${foreign.name}`);
      await expect(page.locator(".ws-stage").nth(1).locator(".el-tag")).toContainText(foreign.name);
      await expect(page.getByText("个节点已删除，请重新选择。", { exact: false })).toHaveCount(0);
      for (const index of [0, 1]) {
        await page.getByRole("combobox", { name: `代理链 1 第 ${index + 1} 跳节点`, exact: true }).press("ArrowDown");
        const listbox = page.getByRole("listbox", { name: `代理链 1 第 ${index + 1} 跳节点`, exact: true });
        await expect(listbox.getByRole("option")).toHaveText(subs[0].state.nodes.map(node => node.name));
        const search = page.getByRole("combobox", { name: `代理链 1 第 ${index + 1} 跳节点`, exact: true });
        await search.fill(foreign.name);
        await expect(listbox.getByRole("option")).toHaveCount(0);
        await search.fill("");
        await expect(listbox.getByRole("option")).toHaveCount(2);
        await page.keyboard.press("Escape");
      }
      // Existing references keep their names and remain removable, but are not offered again.
      await page.locator(".ws-stage").nth(1).locator(".el-tag__close").click();
      await page.getByRole("combobox", { name: "代理链 1 第 2 跳节点", exact: true }).press("ArrowDown");
      const listbox = page.getByRole("listbox", { name: "代理链 1 第 2 跳节点", exact: true });
      await expect(listbox.getByRole("option")).toHaveCount(2);
      await listbox.getByRole("option", { name: subs[0].state.nodes[1].name, exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
      const saved = await call(context, "get", endpoint);
      expect(saved.settings.chains[0].stages.map(stage => stage.nodeIds)).toEqual(subs[0].state.nodes.map(node => [node.id]));
      expect((await call(context, "get", `/api/subscriptions/${subs[1].path}/workspace`)).settings.chains).toEqual([]);

      if (width === 375) {
        await selectMobile(page, subs[1]);
      } else await item(page, subs[1]).click();
      await expect(page.locator(".ws-node-info strong")).toHaveText(subs[1].state.nodes.map(node => node.name));
      await page.getByRole("button", { name: /链式代理/ }).click();
      await page.getByRole("button", { name: "新建代理链", exact: true }).first().click();
      await page.getByRole("combobox", { name: "代理链 1 第 1 跳节点", exact: true }).press("ArrowDown");
      await expect(page.getByRole("listbox", { name: "代理链 1 第 1 跳节点", exact: true }).getByRole("option")).toHaveText(subs[1].state.nodes.map(node => node.name));
      await page.keyboard.press("Escape");
      await expect(page.locator(".ws-save-state")).toHaveText("已保存");
    } finally {
      for (const sub of subs) await context.request.delete(`/api/subscriptions/${sub.path}`).catch(() => {});
    }
  });
}
