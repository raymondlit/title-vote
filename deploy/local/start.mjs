// Starts the packaged standalone server. Works from the package (./app) and from source (./dist/app).
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ensureCertificates, localHosts } from "./cert.mjs";
import { CERT_DIR, CONFIG_NAME, fail, loadConfig, probeBackend, requireNode } from "./env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const base = existsSync(join(here, "app")) ? here : join(here, "dist");
const entry = join(base, "app/server/index.mjs");

requireNode();
if (!existsSync(entry)) fail("尚未打包，请先在源码根目录执行：npm run build:local");
const config = loadConfig(join(here, CONFIG_NAME), { needServiceKey: true });

// The backend address and public key are compiled into the pages, so a changed value needs a rebuild.
const infoFile = join(base, "build-info.json");
if (existsSync(infoFile)) {
  const info = JSON.parse(readFileSync(infoFile, "utf8"));
  const keyHash = createHash("sha256").update(config.anonKey).digest("hex");
  if (info.backendUrl !== config.backendUrl || info.anonKeySha256 !== keyHash) {
    fail(
      `${CONFIG_NAME} 中的 BACKEND_URL 或 ANON_KEY 与打包时不一致（打包时为 ${info.backendUrl}）。\n` +
        "这两项修改后需要在源码根目录重新执行：npm run build:local",
    );
  }
}

// Probe first: the server itself may share or silently lose a port that is already taken.
function portFree(port, label, host = "0.0.0.0") {
  return new Promise((done) => {
    const probe = createServer();
    probe.once("error", (error) => {
      fail(
        error.code === "EADDRINUSE"
          ? `端口 ${port} 已被占用（系统可能已经在运行）。请关闭占用它的程序，或修改 ${CONFIG_NAME} 中的 ${label} 后重新启动。`
          : `无法使用端口 ${port}：${error.message}`,
      );
    });
    probe.listen(port, host, () => {
      const used = probe.address().port;
      probe.close(() => done(used));
    });
  });
}
await portFree(config.port, "PORT");

// With HTTPS on, the app listens on a private loopback port and this process fronts it on both
// the HTTP and HTTPS ports, so it can also hand out the root certificate for devices to install.
let tls = null;
let appPort = config.port;
if (config.https) {
  await portFree(config.httpsPort, "HTTPS_PORT");
  appPort = await portFree(0, "PORT", "127.0.0.1");
  if (config.certFile) {
    const at = (file) => (isAbsolute(file) ? file : join(here, file));
    for (const file of [config.certFile, config.keyFile]) {
      if (!existsSync(at(file))) fail(`找不到证书文件 ${at(file)}，请核对 ${CONFIG_NAME} 中的 HTTPS_CERT_FILE / HTTPS_KEY_FILE。`);
    }
    tls = { cert: readFileSync(at(config.certFile)), key: readFileSync(at(config.keyFile)), caCert: null, changed: "own" };
  } else {
    try {
      tls = ensureCertificates(join(here, CERT_DIR), localHosts(config.httpsHosts));
    } catch (error) {
      fail(`生成现场证书失败：${error.message}`);
    }
  }
}

Object.assign(process.env, {
  NODE_ENV: "production",
  HOST: tls ? "127.0.0.1" : "0.0.0.0",
  NITRO_HOST: tls ? "127.0.0.1" : "0.0.0.0",
  PORT: String(appPort),
  NITRO_PORT: String(appPort),
  // Server-side calls (relay, admin operations, session checks) use the internal address;
  // browsers keep the public BACKEND_URL compiled into the pages.
  SUPABASE_URL: config.internalUrl,
  SUPABASE_PUBLISHABLE_KEY: config.anonKey,
  SUPABASE_SERVICE_ROLE_KEY: config.serviceKey,
});

const internal = config.internalUrl !== config.backendUrl;
const unreachable = await probeBackend(config.internalUrl, config.anonKey);

await import(pathToFileURL(entry).href);

const CA_PATH = "/local-ca.crt";
if (tls) {
  const front = (scheme) => (req, res) => {
    if (tls.caCert && req.url?.split("?")[0] === CA_PATH) {
      res.writeHead(200, {
        "content-type": "application/x-x509-ca-cert",
        "content-disposition": 'attachment; filename="local-ca.crt"',
        "cache-control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : tls.caCert);
      return;
    }
    // This process is the edge: client-supplied forwarding headers are replaced, never trusted.
    const headers = { ...req.headers, "x-forwarded-proto": scheme, "x-forwarded-for": req.socket.remoteAddress ?? "" };
    const upstream = httpRequest(
      { host: "127.0.0.1", port: appPort, method: req.method, path: req.url, headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end("系统暂时无法响应，请稍后重试。");
    });
    req.on("aborted", () => upstream.destroy());
    req.pipe(upstream);
  };
  // The app closes itself on these signals; the front ports would otherwise keep the process alive.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => setTimeout(() => process.exit(0), 300));
  const listen = (server, port) =>
    new Promise((done, reject) => server.once("error", reject).listen(port, "0.0.0.0", done));
  try {
    await listen(createHttpServer(front("http")), config.port);
    await listen(createHttpsServer({ cert: tls.cert, key: tls.key }, front("https")), config.httpsPort);
  } catch (error) {
    fail(`无法启动访问端口：${error.message}`);
  }
}

const ips = Object.values(networkInterfaces())
  .flat()
  .filter((item) => item && item.family === "IPv4" && !item.internal)
  .map((item) => item.address);
console.log("\n[本地部署] 系统已启动");
if (tls) {
  console.log(`  本机访问：https://localhost:${config.httpsPort}`);
  for (const ip of ips) console.log(`  局域网访问（评委设备、大屏）：https://${ip}:${config.httpsPort}`);
  if (tls.caCert) {
    const first = ips[0] ?? "localhost";
    console.log(`  各设备首次使用前安装本地根证书：用浏览器打开 http://${first}:${config.port}${CA_PATH}`);
    const note = {
      "ca-created": "已生成新的本地根证书，每台设备需安装一次。",
      "ca-replaced": "本地根证书已失效并重新生成，所有设备需要重新安装。",
      "server-reissued": "本机地址有变化或证书临近到期，已自动换发；已安装过根证书的设备无需任何操作。",
    }[tls.changed];
    if (note) console.log(`  [证书] ${note}`);
  } else {
    console.log("  [证书] 正在使用 config.local 指定的自有证书。");
  }
  console.log(`  未安装证书的设备仍可使用：http://${ips[0] ?? "localhost"}:${config.port}`);
} else {
  console.log(`  本机访问：http://localhost:${config.port}`);
  for (const ip of ips) console.log(`  局域网访问（评委设备、大屏）：http://${ip}:${config.port}`);
}
console.log(`  后端转发地址：${config.internalUrl}${internal ? "（内网地址）" : ""}`);
if (unreachable) {
  console.log(
    `\n  [注意] 暂时连不上后端：${unreachable}。登录和投票要等后端可用后才能使用。\n` +
      `  请确认本地后端已启动，并核对 ${CONFIG_NAME} 中的 ${internal ? "BACKEND_INTERNAL_URL" : "BACKEND_URL"}；后端恢复后无需重启本系统。`,
  );
}
console.log("  关闭本窗口或按 Ctrl+C 即停止服务。\n");
