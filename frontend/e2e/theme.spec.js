import { expect, test } from "@playwright/test";

for (const width of [1440, 390]) {
  test(`header theme and GitHub controls stay visible and usable in both themes at ${width}px`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await context.request.post("/api/auth/login", {
      data: { username: "admin", password: "admin" },
    });
    const path = `header-controls-${width}`;
    await context.request.post("/api/subscriptions", {
      data: { name: "主题按钮测试", path },
    });
    try {
      await context.request.post(`/api/subscriptions/${path}/workspace/nodes`, {
        data: {
          content: "ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example",
        },
      });
      await page.addInitScript((path) => {
        localStorage.setItem("sm-workspace-subscription", path);
        localStorage.setItem("app.lang", "zh-CN");
        if (!localStorage.getItem("app.theme"))
          localStorage.setItem("app.theme", "dark");
      }, path);
      await page.goto("/");
      await expect(page.getByTestId("workspace")).toBeVisible();
      await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
      const github = page.getByRole("link", { name: "GitHub", exact: true });
      const toggle = page.getByRole("button", {
        name: "切换亮色",
        exact: true,
      });
      for (const control of [toggle, github]) {
        await expect(control).toBeVisible();
        await expect(control).toBeInViewport();
      }
      await expect(github).toHaveAttribute(
        "href",
        "https://github.com/baixiaoshengofficial/SubscribeManager",
      );
      for (const theme of ["dark", "light"]) {
        await expect(page.locator("body")).toHaveAttribute("data-theme", theme);
        await page.locator(".header-utilities").screenshot({ animations: "disabled" });
        const controls = await page
          .locator(".header-utilities .util-btn")
          .evaluateAll((elements) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext("2d");
            function luminance(color) {
              ctx.clearRect(0, 0, 1, 1);
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
              return [...ctx.getImageData(0, 0, 1, 1).data]
                .slice(0, 3)
                .map((value) => {
                  value /= 255;
                  return value <= 0.04045
                    ? value / 12.92
                    : ((value + 0.055) / 1.055) ** 2.4;
                })
                .reduce(
                  (sum, value, index) =>
                    sum + value * [0.2126, 0.7152, 0.0722][index],
                  0,
                );
            }
            return elements.map((element) => {
              const style = getComputedStyle(element),
                icon = element.querySelector("svg"),
                rect = icon.getBoundingClientRect();
              const foreground = luminance(style.color),
                background = luminance(style.backgroundColor);
              return {
                width: rect.width,
                height: rect.height,
                opacity: style.opacity,
                contrast:
                  (Math.max(foreground, background) + 0.05) /
                  (Math.min(foreground, background) + 0.05),
              };
            });
          });
        expect(controls).toHaveLength(4);
        for (const control of controls) {
          expect(control.width).toBeGreaterThanOrEqual(18);
          expect(control.height).toBeGreaterThanOrEqual(18);
          expect(control.opacity).toBe("1");
          expect(control.contrast).toBeGreaterThanOrEqual(4.5);
        }
        if (theme === "dark") await toggle.click();
      }
      await expect(
        page.getByRole("button", { name: "切换暗色", exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
      await page.getByRole("button", { name: "切换暗色", exact: true }).click();
      await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
      await page.getByRole("button", { name: "切换亮色", exact: true }).focus();
      await page.keyboard.press("Tab");
      await expect(github).toBeFocused();
      await expect(github).toHaveCSS("outline-style", "solid");
      await context.route(
        "https://github.com/baixiaoshengofficial/SubscribeManager",
        (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<title>GitHub destination</title>",
          }),
      );
      const opened = context.waitForEvent("page");
      await github.click();
      const destination = await opened;
      await expect(destination).toHaveURL(
        "https://github.com/baixiaoshengofficial/SubscribeManager",
      );
      await destination.close();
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
