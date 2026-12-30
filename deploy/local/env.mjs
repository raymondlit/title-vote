// Shared by build.mjs and start.mjs; copied into the package so it must stay dependency-free.
import { existsSync, readFileSync } from "node:fs";

export const CONFIG_NAME = "config.local";
// Ends in .local so the private keys inside stay out of the source repository.
export const CERT_DIR = "certs.local";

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
  // Optional: the address this server itself uses to reach the backend (loopback or container name).
  const internalRaw = (raw["BACKEND_INTERNAL_URL"] ?? "").replace(/\/+$/, "");
  let internalOk = !internalRaw;
  try {
    const u = new URL(internalRaw);
    internalOk = /^https?:$/.test(u.protocol) && (u.pathname === "/" || u.pathname === "") && !u.search;
  } catch {
    /* reported below */
  }
  if (!internalOk) {
    problems.push("BACKEND_INTERNAL_URL 须为 http:// 或 https:// 开头的地址且不带路径（如 http://127.0.0.1:8000），不需要时请留空");
  }
  const internalUrl = internalRaw || backendUrl;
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
  const httpsText = (raw["HTTPS"] ?? "").toLowerCase();
  const https = ["on", "true", "1", "yes"].includes(httpsText);
  if (!https && !["", "off", "false", "0", "no"].includes(httpsText)) problems.push("HTTPS 只能填 on 或 off");
  const httpsPortText = raw["HTTPS_PORT"] || "3443";
  const httpsPort = Number(httpsPortText);
  if (!/^\d+$/.test(httpsPortText) || httpsPort < 1 || httpsPort > 65535) {
    problems.push("HTTPS_PORT 须为 1-65535 之间的整数");
  } else if (https && httpsPort === port) {
    problems.push("HTTPS_PORT 不能与 PORT 相同");
  }
  const certFile = raw["HTTPS_CERT_FILE"] ?? "";
  const keyFile = raw["HTTPS_KEY_FILE"] ?? "";
  if (Boolean(certFile) !== Boolean(keyFile)) {
    problems.push("HTTPS_CERT_FILE 与 HTTPS_KEY_FILE 须同时填写或同时留空");
  }
  const httpsHosts = (raw["HTTPS_HOSTS"] ?? "").split(/[,，\s]+/).filter(Boolean);
  if (httpsHosts.some((host) => !/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host))) {
    problems.push("HTTPS_HOSTS 只填域名或 IP，多个用逗号分隔，不带 http:// 和端口");
  }
  return {
    problems,
    config: { backendUrl, internalUrl, anonKey, serviceKey, port, https, httpsPort, certFile, keyFile, httpsHosts },
  };
}

/** Asks the backend's sign-in service for its health; resolves to null when fine, else a reason. */
export async function probeBackend(url, anonKey, timeoutMs = 5000) {
  try {
    const res = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: anonKey },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return null;
    if (res.status === 401 || res.status === 403) return `后端拒绝了 ANON_KEY（HTTP ${res.status}）`;
    return `后端返回 HTTP ${res.status}`;
  } catch (error) {
    const inner = error?.cause;
    const cause = inner?.code ?? inner?.errors?.[0]?.code ?? (error?.name === "TimeoutError" ? "TimeoutError" : "");
    if (cause === "TimeoutError") return "连接超时";
    if (cause === "ECONNREFUSED") return "连接被拒绝，后端可能尚未启动";
    if (String(cause).includes("CERT") || String(cause).includes("SELF_SIGNED")) return "证书不受信任";
    return `无法连接${cause ? `（${cause}）` : ""}`;
  }
}

export function loadConfig(file, options) {
  if (!existsSync(file)) {
    // Notepad's "Save as" silently appends .txt, and Windows hides the extension.
    if (existsSync(`${file}.txt`)) {
      fail(`找到了 ${file}.txt，但文件名应为 ${CONFIG_NAME}（记事本另存时自动加了 .txt）。\n请把它改名为 ${CONFIG_NAME} 后重试。`);
    }
    fail(`找不到配置文件 ${file}\n请把同目录下的 config.example 复制为 ${CONFIG_NAME} 并填写。`);
  }
  const { problems, config } = checkConfig(parseConfig(readFileSync(file, "utf8")), options);
  if (problems.length) fail(`${file} 填写有误：\n  - ${problems.join("\n  - ")}`);
  return config;
}
