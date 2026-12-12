const { withTransaction } = require("../../utils/database/operations");
const { validateSubscriptionPath } = require("../../utils/helpers");
const { subscriptionPreferences } = require("../../utils/validators/subscriptionPreferences");
const { validateWorkspaceSettings } = require("../../utils/validators/workspaceSettings");
const { automaticChainName, chainName } = require("../configuration/chainNames");
const { subscription, readWorkspace, referencedNodeIds } = require("./queries");
const ApiError = require("../../utils/ApiError");
const fail = (message, status = 400) => { throw new ApiError(status, message); };

async function saveSettings(path, input) {
  const { settings, revision } = input;
  const nextPath = input.address === undefined ? path : input.address;
  if (nextPath !== path && (typeof nextPath !== "string" || !validateSubscriptionPath(nextPath)))
    fail("访问路径需为 5–50 位小写字母、数字或连字符，且不能使用保留路径");
  const preferences = input.preferences === undefined
    ? null : subscriptionPreferences(input.preferences);
  validateWorkspaceSettings(settings);
  return withTransaction(async (db) => {
    const sub = await subscription(path);
    const state = await db.get(
      "SELECT revision FROM subscription_workspaces WHERE subscription_id = ?",
      [sub.id],
    );
    if (revision !== (state?.revision || 0))
      fail("配置已在其他窗口修改，请刷新后重试", 409);
    if (nextPath !== path) {
      if (await db.get("SELECT id FROM subscriptions WHERE path = ?", [nextPath]))
        fail("这个订阅地址已被使用，请换一个", 409);
      await db.run("UPDATE subscriptions SET path = ? WHERE id = ?", [nextPath, sub.id]);
    }
    if (preferences) {
      // Update only submitted fields. Current editors never rewrite hidden
      // legacy conversion options; older API clients can still edit them.
      const entries = Object.entries(preferences);
      await db.run(
        `UPDATE subscriptions SET ${entries.map(([key]) => `${key} = ?`).join(", ")} WHERE id = ?`,
        [...entries.map(([key, value]) => key === "use_default_template" ? Number(value) : value), sub.id],
      );
    }
    const ids = referencedNodeIds({ chains: settings.chains.filter(automaticChainName) });
    const referenced = ids.size ? await db.all(
      "SELECT id, name FROM nodes WHERE id IN (SELECT value FROM json_each(?))",
      [JSON.stringify([...ids])],
    ) : [];
    const byId = new Map(referenced.map(node => [node.id, node]));
    const savedSettings = {
      ...settings,
      chains: settings.chains.map((chain) => automaticChainName(chain)
        ? { ...chain, autoName: true, name: chainName(chain, byId).slice(0, 80) }
        : chain),
    };
    await db.run(
      "INSERT INTO subscription_workspaces (subscription_id, settings, revision) VALUES (?, ?, 1) ON CONFLICT(subscription_id) DO UPDATE SET settings = excluded.settings, revision = revision + 1",
      [sub.id, JSON.stringify(savedSettings)],
    );
    return readWorkspace(nextPath);
  });
}

module.exports = { saveSettings };
