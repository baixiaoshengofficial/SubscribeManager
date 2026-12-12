const { buildSubconvertApiUrl } = require("../utils/converters/urlHandler");
const { fetchUrl } = require("../utils/httpClient");
const logger = require("../utils/logger");

// 为反向代理的请求行限制预留空间，长度包含编码后的全部参数。
const MAX_SUBCONVERT_URL_BYTES = 4096;

async function callSubconverter(
  subconvertUrl,
  subscriptionUrl,
  format,
  customTemplateUrl,
  directUrl = null,
) {
  const inlineUrl = buildSubconvertApiUrl(
    subconvertUrl,
    null,
    format,
    customTemplateUrl,
    directUrl,
  );
  const sourceUrl = subscriptionUrl
    ? buildSubconvertApiUrl(
        subconvertUrl,
        null,
        format,
        customTemplateUrl,
        subscriptionUrl,
      )
    : inlineUrl;
  const fullUrl =
    Buffer.byteLength(inlineUrl, "utf8") > MAX_SUBCONVERT_URL_BYTES
      ? sourceUrl
      : inlineUrl;
  logger.debug("Subconvert API request prepared", {
    urlLength: Buffer.byteLength(fullUrl, "utf8"),
  });

  try {
    return await fetchUrl(fullUrl);
  } catch (error) {
    // 某些代理的限制更小；即使内联请求未达到阈值，414 也改为短订阅链接重试。
    if (error.statusCode === 414 && sourceUrl !== fullUrl) {
      return fetchUrl(sourceUrl);
    }
    throw error;
  }
}

module.exports = { callSubconverter };
