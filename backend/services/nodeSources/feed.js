const { parseSubscriptionNodes } = require("../../utils/converters/subscriptionParser");
const { extractNodeName, getNodeType } = require("../../utils/validators/nodeParser");
const { downloadText } = require("../../utils/templates/download");
const { getProtocolFactory } = require("../../protocols/ProtocolFactory");
const ApiError = require("../../utils/ApiError");
const { resolveUrl } = require("./address");

async function readFeed(url, { allowEmpty = false } = {}) {
  let content;
  try {
    content = await downloadText(url, {
      resolveUrl,
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    });
  } catch (error) {
    if (/超时/.test(error.message)) throw new ApiError(504, "import.timeout");
    const status = /^HTTP \d{3}$/.test(error.message) ? error.message : "请检查订阅地址或稍后重试";
    throw new ApiError(502, "import.fetch_failed", { detail: status });
  }

  const report = {};
  const links = await parseSubscriptionNodes(content.trim(), report);
  const factory = getProtocolFactory();
  const nodes = [];
  for (const link of links) {
    try {
      const name = String(extractNodeName(link)).trim();
      if (name && !/[\r\n]/.test(name) && factory.parseNode(link))
        nodes.push({ link, name, type: getNodeType(link) });
    } catch {
      // A malformed entry cannot replace a working node.
    }
  }
  const failedCount = links.length - nodes.length;
  const complete = !report.incomplete && failedCount === 0;
  if (!nodes.length && !(allowEmpty && report.empty && complete))
    throw new ApiError(400, "import.no_valid_nodes");
  return { nodes, failedCount, complete };
}

module.exports = { readFeed };
