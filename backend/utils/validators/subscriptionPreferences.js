const ApiError = require("../ApiError");

// Address changes remain an explicit operation; ordinary edits share the
// workspace revision and transaction with routing and chain settings.
function subscriptionPreferences(input) {
  const keys = ["name", "subconvert_url", "custom_template", "use_default_template"];
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some((key) => !keys.includes(key)))
    throw new ApiError(400, "订阅设置格式不正确");
  if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 80)
    throw new ApiError(400, "订阅名称需为 1–80 个字符");
  if (Object.hasOwn(input, "use_default_template") && typeof input.use_default_template !== "boolean")
    throw new ApiError(400, "请选择有效的转换方式");
  const result = { ...input, name: input.name.trim() };
  for (const key of ["subconvert_url", "custom_template"]) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (value != null && typeof value !== "string")
      throw new ApiError(400, "请输入有效的 HTTP 或 HTTPS 地址");
    result[key] = value?.trim() || null;
    if (!result[key]) continue;
    try {
      if (result[key].length > 4096 || !["http:", "https:"].includes(new URL(result[key]).protocol))
        throw new Error();
    } catch {
      throw new ApiError(400, "请输入有效的 HTTP 或 HTTPS 地址");
    }
  }
  return result;
}

module.exports = { subscriptionPreferences };
