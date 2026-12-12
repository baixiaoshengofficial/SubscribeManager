const express = require("express");
const asyncHandler = require("../utils/asyncHandler");
const subscriptionService = require("../services/subscriptionService");
const ApiError = require("../utils/ApiError");

const router = express.Router();

// 获取订阅列表
router.get('/', asyncHandler(async (_req, res) => {
  const subscriptions = await subscriptionService.getSubscriptions();
  res.json({ success: true, data: subscriptions });
}));

// 创建订阅
router.post('/', asyncHandler(async (req, res) => {
  const { name, path } = req.body || {};
  await subscriptionService.createSubscription(name, path);
  res.json({ success: true, message: 'subscription.created' });
}));

// 获取单个订阅
router.get('/:path', asyncHandler(async (req, res) => {
  const { path } = req.params;
  const subscription = await subscriptionService.getSubscription(path);
  if (!subscription) {
    throw new ApiError(404, 'subscription.not_found');
  }
  res.json({ success: true, data: subscription });
}));

// 更新订阅信息
router.put('/:path', asyncHandler(async (req, res) => {
  const { path: oldPath } = req.params;
  const { name, path: newPath, subconvert_url, custom_template, use_default_template } = req.body || {};
  await subscriptionService.updateSubscription(oldPath, name, newPath, subconvert_url, custom_template, use_default_template);
  res.json({ success: true, message: 'subscription.updated' });
}));

// 删除订阅
router.delete('/:path', asyncHandler(async (req, res) => {
  const { path } = req.params;
  await subscriptionService.deleteSubscription(path);
  res.json({ success: true, message: 'subscription.deleted' });
}));

// 更新订阅的 Subconverter 配置
router.put('/:path/subconverter', asyncHandler(async (req, res) => {
  const { path } = req.params;
  const { subconvert_url, custom_template, use_default_template } = req.body || {};

  const subscription = await subscriptionService.getSubscription(path);
  if (!subscription) {
    throw new ApiError(404, 'subscription.not_found');
  }

  await subscriptionService.updateSubscription(path, subscription.name, path, subconvert_url, custom_template, use_default_template);
  res.json({ success: true, message: 'subconverter.updated' });
}));

module.exports = router;
