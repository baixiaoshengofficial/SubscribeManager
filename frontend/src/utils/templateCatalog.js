export function templateCatalog(library, currentId = '') {
  if (!library) return [];
  const builtins = new Map((library.catalog?.templates || [])
    .map((item, order) => [item.templateId, { item, order }]));
  const counts = new Map((library.ruleSets || []).map(set => [set.id, set.count]));
  const entries = (library.templates || []).map(template => {
    const builtin = builtins.get(template.id);
    return {
      local: template,
      builtin: builtin?.item,
      order: builtin?.order ?? builtins.size,
      title: template.name,
      description: template.description || '',
      current: template.id === currentId,
      ruleCount: template.ruleSetIds.reduce((count, id) => count + (counts.get(id) || 0), 0),
      groupCount: template.policyGroups?.length || 0,
    };
  });
  return entries.sort((a, b) =>
    Number(b.current) - Number(a.current) ||
    a.order - b.order ||
    a.title.localeCompare(b.title, 'zh-CN'));
}

export function searchTemplates(entries, query) {
  const term = query.trim().toLocaleLowerCase();
  return entries.filter(entry => !term || [
    entry.title, entry.description, entry.builtin?.name, entry.builtin?.author,
  ].some(value => value?.toLocaleLowerCase().includes(term)));
}
