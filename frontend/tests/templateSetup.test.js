import { describe, expect, it } from "vitest";
import {
  importName,
  templateDestination,
  templateTitle,
} from "../src/utils/templateSetup";
describe("beginner template setup", () => {
  const template = {
    id: "template",
    builtin: { id: "acl-daily" },
    revision: 1,
    ruleSetIds: ["rules"],
  };
  it("shows the actual default destination, including an edited or imported template", () => {
    const edited = { ...template, name: "我的设置", revision: 2, defaultPolicy: "工作出口" };
    expect(templateDestination({ template: edited }, { defaultPolicy: "已解析出口" })).toBe("已解析出口");
    expect(templateDestination({ template: edited })).toBe("工作出口");
    expect(templateDestination({ template: { ...edited, defaultPolicy: "DIRECT" } })).toBe("直接连接");
    expect(templateDestination({ template: edited, error: "missing" })).toBe("");
    expect(templateDestination(null)).toBe("");
    expect(templateTitle(edited)).toBe("我的设置");
  });
  it("gives imported files and URLs readable names without requiring input", () => {
    expect(importName({ fileName: "日常规则.ini" })).toBe("日常规则");
    expect(
      importName({
        url: "https://github.com/user/rules/blob/main/baixiaosheng.toml?raw=true",
      }),
    ).toBe("百晓生模板");
    expect(importName({ name: "  我的模板  ", fileName: "test.ini" })).toBe(
      "我的模板",
    );
    expect(importName({})).toBe("导入模板");
  });
});
