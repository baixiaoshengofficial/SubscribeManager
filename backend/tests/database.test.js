jest.mock('../config', () => ({
  databasePath: '/tmp/subscribe-manager-test/subscriptions.db'
}));

jest.mock('node:fs', () => ({
  existsSync: jest.fn(() => true),
  mkdirSync: jest.fn()
}));

const mockDb = {
  exec: jest.fn(),
  all: jest.fn(),
  get: jest.fn()
};

jest.mock('sqlite', () => ({
  open: jest.fn(async () => mockDb)
}));

describe('database initialization', () => {
  beforeEach(() => {
    jest.resetModules();
    mockDb.exec.mockReset();
    mockDb.all.mockReset();
    mockDb.get.mockReset();
    mockDb.all.mockResolvedValue([
      { name: 'subconvert_api' },
      { name: 'subconvert_url' }
    ]);
    mockDb.exec.mockResolvedValue();
  });

  it('uses PRAGMA rows to migrate subconvert_api into subconvert_url', async () => {
    const { initializeDatabase } = require('../database');

    await initializeDatabase();

    expect(mockDb.all).toHaveBeenCalledWith('PRAGMA table_info(subscriptions)');
    expect(mockDb.exec).toHaveBeenCalledWith(
      'UPDATE subscriptions SET subconvert_url = subconvert_api WHERE subconvert_url IS NULL AND subconvert_api IS NOT NULL'
    );
  });

  it('carries forward the recorded rule-set IDs from older installations', async () => {
    mockDb.get.mockResolvedValue({ name: 'seeded_rule_sets' });
    const { initializeDatabase } = require('../database');

    await initializeDatabase();

    expect(mockDb.exec).toHaveBeenCalledWith(
      "INSERT OR IGNORE INTO seeded_library_resources (kind, id) SELECT 'ruleset', id FROM seeded_rule_sets"
    );
  });
});
