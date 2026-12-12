import { describe, expect, it } from "vitest";
import { chainNodeReason, chainNodeDisabled } from "../src/utils/chainCapabilities";

describe("chain node capabilities", () => {
  it("rejects unsupported chain choices while allowing existing selections to be removed", () => {
    const hy2 = { id: 1, original_link: "hy2://example@example.com:443" };
    expect(chainNodeReason(hy2)).toBe("此协议暂不支持代理链");
    expect(chainNodeDisabled(hy2, [])).toBe(true);
    expect(chainNodeDisabled(hy2, [1])).toBe(false);
    expect(chainNodeReason({ type: "SOCKS5" })).toBe("");
    expect(chainNodeDisabled({ id: 2, enabled: 0, type: "ss" }, [])).toBe(true);
    expect(chainNodeDisabled({ id: 2, type: "ss" }, [])).toBe(false);
  });
});
