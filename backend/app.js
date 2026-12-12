const express = require("express");
const session = require("express-session");
const { SESSION_EXPIRY } = require("./services/sessionService");
const path = require("node:path");
const fs = require("node:fs");
const config = require("./config");
const versionInfo = require("../version.json");
const { getPublicBaseUrl } = require("./utils/converters/urlHandler");
const languageHandler = require("./middleware/languageHandler");
const errorHandler = require("./middleware/errorHandler");
const requireAuth = require("./middleware/requireAuth");
const apiRoutes = require("./routes/api");
const authRoutes = require("./routes/auth");
const agentInstallRoutes = require("./routes/agentInstallRoutes");
const subscriptionRoutes = require("./routes/subscriptionRoutes");

const frontendDistPath = path.join(__dirname, "..", "frontend", "dist");
const frontendIndexPath = path.join(frontendDistPath, "index.html");

function sendFrontendApp(_req, res, next) {
  if (!fs.existsSync(frontendIndexPath)) {
    return res.status(404).json({
      error: {
        code: 404,
        message: "Frontend build not found. Run `make frontend-build` for production UI or `make frontend-dev` for local development.",
      },
    });
  }

  res.sendFile(frontendIndexPath, (error) => {
    if (error) next(error);
  });
}

function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  // 中间件配置
  app.use(languageHandler);
  app.use("/api/agent-install", agentInstallRoutes);
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json({ limit: "12mb" }));
  // 源码部署时托管已构建的前端；Docker 后端镜像无 dist，此处自动空转（前端由 Nginx 容器提供）
  app.use(express.static(frontendDistPath));
  app.use(
    session({
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        secure: config.cookieSecure,
        httpOnly: true,
        maxAge: SESSION_EXPIRY,
      },
    }),
  );

  // 版本信息 API
  app.get("/version", (req, res) => {
    const requestBase = `${req.protocol}://${req.get("host")}`;
    res.json({
      version: versionInfo.version,
      name: versionInfo.name,
      fullTag: `${versionInfo.tagPrefix}${versionInfo.version}`,
      publicBaseUrl: getPublicBaseUrl(requestBase),
    });
  });

  app.use("/api/auth", authRoutes);

  app.get("/", sendFrontendApp);

  app.use("/api", requireAuth, apiRoutes);

  app.use("/", subscriptionRoutes);

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
