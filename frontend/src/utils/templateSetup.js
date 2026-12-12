export function templateTitle(template) {
  return template?.name || "所选模板";
}

export function templateDestination(localTemplate, routing) {
  if (!localTemplate?.template || localTemplate.error) return "";
  const policy = routing?.defaultPolicy || localTemplate.template.defaultPolicy;
  return ({ PROXY: "代理选择", DIRECT: "直接连接", REJECT: "拦截" })[policy] || policy || "";
}
export function importName(form) {
  if (form.name?.trim()) return form.name.trim();
  let name = form.fileName;
  if (!name && form.url) {
    try {
      name = decodeURIComponent(
        new URL(form.url).pathname.split("/").filter(Boolean).pop() || "",
      );
    } catch {}
  }
  name = (name || "导入模板").replace(/\.(ini|toml|ya?ml)$/i, "");
  return (name.toLowerCase() === "baixiaosheng" ? "百晓生模板" : name).slice(
    0,
    100,
  );
}
