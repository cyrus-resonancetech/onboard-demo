/**
 * The montage's typefaces, and the one place that decides which face draws a given line.
 *
 * The design system names exactly two: **Fredoka** 600/700 for display and **Rethink Sans**
 * 400/600/700/800 for body. It also draws a hard boundary between them — Fredoka is a
 * *heading voice*, H4 and up only; anything at lead size or below (captions, chips, metas,
 * control labels) takes Rethink Sans, bold where it needs emphasis. Small Fredoka reads
 * off-voice no matter how bold it feels. That rule is encoded here in `faceFor` rather than
 * left to whoever is writing a filter chain.
 *
 * ## Vietnamese, and why a third file is still vendored
 *
 * Neither DS face ships the Vietnamese block. Verified against the real files: `Fredoka` and
 * `Rethink Sans` both stop at U+1E9F/U+1EF2 and carry nothing in U+1EA0–U+1EF1, so a pet
 * called "Mập" or "Sữa" renders as `M□p` / `S□a` — the tofu box, burned into the video, on
 * the one word in the whole montage the owner cares most about.
 *
 * Dropping the diacritics is not an option and neither is dropping the brand face, so the
 * choice is made per line: a string the DS face can actually draw gets the DS face, and only
 * a string it cannot falls back to Be Vietnam Pro (which covers U+1EA0–U+1EF9 in full). Most
 * of any montage — the English chapter lines, the date chips, the closing arithmetic — stays
 * on-brand; the pet's name keeps its accents. Coverage is read from each font's own `cmap`
 * rather than guessed from a codepoint range, so replacing a font file changes the answer
 * automatically instead of silently reintroducing tofu.
 */
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const FONT_DIR = resolve(process.cwd(), "server/assets/fonts");

/** Last-resort face, so a fresh checkout with no vendored fonts still renders words. */
const DEJAVU = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

/**
 * The DS faces, each with the fallbacks that keep a render alive if a file is missing.
 * Fredoka SemiBold is the display weight (600); Rethink Sans ExtraBold (800) carries the
 * emphatic body roles — sticker captions and chips — and Bold (700) the quieter ones.
 */
const ROLE_FILES = {
  display: ["Fredoka-SemiBold.ttf", "Fredoka-Bold.ttf"],
  body: ["RethinkSans-ExtraBold.ttf", "RethinkSans-Bold.ttf"],
  bodyQuiet: ["RethinkSans-Bold.ttf", "RethinkSans-ExtraBold.ttf"],
  /** Not a DS face — the Vietnamese stand-in, reached only when a DS face cannot draw a line. */
  fallback: ["BeVietnamPro-ExtraBold.ttf", "BeVietnamPro-Bold.ttf"],
} as const;

export type FontRole = keyof typeof ROLE_FILES;

const exists = (p: string) => stat(p).then(() => true, () => false);

const resolved = new Map<FontRole, string | null>();

/** The first file on a role's list that is actually on disk. */
async function fileFor(role: FontRole): Promise<string | null> {
  const cached = resolved.get(role);
  if (cached !== undefined) return cached;
  let pick: string | null = null;
  for (const candidate of [...ROLE_FILES[role].map((f) => join(FONT_DIR, f)), DEJAVU]) {
    if (await exists(candidate)) { pick = candidate; break; }
  }
  resolved.set(role, pick);
  return pick;
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

/**
 * The codepoints a TrueType file can actually draw, read out of its `cmap` table.
 *
 * Only the two subtable formats that matter in practice are handled: format 4, which every
 * font has, and format 12, which fonts with astral coverage add. A font whose cmap cannot be
 * parsed is treated as covering everything — the fallback exists to rescue known gaps, and
 * making a parse failure silently reroute every line to a non-brand face would be a worse
 * outcome than the gap it was trying to avoid.
 */
function tableOffset(buf: Buffer, tag: string): number {
  const numTables = buf.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (buf.toString("latin1", rec, rec + 4) === tag) return buf.readUInt32BE(rec + 8);
  }
  return -1;
}

function parseCoverage(buf: Buffer): ((cp: number) => boolean) | null {
  try {
    const cmapOffset = tableOffset(buf, "cmap");
    if (cmapOffset < 0) return null;

    // Prefer a format-12 subtable when one is present; it supersedes format 4 where both exist.
    const subTables = buf.readUInt16BE(cmapOffset + 2);
    let best = -1;
    let bestFormat = -1;
    for (let i = 0; i < subTables; i++) {
      const rec = cmapOffset + 4 + i * 8;
      const offset = cmapOffset + buf.readUInt32BE(rec + 4);
      const format = buf.readUInt16BE(offset);
      if ((format === 12 && bestFormat !== 12) || (format === 4 && bestFormat < 4)) {
        best = offset;
        bestFormat = format;
      }
    }
    if (best < 0) return null;

    const ranges: [number, number][] = [];
    if (bestFormat === 4) {
      const segCount = buf.readUInt16BE(best + 6) / 2;
      const endBase = best + 14;
      const startBase = endBase + segCount * 2 + 2;
      for (let s = 0; s < segCount; s++) {
        const end = buf.readUInt16BE(endBase + s * 2);
        const start = buf.readUInt16BE(startBase + s * 2);
        // The final segment is the mandatory 0xFFFF terminator, not real coverage.
        if (start === 0xffff && end === 0xffff) continue;
        ranges.push([start, end]);
      }
    } else {
      const groups = buf.readUInt32BE(best + 12);
      for (let g = 0; g < groups; g++) {
        const rec = best + 16 + g * 12;
        ranges.push([buf.readUInt32BE(rec), buf.readUInt32BE(rec + 4)]);
      }
    }
    if (ranges.length === 0) return null;

    return (cp: number) => ranges.some(([lo, hi]) => cp >= lo && cp <= hi);
  } catch {
    return null;
  }
}

const coverage = new Map<string, (cp: number) => boolean>();

async function covers(file: string, text: string): Promise<boolean> {
  let test = coverage.get(file);
  if (!test) {
    const parsed = parseCoverage(await readFile(file));
    test = parsed ?? (() => true);
    coverage.set(file, test);
  }
  // Whitespace is never in a cmap's interesting ranges and never renders as tofu.
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp > 32 && !test(cp)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

/**
 * How wide a line will actually be, read out of the font rather than estimated.
 *
 * This exists because `drawtext` centres on `(w-text_w)/2`, which quietly centres a too-wide
 * line *off both edges of the frame* — the first and last words simply leave the video. A
 * title card is a fixed canvas with no reflow, so the only way to lay copy out correctly is
 * to know its width before ffmpeg draws it. An estimate of "about 0.58em a character" is
 * what produced the clipped subtitle: the ratio is different for every face, and wrong by
 * enough on a long line to push it past the edge.
 *
 * Advance widths come from `hmtx`, indexed by the glyph the character maps to in `cmap`.
 * Kerning is ignored — it moves a line by a pixel or two, far inside the safety margin the
 * caller leaves.
 */
interface Metrics {
  unitsPerEm: number;
  advance: (cp: number) => number;
}

function parseMetrics(buf: Buffer): Metrics | null {
  try {
    const head = tableOffset(buf, "head");
    const hhea = tableOffset(buf, "hhea");
    const hmtx = tableOffset(buf, "hmtx");
    const cmap = tableOffset(buf, "cmap");
    if (head < 0 || hhea < 0 || hmtx < 0 || cmap < 0) return null;

    const unitsPerEm = buf.readUInt16BE(head + 18);
    const numHMetrics = buf.readUInt16BE(hhea + 34);
    if (!unitsPerEm || !numHMetrics) return null;

    // Pick the best cmap subtable and build a real codepoint → glyph id lookup this time.
    const subTables = buf.readUInt16BE(cmap + 2);
    let best = -1;
    let bestFormat = -1;
    for (let i = 0; i < subTables; i++) {
      const rec = cmap + 4 + i * 8;
      const offset = cmap + buf.readUInt32BE(rec + 4);
      const format = buf.readUInt16BE(offset);
      if ((format === 12 && bestFormat !== 12) || (format === 4 && bestFormat < 4)) {
        best = offset;
        bestFormat = format;
      }
    }
    if (best < 0) return null;

    const glyphFor = (cp: number): number => {
      if (bestFormat === 12) {
        const groups = buf.readUInt32BE(best + 12);
        for (let g = 0; g < groups; g++) {
          const rec = best + 16 + g * 12;
          const start = buf.readUInt32BE(rec);
          const end = buf.readUInt32BE(rec + 4);
          if (cp >= start && cp <= end) return buf.readUInt32BE(rec + 8) + (cp - start);
        }
        return 0;
      }
      if (cp > 0xffff) return 0;
      const segCount = buf.readUInt16BE(best + 6) / 2;
      const endBase = best + 14;
      const startBase = endBase + segCount * 2 + 2;
      const deltaBase = startBase + segCount * 2;
      const rangeBase = deltaBase + segCount * 2;
      for (let s = 0; s < segCount; s++) {
        if (cp > buf.readUInt16BE(endBase + s * 2)) continue;
        const start = buf.readUInt16BE(startBase + s * 2);
        if (cp < start) return 0;
        const delta = buf.readInt16BE(deltaBase + s * 2);
        const rangeOffset = buf.readUInt16BE(rangeBase + s * 2);
        if (rangeOffset === 0) return (cp + delta) & 0xffff;
        // The spec's pointer trick: the offset is measured from the array slot itself.
        const at = rangeBase + s * 2 + rangeOffset + (cp - start) * 2;
        if (at + 1 >= buf.length) return 0;
        const glyph = buf.readUInt16BE(at);
        return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
      }
      return 0;
    };

    const lastAdvance = buf.readUInt16BE(hmtx + (numHMetrics - 1) * 4);
    const advance = (cp: number) => {
      const glyph = glyphFor(cp);
      // Monospaced tails: every glyph past `numHMetrics` repeats the final advance.
      if (glyph >= numHMetrics) return lastAdvance;
      return buf.readUInt16BE(hmtx + glyph * 4);
    };

    return { unitsPerEm, advance };
  } catch {
    return null;
  }
}

const metrics = new Map<string, Metrics | null>();

async function metricsFor(file: string): Promise<Metrics | null> {
  if (!metrics.has(file)) metrics.set(file, parseMetrics(await readFile(file)));
  return metrics.get(file)!;
}

/**
 * The rendered width of `text` at `size`, in the same pixels ffmpeg will draw it in.
 * Falls back to a conservative estimate if the font's tables cannot be read, so a caller
 * fitting copy to a frame always gets a usable number.
 */
export async function textWidth(file: string | null, text: string, size: number): Promise<number> {
  const m = file ? await metricsFor(file) : null;
  if (!m) return text.length * size * 0.6;
  let units = 0;
  for (const ch of text) units += m.advance(ch.codePointAt(0)!);
  return (units / m.unitsPerEm) * size;
}

// ---------------------------------------------------------------------------
// The one entry point
// ---------------------------------------------------------------------------

/**
 * The font file that should draw `text` in `role`.
 *
 * Returns null only when nothing at all is on disk, which callers treat as "let ffmpeg pick
 * its default" rather than as an error — a wordless montage is still a montage.
 */
export async function faceFor(role: FontRole, text: string): Promise<string | null> {
  const preferred = await fileFor(role);
  if (!preferred) return null;
  if (await covers(preferred, text)) return preferred;

  const fallback = await fileFor("fallback");
  if (fallback && (await covers(fallback, text))) return fallback;
  return preferred;
}

/** Whether ffmpeg was built with the text filter at all; without it the render is wordless. */
export async function hasDrawtext(runner: () => Promise<string>): Promise<boolean> {
  try {
    return /\bdrawtext\b/.test(await runner());
  } catch {
    return false;
  }
}
