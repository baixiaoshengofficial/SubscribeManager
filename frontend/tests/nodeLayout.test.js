import { describe, expect, it } from "vitest";
import { buildNodeGroups, droppedGroupOrder, droppedNodeOrder } from "../src/utils/nodeLayout";

const nodes = [
  { id: 1, name: "Alpha", type: "ss", source_id: 1, group_id: 1 },
  { id: 2, name: "Beta", type: "ss", source_id: 1, group_id: 1 },
  { id: 3, name: "Gamma", type: "ss", source_id: 2, group_id: 2 },
];

describe("node layout", () => {
  it("counts all group members while displaying only matches", () => {
    const groups = [{ id: 1, is_default: 1 }, { id: 2 }];
    const result = buildNodeGroups({ groups, nodes }, [], "group", "beta");
    expect(result.map(group => [group.total, group.nodes.map(node => node.id)]))
      .toEqual([[2, [2]], [1, []]]);
  });

  it("keeps all selected nodes in order when dropping into another group", () => {
    const result = droppedNodeOrder(nodes, [2, 1], "group", 1, { kind: "group", group: 2 });
    expect(result.map(node => [node.id, node.group_id])).toEqual([[3, 2], [1, 2], [2, 2]]);
  });

  it("changes source order only within the dragged node's source", () => {
    const before = droppedNodeOrder(nodes, [1, 3], "source", 1, {
      kind: "node", id: 2, after: true,
    });
    expect(before.map(node => node.id)).toEqual([2, 1, 3]);
    expect(droppedNodeOrder(nodes, [], "source", 1, { kind: "node", id: 3 })).toBeNull();
  });

  it("rejects drops onto rows removed during a drag", () => {
    expect(droppedNodeOrder(nodes, [], "group", 1, { kind: "node", id: 9, group: 2 })).toBeNull();
    expect(droppedGroupOrder([1, 2], 1, { id: 9 })).toBeNull();
  });
});
