const express = require("express");
const router = express.Router();
const {
  generateSubscriptionContent,
} = require("../services/subscriptionService");
const { ConversionService } = require("../services/conversionService");
const logger = require("../utils/logger");
const {
  renderSubscriptionOutput,
} = require("../services/subscriptionOutputService");
const { outputFormat } = require("../services/outputFormats");
const { resolveOutputFormat } = require("../services/subscriptionNegotiation");

// Published configurations stay stable while the workspace is edited.
router.get("/:path/mihomo", async (req, res) => {
  try {
    res
      .type("text/plain; charset=utf-8")
      .send(await renderSubscriptionOutput(req.params.path, "mihomo"));
  } catch (error) {
    res
      .status(error.statusCode || 500)
      .json({ error: { message: error.message } });
  }
});

// 获取订阅内容 - 支持 /path 格式
router.get("/:path", async (req, res) => {
  await handleSubscriptionRequest(req, res, req.params.path, req.query.format);
});

// 获取仅节点的订阅内容（用于 Subconvert）- 支持 /path/nodes 格式
// 必须在 /:path/:format 之前，否则 nodes 会被当作 format 参数
router.get("/:path/nodes", async (req, res) => {
  await handleNodesOnlyRequest(req, res, req.params.path, "clash");
});

// 获取订阅内容 - 支持 /path/format 格式
router.get("/:path/:format", async (req, res) => {
  await handleSubscriptionRequest(req, res, req.params.path, req.params.format);
});

// 统一的订阅请求处理函数
async function handleSubscriptionRequest(req, res, path, format) {
  try {
    const requestedFormat = format || "universal";
    if (requestedFormat === "auto") {
      res.vary("User-Agent");
      res.set("Cache-Control", "private, no-store");
    }
    if (requestedFormat !== "auto" && !outputFormat(requestedFormat))
      return res
        .status(404)
        .json({ error: { code: 404, message: "Unsupported format" } });
    const selectedFormat = resolveOutputFormat(requestedFormat, req.get("User-Agent"));
    res.set("X-Subscription-Format", selectedFormat);
    const requestBaseUrl = `${req.protocol}://${req.get("host")}`;
    const response = {
      content: await renderSubscriptionOutput(
        path,
        selectedFormat,
        undefined,
        requestBaseUrl,
      ),
    };

    res.set("Content-Type", "text/plain; charset=utf-8");
    // 为 Clash 格式添加 UTF-8 BOM 头，解决乱码问题
    if (["clash", "surge", "shadowsocks"].includes(selectedFormat)) {
      const utf8Bom = "\uFEFF";
      res.send(utf8Bom + response.content);
    } else {
      res.send(response.content);
    }
  } catch (error) {
    logger.error("Subscription generation error", { message: error.message });
    if (error.statusCode === 404)
      return res
        .status(404)
        .json({ error: { code: 404, message: "Subscription not found" } });
    res.status(error.statusCode || 500).json({
      error: {
        code: error.statusCode || 500,
        message: error.statusCode === 400 ? error.message : "Internal server error",
        details: error.message,
      },
    });
  }
}

// 处理仅节点的订阅请求（用于 Subconvert）
async function handleNodesOnlyRequest(_req, res, path, format) {
  try {
    // 获取订阅内容
    const subscriptionData = await generateSubscriptionContent(path);

    if (!subscriptionData) {
      return res.status(404).json({
        error: { code: 404, message: "Subscription not found" },
      });
    }

    const { nodes: content } = subscriptionData;

    // 只返回节点的 Clash 配置（不含规则）
    const conversionService = new ConversionService();
    const nodesOnlyContent = await conversionService.getNodesOnly(
      content,
      format,
    );

    res.set("Content-Type", "text/plain; charset=utf-8");
    // 添加 UTF-8 BOM 头，解决乱码问题
    const utf8Bom = "\uFEFF";
    res.send(utf8Bom + nodesOnlyContent);
  } catch (error) {
    logger.error("Nodes-only subscription generation error", {
      message: error.message,
    });
    res.status(error.statusCode || 500).json({
      error: {
        code: error.statusCode || 500,
        message: "Internal server error",
        details: error.message,
      },
    });
  }
}

module.exports = router;
