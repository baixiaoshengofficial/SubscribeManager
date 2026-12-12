const { generateSubscriptionContent } = require("./subscriptionService");
const { ConversionService } = require("./conversionService");
const { currentContent } = require("./workspaceService");
const { safeBase64Encode } = require("../utils/helpers");
const ApiError = require("../utils/ApiError");
const { outputFormat } = require("./outputFormats");
const { filterSnellNodes, filterNodeLinksForFormat } = require("../utils/converters/linkFilter");

// Public subscriptions and authenticated previews share this orchestration.
async function renderSubscriptionOutput(
  path,
  format,
  settings,
  requestBaseUrl,
) {
  if (!outputFormat(format)) throw new ApiError(400, "不支持此订阅格式");
  if (format === "mihomo") return currentContent(path);
  const data = await generateSubscriptionContent(path);
  if (!data) throw new ApiError(404, "订阅不存在");
  if (format !== "clash" && !data.nodes?.trim())
    throw new ApiError(400, "当前没有启用的节点，请先添加或启用节点");
  if (format === "universal" || format === "v2ray") {
    const nodes = filterSnellNodes(data.nodes);
    if (!nodes.trim()) throw new ApiError(400, "当前没有可导出的节点");
    return format === "v2ray" ? safeBase64Encode(nodes) : nodes;
  }
  if (
    settings &&
    (typeof settings !== "object" ||
      Array.isArray(settings) ||
      ["subconvert_url", "custom_template"].some(
        (key) => settings[key] != null && typeof settings[key] !== "string",
      ) ||
      typeof settings.use_default_template !== "boolean")
  )
    throw new ApiError(400, "转换设置格式不正确");
  const nodes = filterNodeLinksForFormat(data.nodes, format);
  if (format === "surge" && !nodes?.trim()) throw new ApiError(400, "当前没有 Surge 支持的可导出节点");
  if (format === "shadowsocks" && !nodes?.trim()) throw new ApiError(400, "当前没有可导出的 SS 节点");
  const content = await new ConversionService().convert(nodes, format, {
    customTemplate: settings
      ? settings.custom_template
      : data.config.customTemplate,
    subconvertUrl: settings
      ? settings.subconvert_url
      : data.config.subconvertApi,
    useDefaultTemplate: settings
      ? settings.use_default_template
      : data.config.useDefaultTemplate,
    subscriptionUrl: `${requestBaseUrl}/${path}`,
    realBaseUrl: requestBaseUrl,
  });
  if (format !== "clash" && !content?.trim())
    throw new ApiError(400, "所选格式没有可导出的节点");
  return content;
}
module.exports = { renderSubscriptionOutput };
