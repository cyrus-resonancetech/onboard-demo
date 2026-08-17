/**
 * The Pawcast design system, evaluated for the montage canvas.
 *
 * This is `pawcast-design-system/assets/tokens.css` expressed in the one form ffmpeg can
 * consume: numbers and `0xRRGGBB` strings. It exists so `media.ts` never spells a hex or a
 * font size again — the DS's hard rule is that "a raw hex, px or rgba below layer 1 is a
 * bug", and a render script full of magic numbers is exactly how the video drifted off-brand
 * while the app it ships inside stayed on it.
 *
 * The layering mirrors the CSS byte for byte:
 *
 *   1. PRIMITIVES — the only literal colours in the whole file.
 *   2. SEMANTICS  — what the renderer actually consumes. Nothing downstream may reach past
 *      this layer into a primitive, for the same reason a component may not: the alias is
 *      what makes one edit move every surface at once.
 *
 * Type and spacing are the CSS `clamp()` scales solved for this canvas rather than copied as
 * fixed pixels, so they stay derived values and not a second, silently-diverging set.
 */

// ---------------------------------------------------------------------------
// 1 · Primitives — the only literal values here
// ---------------------------------------------------------------------------

const PRIMITIVE = {
  fetchOrange: "0xff6a3d",
  sunbeamYellow: "0xffc24b",
  forestDeep: "0x123c27",
  ink900: "0x2a1f18",
  inkBlack: "0x000000",
  creamPaper: "0xfcf3e8",
  sunSoftLight: "0xfff0cf",
} as const;

// ---------------------------------------------------------------------------
// 2 · Semantics — every colour the montage is allowed to draw
// ---------------------------------------------------------------------------

/**
 * The palette, in DS roles rather than paint names.
 *
 * The AAA rules that shaped the choices below, because they are the ones people break:
 * body-sized text has exactly two legal pairings — ink on cream, or cream on Forest — and
 * Fetch Orange is graphic and large-bold only, never a line of copy. That single constraint
 * is why the card background moved off ink: a full-frame card is a *keepsake panel*, and the
 * DS gives keepsake panels Forest with cream text (≥11:1), where ink was simply the body
 * text colour being used as a surface because it happened to be dark.
 */
export const COLOR = {
  /** Keepsake panel: the surface every full-frame card is drawn on. */
  secondary: PRIMITIVE.forestDeep,
  /** Cream copy on Forest — the only legal body pairing on a dark panel. */
  textOnDark: PRIMITIVE.creamPaper,
  /** Espresso ink: body copy on a cream sticker, and every sticker rim. */
  text: PRIMITIVE.ink900,
  /** Sunbeam: accents and large-bold lines on a dark panel. */
  accent: PRIMITIVE.sunbeamYellow,
  /** Fetch: the REC dot in the wordmark. Graphic only — never a line of text. */
  primary: PRIMITIVE.fetchOrange,
  /** Chip tints. A chip is a soft tint behind ink, never a saturated fill. */
  sunSoft: PRIMITIVE.sunSoftLight,
  creamSticker: PRIMITIVE.creamPaper,
  /** Pure black, for the scrim washes that keep text off busy photography. */
  scrim: PRIMITIVE.inkBlack,
} as const;

// ---------------------------------------------------------------------------
// The fluid scales, solved for this canvas
// ---------------------------------------------------------------------------

/**
 * A montage frame is 1080×1920 — a phone screen at roughly 2.8× device pixels, not a 1080px
 * desktop viewport. Sizing the type as though the canvas were 1080 CSS pixels wide is the
 * mistake that makes video captions look like fine print: it would resolve body to 24px,
 * which on the ~390pt screen this is actually watched on is nine points.
 *
 * So the scales are evaluated at the phone viewport the video is watched on, then multiplied
 * into device pixels. The video is a phone surface; it is only rendered larger.
 */
const PHONE_VW = 390;
const ROOT_PX = 20; // the DS root: html { font-size: 125% }

/** Video device pixels per CSS pixel — the whole reason the numbers below are not the CSS ones. */
export const SCALE = 1080 / PHONE_VW;

/** One `clamp(min, base + coef*vw, max)` row from tokens.css, in rem + vw as authored. */
interface Fluid {
  min: number;
  base: number;
  vw: number;
  max: number;
}

/** Solve a token at the phone viewport, in device pixels, rounded to a whole pixel. */
function px(t: Fluid): number {
  const fluid = t.base * ROOT_PX + (t.vw / 100) * PHONE_VW;
  const css = Math.min(Math.max(fluid, t.min * ROOT_PX), t.max * ROOT_PX);
  return Math.round(css * SCALE);
}

/**
 * The type scale. Roles, not sizes — the caller asks for "body" and gets whatever the DS
 * says body is, which is the point of having a scale at all.
 */
export const TYPE = {
  display: px({ min: 2, base: 0.4507, vw: 8.2629, max: 11 }),
  h1: px({ min: 1.8, base: 0.7437, vw: 5.6338, max: 8 }),
  h2: px({ min: 1.6, base: 0.8958, vw: 3.7559, max: 5.6 }),
  h3: px({ min: 1.4, base: 0.907, vw: 2.6291, max: 4.2 }),
  h4: px({ min: 1.2, base: 0.9183, vw: 1.5023, max: 2.8 }),
  lead: px({ min: 1, base: 0.8944, vw: 0.5634, max: 1.6 }),
  body: px({ min: 1, base: 0.8944, vw: 0.5634, max: 1.6 }),
  /** The one sanctioned step below body. Strict allow-list — see R1. */
  fine: px({ min: 0.8, base: 0.6944, vw: 0.5634, max: 1.4 }),
  lineBody: px({ min: 1.4, base: 1.2063, vw: 1.0329, max: 2.6 }),
} as const;

/** The 4px grid, same treatment. */
export const SPACE = {
  s12: px({ min: 0.4, base: 0.3296, vw: 0.38, max: 0.8 }),
  s16: px({ min: 0.6, base: 0.5296, vw: 0.38, max: 1 }),
  s20: px({ min: 0.8, base: 0.7296, vw: 0.38, max: 1.2 }),
  s24: px({ min: 1, base: 0.9296, vw: 0.38, max: 1.4 }),
  s32: px({ min: 1.2, base: 1.0592, vw: 0.75, max: 2 }),
  s40: px({ min: 1.4, base: 1.1888, vw: 1.13, max: 2.6 }),
  s48: px({ min: 1.6, base: 1.3184, vw: 1.5, max: 3.2 }),
  s64: px({ min: 2, base: 1.5776, vw: 2.25, max: 4.4 }),
} as const;

/**
 * How far in from the edge a burned-in overlay must start to survive being watched.
 *
 * The montage is exported 9:16 because that is what gets shared, but it is *previewed*
 * full-bleed on a phone screen, and a current handset is 19.5:9 — taller than 9:16. Filling
 * that frame centre-crops roughly a hundred pixels off each side, and the first casualty is
 * anything hugging the left edge: the running date chip came out reading "Dec 2024" with the
 * day of the month gone, and the day counter as "y 130".
 *
 * So overlays sit inside a title-safe column, computed from the crop rather than guessed —
 * the same discipline broadcast has used forever, and it lands near the conventional 10%.
 * Centred elements (captions, cards, the wordmark) are unaffected by a centre-crop and need
 * no inset; this is only for anything anchored to an edge.
 */
const PREVIEW_ASPECT = 852 / 393; // the phone shell the montage is watched in
const CROP_PER_SIDE = Math.max(0, (1080 - 1920 / PREVIEW_ASPECT) / 2);

/**
 * Border weights. The 4px sticker edge is the brand's loudest single signal, so it scales
 * with everything else rather than staying a literal 4 pixels on a 1080-wide frame.
 */
export const BORDER = {
  medium: Math.round(2 * SCALE),
  /** `--border-bold`: the sticker outline on Button/Card — and on our caption stickers. */
  bold: Math.round(4 * SCALE),
} as const;

/** The title-safe left/right column, in canvas pixels. See the note above. */
export const SAFE_X = Math.round(CROP_PER_SIDE + SPACE.s16);

/**
 * Motion, in seconds because that is ffmpeg's unit. The DS's law is that everything which
 * changes is transitioned; for a linear render that means every card and every bookend
 * arrives and leaves on a real duration instead of cutting hard.
 */
export const DURATION = {
  fast: 0.12,
  base: 0.22,
  slow: 0.36,
  page: 0.5,
} as const;
