const { createApp } = require("./app");
const { initializeDatabase } = require("./database");
const { provisionBuiltins } = require("./services/templates/presets");
const { installLatencySocket } = require("./routes/nodeLatencySocket");
const config = require("./config");
const logger = require("./utils/logger");

async function startApp() {
  try {
    // 初始化数据库
    await initializeDatabase();
    await provisionBuiltins();

    const app = createApp();
    const server = app.listen(config.port, config.host, () => {
      logger.info(`服务器运行在 http://localhost:${config.port}`);

      // 如果是生产环境，添加安全提示
      if (config.nodeEnv === "production") {
        logger.warn("安全提示: 确保已配置 HTTPS 和适当的防火墙规则");
      }
    });
    installLatencySocket(server);
  } catch (error) {
    logger.error("应用启动失败", { message: error.message });
    process.exit(1);
  }
}

// 启动应用
startApp();

// 优雅关闭
process.on("SIGINT", () => {
  logger.info("收到终止信号，正在关闭应用...");
  process.exit(0);
});

process.on("SIGTERM", () => {
  logger.info("收到终止信号，正在关闭应用...");
  process.exit(0);
});
