const { formats } = require("../../config/output-formats.json");
const byKey = new Map(
  formats.map((format) => [format.key, Object.freeze(format)]),
);
function outputFormat(key) {
  return byKey.get(key);
}
module.exports = {
  outputFormat,
  outputFormats: Object.freeze([...byKey.values()]),
};
