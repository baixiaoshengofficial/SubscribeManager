const express = require("express");
const request = require("supertest");
jest.mock("../services/subscriptionService", () => ({
  generateSubscriptionContent: jest.fn(),
}));
jest.mock("../services/conversionService", () => ({
  ConversionService: jest.fn(),
}));
jest.mock("../services/workspaceService", () => ({
  currentContent: jest.fn(),
}));
const {
  generateSubscriptionContent,
} = require("../services/subscriptionService");
const { ConversionService } = require("../services/conversionService");
const { currentContent } = require("../services/workspaceService");
const { outputFormats } = require("../services/outputFormats");
const {
  renderSubscriptionOutput,
} = require("../services/subscriptionOutputService");
const app = express();
app.use(express.json());
app.post("/preview/:format", async (req, res) => {
  res.send(
    await renderSubscriptionOutput(
      "sample",
      req.params.format,
      undefined,
      `${req.protocol}://${req.get("host")}`,
    ),
  );
});
app.use("/", require("../routes/subscriptionRoutes"));
beforeEach(() => {
  generateSubscriptionContent.mockResolvedValue({
    nodes: "ss://YWVzLTEyOC1nY206cGFzcw==@example.com:443#节点",
    config: {},
  });
  ConversionService.mockImplementation(() => ({
    convert: async (_content, format) => `${format} 生成内容`,
  }));
  currentContent.mockResolvedValue("已发布配置");
});
test.each(outputFormats)(
  "$key public subscriptions and previews share one output contract",
  async (format) => {
    const publicResponse = await request(app)
      .get(`/sample/${format.key}`)
      .expect(200);
    const preview = await request(app)
      .post(`/preview/${format.key}`)
      .expect(200);
    expect(publicResponse.text.replace(/^\uFEFF/, "")).toBe(preview.text);
  },
);
test("format declarations expose only protocols registered with the parser", () => {
  const factory = require("../protocols/ProtocolFactory").getProtocolFactory();
  for (const format of outputFormats)
    for (const prefix of format.protocols)
      expect(factory.isProtocolSupported(prefix)).toBe(true);
});

test.each([
  ["mihomo/1.19", "mihomo"], ["v2rayN/7.0", "v2ray"],
  ["Shadowrocket/2.2", "v2ray"], ["Surge iOS/5", "surge"],
  ["Shadowsocks/1", "shadowsocks"], ["Mozilla/5.0", "mihomo"],
])("one automatic URL serves %s as %s without mixing client caches", async (agent, format) => {
  const automatic = await request(app).get("/sample/auto").set("User-Agent", agent).expect(200);
  const fixed = await request(app).get("/sample/" + format).set("User-Agent", "Loon/3").expect(200);
  expect(automatic.text.replace(/^\uFEFF/, "")).toBe(fixed.text.replace(/^\uFEFF/, ""));
  expect(automatic.headers.vary).toContain("User-Agent");
  expect(automatic.headers["cache-control"]).toContain("no-store");
  expect(automatic.headers["x-subscription-format"]).toBe(format);
});

test("automatic errors remain uncached while existing plain links keep their format", async () => {
  const blocked = await request(app).get("/sample/auto").set("User-Agent", "Loon/3").expect(400);
  expect(blocked.headers["cache-control"]).toContain("no-store");
  const plain = await request(app).get("/sample").set("User-Agent", "Clash.Meta/1").expect(200);
  expect(plain.text).toMatch(/^ss:\/\//);
});
