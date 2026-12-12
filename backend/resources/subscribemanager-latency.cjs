const net = require("node:net");
const { networkInterfaces } = require("node:os");
const { Resolver } = require("node:dns/promises");
const { execFile, spawn, spawnSync } = require("node:child_process");
const { domainToASCII } = require("node:url");
const fs = require("node:fs/promises");
const { createHash, randomBytes } = require("node:crypto");
const { homedir, tmpdir } = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { gunzipSync } = require("node:zlib");
const { setTimeout: delay } = require("node:timers/promises");

const globalIPv6 = new net.BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const reserved = new net.BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["168.63.129.16", 32],
]) reserved.addSubnet(prefix, bits);
for (const [prefix, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
]) reserved.addSubnet(prefix, bits, "ipv6");

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (!version) return false;
  const family = version === 6 ? "ipv6" : "ipv4";
  if (version === 6 && !globalIPv6.check(address, family)) return false;
  if (reserved.check(address, family)) return false;
  const local = new net.BlockList();
  for (const info of Object.values(networkInterfaces()).flat()) {
    if (info.family === `IPv${version}`) local.addAddress(info.address, family);
  }
  return !local.check(address, family);
}

async function resolvePublicAddresses(host) {
  if (net.isIP(host)) return isPublicAddress(host) ? [host] : [];
  const name = domainToASCII(host).replace(/\.$/, "");
  if (!name.includes(".") || name.length > 253 ||
      !name.split(".").every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return [];
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  const responses = await Promise.allSettled([resolver.resolve4(name), resolver.resolve6(name)]);
  const records = responses.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  if (!records.length) throw new Error("DNS");
  return records.map(addresses => addresses.find(isPublicAddress)).filter(Boolean);
}

const protocol = "sm-home-test-v1";
const probeUrl = "https://cp.cloudflare.com/generate_204";
const release = "v1.19.34";
const assets = {
  "linux-x64": ["linux-amd64-v1", "0c07340a01408d033dda4088ea2a4d82aeed7b2f84f7c046e93b6ff3290c"],
  "linux-arm64": ["linux-arm64", "daaf78a6240a282cdfd75bcbf98fe321f6bd52765cc29e79f344191198f0b50f"],
  "darwin-x64": ["darwin-amd64-v1", "84af3a9ffd4699e02f14b89859c58b4fc380f6a2135037c6e88e6822347ae657"],
  "darwin-arm64": ["darwin-arm64", "1a7a20eca63fbbaec90137717465bfde488d0db2a3a79b8fadebf9b2545b6e4c"],
  "win32-x64": ["windows-amd64-v1", "703e325bfeee582f874b06d054eaae55ab7c194645d1835411685aafa85da5ea"],
  "win32-arm64": ["windows-arm64", "076cb04a21377675bcf009b8d1dd83006ce2464aa537e37bce1faf6d3504f554"],
};
const proxyTypes = new Set(["ss", "socks5", "vmess", "vless", "trojan", "hysteria2", "tuic", "anytls"]);

async function ensureMihomo(signal) {
  if (process.env.MIHOMO_BIN) return process.env.MIHOMO_BIN;
  const windows = process.platform === "win32";
  const name = windows ? "mihomo.exe" : "mihomo";
  if (spawnSync(name, ["-v"], { stdio: "ignore", timeout: 5000 }).status === 0) return name;
  const asset = assets[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error("请安装适用于本机的 Mihomo，并设置 MIHOMO_BIN");
  const [platform, expected] = asset;
  const directory = path.join(homedir(), ".subscribemanager-speedtest", release);
  const bin = path.join(directory, name);
  try {
    await fs.access(bin);
    return bin;
  } catch {}
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = await fs.mkdtemp(path.join(directory, "download-"));
  try {
    process.stdout.write("正在下载 Mihomo 测速内核。\n");
    const filename = `mihomo-${platform}-${release}.${windows ? "zip" : "gz"}`;
    const url = `https://github.com/MetaCubeX/mihomo/releases/download/${release}/${filename}`;
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]) });
    if (!response.ok) throw new Error("Mihomo 下载失败，HTTP " + response.status);
    const archive = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(archive).digest("hex") !== expected) throw new Error("Mihomo 下载文件校验失败");
    const staged = path.join(temp, name);
    if (windows) {
      await fs.writeFile(path.join(temp, "core.zip"), archive);
      await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "Expand-Archive -LiteralPath core.zip -DestinationPath unpacked"], { cwd: temp, timeout: 30000, signal });
      const files = await fs.readdir(path.join(temp, "unpacked"));
      const executable = files.find(file => /^mihomo.*\.exe$/i.test(file));
      if (!executable) throw new Error("下载包中找不到 Mihomo");
      await fs.rename(path.join(temp, "unpacked", executable), staged);
    } else await fs.writeFile(staged, gunzipSync(archive, { maxOutputLength: 80 * 1024 * 1024 }), { mode: 0o700 });
    await fs.rename(staged, bin);
    return bin;
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}

function controllerPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 1500);
    child.once("close", () => { clearTimeout(timer); resolve(); });
    child.kill();
  });
}

async function runMihomo(bin, proxies, signal, testUrl = probeUrl) {
  const port = await controllerPort();
  const temp = await fs.mkdtemp(path.join(tmpdir(), "sm-speedtest-"));
  let child;
  try {
    const secret = randomBytes(32).toString("base64url");
    const config = {
      "external-controller": "127.0.0.1:" + port, secret, "allow-lan": false, "log-level": "error",
      "unified-delay": true, tun: { enable: false }, proxies, rules: ["MATCH,DIRECT"],
    };
    const file = path.join(temp, "config.json");
    await fs.writeFile(file, JSON.stringify(config), { mode: 0o600 });
    child = spawn(bin, ["-d", temp, "-f", file], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let logs = "";
    let startupError;
    child.stderr.on("data", chunk => { logs = (logs + chunk).slice(-1800); });
    child.once("error", error => { startupError = error; });
    const origin = "http://127.0.0.1:" + port;
    const headers = { Authorization: "Bearer " + secret };
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      if (startupError || child.exitCode !== null) break;
      signal.throwIfAborted();
      try {
        const response = await fetch(origin + "/version", { headers, signal: AbortSignal.timeout(800) });
        await response.body?.cancel();
        if (response.ok) { ready = true; break; }
      } catch {}
      await delay(150, undefined, { signal });
    }
    if (!ready) throw new Error(startupError?.message || logs || "Mihomo 未能启动");
    return await Promise.all(proxies.map(async proxy => {
      const params = new URLSearchParams({ url: testUrl, timeout: "5000", expected: "204" });
      try {
        const response = await fetch(origin + "/proxies/" + proxy.name + "/delay?" + params, {
          headers, signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]),
        });
        if (!response.ok) {
          await response.body?.cancel();
          return { status: response.status === 504 ? "timeout" : "unreachable" };
        }
        const data = await response.json();
        if (Number.isFinite(data.delay) && data.delay > 0) return { status: "ok", ms: data.delay };
      } catch (error) {
        if (error.name === "TimeoutError") return { status: "timeout" };
      }
      return { status: "unreachable" };
    }));
  } finally {
    if (child) await stopChild(child);
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function probeJob(bin, job, signal) {
  if (!Array.isArray(job.targets) || !job.targets.length || job.targets.length > 16)
    throw new Error("测速任务格式不正确");
  const resolved = new Map();
  const results = [];
  const allowed = await Promise.all(job.targets.map(async ({ nodeId, status, proxy }) => {
    if (status === "invalid" || !proxy || !proxyTypes.has(proxy.type) || proxy["dialer-proxy"] ||
        typeof proxy.server !== "string" || !Number.isInteger(proxy.port) || proxy.port < 1 || proxy.port > 65535) {
      results.push({ nodeId, status: "invalid" });
      return null;
    }
    const host = proxy.server.replace(/^\[|\]$/g, "");
    if (!resolved.has(host)) resolved.set(host, resolvePublicAddresses(host).catch(() => null));
    const addresses = await resolved.get(host);
    if (!addresses?.length) {
      results.push({ nodeId, status: addresses ? "restricted" : "unreachable" });
      return null;
    }
    const address = addresses[0];
    const config = { ...proxy, server: address, name: "node-" + nodeId };
    if (!net.isIP(host) && !config.servername && !config.sni) {
      if (["vmess", "vless"].includes(proxy.type) && proxy.tls) config.servername = host;
      if (["trojan", "anytls", "hysteria2", "tuic"].includes(proxy.type)) config.sni = host;
    }
    return { nodeId, proxy: config };
  }));
  const targets = allowed.filter(Boolean);
  if (targets.length) {
    const measured = await runMihomo(bin, targets.map(target => target.proxy), signal);
    targets.forEach((target, i) => results.push({ nodeId: target.nodeId, ...measured[i] }));
  }
  return results;
}

function watchConnection(url, ticket, bin, signal) {
  return new Promise(resolve => {
    const socket = new WebSocket(url, [protocol, "key." + ticket]);
    const controller = new AbortController();
    const abort = () => { controller.abort(); socket.close(); };
    let active = false;
    let connected = false;
    const deadline = setTimeout(() => { if (!connected) socket.close(); }, 12000);
    signal.addEventListener("abort", abort, { once: true });
    socket.addEventListener("open", () => {
      connected = true;
      clearTimeout(deadline);
      process.stdout.write("家用测速端已连接，等待网页下发任务。按 Ctrl+C 退出。\n");
    }, { once: true });
    socket.addEventListener("message", async event => {
      let job;
      try { job = JSON.parse(event.data); } catch { return; }
      if (job?.type !== "run" || typeof job.id !== "string" || active) return;
      active = true;
      try {
        const results = await probeJob(bin, job, controller.signal);
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "result", id: job.id, results }));
        if (!controller.signal.aborted) process.stdout.write(`已测试 ${results.length} 个代理节点。\n`);
      } catch (error) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "failed", id: job.id }));
          process.stderr.write((error.code || "Mihomo 测速失败") + "\n");
        }
      } finally { active = false; }
    });
    socket.addEventListener("close", event => {
      clearTimeout(deadline);
      controller.abort();
      signal.removeEventListener("abort", abort);
      resolve({ connected, code: event.code });
    }, { once: true });
  });
}

async function runClient(origin, ticket, signal) {
  const source = new URL(origin);
  if (source.protocol !== "https:" &&
      !(source.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(source.hostname)))
    throw new Error("请使用网页的 HTTPS 地址");
  if (!/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(ticket || ""))
    throw new Error("请复制网页提供的测速端连接命令");
  const url = new URL("/api/latency-device/socket", source.origin);
  url.protocol = source.protocol === "https:" ? "wss:" : "ws:";
  const bin = await ensureMihomo(signal);
  let wait = 1000;
  while (!signal.aborted) {
    const { connected, code } = await watchConnection(url, ticket, bin, signal);
    if (signal.aborted) return;
    if ([4001, 4002].includes(code)) throw new Error("此测速端已移除或在另一处连接");
    if (connected) wait = 1000;
    process.stdout.write("测速端连接已断开，正在重连。\n");
    await delay(wait, undefined, { signal });
    wait = Math.min(wait * 2, 30000);
  }
}

if (require.main === module) {
  const controller = new AbortController();
  for (const event of ["SIGINT", "SIGTERM"]) process.once(event, () => controller.abort());
  runClient(process.argv[2], process.argv[3], controller.signal).catch(error => {
    if (!controller.signal.aborted) {
      process.stderr.write((error.cause?.message || error.message) + "\n");
      process.exitCode = 1;
    }
  });
}

module.exports = { isPublicAddress, runMihomo, ensureMihomo, runClient };
