import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { applyValues, generateSecrets, signKey } from "./gen-keys.mjs";

test("API keys are HS256 tokens signed by the generated secret, with the right role", () => {
  const s = generateSecrets(1_800_000_000);
  for (const [name, role] of [["ANON_KEY", "anon"], ["SERVICE_ROLE_KEY", "service_role"]]) {
    const [head, body, signature] = s[name].split(".");
    assert.equal(createHmac("sha256", s.JWT_SECRET).update(`${head}.${body}`).digest("base64url"), signature);
    assert.deepEqual(JSON.parse(Buffer.from(head, "base64url")), { alg: "HS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(body, "base64url"));
    assert.equal(claims.role, role);
    assert.equal(claims.exp - claims.iat, 10 * 365 * 86400);
  }
  assert.notEqual(s.ANON_KEY, s.SERVICE_ROLE_KEY);
  assert.ok(s.JWT_SECRET.length >= 32);
});

test("payload carries the role, issuer and expiry", () => {
  const token = signKey("anon", "s3cret", 1_700_000_000, 5);
  assert.equal(token.split(".")[1], Buffer.from('{"role":"anon","iss":"supabase","iat":1700000000,"exp":1857680000}').toString("base64url"));
});

test("replaces only the named lines and keeps Windows line endings", () => {
  const src = "# c\r\nJWT_SECRET=old\r\nOTHER=keep\r\nANON_KEY=a$1b\r\n";
  const { text, missing } = applyValues(src, { JWT_SECRET: "n$&w", ANON_KEY: "x", NOPE: "1" });
  assert.equal(text, "# c\r\nJWT_SECRET=n$&w\r\nOTHER=keep\r\nANON_KEY=x\r\n");
  assert.deepEqual(missing, ["NOPE"]);
});
