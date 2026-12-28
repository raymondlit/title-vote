// Shared by build.mjs and start.mjs; copied into the package so it must stay dependency-free.
import { existsSync, readFileSync } from "node:fs";

export const CONFIG_NAME = "config.local";

export function fail(message) {
  console.error(`\n[本地部署] ${message}\n`);
  process.exit(1);
}

export function requireNode() {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  const ok = major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19);
  if (!ok) fail(`需要 Node.js 20.19 或 22.12 以上版本，当前为 ${process.versions.node}。`);
}

export function parseConfig(text) {
  const out = {};
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && /^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, at).trim()] = value;
  }
  return out;
}

/** Returns the validated config, or a list of problems in the user's words. */
export function checkConfig(raw, { needServiceKey }) {
  const problems = [];
  const backendUrl = (raw["BACKEND_URL"] ?? "").replace(/\/+$/, "");
  let parsed = null;
  try {
    parsed = new URL(backendUrl);
  } catch {
    /* reported below */
  }
  if (!parsed || !/^https?:$/.test(parsed.protocol)) {
    problems.push("BACKEND_URL 须为 http:// 或 https:// 开头的完整地址");
  }
  const anonKey = raw["ANON_KEY"] ?? "";
  if (!anonKey) problems.push("ANON_KEY 未填写");
  const serviceKey = raw["SERVICE_ROLE_KEY"] ?? "";
  if (needServiceKey && !serviceKey) problems.push("SERVICE_ROLE_KEY 未填写");
  if (serviceKey && serviceKey === anonKey) {
    problems.push("SERVICE_ROLE_KEY 与 ANON_KEY 相同，请分别填写后端 .env 中的两项");
  }
  const portText = raw["PORT"] || "3000";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    problems.push("PORT 须为 1-65535 之间的整数");
  }
  return { problems, config: { backendUrl, anonKey, serviceKey, port } };
}

export function loadConfig(file, options) {
  if (!existsSync(file)) {
    fail(`找不到配置文件 ${file}\n请把同目录下的 config.example 复制为 ${CONFIG_NAME} 并填写。`);
  }
  const { problems, config } = checkConfig(parseConfig(readFileSync(file, "utf8")), options);
  if (problems.length) fail(`${file} 填写有误：\n  - ${problems.join("\n  - ")}`);
  return config;
}
