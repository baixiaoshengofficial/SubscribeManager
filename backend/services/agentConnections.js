const { EventEmitter } = require("node:events");
const { additionalTests } = require("./configuration/nodeTestMethods");

const sockets = new Map();
const events = new EventEmitter();
const socketFor = id => sockets.get(id);
const versionPattern = /^(dev|v\d+\.\d+\.\d+)$/;

function disconnect(id, reason, code, closeReason) {
  const current = socketFor(id);
  if (!current) return;
  sockets.delete(id);
  events.emit("disconnect", id, reason);
  current.close(code, closeReason);
}

function attach(id, socket, reportedVersion, reportedTests, reportedCore) {
  disconnect(id, "Agent 已重新连接，请重试测速", 4002, "replaced");
  const version = typeof reportedVersion === "string" && reportedVersion.length <= 32 &&
    versionPattern.test(reportedVersion) ? reportedVersion : null;
  socket.agentVersion = version;
  socket.coreVersion = typeof reportedCore === "string" && versionPattern.test(reportedCore) ? reportedCore : null;
  const offered = typeof reportedTests === "string" ? reportedTests.split(",") : [];
  socket.testMethods = [...additionalTests].filter(method => offered.includes(method));
  socket.downloadBudgets = offered.includes("chunked-download");
  sockets.set(id, socket);
  socket.on("close", () => {
    if (socketFor(id) !== socket) return;
    sockets.delete(id);
    events.emit("disconnect", id, "Agent 已离线");
  });
  return version;
}

const onDisconnect = listener => events.on("disconnect", listener);
module.exports = { attach, disconnect, socketFor, onDisconnect };
