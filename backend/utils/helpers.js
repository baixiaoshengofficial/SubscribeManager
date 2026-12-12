const crypto = require('crypto');

// 安全Base64解码
function safeBase64Decode(str) {
  if (typeof str !== "string" || /[^A-Za-z0-9+/=_-]/.test(str)) return str;
  return Buffer.from(str, "base64").toString("utf8");
}

function safeBase64Encode(str) {
  return Buffer.from(str).toString("base64");
}

// 安全的URL解码辅助函数
function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

// 生成安全的会话令牌
function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

// 验证订阅路径
function validateSubscriptionPath(path) {
  return /^[a-z0-9-]{5,50}$/.test(path) && !['assets', 'version'].includes(path);
}

module.exports = {
  safeBase64Decode,
  safeBase64Encode,
  safeDecodeURIComponent,
  safeUtf8Decode: safeDecodeURIComponent,
  generateSessionToken,
  validateSubscriptionPath
};
