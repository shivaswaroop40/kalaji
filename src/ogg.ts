// Split an Ogg/Opus voice note into chunks short enough for Sarvam's
// synchronous speech-to-text (30 s cap), without ffmpeg.
//
// An Ogg file is a sequence of pages. The first pages (granule position 0)
// carry the Opus headers; every audio page carries a granule position, which
// for Opus is the sample count at 48 kHz. A chunk is the header pages plus a
// run of audio pages, renumbered and with granule positions rebased to zero.

const OPUS_RATE = 48000;

interface Page {
  granule: bigint;
  bytes: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0;
  return crc;
}

export function isOgg(data: Uint8Array): boolean {
  return data.length > 27 && data[0] === 0x4f && data[1] === 0x67 && data[2] === 0x67 && data[3] === 0x53;
}

function parsePages(data: Uint8Array): Page[] {
  const pages: Page[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let i = 0;
  while (i + 27 <= data.length) {
    if (!(data[i] === 0x4f && data[i + 1] === 0x67 && data[i + 2] === 0x67 && data[i + 3] === 0x53)) {
      throw new Error(`not an Ogg page at byte ${i}`);
    }
    const segments = data[i + 26];
    let size = 27 + segments;
    for (let s = 0; s < segments; s++) size += data[i + 27 + s];
    if (i + size > data.length) break; // truncated last page
    pages.push({ granule: view.getBigInt64(i + 6, true), bytes: data.subarray(i, i + size) });
    i += size;
  }
  return pages;
}

function rewrite(page: Uint8Array, granule: bigint, sequence: number): Uint8Array {
  const out = page.slice();
  const view = new DataView(out.buffer);
  view.setBigInt64(6, granule, true);
  view.setUint32(18, sequence, true);
  view.setUint32(22, 0, true);
  view.setUint32(22, oggCrc(out), true);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function oggDurationSeconds(data: Uint8Array): number {
  const pages = parsePages(data);
  const last = pages[pages.length - 1];
  return last ? Number(last.granule) / OPUS_RATE : 0;
}

/** Split into chunks of at most `maxSeconds` each. Returns the input untouched if it already fits. */
export function splitOgg(data: Uint8Array, maxSeconds = 28): Uint8Array[] {
  const pages = parsePages(data);
  const headers = pages.filter((p) => p.granule === 0n).slice(0, 2);
  const audio = pages.slice(headers.length);
  if (audio.length === 0) return [data];
  const total = Number(audio[audio.length - 1].granule) / OPUS_RATE;
  if (total <= maxSeconds) return [data];

  // Even-sized chunks read better than one full chunk plus a sliver.
  const count = Math.ceil(total / maxSeconds);
  const target = (total / count) * OPUS_RATE;

  const chunks: Uint8Array[] = [];
  let run: Page[] = [];
  let base = 0n;
  const flush = () => {
    if (run.length === 0) return;
    const parts = [...headers.map((h) => h.bytes)];
    run.forEach((p, i) => parts.push(rewrite(p.bytes, p.granule - base, headers.length + i)));
    chunks.push(concat(parts));
    base = run[run.length - 1].granule;
    run = [];
  };
  for (const page of audio) {
    run.push(page);
    if (Number(page.granule - base) >= target && chunks.length < count - 1) flush();
  }
  flush();
  return chunks;
}
