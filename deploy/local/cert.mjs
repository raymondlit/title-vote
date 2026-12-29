// Issues the on-site HTTPS certificates with node:crypto only; ships inside the package, so no dependencies.
// A local root certificate (installed once on each device) signs a short-lived server certificate
// that is reissued whenever this computer's addresses change, without touching the root.
import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";

const DAY = 86_400_000;
export const CA_VALID_DAYS = 3650;
// Apple devices reject server certificates valid for more than 398 days.
export const SERVER_VALID_DAYS = 390;
const RENEW_BEFORE_DAYS = 30;

function tlv(tag, ...parts) {
  const body = Buffer.concat(parts);
  let head;
  if (body.length < 0x80) head = Buffer.from([tag, body.length]);
  else {
    const size = [];
    for (let n = body.length; n > 0; n >>= 8) size.unshift(n & 0xff);
    head = Buffer.from([tag, 0x80 | size.length, ...size]);
  }
  return Buffer.concat([head, body]);
}
const seq = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
const octets = (buf) => tlv(0x04, buf);
function integer(buf) {
  let b = buf;
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  return tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
}
function oid(dotted) {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a * 40 + b];
  for (const value of rest) {
    const chunk = [value & 0x7f];
    for (let n = value >>> 7; n > 0; n >>>= 7) chunk.unshift((n & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}
function utcTime(date) {
  const p = (n) => String(n).padStart(2, "0");
  const text =
    p(date.getUTCFullYear() % 100) + p(date.getUTCMonth() + 1) + p(date.getUTCDate()) +
    p(date.getUTCHours()) + p(date.getUTCMinutes()) + p(date.getUTCSeconds()) + "Z";
  return tlv(0x17, Buffer.from(text, "ascii"));
}
function name(commonName) {
  const part = (id, value) => set(seq(oid(id), tlv(0x0c, Buffer.from(value, "utf8"))));
  return seq(part("2.5.4.10", "Local Deployment"), part("2.5.4.3", commonName));
}
function extension(id, critical, value) {
  return seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), octets(value));
}
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
const keyId = (publicKey) => createHash("sha1").update(publicKey.export({ type: "spki", format: "der" })).digest();
const isIPv4 = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) && host.split(".").every((n) => Number(n) <= 255);

function altNames(hosts) {
  return seq(
    ...hosts.map((host) =>
      isIPv4(host) ? tlv(0x87, Buffer.from(host.split(".").map(Number))) : tlv(0x82, Buffer.from(host, "ascii")),
    ),
  );
}

function issue({ subject, issuer, publicKey, signingKey, issuerPublicKey, days, isCa, hosts, now }) {
  // Backdated a day so a device whose clock runs slightly behind still accepts it.
  const notBefore = new Date(now - DAY);
  const notAfter = new Date(now + days * DAY);
  const extensions = [
    extension("2.5.29.19", true, isCa ? seq(tlv(0x01, Buffer.from([0xff]))) : seq()),
    extension("2.5.29.15", true, tlv(0x03, Buffer.from(isCa ? [0x01, 0x06] : [0x07, 0x80]))),
    extension("2.5.29.14", false, octets(keyId(publicKey))),
    extension("2.5.29.35", false, seq(tlv(0x80, keyId(issuerPublicKey)))),
  ];
  if (!isCa) {
    extensions.push(extension("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))));
    extensions.push(extension("2.5.29.17", false, altNames(hosts)));
  }
  const serial = randomBytes(16);
  serial[0] &= 0x7f;
  serial[0] |= 0x40;
  const tbs = seq(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_SHA256,
    name(issuer),
    seq(utcTime(notBefore), utcTime(notAfter)),
    name(subject),
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, seq(...extensions)),
  );
  const signature = sign("sha256", tbs, signingKey);
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature));
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
}

const newKey = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const keyPem = (key) => key.export({ type: "pkcs8", format: "pem" });

export function createCa(now = Date.now()) {
  const { publicKey, privateKey } = newKey();
  const label = `Local Deployment Root ${new Date(now).toISOString().slice(0, 10)}`;
  const cert = issue({
    subject: label, issuer: label, publicKey, signingKey: privateKey, issuerPublicKey: publicKey,
    days: CA_VALID_DAYS, isCa: true, hosts: [], now,
  });
  return { cert, key: keyPem(privateKey) };
}

export function createServerCert(ca, hosts, now = Date.now()) {
  const { publicKey, privateKey } = newKey();
  const caCert = new X509Certificate(ca.cert);
  const issuerName = /CN=([^\n]+)/.exec(caCert.subject)?.[1] ?? "Local Deployment Root";
  const cert = issue({
    subject: hosts.find(isIPv4) ?? hosts[0] ?? "localhost", issuer: issuerName, publicKey,
    signingKey: createPrivateKey(ca.key), issuerPublicKey: createPublicKey(ca.cert),
    days: SERVER_VALID_DAYS, isCa: false, hosts, now,
  });
  return { cert, key: keyPem(privateKey) };
}

/** Names a certificate answers for, from its subjectAltName. */
export function certHosts(pem) {
  const text = new X509Certificate(pem).subjectAltName ?? "";
  return text.split(",").map((item) => item.trim().replace(/^(DNS|IP Address):/, "")).filter(Boolean);
}
const expiresWithin = (pem, days, now) => new Date(new X509Certificate(pem).validTo).getTime() - now < days * DAY;

/** Addresses devices may type to reach this computer. */
export function localHosts(extra = []) {
  const ips = Object.values(networkInterfaces()).flat()
    .filter((item) => item && item.family === "IPv4" && !item.internal).map((item) => item.address);
  const host = hostname();
  const names = /^[A-Za-z0-9.-]+$/.test(host) ? [host, ...(host.includes(".") ? [] : [`${host}.local`])] : [];
  return [...new Set(["localhost", "127.0.0.1", ...ips, ...names, ...extra])];
}

/**
 * Loads the certificates in `dir`, creating or reissuing what is missing, expiring or
 * no longer covers `hosts`. `changed` tells the caller what to tell the operator.
 */
export function ensureCertificates(dir, hosts, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const files = { caCert: join(dir, "ca.crt"), caKey: join(dir, "ca.key"), cert: join(dir, "server.crt"), key: join(dir, "server.key") };
  const read = (file) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  let changed = "none";
  let ca = { cert: read(files.caCert), key: read(files.caKey) };
  let caUsable = false;
  try {
    caUsable = Boolean(ca.cert && ca.key) && !expiresWithin(ca.cert, RENEW_BEFORE_DAYS, now) &&
      createPublicKey(ca.cert).equals(createPublicKey(createPrivateKey(ca.key)));
  } catch { /* unreadable files are replaced */ }
  if (!caUsable) {
    changed = ca.cert ? "ca-replaced" : "ca-created";
    ca = createCa(now);
    writeFileSync(files.caCert, ca.cert);
    writeFileSync(files.caKey, ca.key, { mode: 0o600 });
  }
  let server = { cert: read(files.cert), key: read(files.key) };
  let serverUsable = false;
  try {
    const covered = new Set(certHosts(server.cert));
    serverUsable = changed === "none" && Boolean(server.key) && hosts.every((host) => covered.has(host)) &&
      !expiresWithin(server.cert, RENEW_BEFORE_DAYS, now) && new X509Certificate(server.cert).verify(createPublicKey(ca.cert));
  } catch { /* reissued below */ }
  if (!serverUsable) {
    if (changed === "none") changed = server.cert ? "server-reissued" : "server-created";
    server = createServerCert(ca, hosts, now);
    writeFileSync(files.cert, server.cert);
    writeFileSync(files.key, server.key, { mode: 0o600 });
  }
  return { ...server, caCert: ca.cert, changed, files };
}
