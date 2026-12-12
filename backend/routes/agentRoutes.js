const express = require("express");
const agents = require("../services/agentService");
const { hasAgentInstallers } = require("../services/agentDownloads");
const release = require("../../config/agent-release.json");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();
const send = (res, data, meta) => res.set("Cache-Control", "no-store").json({ success: true, data, ...meta });
async function installation(record) {
  const installer = await hasAgentInstallers() ? `/api/agent-install/${release.version}` : release.base;
  return { ...record, installer };
}

router.get("/", asyncHandler(async (_req, res) => send(res, await agents.list(), { installerVersion: release.version })));
router.post("/", asyncHandler(async (req, res) => send(res, await installation(await agents.create(req.body || {})))));
router.get("/:id", asyncHandler(async (req, res) => send(res, await agents.get(req.params.id))));
router.put("/:id", asyncHandler(async (req, res) => send(res, await agents.update(req.params.id, req.body || {}))));
router.post("/:id/install", asyncHandler(async (req, res) => send(res, await installation(await agents.rotate(req.params.id)))));
router.delete("/:id", asyncHandler(async (req, res) => {
  await agents.remove(req.params.id);
  send(res, null);
}));

module.exports = router;
