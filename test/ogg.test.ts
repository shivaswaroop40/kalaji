import { describe, expect, it } from "vitest";
import { isOgg, oggDurationSeconds, splitOgg } from "../src/ogg";

// Build a synthetic Ogg stream: two header pages, then one audio page per second.
function page(granule: bigint, seq: number, payload: number): Uint8Array {
  const p = new Uint8Array(27 + 1 + payload);
  p.set([0x4f, 0x67, 0x67, 0x53]);
  const v = new DataView(p.buffer);
  v.setBigInt64(6, granule, true);
  v.setUint32(14, 7, true);
  v.setUint32(18, seq, true);
  p[26] = 1;
  p[27] = payload;
  return p;
}
function stream(seconds: number): Uint8Array {
  const pages = [page(0n, 0, 19), page(0n, 1, 30)];
  for (let s = 1; s <= seconds; s++) pages.push(page(BigInt(s * 48000), s + 1, 100));
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pages) { out.set(p, o); o += p.length; }
  return out;
}

describe("ogg splitting", () => {
  it("leaves a short memo alone", () => {
    const s = stream(20);
    expect(splitOgg(s, 28)).toEqual([s]);
  });
  it("splits a long memo into even chunks under the cap, each a valid stream", () => {
    const chunks = splitOgg(stream(65), 28);
    expect(chunks).toHaveLength(3);
    let total = 0;
    for (const c of chunks) {
      expect(isOgg(c)).toBe(true);
      const d = oggDurationSeconds(c);
      expect(d).toBeLessThanOrEqual(28);
      total += d;
    }
    expect(total).toBe(65);
  });
});
