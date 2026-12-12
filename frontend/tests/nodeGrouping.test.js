import { describe, expect, it } from 'vitest';
import { buildNodeGroups } from '../src/utils/nodeLayout';

const sources = [{ id: 1, name: 'Airport' }, { id: 2, name: 'Airport' }];
const nodes = [
  { id: 1, name: 'A1', source_id: 1 },
  { id: 2, name: 'B1', source_id: 2 },
  { id: 3, name: 'A2', source_id: 1 },
  { id: 4, name: 'Manual' },
];

describe('source groups', () => {
  it('keeps same-name sources separate and preserves node order', () => {
    const groups = buildNodeGroups({ sources, nodes }, [], 'source', '');
    expect(groups.map(group => group.nodes.map(node => node.id))).toEqual([[1, 3], [2], [4]]);
  });

  it('keeps empty sources accessible for refresh and hides them when searching nodes', () => {
    const data = { sources, nodes: [nodes[0]] };
    expect(buildNodeGroups(data, [], 'source', '')).toHaveLength(2);
    expect(buildNodeGroups(data, [], 'source', 'a1').map(group => group.id)).toEqual(['source:1']);
  });

  it('includes a chain exactly once without adding an extra persisted group', () => {
    const chain = { id: 'route', name: 'A1 → B1', autoName: false };
    const groups = buildNodeGroups({ sources, nodes }, [chain], 'source', '');
    expect(groups.flatMap(group => group.chains.map(item => item.id))).toEqual(['route']);
    expect(groups.at(-1).id).toBe('manual');
  });
});
