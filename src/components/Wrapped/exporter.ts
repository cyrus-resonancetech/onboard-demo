/**
 * Share exports: composed for a feed, not screenshotted from the screen.
 *
 * Every card renders to a 1080×1920 canvas with safe margins, the Pawcast wordmark and the
 * pet's name; the poster is one 1080×1350 (4:5) composite. Everything is drawn at export
 * time from the deck payload — nothing pre-rendered is stored, and the payload itself
 * carries no coordinates or paths, so there is nothing here to leak.
 */
import type { DeckCard, PhotoRef } from "./types";

/**
 * Thumbnails are served same-origin through the dev proxy, so the canvas stays untainted
 * and `toBlob` works. A photo that fails to load resolves to null rather than rejecting —
 * one missing thumbnail must not cost the user their whole export.
 */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Cover-crop: fill the square without squashing whatever shape the photo arrived in. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/**
 * The photo sticker, drawn the way the app draws it: cream mount, ink rim, hard drop
 * shadow, die-cut inner edge, tilted a degree or two off square.
 */
function photoSticker(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  cx: number, cy: number, size: number, rotateDeg: number,
  date?: string, monoFont?: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  const mount = size + 34;
  const r = 40;

  ctx.fillStyle = INK;                                   // drop shadow
  ctx.beginPath();
  ctx.roundRect(-mount / 2, -mount / 2 + 14, mount, mount, r);
  ctx.fill();
  ctx.fillStyle = INK;                                   // ink rim
  ctx.beginPath();
  ctx.roundRect(-mount / 2, -mount / 2, mount, mount, r);
  ctx.fill();
  ctx.fillStyle = CREAM;                                 // cream mount
  ctx.beginPath();
  ctx.roundRect(-mount / 2 + 6, -mount / 2 + 6, mount - 12, mount - 12, r - 6);
  ctx.fill();

  ctx.save();                                            // the photo itself
  ctx.beginPath();
  ctx.roundRect(-size / 2, -size / 2, size, size, r - 14);
  ctx.clip();
  if (img) drawCover(ctx, img, -size / 2, -size / 2, size, size);
  else { ctx.fillStyle = "#F4E8D8"; ctx.fillRect(-size / 2, -size / 2, size, size); }
  ctx.restore();

  if (date) {                                            // mono date chip under the mount
    const y = mount / 2 + 6;
    ctx.font = monoFont ?? mono(26);
    ctx.textAlign = "center";
    const w = ctx.measureText(date).width + 28;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.roundRect(-w / 2, y, w, 44, 22);
    ctx.fill();
    ctx.fillStyle = "#FFC24B";
    ctx.fillText(date, 0, y + 31);
  }
  ctx.restore();
}

const COLORS: Record<string, { bg: string; fg: string; chip: string; chipFg: string }> = {
  fetch: { bg: "#FF6A3D", fg: "#2A1F18", chip: "#FCF3E8", chipFg: "#2A1F18" },
  park: { bg: "#1FA463", fg: "#FCF3E8", chip: "#2A1F18", chipFg: "#FFC24B" },
  sun: { bg: "#FFC24B", fg: "#2A1F18", chip: "#FCF3E8", chipFg: "#2A1F18" },
  forest: { bg: "#12603A", fg: "#FCF3E8", chip: "#FCF3E8", chipFg: "#2A1F18" },
  ink: { bg: "#2A1F18", fg: "#FCF3E8", chip: "#FF6A3D", chipFg: "#2A1F18" },
};

const INK = "#2A1F18";
const CREAM = "#FCF3E8";
const PARK = "#1FA463";

const display = (px: number) => `800 ${px}px "Bricolage Grotesque", "Be Vietnam Pro", sans-serif`;
const body = (px: number, w = 700) => `${w} ${px}px "Be Vietnam Pro", sans-serif`;
const mono = (px: number) => `500 ${px}px "Martian Mono", monospace`;

async function fontsReady(): Promise<void> {
  try {
    await (document as unknown as { fonts?: { ready: Promise<unknown> } }).fonts?.ready;
  } catch { /* draw with fallbacks */ }
}

function sticker(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, r = 28) {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(x - 7, y - 7 + 10, w + 14, h + 14, r + 7); // drop shadow, sticker style
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x - 7, y - 7, w + 14, h + 14, r + 7);      // ink rim
  ctx.fill();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function centered(ctx: CanvasRenderingContext2D, text: string, y: number, font: string, color: string, maxW: number) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  let t = text;
  while (ctx.measureText(t).width > maxW && t.length > 4) t = t.slice(0, -2);
  if (t !== text) t += "…";
  ctx.fillText(t, 540, y);
}

function chrome(ctx: CanvasRenderingContext2D, fg: string, petName: string, periodLabel: string) {
  ctx.textAlign = "center";
  ctx.font = mono(34);
  ctx.fillStyle = fg;
  ctx.globalAlpha = 0.85;
  ctx.fillText(periodLabel.toUpperCase(), 540, 150);
  ctx.globalAlpha = 1;
  // Wordmark + pet name footer: the export names the product; the screen never has to.
  ctx.font = display(46);
  ctx.fillText("Pawcast", 540, 1800);
  ctx.font = body(32, 600);
  ctx.globalAlpha = 0.8;
  ctx.fillText(`${petName}'s diary`, 540, 1850);
  ctx.globalAlpha = 1;
}

function drawHeatmap(ctx: CanvasRenderingContext2D, heatmap: Record<string, number>, x: number, y: number, w: number) {
  const days = Object.keys(heatmap).sort();
  if (days.length === 0) return;
  const last = new Date(days[days.length - 1]);
  const weeks = 26;
  const cell = Math.floor(w / weeks);
  const size = cell - 6;
  for (let wk = 0; wk < weeks; wk++) {
    for (let d = 0; d < 7; d++) {
      const date = new Date(last);
      date.setDate(last.getDate() - ((weeks - 1 - wk) * 7 + (6 - d)));
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const n = heatmap[key] ?? 0;
      ctx.fillStyle = n === 0 ? "rgba(252,243,232,0.13)" : n === 1 ? "rgba(31,164,99,0.45)" : n <= 3 ? "rgba(31,164,99,0.75)" : PARK;
      ctx.beginPath();
      ctx.roundRect(x + wk * cell, y + d * cell, size, size, 6);
      ctx.fill();
    }
  }
}

function drawCardBody(
  ctx: CanvasRenderingContext2D,
  card: DeckCard,
  c: (typeof COLORS)[string],
  images: (HTMLImageElement | null)[],
) {
  const titleEN = card.title.en;
  centered(ctx, titleEN, 420, body(52), c.fg, 880);

  // Photo-led cards: the picture is the content, the number is the caption.
  if ((card.type === "opener" || card.type === "recap") && images[0] !== undefined) {
    photoSticker(ctx, images[0], 540, 760, 430, -3);
    if (card.value !== undefined) {
      centered(ctx, card.value.toLocaleString(), 1230, display(210), c.fg, 940);
      if (card.unit) centered(ctx, card.unit.en, 1320, body(50), c.fg, 880);
    }
    if (card.line) centered(ctx, card.line.en, 1440, body(44), c.fg, 880);
    return;
  }

  if (card.type === "then-now" && images.length >= 2) {
    photoSticker(ctx, images[0], 320, 830, 330, -5, card.photos?.[0]?.date);
    photoSticker(ctx, images[1], 760, 830, 330, 4, card.photos?.[1]?.date);
    ctx.fillStyle = c.fg;
    ctx.font = display(70);
    ctx.textAlign = "center";
    ctx.fillText("→", 540, 850);
    if (card.line) centered(ctx, card.line.en, 1230, body(46), c.fg, 900);
    return;
  }

  if (card.type === "biggest-day" && images.length > 0) {
    images.slice(0, 4).forEach((img, i) => {
      photoSticker(ctx, img, 250 + i * 195, 780 + (i % 2 ? 26 : 0), 250, i % 2 ? 5 : -5);
    });
    if (card.value !== undefined) {
      centered(ctx, card.value.toLocaleString(), 1180, display(200), c.fg, 940);
      if (card.unit) centered(ctx, card.unit.en, 1270, body(48), c.fg, 880);
    }
    if (card.line) centered(ctx, card.line.en, 1400, body(44), c.fg, 880);
    return;
  }

  if (card.type === "closer" && images.length > 0) {
    images.slice(0, 6).forEach((img, i) => {
      photoSticker(ctx, img, 330 + (i % 3) * 210, 780 + Math.floor(i / 3) * 230, 170, (i % 3) * 4 - 4);
    });
    if (card.line) centered(ctx, card.line.en, 1320, body(46), c.fg, 900);
    return;
  }

  if (card.type === "heatmap") {
    drawHeatmap(ctx, (card.data as { heatmap: Record<string, number> }).heatmap, 110, 620, 860);
    if (card.line) centered(ctx, card.line.en, 1520, body(46), c.fg, 880);
    return;
  }

  if (card.type === "clock") {
    const hist = (card.data as { hourHist: number[] }).hourHist;
    const max = Math.max(...hist, 1);
    ctx.save();
    ctx.translate(540, 960);
    for (let h = 0; h < 24; h++) {
      const angle = (h / 24) * Math.PI * 2 - Math.PI / 2;
      const len = 60 + (hist[h] / max) * 240;
      ctx.strokeStyle = c.fg;
      ctx.globalAlpha = 0.35 + 0.65 * (hist[h] / max);
      ctx.lineWidth = 26;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * 90, Math.sin(angle) * 90);
      ctx.lineTo(Math.cos(angle) * (90 + len), Math.sin(angle) * (90 + len));
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    if (card.line) centered(ctx, card.line.en, 1520, body(46), c.fg, 880);
    return;
  }

  if (card.type === "top-spots") {
    const top = (card.data as { top: { rank: number; count: number }[] }).top;
    top.forEach((t, i) => {
      const y = 640 + i * 220;
      sticker(ctx, 160, y, 760, 150, CREAM, 30);
      ctx.textAlign = "left";
      ctx.font = display(64);
      ctx.fillStyle = INK;
      ctx.fillText(`#${t.rank}`, 210, y + 98);
      ctx.font = body(46);
      ctx.fillText(`a favourite spot · ${t.count} photos`, 360, y + 94);
    });
    if (card.line) centered(ctx, card.line.en, 1520, body(46), c.fg, 880);
    return;
  }

  if (card.type === "archetype") {
    const a = card.data as { nameEN: string; nameVI: string; emoji: string };
    ctx.textAlign = "center";
    if (images[0] !== undefined) {
      photoSticker(ctx, images[0], 540, 760, 420, -3);
      // The badge, slapped on the photo's corner exactly as the screen does it.
      ctx.save();
      ctx.beginPath();
      ctx.arc(760, 570, 66, 0, Math.PI * 2);
      ctx.fillStyle = INK; ctx.fill();
      ctx.beginPath();
      ctx.arc(760, 564, 60, 0, Math.PI * 2);
      ctx.fillStyle = "#FFC24B"; ctx.fill();
      ctx.font = "62px serif";
      ctx.fillText(a.emoji, 760, 586);
      ctx.restore();
    } else {
      ctx.font = "200px serif";
      ctx.fillStyle = c.fg;
      ctx.fillText(a.emoji, 540, 780);
    }
    sticker(ctx, 90, 1010, 900, 250, CREAM, 40);
    centered(ctx, a.nameEN, 1120, display(78), INK, 820);
    centered(ctx, a.nameVI, 1205, body(46), INK, 820);
    if (card.line) centered(ctx, card.line.en, 1400, body(44), c.fg, 880);
    return;
  }

  // Numeral cards: opener, biggest-day, streak, recap, closer-without-number.
  if (card.value !== undefined) {
    centered(ctx, card.value.toLocaleString(), 1020, display(300), c.fg, 940);
    if (card.unit) centered(ctx, card.unit.en, 1140, body(56), c.fg, 880);
  }
  if (card.line) centered(ctx, card.line.en, card.value !== undefined ? 1360 : 1000, body(48), c.fg, 880);
}

export async function exportCardPNG(card: DeckCard, petName: string, periodLabel: string): Promise<void> {
  await fontsReady();
  // Full-size sources, not the on-screen thumbnails: an export is print-ish, and a 240px
  // thumb stretched to 430 on canvas looks exactly as bad as it sounds.
  const images = await Promise.all(
    (card.photos ?? []).map((p: PhotoRef) => loadImage(p.url.replace(/w=\d+/, "w=900"))),
  );

  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d")!;
  const c = COLORS[card.field] ?? COLORS.ink;

  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, 1080, 1920);
  chrome(ctx, c.fg, petName, periodLabel);
  drawCardBody(ctx, card, c, images);

  await download(canvas, `pawcast-${card.type}-${periodLabel.replaceAll(" ", "-")}.png`);
}

/** The 4:5 poster: opener + heatmap + archetype in one save-and-print composite. */
export async function exportPosterPNG(
  cards: DeckCard[], petName: string, periodLabel: string,
): Promise<void> {
  await fontsReady();
  const opener = cards.find((c) => c.type === "opener" || c.type === "recap");
  const arch = cards.find((c) => c.type === "archetype");
  const heat = cards.find((c) => c.type === "heatmap");
  const hero = await loadImage(
    (arch?.photos?.[0]?.url ?? opener?.photos?.[0]?.url ?? "").replace(/w=\d+/, "w=900"),
  );

  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, 1080, 1350);

  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  ctx.font = mono(28);
  ctx.fillText(periodLabel.toUpperCase(), 540, 90);
  ctx.font = display(76);
  ctx.fillText(`${petName}'s wrapped`, 540, 180);

  // The pet first — a poster of numbers is a receipt, a poster of the dog is a keepsake.
  if (hero) photoSticker(ctx, hero, 350, 460, 390, -3);

  if (opener?.value !== undefined) {
    sticker(ctx, 640, 290, 320, 200, "#FF6A3D", 32);
    ctx.textAlign = "center";
    centered(ctx, opener.value.toLocaleString(), 405, display(110), INK, 300);
    if (opener.unit) centered(ctx, opener.unit.en, 460, body(28), INK, 290);
  }

  if (arch) {
    const a = arch.data as { nameEN: string; nameVI: string; emoji: string };
    sticker(ctx, 640, 540, 320, 190, "#FFC24B", 32);
    ctx.font = "58px serif";
    ctx.textAlign = "center";
    ctx.fillText(a.emoji, 800, 620);
    centered(ctx, a.nameEN, 675, display(34), INK, 290);
    centered(ctx, a.nameVI, 710, body(24), INK, 290);
  }

  if (heat) {
    sticker(ctx, 120, 800, 840, 300, INK, 36);
    drawHeatmap(ctx, (heat.data as { heatmap: Record<string, number> }).heatmap, 150, 850, 780);
  }

  const closer = cards.find((c) => c.type === "closer");
  const strip = await Promise.all(
    (closer?.photos ?? []).slice(0, 4).map((p) => loadImage(p.url.replace(/w=\d+/, "w=400"))),
  );
  strip.forEach((img, i) => photoSticker(ctx, img, 220 + i * 213, 1200, 150, i % 2 ? 4 : -4));

  ctx.font = display(36);
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.fillText("Pawcast", 540, 1330);

  await download(canvas, `pawcast-poster-${periodLabel.replaceAll(" ", "-")}.png`);
}

function download(canvas: HTMLCanvasElement, name: string): Promise<void> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) return resolve();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve();
    }, "image/png");
  });
}
