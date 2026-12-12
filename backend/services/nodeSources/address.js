const { domainToUnicode } = require("node:url");
const ApiError = require("../../utils/ApiError");

function resolveUrl(url, base) {
  try {
    const parsed = new URL(url, base);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      throw new Error();
    parsed.hash = "";
    return parsed.href;
  } catch {
    throw new ApiError(400, "import.invalid_url");
  }
}

function storedSourceAddress(source) {
  if (source.import_url) return source.import_url;
  try {
    return resolveUrl(source.legacy_key);
  } catch {
    // Older records can contain a display name instead of an address.
    return "";
  }
}

function importAddresses(input) {
  const items = Array.isArray(input) ? input : String(input || "").split(/\r?\n/);
  const addresses = new Map();
  items.forEach((item, index) => {
    const value = String(item || "").trim();
    if (!value) return;
    const url = resolveUrl(value);
    if (!addresses.has(url)) addresses.set(url, index);
  });
  if (!addresses.size) throw new ApiError(400, "import.url_required");
  return addresses;
}

function normalizeImportUrls(input) {
  return [...importAddresses(input).keys()];
}

function resolveImportSources(urls) {
  return urls.map((url) => {
    const address = new URL(url);
    const host = address.hostname.replace(/^www\./i, "");
    return { url, sourceName: domainToUnicode(host) || host, sourceUrl: address.origin + address.pathname };
  });
}

module.exports = { resolveUrl, storedSourceAddress, importAddresses, normalizeImportUrls, resolveImportSources };
