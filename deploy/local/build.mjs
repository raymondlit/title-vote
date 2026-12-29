// Builds the standalone Node server and assembles a self-contained package in deploy/local/dist.
// Usage (from the source root): npm run build:local
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CERT_DIR, CONFIG_NAME, fail, loadConfig, requireNode } from "./env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const dist = join(here, "dist");

requireNode();
const config = loadConfig(join(here, CONFIG_NAME), { needServiceKey: false });

const vite = join(root, "node_modules/vite/bin/vite.js");
if (!existsSync(vite)) fail("尚未安装依赖，请先在源码根目录执行：npm install");

// The hosted build pins its own target; a local package always targets a plain Node server.
const env = { ...process.env };
delete env["LOVABLE_SANDBOX"];
delete env["DEV_SERVER__PROJECT_PATH"];
delete env["LOVABLE_NITRO_PRESET"];
delete env["SERVER_PRESET"];
Object.assign(env, {
  NITRO_PRESET: "node-server",
  VITE_SUPABASE_URL: config.backendUrl,
  VITE_SUPABASE_PUBLISHABLE_KEY: config.anonKey,
  VITE_SUPABASE_PROJECT_ID: "local",
});

rmSync(join(root, ".output"), { recursive: true, force: true });
console.log("[本地部署] 正在打包，通常需要 1-3 分钟…");
const built = spawnSync(process.execPath, [vite, "build"], { cwd: root, env, stdio: "inherit" });
if (built.status !== 0) fail("打包失败，请查看上方的错误信息。");

const entry = join(root, ".output/server/index.mjs");
if (!existsSync(entry)) fail("打包完成但没有生成独立服务入口 .output/server/index.mjs。");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, ".output"), join(dist, "app"), { recursive: true });
for (const name of ["start.mjs", "env.mjs", "cert.mjs", "start.bat", "start.sh", "config.example", CONFIG_NAME]) {
  cpSync(join(here, name), join(dist, name));
}
// Keep the root certificate devices already trust when the package is rebuilt.
if (existsSync(join(here, CERT_DIR))) cpSync(join(here, CERT_DIR), join(dist, CERT_DIR), { recursive: true });
mkdirSync(join(dist, "database"), { recursive: true });
cpSync(join(root, "supabase/migrations"), join(dist, "database/1-supabase-migrations"), { recursive: true });
cpSync(join(root, "drizzle/migrations"), join(dist, "database/2-drizzle-migrations"), { recursive: true });
cpSync(join(here, "seed-admin.sql"), join(dist, "database/seed-admin.sql"));
cpSync(join(here, "README.md"), join(dist, "README.md"));
writeFileSync(
  join(dist, "build-info.json"),
  JSON.stringify(
    {
      builtAt: new Date().toISOString(),
      backendUrl: config.backendUrl,
      anonKeySha256: createHash("sha256").update(config.anonKey).digest("hex"),
    },
    null,
    2,
  ),
);

console.log(`\n[本地部署] 打包完成：${dist}`);
console.log("  整个 dist 文件夹可复制到任意装有 Node.js 的电脑上，");
console.log("  双击 start.bat（Windows）或执行 ./start.sh（Mac / Linux）即可启动。");
console.log("  注意：dist/config.local 含后端密钥，请勿外传。\n");
