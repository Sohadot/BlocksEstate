import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function run(scenario, strict = true) {
  const program = `
    const scenario = ${JSON.stringify(scenario)};
    const policy = {
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "DENY",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "cf-ray": "fixture"
    };
    const html = '<link rel="canonical" href="https://blocksestate.com/"><meta property="og:image" content="https://blocksestate.com/social-preview.jpg">';
    globalThis.fetch = async (url) => {
      const image = url.endsWith("/social-preview.jpg");
      const headers = { ...policy, "content-type": image ? "image/jpeg" : "text/html" };
      if (image && scenario === "missing-image-header") delete headers["x-frame-options"];
      if (image && scenario === "missing-image-edge") delete headers["cf-ray"];
      if (scenario === "github-only") { delete headers["cf-ray"]; headers["x-github-request-id"] = "fixture"; }
      const bytes = scenario === "bad-jpeg" ? new Uint8Array([1, 2, 3, 4, 5]) : new Uint8Array([255, 216, 1, 2, 255, 217]);
      return new Response(image ? bytes : html, {status: 200, headers});
    };
    if (${strict}) process.argv.push("--require-cloudflare-edge", "--require-security-headers");
    await import("./scripts/check-live.mjs");
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", program], {encoding:"utf8"});
}

test("both response routes must satisfy strict policy; edge is not origin proof", () => {
  const result = run("valid");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /origin not established/);
  assert.match(result.stdout, /PASS — \/social-preview.jpg: response headers/);
  assert.doesNotMatch(result.stdout, /Cloudflare proxy → GitHub Pages/);
});
test("strict policy rejects absent security headers on image", () => {
  const result = run("missing-image-header");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\/social-preview.jpg: Security headers/);
});
test("strict policy rejects image without Cloudflare edge header", () => {
  const result = run("missing-image-edge");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\/social-preview.jpg: Cloudflare edge header absent/);
});
test("JPEG type without compatible payload fails", () => {
  const result = run("bad-jpeg");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JPEG start\/end markers/);
});
test("non-strict run warns on incomplete policy without claiming direct origin", () => {
  const result = run("github-only", false);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /delivery path not established/);
  assert.doesNotMatch(result.stdout, /GitHub Pages \(direct\)/);
});
test("non-strict run warns if image header is missing", () => {
  const result = run("missing-image-header", false);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /WARN — \/social-preview.jpg/);
});
