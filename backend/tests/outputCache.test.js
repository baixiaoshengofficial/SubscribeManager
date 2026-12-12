const sqlite3 = require("sqlite3");
const { open } = require("sqlite");
jest.mock("../services/configuration/mihomoCompiler", () => ({
  compileMihomo: jest.fn(),
}));
const { compileMihomo } = require("../services/configuration/mihomoCompiler");
const {
  refreshOutput,
  outputStatus,
} = require("../services/configuration/outputCache");
let db;
const snapshot = { subscription: { id: 1 }, nodes: [], inventory: [] };
beforeEach(async () => {
  compileMihomo.mockReset();
  db = await open({ filename: ":memory:", driver: sqlite3.Database });
  await db.exec(`
    CREATE TABLE configuration_revision (id INTEGER PRIMARY KEY, value INTEGER);
    INSERT INTO configuration_revision VALUES (1, 1);
    CREATE TABLE subscription_outputs (subscription_id INTEGER PRIMARY KEY, signature TEXT,
      attempted_signature TEXT, content TEXT, updated_at TEXT, input_revision INTEGER, error TEXT, source_signature TEXT);
  `);
});
afterEach(async () => db.close());

test("an unrelated write updates the cache revision without compiling the same input again", async () => {
  compileMihomo.mockReturnValue("valid configuration");
  const first = await refreshOutput(db, snapshot, "same-input");
  await db.run("UPDATE configuration_revision SET value = 2");
  await refreshOutput(db, snapshot, "same-input");
  expect(compileMihomo).toHaveBeenCalledTimes(1);
  const current = await db.get("SELECT * FROM subscription_outputs");
  expect(current.input_revision).toBe(2);
  expect(current.updated_at).toBe(first.updated_at);
  expect(outputStatus(current)).toMatchObject({
    current: true,
    available: true,
    error: null,
  });
});

test("failed validation is cached, retains the last valid content and automatically recovers", async () => {
  compileMihomo.mockReturnValueOnce("previous configuration");
  const first = await refreshOutput(db, snapshot, "old");
  compileMihomo.mockImplementationOnce(() => {
    throw Object.assign(new Error("请选择第二跳节点"), { statusCode: 400 });
  });
  const failed = await refreshOutput(db, snapshot, "incomplete");
  expect(failed.content).toBe(first.content);
  expect(failed.updated_at).toBe(first.updated_at);
  expect(outputStatus(failed)).toMatchObject({
    current: false,
    available: true,
    error: "请选择第二跳节点",
  });
  await refreshOutput(db, snapshot, "incomplete");
  expect(compileMihomo).toHaveBeenCalledTimes(2);
  compileMihomo.mockReturnValueOnce("corrected configuration");
  const recovered = await refreshOutput(db, snapshot, "corrected");
  expect(recovered.content).toBe("corrected configuration");
  expect(outputStatus(recovered)).toMatchObject({ current: true, error: null });
});

test("programming failures propagate and never replace the last working result", async () => {
  compileMihomo.mockReturnValueOnce("previous configuration");
  await refreshOutput(db, snapshot, "old");
  compileMihomo.mockImplementationOnce(() => {
    throw new TypeError("unexpected compiler failure");
  });
  await expect(refreshOutput(db, snapshot, "new")).rejects.toThrow(TypeError);
  expect((await db.get("SELECT * FROM subscription_outputs")).content).toBe(
    "previous configuration",
  );
});

test("a validation failure never serves the cached address of a replaced source node", async () => {
  const before = { ...snapshot, nodes: [{ id: 2, source_id: 3, original_link: "old source node" }] };
  compileMihomo.mockReturnValueOnce("previous with old address");
  await refreshOutput(db, before, "before-source-change");
  compileMihomo.mockImplementationOnce(() => {
    throw Object.assign(new Error("另一个分组仍有问题"), { statusCode: 400 });
  });
  const after = { ...snapshot, nodes: [{ id: 2, source_id: 3, original_link: "new source node" }] };
  const row = await refreshOutput(db, after, "after-source-change");
  expect(outputStatus(row)).toMatchObject({ available: false, current: false });
});

test.each([
  ["edited", [{ id: 2, original_link: "new" }]],
  ["disabled", [{ id: 2, original_link: "old", enabled: 0 }]],
  ["deleted", []],
])("a manual endpoint cannot survive a failed compile after it is %s", async (_, nodes) => {
  const before = { ...snapshot, nodes: [{ id: 2, original_link: "old" }] };
  compileMihomo.mockReturnValueOnce("previous");
  await refreshOutput(db, before, "before");
  compileMihomo.mockImplementationOnce(() => {
    throw Object.assign(new Error("invalid rules"), { statusCode: 400 });
  });
  const result = await refreshOutput(db, { ...snapshot, nodes }, "after");
  expect(result.content).toBeNull();
  expect(outputStatus(result)).toMatchObject({ available: false, current: false });
});
