import { expect, test } from "@playwright/test";

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

test("nodes and groups can be reordered by keyboard menus and persist across reloads", async ({ page, context }) => {
  const path = "keyboard-layout", endpoint = `/api/subscriptions/${path}/workspace`;
  await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
  await call(context, "post", "/api/subscriptions", { name: "键盘排序", path });
  try {
    await call(context, "post", `/api/subscriptions/${path}/groups`, { name: "备用" });
    for (const name of ["A", "B", "C"])
      await call(context, "post", endpoint + "/nodes", { content: `ss://YWVzLTEyOC1nY206ZGVtbw@${name.toLowerCase()}.example.com:443#${name}` });
    await page.addInitScript(path => {
      localStorage.setItem("sm-workspace-subscription", path);
      localStorage.setItem("app.lang", "zh-CN");
    }, path);
    await page.goto("/");
    await expect(page.locator(".ws-node-info strong")).toHaveText(["A", "B", "C"]);
    const nodeMenu = page.getByRole("button", { name: "节点操作", exact: true }).first();
    await nodeMenu.focus();
    await nodeMenu.press("Enter");
    await page.getByRole("menuitem", { name: "下移节点", exact: true }).click();
    await expect(page.locator(".ws-node-info strong")).toHaveText(["B", "A", "C"]);
    const groupMenu = page.getByRole("button", { name: "分组操作", exact: true }).first();
    await groupMenu.focus();
    await groupMenu.press("Enter");
    await page.getByRole("menuitem", { name: "下移分组", exact: true }).click();
    await expect(page.locator(".ws-group-header > strong")).toHaveText(["备用", "默认分组"]);
    await page.reload();
    await expect(page.locator(".ws-node-info strong")).toHaveText(["B", "A", "C"]);
    await expect(page.locator(".ws-group-header > strong")).toHaveText(["备用", "默认分组"]);
    await page.getByRole("button", { name: "按来源", exact: true }).click();
    await page.getByRole("button", { name: "节点操作", exact: true }).nth(1).click();
    await page.getByRole("menuitem", { name: "上移节点", exact: true }).click();
    await expect(page.locator(".ws-node-info strong")).toHaveText(["A", "B", "C"]);
    const saved = await call(context, "get", endpoint);
    expect(saved.nodes.map(node => node.name)).toEqual(["A", "B", "C"]);
    expect(saved.groups.map(group => group.name)).toEqual(["备用", "默认分组"]);
  } finally {
    await context.request.delete(`/api/subscriptions/${path}`);
  }
});

test("primary actions and node text retain readable contrast in both themes with reduced motion", async ({ page, context }) => {
  const path = "design-contrast";
  await call(context, "post", "/api/auth/login", { username: "admin", password: "admin" });
  await call(context, "post", "/api/subscriptions", { name: "主题对比度", path });
  try {
    await call(context, "post", `/api/subscriptions/${path}/workspace/nodes`, { content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example" });
    await page.addInitScript(path => {
      localStorage.setItem("sm-workspace-subscription", path);
      localStorage.setItem("app.lang", "zh-CN");
      localStorage.setItem("app.theme", "light");
    }, path);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator(".ws-node")).toHaveCount(1);
    for (const theme of ["light", "dark"]) {
      await expect(page.locator("body")).toHaveAttribute("data-theme", theme);
      const contrast = await page.evaluate(() => {
        const ctx = document.createElement("canvas").getContext("2d");
        function luminance(color) {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => {
            value /= 255;
            return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
          }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        }
        return [[".ws-node-info strong", ".ws-node"], [".ws-node-info > span", ".ws-node"], [".ws-node-primary-actions .el-button--primary", ".ws-node-primary-actions .el-button--primary"]].map(([text, surface]) => {
          const foreground = luminance(getComputedStyle(document.querySelector(text)).color);
          const background = luminance(getComputedStyle(document.querySelector(surface)).backgroundColor);
          return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
        });
      });
      for (const value of contrast) expect(value).toBeGreaterThanOrEqual(4.5);
      if (theme === "light") await page.getByRole("button", { name: "切换暗色", exact: true }).click();
    }
  } finally {
    await context.request.delete(`/api/subscriptions/${path}`);
  }
});
