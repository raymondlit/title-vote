// Generates the secrets of a fresh self-hosted backend and writes them into its .env, on any OS.
// Usage (from the source root): node deploy/local/gen-keys.mjs supabase-local/docker/.env
// Mirrors the backend's own utils/generate-keys.sh, which needs sh + openssl and so does not run in PowerShell.
import { createHmac, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_NAME, fail } from "./env.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const b64url = (input) => Buffer.from(input).toString("base64url");

/** HS256 token for one of the backend's two API roles. */
export function signKey(role, secret, issuedAt, years = 10) {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ role, iss: "supabase", iat: issuedAt, exp: issuedAt + years * 365 * 86400 }));
  const signature = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${signature}`;
}

export function generateSecrets(now = Math.floor(Date.now() / 1000)) {
  const hex = (bytes) => randomBytes(bytes).toString("hex");
  const b64 = (bytes) => randomBytes(bytes).toString("base64");
  const jwtSecret = b64(30);
  return {
    JWT_SECRET: jwtSecret,
    ANON_KEY: signKey("anon", jwtSecret, now),
    SERVICE_ROLE_KEY: signKey("service_role", jwtSecret, now),
    SECRET_KEY_BASE: b64(48),
    REALTIME_DB_ENC_KEY: hex(8),
    VAULT_ENC_KEY: hex(16),
    PG_META_CRYPTO_KEY: b64(24),
    LOGFLARE_PUBLIC_ACCESS_TOKEN: b64(24),
    LOGFLARE_PRIVATE_ACCESS_TOKEN: b64(24),
    S3_PROTOCOL_ACCESS_KEY_ID: hex(16),
    S3_PROTOCOL_ACCESS_KEY_SECRET: hex(32),
    MINIO_ROOT_PASSWORD: hex(16),
    POSTGRES_PASSWORD: hex(16),
    DASHBOARD_PASSWORD: hex(16),
  };
}

/** Replaces `NAME=...` lines, keeping every other line and the file's line endings. */
export function applyValues(text, values) {
  const missing = [];
  let out = text;
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^${name}=[^\\r\\n]*`, "m");
    if (line.test(out)) out = out.replace(line, () => `${name}=${value}`);
    else missing.push(name);
  }
  return { text: out, missing };
}

const REQUIRED = ["JWT_SECRET", "ANON_KEY", "SERVICE_ROLE_KEY", "POSTGRES_PASSWORD"];

function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const target = args.find((arg) => !arg.startsWith("--"));
  if (!target) fail("请指定本地后端的 .env 文件，例如：node deploy/local/gen-keys.mjs supabase-local/docker/.env");
  const envFile = resolve(target);
  if (!existsSync(envFile)) fail(`找不到 ${envFile}\n请先在后端的 docker 文件夹里把 .env.example 复制为 .env。`);

  // New secrets on a database that already holds data lock every service out of it.
  const data = join(dirname(envFile), "volumes/db/data");
  if (!force && existsSync(data) && readdirSync(data).length > 0) {
    fail(
      "本地后端已经初始化过（数据库里已有数据），重新生成密钥会导致后端无法连接数据库，已停止。\n" +
        "需要的两个密钥可直接从该 .env 的 ANON_KEY 和 SERVICE_ROLE_KEY 两行复制。",
    );
  }

  const secrets = generateSecrets();
  const { text, missing } = applyValues(readFileSync(envFile, "utf8"), secrets);
  const lost = REQUIRED.filter((name) => missing.includes(name));
  if (lost.length) fail(`${envFile} 中没有找到 ${lost.join("、")}，请确认它是从 .env.example 复制来的。`);
  copyFileSync(envFile, `${envFile}.old`);
  writeFileSync(envFile, text);
  console.log(`\n[本地部署] 已为本地后端生成全部密钥并写入 ${envFile}（原文件另存为 .env.old）。`);

  // Carry the two long keys into this system's config so nobody has to copy them by hand.
  const configFile = join(here, CONFIG_NAME);
  const fresh = !existsSync(configFile);
  const base = readFileSync(fresh ? join(here, "config.example") : configFile, "utf8");
  const wanted = { ANON_KEY: secrets.ANON_KEY, SERVICE_ROLE_KEY: secrets.SERVICE_ROLE_KEY };
  if (fresh) wanted.BACKEND_INTERNAL_URL = "http://127.0.0.1:8000";
  const config = applyValues(base, wanted);
  if (config.missing.length) {
    console.log(`  请手动把 .env 中的 ${config.missing.join("、")} 填入 ${configFile}。`);
  } else {
    writeFileSync(configFile, config.text);
    console.log(`  ANON_KEY 和 SERVICE_ROLE_KEY 已${fresh ? "写入新建的" : "更新到"} ${configFile}。`);
  }
  console.log("  这两个文件都含有密钥，请勿外传。接下来在后端的 docker 文件夹里执行：docker compose up -d\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
