const { normalizeImportUrls, resolveImportSources } = require('../services/importService');
const ApiError = require('../utils/ApiError');

describe('ImportService URL normalization', () => {
  it('accepts multiple subscription URLs from an array', () => {
    expect(normalizeImportUrls([
      ' https://provider.example.com/a ',
      'https://provider.example.com/b',
      'https://provider.example.com/a'
    ])).toEqual([
      'https://provider.example.com/a',
      'https://provider.example.com/b'
    ]);
  });

  it('accepts multiple subscription URLs from newline text', () => {
    expect(normalizeImportUrls('https://provider.example.com/a\n\nhttps://provider.example.com/b')).toEqual([
      'https://provider.example.com/a',
      'https://provider.example.com/b'
    ]);
  });

  it('rejects an empty URL list', () => {
    expect(() => normalizeImportUrls('\n  \n')).toThrow(ApiError);
  });

  it('rejects invalid URLs', () => {
    expect(() => normalizeImportUrls(['https://provider.example.com/a', 'not-a-url'])).toThrow(ApiError);
    expect(() => normalizeImportUrls(['file:///tmp/subscription'])).toThrow(ApiError);
  });

  it('creates readable source names without retaining credentials in query parameters', () => {
    expect(resolveImportSources([
      'https://www.provider.example.com/sub/a?token=1',
      'https://provider.example.com/sub/b?token=2',
      'https://another.example.com/api'
    ])).toEqual([
      {
        url: 'https://www.provider.example.com/sub/a?token=1',
        sourceName: 'provider.example.com',
        sourceUrl: 'https://www.provider.example.com/sub/a'
      },
      {
        url: 'https://provider.example.com/sub/b?token=2',
        sourceName: 'provider.example.com',
        sourceUrl: 'https://provider.example.com/sub/b'
      },
      {
        url: 'https://another.example.com/api',
        sourceName: 'another.example.com',
        sourceUrl: 'https://another.example.com/api'
      }
    ]);
  });

  it('decodes internationalized provider domains for display', () => {
    expect(resolveImportSources(['https://xn--fiqs8s.example/sub'])[0].sourceName).toBe('中国.example');
  });
});
