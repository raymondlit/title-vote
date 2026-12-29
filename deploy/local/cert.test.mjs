// Run: node --test deploy/local/cert.test.mjs
import assert from "node:assert/strict";
import { X509Certificate, createPublicKey } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CA_VALID_DAYS, SERVER_VALID_DAYS, certHosts, ensureCertificates } from "./cert.mjs";
import { checkConfig } from "./env.mjs";

const DAY = 86_400_000;
const hosts = ["localhost", "127.0.0.1", "192.168.1.100"];
const fresh = () => mkdtempSync(join(tmpdir(), "certs-"));

test("server certificate is signed by the local root and covers every address", () => {
  const dir = fresh();
  const made = ensureCertificates(dir, hosts);
  const ca = new X509Certificate(made.caCert);
  const server = new X509Certificate(made.cert);
  assert.equal(made.changed, "ca-created");
  assert.equal(ca.ca, true);
  assert.equal(server.ca, false);
  assert.ok(server.verify(createPublicKey(made.caCert)));
  assert.ok(server.checkIssued(ca));
  assert.deepEqual(certHosts(made.cert), hosts);
  assert.ok(server.checkIP("192.168.1.100"));
  assert.ok(server.checkHost("localhost"));
  const days = (c) => Math.round((new Date(c.validTo) - new Date(c.validFrom)) / DAY);
  assert.equal(days(server), SERVER_VALID_DAYS + 1);
  assert.ok(days(server) <= 398);
  assert.equal(days(ca), CA_VALID_DAYS + 1);
  rmSync(dir, { recursive: true });
});

test("restart keeps both; a new address reissues only the server certificate", () => {
  const dir = fresh();
  const first = ensureCertificates(dir, hosts);
  const again = ensureCertificates(dir, hosts);
  assert.equal(again.changed, "none");
  assert.equal(again.cert, first.cert);
  const moved = ensureCertificates(dir, [...hosts, "10.0.0.8"]);
  assert.equal(moved.changed, "server-reissued");
  assert.equal(moved.caCert, first.caCert);
  assert.ok(certHosts(moved.cert).includes("10.0.0.8"));
  assert.ok(new X509Certificate(moved.cert).verify(createPublicKey(first.caCert)));
  rmSync(dir, { recursive: true });
});

test("server certificate is renewed before it expires, the root is kept", () => {
  const dir = fresh();
  const now = Date.now();
  const first = ensureCertificates(dir, hosts, now);
  assert.equal(ensureCertificates(dir, hosts, now + (SERVER_VALID_DAYS - 31) * DAY).changed, "none");
  const later = ensureCertificates(dir, hosts, now + (SERVER_VALID_DAYS - 29) * DAY);
  assert.equal(later.changed, "server-reissued");
  assert.equal(readFileSync(join(dir, "ca.crt"), "utf8"), first.caCert);
  rmSync(dir, { recursive: true });
});

test("HTTPS settings are validated", () => {
  const base = { BACKEND_URL: "http://127.0.0.1:8000", ANON_KEY: "a", SERVICE_ROLE_KEY: "b" };
  const check = (extra) => checkConfig({ ...base, ...extra }, { needServiceKey: true });
  assert.equal(check({}).config.https, false);
  assert.deepEqual(check({ HTTPS: "on" }).problems, []);
  assert.equal(check({ HTTPS: "on" }).config.httpsPort, 3443);
  assert.equal(check({ HTTPS: "maybe" }).problems.length, 1);
  assert.equal(check({ HTTPS: "on", HTTPS_PORT: "3000" }).problems.length, 1);
  assert.equal(check({ HTTPS: "on", HTTPS_CERT_FILE: "a.crt" }).problems.length, 1);
  assert.equal(check({ HTTPS: "on", HTTPS_HOSTS: "vote.lan, 10.0.0.9" }).config.httpsHosts.length, 2);
  assert.equal(check({ HTTPS: "on", HTTPS_HOSTS: "http://x" }).problems.length, 1);
});
