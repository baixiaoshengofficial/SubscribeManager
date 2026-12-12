const http = require("node:http");
const {
  loadTemplate,
} = require("../services/templateLoaderService");
let server, base;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/template" });
      res.end();
    } else if (req.url === "/missing") {
      res.writeHead(404);
      res.end("missing");
    } else res.end("proxies: []\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});
test("loads an HTTP template through the bounded shared downloader", async () => {
  expect(await loadTemplate(base + "/template")).toEqual({
    content: "proxies: []\n",
    length: 12,
  });
});
test("follows relative redirects", async () => {
  expect((await loadTemplate(base + "/redirect")).content).toBe(
    "proxies: []\n",
  );
});
test("invalid URLs and unavailable templates produce actual loading errors", async () => {
  await expect(loadTemplate("invalid-url")).rejects.toThrow();
  await expect(loadTemplate(base + "/missing")).rejects.toThrow(
    "404",
  );
});
