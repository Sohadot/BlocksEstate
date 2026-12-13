import assert from "node:assert/strict";

const origin = "https://blocksestate.com";
const requireSecurity = process.argv.includes("--require-security-headers");
const requireCloudflare = process.argv.includes("--require-cloudflare-edge");
const expectedHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

async function get(path) {
  const response = await fetch(origin + path, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: { "User-Agent": "BlocksEstate-release-smoke-check/1.0" },
  });
  assert.equal(response.status, 200, `Unexpected HTTP ${response.status} on ${path}`);
  return response;
}

try {
  const page = await get("/");
  assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/i, "Homepage is not HTML");
  const html = await page.text();
  assert.ok(html.includes('<link rel="canonical" href="https://blocksestate.com/">'), "Live canonical mismatch");
  assert.ok(html.includes('content="https://blocksestate.com/social-preview.jpg"'), "Live OG image mismatch");

  const preview = await get("/social-preview.jpg");
  assert.match(preview.headers.get("content-type") ?? "", /^image\/jpeg\b/i, "Preview is not served as JPEG");
  const bytes = new Uint8Array(await preview.arrayBuffer());
  assert.ok(bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9,
    "Preview payload does not have JPEG start/end markers");

  const routes = [["/", page], ["/social-preview.jpg", preview]];
  for (const [path, response] of routes) {
    const cloudflareSeen = response.headers.has("cf-ray");
    const host = cloudflareSeen ? "Cloudflare edge header detected (origin not established)" :
      response.headers.has("x-github-request-id") ? "GitHub request header detected (delivery path not established)" : "delivery unidentified";
    console.log(`PASS — ${path} responds correctly (${host}).`);
    if (requireCloudflare && !cloudflareSeen) {
      throw new Error(`${path}: Cloudflare edge header absent; expected a CF-Ray response header`);
    }
    const absent = Object.entries(expectedHeaders).filter(([name, value]) =>
      response.headers.get(name) !== value,
    );
    if (absent.length) {
      const details = absent.map(([name, value]) =>
        `${name}: expected ${value}; got ${response.headers.get(name) ?? "(missing)"}`,
      ).join("\n  ");
      const message = `${path}: Security headers are not yet verified:\n  ${details}`;
      if (requireSecurity) throw new Error(message);
      console.warn(`WARN — ${message}\nEnforce these at the Cloudflare proxy using response-header rules.`);
    } else {
      console.log(`PASS — ${path}: response headers match the intended policy (not a complete security audit).`);
    }
  }
} catch (error) {
  console.error(`FAIL — Live deployment check: ${error.message}`);
  process.exitCode = 1;
}
