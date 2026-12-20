// Post-build step for Cloudflare Pages (`app.clankbook.app`):
// Computes SHA-256 hashes of any inline bootstrap <script> blocks in `build/index.html`
// and stamps a strict Content-Security-Policy (no 'unsafe-inline' in script-src,
// frame-ancestors 'none') onto `build/_headers`, without modifying `build/index.html`
// so Tauri desktop's own `tauri.conf.json` CSP (`ipc:` / `http://ipc.localhost`) stays untouched.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const buildDir = resolve(import.meta.dirname, "../build");
const indexHtmlPath = resolve(buildDir, "index.html");
const headersPath = resolve(buildDir, "_headers");

if (existsSync(indexHtmlPath) && existsSync(headersPath)) {
  const html = readFileSync(indexHtmlPath, "utf8");
  const scriptHashes = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const digest = createHash("sha256").update(m[1], "utf8").digest("base64");
    scriptHashes.push(`'sha256-${digest}'`);
  }
  const scriptSrc = ["'self'", ...scriptHashes].join(" ");
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  let headersText = readFileSync(headersPath, "utf8").trimEnd();
  if (!headersText.includes("Content-Security-Policy:")) {
    headersText += `\n  Content-Security-Policy: ${csp}\n`;
    writeFileSync(headersPath, headersText, "utf8");
  }
}
