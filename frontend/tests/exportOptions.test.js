import { describe, expect, it } from "vitest";
import formats from "../../config/output-formats.json";
import { exportFormats, exportFormatGroups, restoreOutputFormat, outputContents, formatUnavailableReason } from "../src/utils/exportOptions";

describe("automatic links and fixed subscription formats", () => {
  it("defaults to automatic detection and keeps valid fixed choices", () => {
    for (const value of [null, undefined, "clash", "deleted"]) expect(restoreOutputFormat(value)).toBe("auto");
    for (const value of ["auto", "mihomo", "v2ray", "universal", "surge", "shadowsocks"]) expect(restoreOutputFormat(value)).toBe(value);
  });
  it("offers only implemented current formats without legacy conversion", () => {
    expect(exportFormatGroups.map(group => group.formats.map(format => format.key))).toEqual([
      ["mihomo"], ["universal", "v2ray", "surge", "shadowsocks"],
    ]);
    expect(exportFormats.some(format => format.key === "clash")).toBe(false);
  });
  it("describes output scope without separate network protection claims", () => {
    const full = formats.formats.find(format => format.key === "mihomo");
    expect(outputContents(full)).toBe("节点、分流规则、代理链");
    expect(outputContents(full)).not.toContain("DNS");
    expect(outputContents(formats.formats.find(format => format.key === "shadowsocks"))).toContain("仅 SS 节点");
  });
  it("allows native export when any compatible node remains without modifying the inventory", () => {
    const nodes = [{ id: 1, type: "vless", name: "example-vless", enabled: 1 }];
    const get = key => formats.formats.find(format => format.key === key);
    expect(formatUnavailableReason(get("surge"), nodes)).toBe("没有兼容节点");
    expect(formatUnavailableReason(get("surge"), [...nodes, { type: "ss" }])).toBe("");
    expect(formatUnavailableReason(get("mihomo"), nodes)).toBe("");
    expect(formatUnavailableReason(get("v2ray"), nodes)).toBe("");
    expect(formatUnavailableReason(get("shadowsocks"), nodes)).toBe("没有 SS 节点");
    expect(formatUnavailableReason(get("surge"), [{ ...nodes[0], enabled: 0 }, { type: "ss" }])).toBe("");
    expect(nodes).toEqual([{ id: 1, type: "vless", name: "example-vless", enabled: 1 }]);
  });
});
