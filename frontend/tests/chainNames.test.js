import { describe, it, expect } from "vitest";
import { chainName } from "../src/utils/chainNames";

describe("readable chain labels", () => {
  const inventory = [{ id: 1, name: "香港" }, { id: 2, name: "日本" }, { id: 3, name: "美国" }];
  it("shows every hop and multi-candidate choices while preserving custom names", () => {
    const chain = { name: "自动命名", autoName: true, stages: [{ nodeIds: [1] }, { nodeIds: [2] }, { nodeIds: [3] }] };
    expect(chainName(chain, inventory)).toBe("香港 → 日本 → 美国");
    chain.stages = [{ nodeIds: [1, 2] }, { nodeIds: [3] }];
    expect(chainName(chain, inventory)).toBe("{香港 / 日本} → 美国");
    chain.autoName = false;
    chain.name = "工作用";
    expect(chainName(chain, inventory)).toBe("工作用");
  });
  it("updates legacy default labels and explains empty or deleted hops", () => {
    const chain = { name: "代理链 1", stages: [{ nodeIds: [] }, { nodeIds: [99] }] };
    expect(chainName(chain, inventory)).toBe("前置待选 → 已删除节点");
  });
});
