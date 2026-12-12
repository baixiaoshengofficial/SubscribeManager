const { compileMihomo } = require("./configuration/mihomoCompiler");
const { subscription, readWorkspace, currentContent } = require("./workspace/queries");
const { saveSettings } = require("./workspace/settings");
const { changeGroup, saveLayout, sortNodes, nodeSpeedReadings, batchNodes } = require("./workspace/nodes");

module.exports = {
  subscription, readWorkspace, currentContent, compileMihomo, saveSettings,
  changeGroup, saveLayout, sortNodes, nodeSpeedReadings, batchNodes,
};
