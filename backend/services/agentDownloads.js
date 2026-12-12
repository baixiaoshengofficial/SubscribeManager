const fs = require("node:fs/promises");
const path = require("node:path");

const agentDirectory = path.join(__dirname, "../../artifacts/agent");
const executableName = /^subscribemanager-agent-[a-z0-9-]+(?:\.exe)?$/;
const installerFiles = new Set(["install.sh", "install.ps1", "SHA256SUMS", "subscribemanager-agent.init"]);

async function hasAgentInstallers() {
  try {
    await Promise.all([...installerFiles].map(file => fs.access(path.join(agentDirectory, file))));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function agentDownloads(directory = agentDirectory) {
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(directory, "manifest.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const available = await Promise.all(manifest.map(async artifact => {
    if (!artifact || !executableName.test(artifact.filename)) return null;
    try {
      return (await fs.lstat(path.join(directory, artifact.filename))).isFile() ? artifact : null;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }));
  return available.filter(Boolean);
}

async function isReleaseFile(filename) {
  if (installerFiles.has(filename)) return true;
  return (await agentDownloads()).some(artifact => artifact.filename === filename);
}

module.exports = { agentDirectory, agentDownloads, hasAgentInstallers, isReleaseFile };
