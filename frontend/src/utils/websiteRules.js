export const connectionOptions = [
  {
    value: "代理选择",
    label: "走代理",
    help: "使用客户端里“代理选择”的节点。",
  },
  {
    value: "DIRECT",
    label: "直接连接",
    help: "使用本地网络，不经过代理节点。",
  },
  { value: "REJECT", label: "拦截", help: "阻止连接这个网站。" },
];

export function websiteDomain(input) {
  const value = input.trim();
  if (!value) throw new Error("请输入网站域名或网址");
  if (/\s/.test(value)) throw new Error("一次只能填写一个网站");
  let url;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`,
    );
  } catch {
    throw new Error("网址格式不正确，例如 example.com");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("请填写普通网站域名或 http / https 网址");
  const domain = url.hostname.toLowerCase().replace(/\.$/, "");
  const labels = domain.split(".");
  if (
    domain.length > 253 ||
    labels.length < 2 ||
    /^[\d.]+$/.test(domain) ||
    labels.some(
      (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  )
    throw new Error("请填写有效的网站域名；IP 地址请在高级规则中设置");
  return domain;
}

export function websiteRules(text) {
  return text.split(/\r?\n/).flatMap((line, index) => {
    const [type, domain, target, extra] = line
      .trim()
      .split(",")
      .map((part) => part.trim());
    if (
      !["DOMAIN", "DOMAIN-SUFFIX"].includes(type) ||
      extra !== undefined ||
      !connectionOptions.some((option) => option.value === target)
    )
      return [];
    try {
      if (websiteDomain(domain) !== domain) return [];
    } catch {
      return [];
    }
    return [{ line, index, type, domain, target }];
  });
}

export function saveWebsiteRule(
  text,
  { domain, target, type = "DOMAIN-SUFFIX" },
  original = null,
) {
  const host = websiteDomain(domain);
  if (
    !connectionOptions.some((option) => option.value === target) ||
    !["DOMAIN", "DOMAIN-SUFFIX"].includes(type)
  )
    throw new Error("请选择连接方式");
  const lines = text.split(/\r?\n/);
  if (original && lines[original.index] !== original.line)
    throw new Error("这条规则已发生变化，请关闭后重新编辑");
  const line = `${type},${host},${target}`;
  // Update an existing match instead of leaving a second, unreachable rule.
  // Preserve comments, advanced rules and their relative order.
  const rules = websiteRules(text);
  const matches = rules.filter(
    (rule) => rule.type === type && rule.domain === host,
  );
  const removed = new Set(matches.map((rule) => rule.index));
  if (original) removed.add(original.index);
  const remaining = rules.filter(rule => !removed.has(rule.index));
  const covers = (suffix, candidate) => candidate.endsWith("." + suffix);
  const parent = remaining.find(rule => rule.type === "DOMAIN-SUFFIX" &&
    (covers(rule.domain, host) || (type === "DOMAIN" && rule.domain === host)));
  const lastChild = type === "DOMAIN-SUFFIX" ? remaining.filter(rule =>
    covers(host, rule.domain) || (rule.type === "DOMAIN" && rule.domain === host)).at(-1) : null;
  // A site-wide exception comes after more specific exceptions for the same
  // site. Other website rules and raw lines keep their relative order.
  const position = Math.min(
    parent?.index ?? lines.length,
    Math.max(original?.index ?? matches[0]?.index ?? 0, lastChild ? lastChild.index + 1 : 0),
  );
  const next = [];
  for (let index = 0; index <= lines.length; index++) {
    if (index === position) next.push(line);
    if (index < lines.length && !removed.has(index)) next.push(lines[index]);
  }
  return original || matches.length ? next.join("\n") : next.join("\n").trimEnd();
}

export function removeWebsiteRule(text, original) {
  const lines = text.split(/\r?\n/);
  if (lines[original.index] !== original.line)
    throw new Error("这条规则已发生变化，请刷新后重试");
  return lines.filter((_line, index) => index !== original.index).join("\n");
}
