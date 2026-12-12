// Reviewed alternatives for specific legacy URL patterns. These are domain
// routing choices, not equivalent implementations of full-URL matching.
const version = 2;
const mappings = [
  {
    original: "^https?:\\/\\/www\\.amazon\\.com\\/(Amazon-Video|gp\\/video)\\/",
    label: "Amazon 视频",
    type: "DOMAIN",
    value: "www.amazon.com",
    change:
      "按原国外媒体策略处理 www.amazon.com；Mihomo 无法检查加密网址路径，因此同一主机的其他页面也使用该策略。",
  },
  {
    original: "(Subject|HELO|SMTP)",
    label: "邮件服务",
    type: "DST-PORT",
    value: "25/465/587/110/995/143/993",
    change:
      "按原邮件用途匹配常用 SMTP、POP3、IMAP 端口，保留原策略组；不检查邮件内容，也不能识别使用其他端口的邮件。",
  },
  {
    original:
      "(.+.)?(torrent|announce.php?passkey=|tracker|BitTorrent|bt_key|ed2k|find_node|get_peers|info_hash|magnet:|peer_id=|xunlei)(..+)?",
    label: "BT 下载",
    type: "OR",
    value:
      "((DOMAIN-KEYWORD,tracker),(DOMAIN-KEYWORD,torrent),(PROCESS-NAME-REGEX,(?i)^(qbittorrent|transmission(-daemon|-qt|-gtk)?|deluge(d|-gtk)?|aria2c|utorrent|bittorrent)(\\.exe)?$))",
    change:
      "按 tracker / torrent 域名关键词或常见下载进程处理，保留原策略组；不再检查网址中的磁力和 tracker 参数。进程识别取决于客户端和系统权限。",
  },
  {
    original: "(.?)(xunlei|sandai|Thunder|XLLiveUD)(.)",
    label: "迅雷下载",
    type: "OR",
    value:
      "((DOMAIN-SUFFIX,xunlei.com),(DOMAIN-SUFFIX,sandai.net),(PROCESS-NAME-REGEX,(?i)^(thunder|xlliveud|xunlei)(\\.exe)?$))",
    change:
      "按迅雷相关域名和进程处理，保留原策略组；不再检查完整网址中的关键词。进程识别取决于客户端和系统权限。",
  },
  {
    original:
      "(api|ps|sv|offnavi|newvector|ulog.imap|newloc)(.map|).(baidu|n.shifen).com",
    label: "百度相关服务",
    value:
      "^(api|ps|sv|offnavi|newvector|ulog\\.imap|newloc)(\\.map)?\\.(baidu|n\\.shifen)\\.com$",
    change:
      "只匹配列出的百度服务域名；原表达式中的点按域名分隔符处理，不再匹配网址路径或其他位置的文字。",
  },
  {
    original:
      "(.+.|^)(360|so|qihoo|360safe|qhimg|360totalsecurity|yunpan).(cn|com)",
    label: "360 相关域名",
    value:
      "(^|\\.)(360|so|qihoo|360safe|qhimg|360totalsecurity|yunpan)\\.(cn|com)$",
    change:
      "只匹配这些 cn / com 域名及其子域名，不再匹配网址路径中的关键词；域名边界比原表达式更严格。",
  },
  {
    original: "(.+\\.|^)(360|so)\\.(cn|com)",
    label: "360 与 so 域名",
    value: "(^|\\.)(360|so)\\.(cn|com)$",
    change:
      "按 360.cn、360.com、so.cn、so.com 及其子域名分流，不再检查完整网址。",
  },
  {
    original: "assets\\d+\\.xboxlive\\.(com|cn)",
    label: "Xbox 资源域名",
    value: "^assets[0-9]+\\.xboxlive\\.(com|cn)$",
    change:
      "只匹配 assets 加数字的 xboxlive.com / cn 主机，不再匹配其他网址路径中出现的相同文字。",
  },
];
function proposalFor(rule) {
  if (rule.type !== "URL-REGEX" || rule.options?.length) return null;
  let mapping = mappings.find((item) => item.original === rule.value);
  if (!mapping) {
    // Literal host in an anchored HTTP URL. Reject regex host expressions and
    // credentials; arbitrary path/keyword patterns must not become catch-alls.
    const literal = rule.value.replace(/\\\//g, "/").replace(/\\\./g, ".");
    const match = literal.match(
      /^\^https?\??:\/\/([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)(?:[/$]|$)/,
    );
    if (
      match &&
      match[1]
        .split(".")
        .every((part) => !part.startsWith("-") && !part.endsWith("-"))
    )
      mapping = {
        label: "网址主机",
        type: "DOMAIN",
        value: match[1].toLowerCase(),
        change:
          "将固定网址主机转为域名规则，保留原策略组；该主机的其他路径和连接也会参与匹配。",
      };
  }
  if (!mapping) return null;
  return {
    id: rule.id,
    label: mapping.label,
    original: rule.value,
    target: rule.target,
    change:
      mapping.change +
      (mapping.type
        ? ""
        : " 此域名的所有连接都按原策略组处理，不再限于 HTTP 请求。"),
    replacement: { type: mapping.type || "DOMAIN-REGEX", value: mapping.value },
  };
}
function normalizeRule(rule) {
  if (rule.compatibility?.version === version && rule.type !== "URL-REGEX")
    return rule;
  const proposal = proposalFor(
    rule.compatibility?.original
      ? { ...rule, ...rule.compatibility.original }
      : rule,
  );
  if (!proposal) return rule;
  const result = {
    ...rule,
    ...proposal.replacement,
    unsupported: false,
    compatibility: {
      version,
      label: proposal.label,
      original: rule.compatibility?.original || {
        type: rule.type,
        value: rule.value,
        options: rule.options || [],
      },
      change: proposal.change,
    },
  };
  // These disabled flags were introduced by the bundled snapshot builder, not
  // by a user. The rule is now supported and should participate in routing.
  if (
    rule.enabled === false &&
    rule.disabledReason?.startsWith("Mihomo 不支持 URL-REGEX")
  ) {
    result.enabled = true;
    delete result.disabledReason;
  }
  return result;
}
function unsupportedReason(rule) {
  if (rule.type !== "URL-REGEX") return "当前 Mihomo 输出尚不支持此规则类型。";
  if (rule.value.includes("Amazon-Video"))
    return "依赖 Amazon 的视频网址路径；改成整个 amazon.com 会扩大范围，无法原样转换。";
  if (rule.value === "(Subject|HELO|SMTP)")
    return "按邮件相关文字匹配，无法确定域名；改为邮件端口会改变匹配范围。";
  if (rule.value.includes("torrent|") || rule.value.includes("Thunder|"))
    return "按下载网址或客户端关键词匹配，无法确定域名；端口和进程规则也不能原样替代。";
  return "完整网址匹配无法直接改成域名匹配，需人工检查匹配范围。";
}
module.exports = { version, proposalFor, normalizeRule, unsupportedReason };
