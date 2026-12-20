const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-Robots-Tag": "noindex, nofollow",
};

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

function buildCsp(nonce) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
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
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);

  if (url.hostname.endsWith(".pages.dev")) {
    const canonical = new URL(url.pathname + url.search, "https://app.clankbook.app");
    return new Response(null, {
      status: 301,
      headers: {
        ...SECURITY_HEADERS,
        Location: canonical.toString(),
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  // SPA host is not a cross-origin API: reject preflights without wildcard ACAO.
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 405,
      headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" },
    });
  }

  const res = await context.next();
  const headers = new Headers(res.headers);
  // Strip Cloudflare Pages' default `Access-Control-Allow-Origin: *`.
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Methods");
  headers.delete("Access-Control-Allow-Headers");

  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }

  const ct = (headers.get("Content-Type") || "").toLowerCase();
  if (ct.includes("text/html") && !headers.has("Content-Security-Policy") && typeof HTMLRewriter !== "undefined") {
    const nonce = randomNonce();
    headers.set("Content-Security-Policy", buildCsp(nonce));
    const rewritten = new HTMLRewriter()
      .on("script", {
        element(el) {
          el.setAttribute("nonce", nonce);
        },
      })
      .transform(res);
    return new Response(rewritten.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}
