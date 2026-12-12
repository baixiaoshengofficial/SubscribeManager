const { downloadText } = require("../utils/templates/download");

async function loadTemplate(templateUrl) {
  const content = await downloadText(templateUrl);
  return { content, length: content.length };
}
module.exports = { loadTemplate };
