import { describe, it, expect } from 'vitest';
import {
  FORMAT_PROTOCOL_SUPPORT,
  FORMAT_ORDER,
  PROTOCOL_LABELS,
  getAllProtocols,
  buildFormatMatrix,
} from '../src/utils/protocolMatrix.js';

describe('getAllProtocols', () => {
  it('returns a de-duplicated union of all client protocols', () => {
    const all = getAllProtocols();
    const unique = new Set(all);
    expect(all.length).toBe(unique.size);
    // universal is the superset
    FORMAT_PROTOCOL_SUPPORT.universal.forEach((p) => {
      expect(all).toContain(p);
    });
  });
});

describe('buildFormatMatrix', () => {
  it('produces one row per protocol with a flag per client', () => {
    const matrix = buildFormatMatrix();
    expect(matrix).toHaveLength(getAllProtocols().length);

    for (const row of matrix) {
      expect(row).toHaveProperty('protocol');
      expect(row).toHaveProperty('label');
      for (const client of FORMAT_ORDER) {
        expect(typeof row[client]).toBe('boolean');
      }
    }
  });

  it('marks support correctly for a known protocol', () => {
    const matrix = buildFormatMatrix();
    const ssRow = matrix.find((r) => r.protocol === 'ss://');
    expect(ssRow.label).toBe(PROTOCOL_LABELS['ss://']);
    expect(ssRow.mihomo).toBe(true);
    expect(ssRow.shadowsocks).toBe(true);
  });

  it('reflects unsupported protocol per client', () => {
    const matrix = buildFormatMatrix();
    const vlessRow = matrix.find((r) => r.protocol === 'vless://');
    // vless is not in surge list
    expect(vlessRow.surge).toBe(false);
    expect(vlessRow.mihomo).toBe(true);
  });

  it('lists AnyTLS for Mihomo, Surge and universal links', () => {
    const matrix = buildFormatMatrix();
    const anytlsRow = matrix.find((r) => r.protocol === 'anytls://');

    expect(anytlsRow).toMatchObject({
      label: 'AnyTLS',
      mihomo: true,
      surge: true,
      shadowsocks: false,
      universal: true,
    });
  });
});
