const express = require("express");

const router = express.Router();
router.use("/template-library", require("./templateRoutes"));
router.use("/node-latency", require("./nodeLatencyRoutes"));
router.use("/agents", require("./agentRoutes"));
router.use("/subscriptions", require("./workspaceRoutes"));
router.use("/subscriptions", require("./subscriptionAdminRoutes"));
router.use("/subscriptions", require("./nodeAdminRoutes"));
router.use("/clash", require("./legacyConversionRoutes"));

module.exports = router;
