const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { agentDownloads } = require("../services/agentDownloads");

test("the download catalog advertises only available native executables", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "sm-agent-downloads-"));
  const available = { id: "windows-arm64", filename: "subscribemanager-agent-windows-arm64.exe" };
  try {
    expect(await agentDownloads(directory)).toEqual([]);
    await fs.writeFile(path.join(directory, available.filename), "fixture");
    await fs.symlink(available.filename, path.join(directory, "subscribemanager-agent-linux-arm64"));
    await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify([
      available,
      { id: "missing", filename: "subscribemanager-agent-missing" },
      { id: "symlink", filename: "subscribemanager-agent-linux-arm64" },
      { id: "invalid", filename: "../manifest.json" },
    ]));
    expect(await agentDownloads(directory)).toEqual([available]);
  } finally {
    await fs.rm(directory, { force: true, recursive: true });
  }
});
