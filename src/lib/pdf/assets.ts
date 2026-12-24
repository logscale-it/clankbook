/**
 * Binary assets the PDF/A-3 e-invoice needs: embedded fonts (PDF/A forbids the
 * non-embedded standard-14 fonts) and the sRGB ICC profile for the OutputIntent.
 * Loaded via fetch(new URL(...)) so Vite emits them as hashed assets in the app
 * and Bun reads them from disk in tests.
 */

function decodeDataUrl(href: string): Uint8Array {
  const comma = href.indexOf(",");
  if (comma === -1) throw new Error("Invalid data URL for PDF asset");
  const meta = href.slice(5, comma);
  const data = href.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  return new TextEncoder().encode(decodeURIComponent(data));
}

export async function loadPdfAsset(url: URL): Promise<Uint8Array> {
  // Vite inlines small binary assets (like sRGB.icc, 3.2 KB < 4 KB default limit)
  // as data: URLs, which strict connect-src CSP blocks in fetch(). Decode directly.
  if (url.protocol === "data:") return decodeDataUrl(url.href);
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`Failed to load PDF asset ${url.pathname}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Liberation Sans (SIL OFL, metric-compatible with Helvetica/Arial). */
export const loadFontBytes = () =>
  Promise.all([
    loadPdfAsset(new URL("./assets/LiberationSans-Regular.ttf", import.meta.url)),
    loadPdfAsset(new URL("./assets/LiberationSans-Bold.ttf", import.meta.url)),
  ]);

/** sRGB IEC61966-2.1 profile by Graeme W. Gill, public domain. */
export const loadSrgbIcc = () =>
  loadPdfAsset(new URL("./assets/sRGB.icc", import.meta.url));
