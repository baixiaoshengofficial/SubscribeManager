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
const {
  renderSubscriptionOutput,
} = require("../services/subscriptionOutputService");
const convert = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  generateSubscriptionContent.mockResolvedValue({
    nodes: "ss://example#Node",
    config: {
      subconvertApi: "https://converter.example/sub",
      customTemplate: "https://rules.example/template.ini",
      useDefaultTemplate: true,
    },
  });
  ConversionService.mockImplementation(() => ({ convert }));
  convert.mockResolvedValue("generated");
});
test("Mihomo previews use the applied snapshot rather than live nodes", async () => {
  currentContent.mockResolvedValue("applied");
  expect(await renderSubscriptionOutput("sample", "mihomo")).toBe("applied");
  expect(generateSubscriptionContent).not.toHaveBeenCalled();
});
test("node previews preserve plain and Base64 output", async () => {
  expect(await renderSubscriptionOutput("sample", "universal")).toBe(
    "ss://example#Node",
  );
  expect(
    Buffer.from(
      await renderSubscriptionOutput("sample", "v2ray"),
      "base64",
    ).toString(),
  ).toBe("ss://example#Node");
});
test("conversion reuses saved service, template and public origin", async () => {
  await renderSubscriptionOutput(
    "sample",
    "clash",
    undefined,
    "https://sub.example",
  );
  expect(convert).toHaveBeenCalledWith("ss://example#Node", "clash", {
    customTemplate: "https://rules.example/template.ini",
    subconvertUrl: "https://converter.example/sub",
    useDefaultTemplate: true,
    subscriptionUrl: "https://sub.example/sample",
    realBaseUrl: "https://sub.example",
  });
});
test("unsaved preview settings can disable the service without changing saved settings", async () => {
  await renderSubscriptionOutput(
    "sample",
    "clash",
    {
      subconvert_url: null,
      custom_template: null,
      use_default_template: false,
    },
    "https://sub.example",
  );
  expect(convert.mock.calls[0][2]).toMatchObject({
    subconvertUrl: null,
    customTemplate: null,
    useDefaultTemplate: false,
  });
});
test("unsupported formats and malformed options fail explicitly", async () => {
  await expect(
    renderSubscriptionOutput("sample", "unknown"),
  ).rejects.toMatchObject({
    statusCode: 400,
  });
  await expect(
    renderSubscriptionOutput("sample", "clash", { subconvert_url: {} }),
  ).rejects.toMatchObject({ statusCode: 400 });
});

test.each(["universal", "v2ray", "surge", "shadowsocks"])("%s cannot produce a successful empty subscription", async format => {
  generateSubscriptionContent.mockResolvedValueOnce({ nodes: "", config: {} });
  await expect(renderSubscriptionOutput("sample", format)).rejects.toMatchObject({ statusCode: 400 });
});

test("empty external output is rejected before it can be offered as a subscription", async () => {
  convert.mockResolvedValueOnce("  ");
  await expect(renderSubscriptionOutput("sample", "surge")).rejects.toThrow("没有可导出的节点");
});

test("Surge filters VLESS before external conversion without changing the source subscription", async () => {
  const source = { nodes: "ss://example#SS\nvless://example#example-vless", config: {} };
  generateSubscriptionContent.mockResolvedValue(source);
  await renderSubscriptionOutput("sample", "surge");
  expect(convert.mock.calls[0][0]).toBe("ss://example#SS");
  expect(source.nodes).toContain("vless://example#example-vless");
  expect(await renderSubscriptionOutput("sample", "universal")).toBe(source.nodes);
});
