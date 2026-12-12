import { expect, test } from '@playwright/test';
async function call(context, method, url, data) {
  const response = await context.request[method](url, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}
for (const width of [375, 1440]) {
  test(`one template tab supports saved copies, search, pagination and management at ${width}px`, async ({ page, context }, testInfo) => {
    const path = `catalog-${width}`, templates = [];
    await page.setViewportSize({ width, height: 900 });
    await call(context, 'post', '/api/auth/login', { username: 'admin', password: 'admin' });
    await call(context, 'post', '/api/subscriptions', { path, name: '统一模板列表' });
    try {
      await call(context, 'post', `/api/subscriptions/${path}/workspace/nodes`, { content: 'ss://YWVzLTEyOC1nY206ZGVtbw@node.example.com:443#Example' });
      const legacy = await call(context, 'post', '/api/template-library/templates', { name: '旧模板', ruleSetIds: [], defaultPolicy: 'PROXY' });
      templates.push(legacy.id);
      for (let i = 0; i < 9; i++) {
        const template = await call(context, 'post', '/api/template-library/templates', { name: `统一列表-${width}-${i}`, ruleSetIds: [], defaultPolicy: 'PROXY' });
        templates.push(template.id);
      }
      const state = await call(context, 'get', `/api/subscriptions/${path}/workspace`);
      await call(context, 'put', `/api/subscriptions/${path}/workspace`, { revision: state.revision, settings: { ...state.settings, templateId: templates[1] } });
      await page.addInitScript(path => { localStorage.setItem('sm-workspace-subscription', path); localStorage.setItem('app.lang', 'zh-CN'); }, path);
      await page.goto('/');
      await expect(page.locator('.ws-node')).toHaveCount(1);
      await page.getByRole('button', { name: /规则与模板/ }).first().click();
      const nav = page.getByRole('navigation', { name: '规则与模板页面', exact: true });
      await expect(nav.getByRole('button')).toHaveText(['模板', '规则集']);
      await expect(page.getByRole('button', { name: '选模板', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '我的模板', exact: true })).toHaveCount(0);
      await expect(page.getByRole('switch', { name: '高级管理' })).toHaveCount(0);
      await expect(page.getByText('当前使用', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '使用模板', exact: true })).toHaveCount(0);
      await expect(page.getByLabel('模板用于哪个订阅')).toHaveCount(0);
      await expect(page.locator('.ws-template-card')).toHaveCount(8);
      await expect(page.locator('.ws-template-card[data-builtin]')).toHaveCount(2);
      await expect(page.locator('.ws-template-card').first()).toHaveAttribute('data-builtin', 'miaomiaowu-fake-ip');
      await expect(page.locator('.ws-library .el-pagination')).toBeVisible();
      const search = page.getByRole('textbox', { name: '搜索模板', exact: true });
      await search.fill(`统一列表-${width}-8`);
      await expect(page.locator('.ws-template-card')).toHaveCount(1);
      const card = page.locator('.ws-template-card');
      await card.getByRole('button', { name: '模板操作', exact: true }).press('Enter');
      const operations = ['查看详情', '复制模板', '导出备份', '删除模板'];
      await expect(page.getByRole('menuitem')).toHaveText(operations);
      await page.keyboard.press('Escape');
      await card.getByRole('button', { name: '编辑模板', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '编辑本地模板', exact: true });
      await expect(dialog.getByRole('textbox', { name: '模板名称', exact: true })).toHaveValue(`统一列表-${width}-8`);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await card.getByRole('button', { name: '模板操作', exact: true }).click();
      const download = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: '导出备份', exact: true }).click();
      expect((await download).suggestedFilename()).toContain(`统一列表-${width}-8`);
      await search.fill('不存在的模板-unique');
      await expect(page.locator('.ws-template-card')).toHaveCount(0);
      await expect(page.getByText('没有找到匹配的模板。', { exact: true })).toBeVisible();
      await search.fill('妙妙屋');
      await expect(page.locator('.ws-template-card')).toHaveCount(2);
      for (const id of ['miaomiaowu-fake-ip', 'miaomiaowu-redirhost']) {
        const preset = page.locator(`[data-builtin="${id}"]`);
        await expect(preset).toContainText('来源 妙妙屋');
        await preset.getByRole('button', { name: '模板操作', exact: true }).click();
        await expect(page.getByRole('menuitem')).toHaveText(operations);
        await page.keyboard.press('Escape');
        await preset.getByRole('button', { name: '编辑模板', exact: true }).click();
        await expect(dialog.getByRole('textbox', { name: '模板名称', exact: true })).toHaveValue(/妙妙屋 V3/);
        const updateAddress = dialog.getByRole('textbox', { name: '模板更新地址', exact: true });
        const file = id.endsWith('fake-ip') ? 'fake_ip__v3.yaml' : 'redirhost__v3.yaml';
        const defaultAddress = 'https://raw.githubusercontent.com/iluobei/miaomiaowu/main/rule_templates/' + file;
        await expect(updateAddress).toHaveValue(defaultAddress);
        if (width === 375 && id.endsWith('fake-ip')) {
          const customAddress = 'https://replacement.example/fake-ip.yaml';
          await updateAddress.fill(customAddress);
          await dialog.getByRole('button', { name: '保存模板', exact: true }).click();
          await expect(dialog).toBeHidden();
          await preset.getByRole('button', { name: '编辑模板', exact: true }).click();
          await expect(updateAddress).toHaveValue(customAddress);
          await dialog.getByRole('button', { name: '恢复默认地址', exact: true }).click();
          await expect(updateAddress).toHaveValue(defaultAddress);
          await dialog.getByRole('button', { name: '保存模板', exact: true }).click();
          await expect(dialog).toBeHidden();
          await preset.getByRole('button', { name: '编辑模板', exact: true }).click();
          await expect(updateAddress).toHaveValue(defaultAddress);
        }
        await dialog.getByRole('button', { name: '分流规则', exact: true }).click();
        await expect(dialog.locator('.template-rule-item')).toHaveCount(24);
        await dialog.getByRole('button', { name: '取消', exact: true }).click();
        await expect(dialog).toBeHidden();
      }
      await search.fill('旧模板');
      const saved = page.locator(`[data-template-id="${legacy.id}"]`);
      await expect(saved.getByRole('button', { name: '编辑模板', exact: true })).toBeVisible();
      await search.fill('');
      await expect(page.locator('.ws-template-card')).toHaveCount(8);
      await search.fill('旧模板');
      await page.getByRole('button', { name: '导入模板', exact: true }).click();
      await expect(page).toHaveURL(/#\/library\/import$/);
      const importer = page.getByRole('dialog', { name: '导入模板', exact: true });
      await expect(importer).toBeVisible();
      await expect(importer).toHaveAttribute('aria-modal', 'true');
      await expect(page.locator('.ws-library-tabs')).toHaveCount(1);
      await expect(page.locator('.ws-template-card')).toHaveCount(1);
      await expect(importer.getByRole('textbox', { name: '导入模板地址', exact: true })).toBeVisible();
      if (width > 768) {
        await expect(page.getByRole('navigation', { name: '工作区导航' }).locator('[aria-current="page"]')).toHaveCount(1);
        await expect(page.getByRole('button', { name: '规则与模板', exact: true })).toHaveAttribute('aria-current', 'page');
      }
      if (width === 375) await importer.getByRole('button', { name: '取消', exact: true }).click();
      else await page.keyboard.press('Escape');
      await expect(page).toHaveURL(/#\/library$/);
      await expect(importer).toBeHidden();
      await expect(search).toHaveValue('旧模板');
      await page.goForward();
      await expect(importer).toBeVisible();
      await page.reload();
      await expect(importer.getByRole('textbox', { name: '导入模板地址', exact: true })).toBeVisible();
      await page.goBack();
      await expect(importer).toBeHidden();
      await expect(page.locator('.ws-template-card')).toHaveCount(8);
      if (width === 375) {
        await expect(page.getByRole('combobox', { name: '当前订阅', exact: true })).toHaveCount(0);
        await page.getByRole('button', { name: '返回订阅', exact: true }).click();
        await expect(page.getByRole('combobox', { name: '当前订阅', exact: true })).toBeVisible();
        const current = await call(context, 'get', `/api/subscriptions/${path}/workspace`);
        expect(current.settings.templateId).toBe(templates[1]);
        await page.getByRole('button', { name: '规则与模板', exact: true }).click();
      }
      await page.screenshot({ path: testInfo.outputPath('unified-template-catalog.png'), fullPage: true, animations: 'disabled' });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await nav.getByRole('button', { name: '规则集', exact: true }).click();
      await expect(page).toHaveURL(/#\/library\/rulesets$/);
      await expect(nav.getByRole('button', { name: '规则集', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('textbox', { name: '搜索规则集', exact: true })).toHaveValue('');
      await expect(page.getByRole('button', { name: '添加内置规则集', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: '新建规则集', exact: true })).toBeVisible();
      await page.getByRole('textbox', { name: '搜索规则集', exact: true }).fill('局域网');
      const ruleSet = page.locator('[data-ruleset-id="builtin-rule-localareanetwork"]');
      await expect(ruleSet.getByRole('button', { name: '更新规则', exact: true })).toBeVisible();
      await ruleSet.getByRole('button', { name: '编辑规则', exact: true }).click();
      const rules = page.getByRole('dialog', { name: '编辑规则集', exact: true });
      await expect(rules.getByLabel('规则集内容', { exact: true })).toHaveValue(/DOMAIN-SUFFIX,lan,DIRECT/);
      await rules.getByRole('button', { name: '取消', exact: true }).click();
    } finally {
      await context.request.delete(`/api/subscriptions/${path}`).catch(() => {});
      for (const id of templates.reverse()) await context.request.delete(`/api/template-library/templates/${id}`).catch(() => {});
    }
  });
}
