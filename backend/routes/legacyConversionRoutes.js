const express = require("express");
const asyncHandler = require("../utils/asyncHandler");
const { ConversionService } = require("../services/conversionService");
const { loadTemplate } = require("../services/templateLoaderService");
const ApiError = require("../utils/ApiError");

const router = express.Router();

router.post('/generate', asyncHandler(async (req, res) => {
  const { subconvertUrl, templateUrl, subscriptionPath } = req.body || {};
  const requestBaseUrl = `${req.protocol}://${req.get('host')}`;

  try {
    const data = await new ConversionService().generateClashPreview({
      subconvertUrl,
      templateUrl,
      subscriptionPath,
      requestBaseUrl
    });
    res.json({
      success: true,
      data
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(500, 'clash.generate_failed', { detail: error.message });
  }
}));

// 从 URL 加载模板
router.post('/load-template', asyncHandler(async (req, res) => {
  const { templateUrl } = req.body || {};

  if (!templateUrl?.trim()) {
    throw new ApiError(400, 'template.url_required');
  }

  const template = await loadTemplate(templateUrl);
  res.json({
    success: true,
    data: template
  });
}));

module.exports = router;
