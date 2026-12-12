const express = require("express");
const path = require("node:path");
const latency = require("../services/nodeLatencyService");
const agents = require("../services/agentService");
const { agentDirectory, agentDownloads } = require("../services/agentDownloads");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");

const router = express.Router();
const script = path.join(__dirname, "../resources/subscribemanager-latency.cjs");
const send = (res, data) => res.set("Cache-Control", "no-store").json({ success: true, data });

router.get("/download", (_req, res) => res.download(script));
router.get("/agents", asyncHandler(async (_req, res) => send(res, await agentDownloads())));
router.get("/agents/:id", asyncHandler(async (req, res, next) => {
  const artifact = (await agentDownloads()).find(item => item.id === req.params.id);
  if (!artifact) throw new ApiError(404, "此架构的 Agent 暂不可下载");
  res.download(path.join(agentDirectory, artifact.filename), { cacheControl: false }, error => {
    if (error) next(error);
  });
}));
router.get("/openwrt-service", (_req, res) =>
  res.download(path.join(agentDirectory, "subscribemanager-agent.init")));
router.get("/testers", asyncHandler(async (_req, res) => send(res, await agents.list())));
router.post("/testers", asyncHandler(async (req, res) => send(res, await agents.create(req.body || {}))));
router.delete("/testers/:id", asyncHandler(async (req, res) => {
  await agents.remove(req.params.id);
  send(res, null);
}));
router.get("/jobs/:id", asyncHandler((req, res) => send(res, latency.progress(req.sessionID, req.params.id))));

module.exports = router;
