const clashGenerator = require("./clashGenerator");
const { getProtocolFactory } = require("../../protocols/ProtocolFactory");
const logger = require("../logger");
const ApiError = require("../ApiError");

// Local conversion has no network or fallback policy. External services and
// template downloads belong to the conversion application service.
async function convertSubscription(
  content,
  targetFormat,
  customTemplate = null,
  options = {},
) {
  if (!content?.trim())
    return targetFormat === "clash"
      ? clashGenerator.generateEmptyConfig(customTemplate)
      : "";
  if (customTemplate && /^https?:\/\//.test(customTemplate))
    throw new ApiError(
      400,
      "本地转换需要模板内容，网址模板请通过导入或转换服务加载",
    );
  const templateContent = customTemplate;
  // 本地转换
  try {
    const protocolFactory = getProtocolFactory();
    const lines = content.split(/\r?\n/);
    const processedNodes = [];

    for (const [index, line] of lines.entries()) {
      const trimmedLine = line.trim();
      if (!trimmedLine) continue;

      try {
        // 使用协议工厂直接解析节点
        const node = protocolFactory.parseNode(trimmedLine);

        if (!node)
          throw new ApiError(
            400,
            `第 ${index + 1} 行节点无法解析，请检查节点内容`,
          );
        if (node) {
          // 根据目标格式转换节点
          const convertedNode = protocolFactory.convertNodeFormat(
            node,
            targetFormat,
          );

          if (convertedNode) {
            processedNodes.push(convertedNode);
          } else if (!["shadowsocks", "surge"].includes(targetFormat)) {
            const protocol = String(node.type || "未知").replace("://", "").toUpperCase();
            const formatName = targetFormat === "surge" ? "Surge" : targetFormat;
            throw new ApiError(400, `${formatName} 格式不支持 ${protocol} 协议，无法导出节点“${node.name}”`);
          }
        }
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, "节点解析失败，请检查节点内容");
      }
    }

    if (!processedNodes.length && targetFormat === "shadowsocks")
      throw new ApiError(400, "当前没有可导出的 SS 节点");
    if (!processedNodes.length && targetFormat === "surge")
      throw new ApiError(400, "当前没有 Surge 支持的可导出节点");
    return formatOutput(processedNodes, targetFormat, templateContent, options);
  } catch (error) {
    logger.warn("Error processing subscription", {
      targetFormat,
      message: error.message,
    });
    throw error;
  }
}

/**
 * 格式化输出结果
 * @param {Array} processedNodes 处理后的节点列表
 * @param {string} format 输出格式
 * @param {string} customTemplate 自定义模板内容（可选）
 * @returns {string} 格式化后的输出
 */
function formatOutput(
  processedNodes,
  format,
  customTemplate = null,
  options = {},
) {
  if (!processedNodes || processedNodes.length === 0) {
    return format === "clash"
      ? clashGenerator.generateEmptyConfig(customTemplate)
      : "";
  }

  switch (format) {
    case "clash":
      if (options.nodesOnly)
        return clashGenerator.generateSimpleConfig(processedNodes);
      // 如果有自定义模板，使用模板；否则使用完整默认配置（包含 rule-provider）
      if (customTemplate && customTemplate.trim()) {
        return clashGenerator.generateConfig(processedNodes, customTemplate);
      } else {
        return clashGenerator.generateDefaultConfig(processedNodes);
      }
    case "surge":
    case "shadowsocks":
    default:
      return processedNodes.join("\n");
  }
}

module.exports = {
  convertSubscription,
};
