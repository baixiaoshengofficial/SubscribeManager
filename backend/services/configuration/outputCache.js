const { compileMihomo } = require("./mihomoCompiler");
const crypto = require("node:crypto");

// Compiler behavior is part of the cache key, even when no user data changed.
const COMPILER_REVISION = "mihomo-14";
function outputSignature(snapshot) {
  return `${COMPILER_REVISION}:${crypto.createHash("sha256").update(JSON.stringify(snapshot)).digest("hex")}`;
}
function currentCompiler(row) {
  return row?.attempted_signature?.startsWith(`${COMPILER_REVISION}:`) || false;
}

function sourceSignature(snapshot) {
  const byId = new Map();
  for (const node of [...snapshot.inventory, ...snapshot.nodes]) {
    if (!node.source_missing && !node.source_excluded && node.enabled !== 0)
      byId.set(node.id, [node.id, node.original_link]);
  }
  const entries = [...byId.values()].sort(([left], [right]) => left - right);
  return crypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

function outputStatus(row) {
  return {
    available: Boolean(row?.content),
    current: Boolean(
      row?.content && row.signature === row.attempted_signature && !row.error,
    ),
    updatedAt: row?.updated_at || null,
    error: row?.error || null,
  };
}

async function refreshOutput(db, snapshot, signature, templatePlan) {
  const id = snapshot.subscription.id;
  const { value: revision } = await db.get(
    "SELECT value FROM configuration_revision WHERE id = 1",
  );
  let row = await db.get(
    "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
    [id],
  );
  if (row?.attempted_signature === signature) {
    if (row.input_revision !== revision)
      await db.run(
        "UPDATE subscription_outputs SET input_revision = ? WHERE subscription_id = ?",
        [revision, id],
      );
    return row;
  }
  let content, error;
  try {
    content = compileMihomo(snapshot, { templatePlan });
  } catch (e) {
    // Only validation failures are recoverable. A programming or database error
    // must reach the normal error handler rather than masquerading as bad input.
    if (e.statusCode !== 400) throw e;
    error = e.message;
  }
  const source = sourceSignature(snapshot);
  // A last-good configuration can survive unrelated settings errors. It
  // cannot survive a refresh that replaced or revoked its stored endpoints.
  if (!content && row?.source_signature !== source) row = null;
  await db.run(
    `INSERT INTO subscription_outputs (subscription_id, signature, attempted_signature, content, updated_at, input_revision, error, source_signature)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subscription_id) DO UPDATE SET signature = excluded.signature,
        attempted_signature = excluded.attempted_signature, content = excluded.content,
        updated_at = excluded.updated_at, input_revision = excluded.input_revision, error = excluded.error,
        source_signature = excluded.source_signature`,
    [
      id,
      content ? signature : row?.signature || null,
      signature,
      content || row?.content || null,
      content ? new Date().toISOString() : row?.updated_at || null,
      revision,
      error || null,
      content ? source : row?.content ? row.source_signature : null,
    ],
  );
  return db.get(
    "SELECT * FROM subscription_outputs WHERE subscription_id = ?",
    [id],
  );
}

module.exports = { refreshOutput, outputStatus, outputSignature, currentCompiler };
