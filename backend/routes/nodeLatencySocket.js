const { WebSocketServer } = require("ws");
const latency = require("../services/nodeLatencyService");
const agents = require("../services/agentService");

const protocol = "sm-home-test-v1";

function installLatencySocket(server) {
  const ws = new WebSocketServer({ noServer: true, maxPayload: 65536, handleProtocols: () => protocol });
  server.on("upgrade", async (req, socket, head) => {
    const reject = (status = "404 Not Found") => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (req.url !== "/api/latency-device/socket") return reject();
    const timer = setTimeout(() => socket.destroy(), 5000);
    try {
      const offered = (req.headers["sec-websocket-protocol"] || "").split(",").map(value => value.trim());
      const ticket = offered.find(value => value.startsWith("key."));
      const id = offered.includes(protocol) && await agents.authenticate(ticket?.slice(4));
      if (!id) return reject("401 Unauthorized");
      if (socket.destroyed) return;
      ws.handleUpgrade(req, socket, head, client => {
        ws.emit("connection", client, req);
        agents.attach(id, client, req.headers["x-subscribe-manager-agent-version"],
          req.headers["x-subscribe-manager-agent-tests"], req.headers["x-subscribe-manager-agent-core"]);
        client.alive = true;
        client.on("pong", () => { client.alive = true; });
        client.on("error", () => client.terminate());
        client.on("message", data => {
          let message;
          try { message = JSON.parse(data); } catch { return client.close(1003, "invalid response"); }
          if (message && typeof message === "object") void latency.finishJob(id, client, message);
        });
      });
    } catch { reject("500 Internal Server Error"); }
    finally { clearTimeout(timer); }
  });
  const heartbeat = setInterval(() => {
    for (const client of ws.clients) {
      if (!client.alive) client.terminate();
      else if (client.readyState === 1) {
        client.alive = false;
        client.ping();
      }
    }
  }, 20000);
  heartbeat.unref();
  server.once("close", () => {
    clearInterval(heartbeat);
    for (const client of ws.clients) client.terminate();
    ws.close();
  });
}

module.exports = { installLatencySocket };
