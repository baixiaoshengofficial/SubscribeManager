const { normalizeUrl } = require("./sourceSyntax");

async function downloadText(
  address,
  {
    signal, limit = 10 * 1024 * 1024, resolveUrl = normalizeUrl,
    userAgent = "SubscribeManager-TemplateImporter",
  } = {},
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 20000);
  try {
    let url = resolveUrl(address);
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/plain, application/yaml, */*",
          "User-Agent": userAgent,
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) throw new Error("重定向缺少目标地址");
        url = resolveUrl(location, url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) {
          controller.abort();
          throw new Error("资源超过 10 MB 上限");
        }
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString("utf8");
    }
    throw new Error("重定向次数过多");
  } catch (error) {
    if (error.name === "AbortError" || error.name === "TimeoutError")
      throw new Error(signal?.aborted ? "导入已取消或超时" : "下载超时");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
module.exports = { downloadText };
