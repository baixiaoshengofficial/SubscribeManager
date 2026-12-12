function fail(message) {
  throw new Error(message);
}
function splitFields(value) {
  const fields = [];
  let start = 0,
    depth = 0,
    quote = "",
    escaped = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      fields.push(value.slice(start, i).trim());
      start = i + 1;
    }
    if (depth < 0) fail("规则括号不匹配：" + value);
  }
  if (depth || quote) fail("规则括号或引号未闭合：" + value);
  fields.push(value.slice(start).trim());
  return fields;
}
function normalizeUrl(value, base) {
  let u;
  try {
    u = new URL(value, base || undefined);
  } catch {
    fail("无法解析资源地址：" + value);
  }
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
    fail("资源需使用不含账号密码的 HTTP / HTTPS 地址。");
  if (u.hostname === "github.com") {
    const p = u.pathname.split("/").filter(Boolean);
    if (p.length >= 5 && ["blob", "raw"].includes(p[2])) {
      u = new URL(
        "https://raw.githubusercontent.com/" +
          [p[0], p[1], ...p.slice(3)].join("/"),
      );
    }
  }
  u.hash = "";
  return u.href;
}

module.exports = { fail, splitFields, normalizeUrl };
