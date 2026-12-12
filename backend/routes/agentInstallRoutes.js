const express = require("express");
const path = require("node:path");
const { agentDirectory, isReleaseFile } = require("../services/agentDownloads");
const release = require("../../config/agent-release.json");
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");

const router = express.Router();
router.get("/:tag/:filename", asyncHandler(async (req, res, next) => {
  const { tag, filename } = req.params;
  if (tag !== release.version || !await isReleaseFile(filename)) {
    throw new ApiError(404, "Agent 安装文件不存在");
  }
  res.download(path.join(agentDirectory, filename), { maxAge: "1d", immutable: true }, error => {
    if (error) next(error);
  });
}));

module.exports = router;
