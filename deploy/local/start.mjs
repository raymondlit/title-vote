// Starts the packaged standalone server. Works from the package (./app) and from source (./dist/app).
import { createHash } from "node:crypto";
import { createServer } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONFIG_NAME, fail, loadConfig, requireNode } from "./env.mjs";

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

Object.assign(process.env, {
  NODE_ENV: "production",
  HOST: "0.0.0.0",
  NITRO_HOST: "0.0.0.0",
  PORT: String(config.port),
  NITRO_PORT: String(config.port),
  SUPABASE_URL: config.backendUrl,
  SUPABASE_PUBLISHABLE_KEY: config.anonKey,
  SUPABASE_SERVICE_ROLE_KEY: config.serviceKey,
});

// Probe first: the server itself may share or silently lose a port that is already taken.
await new Promise((done) => {
  const probe = createServer();
  probe.once("error", (error) => {
    fail(
      error.code === "EADDRINUSE"
        ? `端口 ${config.port} 已被占用（系统可能已经在运行）。请关闭占用它的程序，或修改 ${CONFIG_NAME} 中的 PORT 后重新启动。`
        : `无法使用端口 ${config.port}：${error.message}`,
    );
  });
  probe.listen(config.port, "0.0.0.0", () => probe.close(done));
});

await import(pathToFileURL(entry).href);

const lan = Object.values(networkInterfaces())
  .flat()
  .filter((item) => item && item.family === "IPv4" && !item.internal)
  .map((item) => `http://${item.address}:${config.port}`);
console.log("\n[本地部署] 系统已启动");
console.log(`  本机访问：http://localhost:${config.port}`);
for (const url of lan) console.log(`  局域网访问（评委设备、大屏）：${url}`);
console.log("  关闭本窗口或按 Ctrl+C 即停止服务。\n");
