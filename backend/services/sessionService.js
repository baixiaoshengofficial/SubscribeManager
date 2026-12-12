const { dbRun } = require('../utils/database/operations');

const SESSION_EXPIRY = 24 * 60 * 60 * 1000; // 24小时

async function createSession(sessionId, username) {
  const now = Date.now();
  const expiresAt = now + SESSION_EXPIRY;
  await dbRun("DELETE FROM sessions WHERE expires_at <= ?", [now]);
  await dbRun(
    'INSERT INTO sessions (session_id, username, expires_at) VALUES (?, ?, ?)',
    [sessionId, username, expiresAt]
  );
  return expiresAt;
}

async function deleteSession(sessionId) {
  await dbRun('DELETE FROM sessions WHERE session_id = ?', [sessionId]);
}

async function verifyAndRenewSession(sessionId) {
  const now = Date.now();
  const { changes } = await dbRun(
    "UPDATE sessions SET expires_at = ? WHERE session_id = ? AND expires_at > ?",
    [now + SESSION_EXPIRY, sessionId, now],
  );
  return changes === 1;
}

module.exports = {
  SESSION_EXPIRY,
  createSession,
  deleteSession,
  verifyAndRenewSession
};
