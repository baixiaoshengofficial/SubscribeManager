const surgePattern = /^[^=\r\n]+?=\s*(ss|shadowsocks|socks5?|vmess|trojan|vless|hysteria2|hy2|tuic|anytls)\s*,/im;
const yamlProxyList = /^\s*(?:proxies|Proxy)\s*:/m;

/**
 * 检测订阅格式
 * @param {string} content 订阅内容
 * @returns {string} 格式类型: 'universal', 'clash', 'surge', 'shadowsocks', 'unknown'
 */
function detectSubscriptionFormat(content) {
  const trimmed = content.trim();

  // 检测 Clash YAML 格式
  if (yamlProxyList.test(trimmed) || trimmed.includes('proxy-groups:')) {
    return 'clash';
  }

  // 检测 Surge 格式 (带 [Proxy] 标题)
  if (trimmed.includes('[Proxy]') || trimmed.includes('[Proxy Group]')) {
    return 'surge';
  }

  // 检测 Surge 逗号格式 (Type, Server, Port...)
  if (surgePattern.test(trimmed)) {
    return 'surge';
  }

  // 检测 Clash 逗号格式 (Type, Server, Port...)
  const clashPattern = /^\s*[\w\-\.]+\s*,\s*(ss|vmess|trojan|vless|hysteria2|hy2|tuic)\s*,/im;
  if (clashPattern.test(trimmed)) {
    return 'clash';
  }

  // 检测 Shadowsocks JSON 格式
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed.servers || parsed.proxies || Array.isArray(parsed)) {
        return 'shadowsocks';
      }
    } catch (e) {
      // 不是有效的 JSON
    }
  }

  // 检测通用格式 (包含协议前缀)
  const protocolPatterns = [
    /ss:\/\//i,
    /vless:\/\//i,
    /vmess:\/\//i,
    /trojan:\/\//i,
    /anytls:\/\//i,
    /hysteria2?:\/\//i,
    /tuic:\/\//i,
    /socks5?:\/\//i
  ];

  for (const pattern of protocolPatterns) {
    if (pattern.test(trimmed)) {
      return 'universal';
    }
  }

  // 可能是 Base64 编码的通用格式
  if (!trimmed.includes('://') && !trimmed.includes('{') && !trimmed.includes('[')) {
    return 'universal'; // 可能是 Base64
  }

  return 'unknown';
}

module.exports = { detectSubscriptionFormat, yamlProxyList, surgePattern };
