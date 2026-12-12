const express = require("express");
const asyncHandler = require("../utils/asyncHandler");
const nodeService = require("../services/nodeService");
const { importNodes } = require("../services/importService");

const router = express.Router();

// 获取节点列表
router.get('/:path/nodes', asyncHandler(async (req, res) => {
  const { path: subscriptionPath } = req.params;
  const nodes = await nodeService.getNodes(subscriptionPath);
  res.json({ success: true, data: nodes });
}));

// 创建节点
router.post('/:path/nodes', asyncHandler(async (req, res) => {
  const { path: subscriptionPath } = req.params;
  const { name, content, order } = req.body || {};
  await nodeService.createNode(subscriptionPath, name, content, order);
  res.json({ success: true, message: 'nodes.added' });
}));

// 更新节点
router.put('/:path/nodes/:id', asyncHandler(async (req, res) => {
  const { path: subscriptionPath, id: nodeId } = req.params;
  const { content, name } = req.body || {};
  await nodeService.updateNode(subscriptionPath, nodeId, content, name);
  res.json({ success: true, message: 'nodes.edited' });
}));

// 删除节点
router.delete('/:path/nodes/:id', asyncHandler(async (req, res) => {
  const { path: subscriptionPath, id: nodeId } = req.params;
  await nodeService.deleteNode(subscriptionPath, nodeId);
  res.json({ success: true, message: 'nodes.deleted' });
}));

// 切换节点状态
router.patch('/:path/nodes/:id', asyncHandler(async (req, res) => {
  const { path: subscriptionPath, id: nodeId } = req.params;
  const { enabled } = req.body || {};
  await nodeService.toggleNode(subscriptionPath, nodeId, enabled);
  res.json({ success: true, message: `nodes.${enabled ? 'enabled' : 'disabled'}` });
}));

// 节点重新排序
router.post('/:path/nodes/reorder', asyncHandler(async (req, res) => {
  const { path: subscriptionPath } = req.params;
  const { orders } = req.body || {};
  await nodeService.reorderNodes(subscriptionPath, orders);
  res.json({ success: true, message: 'nodes.sort_updated' });
}));

// 从外部 URL 导入订阅节点
router.post('/:path/import-nodes', asyncHandler(async (req, res) => {
  const { path: subscriptionPath } = req.params;
  const { importUrl, importUrls } = req.body || {};

  const result = await importNodes(subscriptionPath, importUrls || importUrl);

  res.json({
    success: true,
    message: 'import.nodes_imported',
    data: {
      importedCount: result.importedCount,
      updatedCount: result.updatedCount,
      skippedCount: result.skippedCount,
      failedCount: result.failedCount,
      sourceCount: result.sourceCount,
      failedSourceCount: result.failedSourceCount,
      totalAfterImport: result.totalAfterImport
    }
  });
}));

module.exports = router;
