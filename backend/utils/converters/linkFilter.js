// 过滤掉snell节点的函数
function filterSnellNodes(content) {
  if (!content?.trim()) return "";

  const keptLines = [];
  let removedAny = false;

  const linesWithEndings = content.match(/[^\n]*\n|[^\n]+$/g) || [];

  linesWithEndings.forEach((lineWithEnding) => {
    const newlineMatch = lineWithEnding.match(/\r?\n$/);
    const newline = newlineMatch ? newlineMatch[0] : "";
    const lineContent = lineWithEnding.replace(/\r?\n$/, "");
    const trimmedLine = lineContent.trim();

    if (!trimmedLine) {
      removedAny = true;
      return;
    }

    const scheme = trimmedLine.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1];
    const isSnell = scheme ? scheme.toLowerCase() === 'snell'
      : /^[^=]+=\s*snell\s*,/i.test(trimmedLine);
    if (!isSnell) {
      keptLines.push({ content: trimmedLine, newline });
    } else {
      removedAny = true;
    }
  });

  if (!removedAny) {
    return content;
  }

  return keptLines
    .map((line, index) => {
      const isLast = index === keptLines.length - 1;
      return line.content + (isLast ? "" : line.newline || "\n");
    })
    .join("");
}

// Apply declared protocol capabilities before either local or external
// conversion. Unknown legacy syntaxes remain for their existing parser.
const { formats } = require("../../../config/output-formats.json");
const knownProtocols = new Set(formats.flatMap(format => format.protocols));
function filterNodeLinksForFormat(content, key) {
  const format = formats.find(item => item.key === key);
  if (!content || format?.scope !== "nodes") return content;
  const lines = content.split(/\r?\n/);
  const kept = lines.filter(line => {
    const scheme = line.trim().match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1]?.toLowerCase();
    const prefix = `${scheme}://`;
    return !knownProtocols.has(prefix) || format.protocols.includes(prefix);
  });
  return kept.length === lines.length ? content : kept.join("\n");
}

module.exports = { filterSnellNodes, filterNodeLinksForFormat };
