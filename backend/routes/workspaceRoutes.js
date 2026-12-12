const express = require("express");
const workspace = require("../services/workspaceService");
const nodes = require("../services/nodeService");
const sources = require("../services/importService");
const latency = require("../services/nodeLatencyService");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { t } = require("../i18n");
const router = express.Router();
const { resolveOutputFormat } = require("../services/subscriptionNegotiation");
const { testPublishedRules } = require("../utils/templates/ruleTester");
const send = (res, data) => res.json({ success: true, data });

router.post(
  "/:path/workspace/test-website",
  asyncHandler(async (req, res) => {
    const content = await workspace.currentContent(req.params.path);
    try {
      send(res, testPublishedRules(content, req.body || {}));
    } catch (error) {
      throw new ApiError(400, error.message);
    }
  }),
);

router.post(
  "/:path/workspace/output/:format",
  asyncHandler(async (req, res) => {
    const {
      renderSubscriptionOutput,
    } = require("../services/subscriptionOutputService");
    const format = resolveOutputFormat(req.params.format, req.get("User-Agent"));
    const content = await renderSubscriptionOutput(
      req.params.path,
      format,
      req.body?.settings,
      `${req.protocol}://${req.get("host")}`,
    );
    send(res, req.body?.checkOnly === true ? { available: true, format } : { content, format });
  }),
);
router.post(
  "/:path/workspace/nodes/batch",
  asyncHandler(async (req, res) => {
    send(res, await workspace.batchNodes(req.params.path, req.body || {}));
  }),
);
router.get(
  "/:path/workspace",
  asyncHandler(async (req, res) =>
    send(res, await workspace.readWorkspace(req.params.path)),
  ),
);
router.put(
  "/:path/workspace",
  asyncHandler(async (req, res) =>
    send(res, await workspace.saveSettings(req.params.path, req.body)),
  ),
);
router.post(
  "/:path/workspace/preview",
  asyncHandler(async (req, res) =>
    send(res, await workspace.currentContent(req.params.path, { requireCurrent: true })),
  ),
);
router.post(
  "/:path/groups",
  asyncHandler(async (req, res) =>
    send(res, await workspace.changeGroup(req.params.path, null, req.body)),
  ),
);
router.put(
  "/:path/groups/:id",
  asyncHandler(async (req, res) =>
    send(
      res,
      await workspace.changeGroup(
        req.params.path,
        Number(req.params.id),
        req.body,
      ),
    ),
  ),
);
router.delete(
  "/:path/groups/:id",
  asyncHandler(async (req, res) =>
    send(
      res,
      await workspace.changeGroup(
        req.params.path,
        Number(req.params.id),
        {},
        true,
      ),
    ),
  ),
);
router.put(
  "/:path/layout",
  asyncHandler(async (req, res) =>
    send(res, await workspace.saveLayout(req.params.path, req.body)),
  ),
);
router.put(
  "/:path/workspace/node-order",
  asyncHandler(async (req, res) =>
    send(res, await workspace.sortNodes(req.params.path, req.body || {})),
  ),
);
router.post("/:path/workspace/node-latency", asyncHandler(async (req, res) => {
  send(res, await latency.startJob(req.sessionID, req.params.path, req.body || {}));
}));
router.get("/:path/workspace/node-latency", asyncHandler(async (req, res) => {
  send(res, await workspace.nodeSpeedReadings(req.params.path, req.query.testerId));
}));
router.post(
  "/:path/workspace/nodes",
  asyncHandler(async (req, res) => {
    const { name, content, group_id } = req.body || {};
    await nodes.createNode(req.params.path, name, content, undefined, group_id);
    send(res, await workspace.readWorkspace(req.params.path));
  }),
);
router.put(
  "/:path/workspace/nodes/:id",
  asyncHandler(async (req, res) => {
    const { name, content, group_id } = req.body || {};
    await nodes.updateNode(req.params.path, req.params.id, content, name, group_id);
    send(res, await workspace.readWorkspace(req.params.path));
  }),
);
router.post(
  "/:path/workspace/import",
  asyncHandler(async (req, res) => {
    const result = await sources.importNodes(req.params.path, req.body?.importUrls, {
      groupId: req.body?.group_id,
    });
    result.failures = result.failures.map(({ index, key, params }) => ({
      index, message: t(req.lang, key, params),
    }));
    res.json({
      success: true,
      result,
      data: await workspace.readWorkspace(req.params.path),
    });
  }),
);
router.post(
  "/:path/workspace/sources/:id/update",
  asyncHandler(async (req, res) => {
    const { path, id } = req.params;
    const result = await sources.updateSource(path, Number(id), req.body);
    res.json({ success: true, result, data: await workspace.readWorkspace(path) });
  }),
);
router.post(
  "/:path/workspace/sources/:id/restore",
  asyncHandler(async (req, res) => {
    const { path, id } = req.params;
    await sources.restoreExcluded(path, Number(id));
    send(res, await workspace.readWorkspace(path));
  }),
);
router.delete(
  "/:path/workspace/sources/:id",
  asyncHandler(async (req, res) => {
    const { path, id } = req.params;
    await sources.removeSource(path, Number(id));
    send(res, await workspace.readWorkspace(path));
  }),
);
module.exports = router;
