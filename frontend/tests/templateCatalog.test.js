import { describe, it, expect } from 'vitest';
import { templateCatalog, searchTemplates } from '../src/utils/templateCatalog';

const fakeIp = { id: 'miaomiaowu-fake-ip', templateId: 'builtin-template-1', name: '妙妙屋 V3 · Fake IP', author: '妙妙屋' };
const redirHost = { id: 'miaomiaowu-redirhost', templateId: 'builtin-template-2', name: '妙妙屋 V3 · Redir Host', author: '妙妙屋' };
const builtin = { id: fakeIp.templateId, name: '编辑后的模板', revision: 3, ruleSetIds: ['rules'], policyGroups: [{ name: '出口' }] };
const redirect = { id: redirHost.templateId, name: redirHost.name, ruleSetIds: [] };
const copy = { id: 'copy', name: '出差使用', builtin: { id: fakeIp.id }, revision: 1, ruleSetIds: ['rules'] };
const old = { id: 'old', name: '百晓生模板', builtin: { id: 'baixiaosheng' }, revision: 1, ruleSetIds: [] };
const library = {
  catalog: { templates: [fakeIp, redirHost] },
  templates: [copy, redirect, old, builtin],
  ruleSets: [{ id: 'rules', count: 7 }],
};

describe('unified template catalog', () => {
  it('orders both builtins first and uses their editable names and local rules', () => {
    const entries = templateCatalog(library);
    expect(entries.slice(0, 2).map(entry => entry.builtin)).toEqual([fakeIp, redirHost]);
    expect(entries[0]).toMatchObject({ local: builtin, title: builtin.name, ruleCount: 7, groupCount: 1 });
    expect(entries.find(entry => entry.local === copy).builtin).toBeUndefined();
    expect(entries.find(entry => entry.local === old).builtin).toBeUndefined();
  });

  it('places the current template first regardless of source', () => {
    expect(templateCatalog(library, copy.id)[0]).toMatchObject({ local: copy, current: true });
    expect(templateCatalog(library, old.id)[0]).toMatchObject({ local: old, current: true });
  });

  it('finds edited builtins by their original name and author', () => {
    const entries = templateCatalog(library);
    expect(searchTemplates(entries, '妙妙屋')).toHaveLength(2);
    expect(searchTemplates(entries, ' fake ip ')[0].local).toBe(builtin);
    expect(searchTemplates(entries, '出差')[0].local).toBe(copy);
    expect(searchTemplates(entries, '不存在')).toEqual([]);
    expect(templateCatalog(null)).toEqual([]);
  });
});
