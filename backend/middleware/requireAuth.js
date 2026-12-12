const sessionService = require("../services/sessionService");

function reject(req, res) {
  if (req.originalUrl.startsWith("/api/")) {
    return res.status(401).json({ error: { code: 401, message: "Unauthorized" } });
  }
  return res.redirect("/");
}

async function requireAuth(req, res, next) {
  if (!req.session?.sessionId) return reject(req, res);
  if (await sessionService.verifyAndRenewSession(req.session.sessionId)) return next();
  delete req.session.sessionId;
  return reject(req, res);
}

module.exports = requireAuth;
