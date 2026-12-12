const request = require("supertest");
jest.mock("../config", () => ({
  databasePath: ":memory:", sessionSecret: "session-test", adminUsername: "test", adminPassword: "password",
}));
const { initializeDatabase, getDB } = require("../database");
const { createApp } = require("../app");

beforeAll(() => initializeDatabase());
afterAll(() => getDB().close());

test.each(["DELETE FROM sessions", "UPDATE sessions SET expires_at = 0"])(
  "session status follows API authorization after %s", async (sql) => {
    const browser = request.agent(createApp());
    await browser.post("/api/auth/login").send({ username: "test", password: "password" }).expect(200);
    await browser.get("/api/auth/me").expect(200);
    await getDB().run(sql);
    await browser.get("/api/auth/me").expect(401);
    await browser.get("/api/subscriptions").expect(401);
  },
);

test("anonymous visits do not allocate a session cookie", async () => {
  const response = await request(createApp()).get("/api/auth/me").expect(401);
  expect(response.headers["set-cookie"]).toBeUndefined();
});
