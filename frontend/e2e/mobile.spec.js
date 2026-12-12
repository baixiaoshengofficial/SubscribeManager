import { openExport, openPreview, closeOutput, selectFormat, outputFormats } from "./output-helpers.js";
import { expect, test } from "@playwright/test";

test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
async function withinViewport(locator, width) {
  for (const element of await locator.all()) {
    if (!(await element.isVisible())) continue;
    const box = await element.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  }
}

for (const width of [320, 375, 430, 768]) {
  test(`mobile workspace keeps controls, tabs, nodes and dialogs usable at ${width}px`, async ({
    page,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await call(context, "post", "/api/auth/login", {
      username: "admin",
      password: "admin",
    });
    const path = `mobile-layout-${width}`;
    const endpoint = `/api/subscriptions/${path}/workspace`;
    await call(context, "post", "/api/subscriptions", {
      name: "手机布局测试与长订阅名称",
      path,
    });
    try {
      for (const name of [
        "香港节点",
        "带有很长中文名称和特殊用途说明的日本落地节点",
      ])
        await call(context, "post", endpoint + "/nodes", {
          content: `ss://YWVzLTEyOC1nY206ZGVtbw@a-long-node-hostname.example.com:443#${encodeURIComponent(name)}`,
        });
      let state = await call(context, "get", endpoint);
      await call(context, "put", endpoint, {
        revision: state.revision,
        settings: {
          ...state.settings,
          chains: [
            {
              id: "mobile-chain",
              name: "手机测试链路",
              enabled: true,
              stages: [
                { nodeIds: [state.nodes[0].id], strategy: "select" },
                { nodeIds: [state.nodes[1].id], strategy: "select" },
              ],
            },
          ],
        },
      });
      await page.addInitScript((path) => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        localStorage.setItem("app.theme", "light");
      }, path);
      await page.goto("/");
      await expect(page.locator(".ws-node")).toHaveCount(3);
      await expect(
        page.getByRole("combobox", { name: "当前订阅", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".ws-sidebar-top")).not.toBeVisible();
      const controls = await page
        .locator(".header-utilities .util-btn")
        .evaluateAll((elements) =>
          elements.map((element) => {
            const box = element.getBoundingClientRect();
            return {
              name: element.getAttribute("aria-label") || element.title,
              width: box.width,
              height: box.height,
              iconsInside: [...element.querySelectorAll("svg")].every(
                (icon) => {
                  const glyph = icon.getBoundingClientRect();
                  return (
                    glyph.width > 0 &&
                    glyph.x >= box.x &&
                    glyph.right <= box.right &&
                    glyph.y >= box.y &&
                    glyph.bottom <= box.bottom
                  );
                },
              ),
            };
          }),
        );
      for (const control of controls) {
        expect(control.width).toBeGreaterThanOrEqual(44);
        expect(control.height).toBeGreaterThanOrEqual(44);
        expect(control.iconsInside, JSON.stringify(control)).toBe(true);
      }
      const tabs = page.getByRole("navigation", {
        name: "订阅页面",
        exact: true,
      });
      await expect(tabs.getByRole("button")).toHaveCount(4);
      expect(
        await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await withinViewport(tabs.getByRole("button"), width);
      await withinViewport(
        page.locator(".ws-node-tools > *, .ws-node, .ws-segments button"),
        width,
      );
      if (width === 375)
        await page.screenshot({ path: testInfo.outputPath("nodes-light.png"), fullPage: true, animations: "disabled" });
      for (const button of await page
        .locator(
          ".ws-node-primary-actions .el-button, .ws-node-tools .el-button",
        )
        .all())
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
      const switches = await page
        .locator(".ws-node .el-switch__core")
        .evaluateAll((elements) =>
          elements.map((el) => ({
            width: el.getBoundingClientRect().width,
            height: el.getBoundingClientRect().height,
          })),
        );
      for (const control of switches) {
        expect(control.width).toBeGreaterThanOrEqual(36);
        expect(control.height).toBeGreaterThanOrEqual(20);
      }
      await page
        .locator(".ws-node-tools")
        .getByRole("button", { name: "全选", exact: true })
        .click();
      await withinViewport(page.locator(".ws-selection > *"), width);
      await page
        .locator(".ws-selection")
        .getByRole("button", { name: "取消选择", exact: true })
        .click();
      await tabs.getByRole("button", { name: /链式代理/ }).click();
      await expect(page.locator(".ws-stage")).toHaveCount(2);
      await withinViewport(
        page.locator(
          ".ws-chain, .ws-stage, .ws-chain .el-input, .ws-stage .el-select",
        ),
        width,
      );
      await tabs.getByRole("button", { name: "分流设置", exact: true }).click();
      await page.getByRole("button", { name: "添加网站", exact: true }).click();
      const dialog = page.getByRole("dialog", {
        name: "添加网站设置",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await withinViewport(
        dialog.locator(
          ".el-dialog, .el-input, .el-select, .el-dialog__footer .el-button",
        ),
        width,
      );
      await expect(
        dialog.getByRole("button", { name: "保存网站设置", exact: true }),
      ).toBeInViewport();
      if (width === 375)
        await page.screenshot({ path: testInfo.outputPath("dialog.png"), animations: "disabled" });
      const input = dialog.getByLabel("网站域名或网址");
      expect(
        Number.parseFloat(
          await input.evaluate((el) => getComputedStyle(el).fontSize),
        ),
      ).toBeGreaterThanOrEqual(16);
      await page.setViewportSize({ width, height: 520 });
      await expect(
        dialog.getByRole("button", { name: "保存网站设置", exact: true }),
      ).toBeInViewport();
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await page.setViewportSize({ width, height: 900 });
      const exportDialog = await openExport(page);
      await withinViewport(exportDialog.locator(".el-dialog, .el-select, .el-textarea, .el-dialog__footer .el-button"), width);
      await expect(exportDialog.getByRole("button", { name: "复制链接", exact: true })).toBeInViewport();
      await closeOutput(exportDialog);
      await tabs.getByRole("button", { name: "订阅设置", exact: true }).click();
      await withinViewport(
        page.locator(".ws-main .el-form, .ws-main .el-input"),
        width,
      );
      await page
        .getByRole("button", { name: "规则与模板", exact: true })
        .click();
      await expect(page.locator(".ws-library")).toBeVisible();
      await withinViewport(
        page.locator(
          ".ws-template-card, .ws-template-target, .ws-library .ws-tabs button",
        ),
        width,
      );
      await page.getByRole("button", { name: "返回订阅", exact: true }).click();
      await expect(
        page.getByRole("navigation", { name: "订阅页面", exact: true }),
      ).toBeVisible();
      await tabs.getByRole("button", { name: "节点", exact: true }).click();
      await page.getByRole("button", { name: "切换暗色", exact: true }).click();
      await withinViewport(page.locator(".header-utilities .util-btn, .ws-node"), width);
      if (width === 375)
        await page.screenshot({ path: testInfo.outputPath("nodes-dark.png"), fullPage: true, animations: "disabled" });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    } finally {
      await context.request.delete(`/api/subscriptions/${path}`);
    }
  });
}
