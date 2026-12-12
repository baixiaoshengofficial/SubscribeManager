const http = require("node:http");
const zlib = require("node:zlib");
const { downloadText } = require("../utils/templates/download");
let server, base;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/data" });
      res.end();
    } else if (req.url === "/bad-redirect") {
      res.writeHead(302, { Location: "file:///etc/passwd" });
      res.end();
    } else if (req.url === "/gzip") {
      res.writeHead(200, { "Content-Encoding": "gzip" });
      res.end(zlib.gzipSync("a".repeat(10000)));
    } else if (req.url === "/wait") {
    } else {
      res.end("DOMAIN-SUFFIX,example.com");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
test("follows redirects and downloads text", async () => {
  expect(await downloadText(base + "/redirect")).toBe(
    "DOMAIN-SUFFIX,example.com",
  );
});
test("counts decompressed bytes against the size limit and rejects non-HTTP redirects", async () => {
  await expect(downloadText(base + "/gzip", { limit: 32 })).rejects.toThrow(
    "上限",
  );
  await expect(downloadText(base + "/bad-redirect")).rejects.toThrow("HTTP");
});
test("a cancelled import aborts in-flight resource requests", async () => {
  const controller = new AbortController();
  const pending = downloadText(base + "/wait", { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await expect(pending).rejects.toThrow("取消");
});
