import { describe, it, expect } from "vitest";
import {
  websiteDomain,
  websiteRules,
  saveWebsiteRule,
  removeWebsiteRule,
} from "../src/utils/websiteRules";

describe("website rule form", () => {
  it("accepts domains and web URLs, normalizes IDNs, and uses only the hostname", () => {
    expect(websiteDomain(" EXAMPLE.com. ")).toBe("example.com");
    expect(websiteDomain("https://www.example.com:8443/video?id=1#top")).toBe(
      "www.example.com",
    );
    expect(websiteDomain("例子.中国")).toBe("xn--fsqu00a.xn--fiqs8s");
  });
  it.each([
    "",
    "example.com another.com",
    "https://name:password@example.com",
    "ftp://example.com",
    "1.2.3.4",
    "[::1]",
    "example.com,REJECT",
    "-bad.example.com",
    "localhost",
  ])("rejects invalid website input %s", (input) => {
    expect(() => websiteDomain(input)).toThrow();
  });
  it("shows editable domain rules and leaves advanced rules, custom targets and comments intact", () => {
    const text =
      "# my rules\nDOMAIN,example.com,DIRECT\nIP-CIDR,1.2.3.0/24,REJECT,no-resolve\nDOMAIN,other.com,专用节点\nDOMAIN-SUFFIX,test.com,代理选择";
    const rules = websiteRules(text);
    expect(rules.map((rule) => rule.index)).toEqual([1, 4]);
    const updated = saveWebsiteRule(
      text,
      { domain: "https://example.com/path", type: "DOMAIN", target: "REJECT" },
      rules[0],
    );
    expect(updated).toBe(
      text.replace("DOMAIN,example.com,DIRECT", "DOMAIN,example.com,REJECT"),
    );
    expect(removeWebsiteRule(updated, websiteRules(updated)[0])).toContain(
      "DOMAIN,other.com,专用节点",
    );
    expect(removeWebsiteRule(updated, websiteRules(updated)[0])).not.toContain(
      "DOMAIN,example.com",
    );
  });
  it("puts new exceptions before template/custom rules and updates duplicate matches rather than appending unreachable entries", () => {
    const text = "# retained\nDOMAIN-KEYWORD,video,DIRECT";
    expect(
      saveWebsiteRule(text, {
        domain: "video.example.com",
        target: "代理选择",
      }),
    ).toBe("DOMAIN-SUFFIX,video.example.com,代理选择\n" + text);
    const duplicate =
      "DOMAIN-SUFFIX,example.com,DIRECT\n# middle\nDOMAIN-SUFFIX,example.com,REJECT";
    expect(
      saveWebsiteRule(duplicate, { domain: "example.com", target: "代理选择" }),
    ).toBe("DOMAIN-SUFFIX,example.com,代理选择\n# middle");
  });
  it("refuses stale edits or deletions rather than modifying a different rule", () => {
    const [original] = websiteRules("DOMAIN,example.com,DIRECT");
    const changed = "DOMAIN,another.com,REJECT";
    expect(() =>
      saveWebsiteRule(
        changed,
        { domain: "example.com", target: "代理选择" },
        original,
      ),
    ).toThrow("发生变化");
    expect(() => removeWebsiteRule(changed, original)).toThrow("发生变化");
  });
});

it("keeps a specific website exception ahead of a broader exception regardless of entry order", () => {
  const suffix = { domain: "example.com", target: "DIRECT" };
  const login = { domain: "login.example.com", type: "DOMAIN", target: "REJECT" };
  const ordered = "DOMAIN,login.example.com,REJECT\nDOMAIN-SUFFIX,example.com,DIRECT";
  expect(saveWebsiteRule(saveWebsiteRule("", login), suffix)).toBe(ordered);
  expect(saveWebsiteRule(saveWebsiteRule("", suffix), login)).toBe(ordered);
});
