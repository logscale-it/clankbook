/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { loadFontBytes, loadPdfAsset, loadSrgbIcc } from "../../../src/lib/pdf/assets";

describe("PDF binary asset loader", () => {
  test("decodes base64 data URLs without calling fetch", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("fetch must not be called for data: URLs");
    }) as unknown as typeof fetch;

    try {
      const bytes = await loadPdfAsset(
        new URL("data:application/octet-stream;base64,AAAMxGFy"),
      );
      expect(Array.from(bytes)).toEqual([0x00, 0x00, 0x0c, 0xc4, 0x61, 0x72]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("decodes non-base64 data URLs without calling fetch", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("fetch must not be called for data: URLs");
    }) as unknown as typeof fetch;

    try {
      const bytes = await loadPdfAsset(new URL("data:text/plain,hello%20pdf"));
      expect(new TextDecoder().decode(bytes)).toBe("hello pdf");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("loads bundled sRGB.icc and Liberation Sans fonts", async () => {
    const [icc, [regular, bold]] = await Promise.all([
      loadSrgbIcc(),
      loadFontBytes(),
    ]);
    expect(icc.byteLength).toBe(3268);
    expect(regular.byteLength).toBe(410712);
    expect(bold.byteLength).toBe(414456);
  });
});
