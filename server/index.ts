/**
 * Pet Diary onboarding backend.
 *
 *   npm run server        (tsx watch, port 5174)
 *
 * The frontend's S2 permission screen hands over a folder path, which stands in for the photo
 * library the OS would grant on device. Everything after that is the real pipeline: ffprobe
 * for capture dates, ffmpeg for sharpness and exposure, the tested engine in select.ts for
 * what makes the cut, and ffmpeg again for the montage.
 *
 * Endpoints:
 *   GET  /api/health              is ffmpeg present, and what folder is loaded
 *   POST /api/scan   {dir}        read a folder, return items with dates and quality
 *   POST /api/select {items?}     what the engine chose, and why it rejected the rest
 *   POST /api/render {dir?, bpm?} build the montage, return its URL
 *   GET  /media/:file             the source photos, for the scan grid and the player
 *   GET  /out/:file               rendered videos
 */
import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import express from "express";

import { renderMontage, scanFolder, toCandidate, type Probed } from "./media.js";
import { selectClips } from "./select.js";

const run = promisify(execFile);
const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = Number(process.env.PORT ?? 5174);
const OUT_DIR = resolve(process.cwd(), "server/out");

/**
 * The folder currently standing in for the photo library, plus its scan.
 *
 * Held in memory on purpose: this is a local dev backend for one person driving one flow, and
 * a database would be ceremony. Re-scanning is cheap and idempotent.
 */
let currentDir: string | null = null;
let scanned: Probed[] = [];

// Source media is served from wherever the user pointed us, resolved per request so changing
// folders does not need a restart.
app.use("/media", (req, res, next) => {
  if (!currentDir) return res.status(409).json({ error: "no folder scanned yet" });
  return express.static(currentDir)(req, res, next);
});
app.use("/out", express.static(OUT_DIR));

app.get("/api/health", async (_req, res) => {
  const has = async (bin: string) => {
    try {
      await run(bin, ["-version"]);
      return true;
    } catch {
      return false;
    }
  };
  res.json({
    ok: true,
    ffmpeg: await has("ffmpeg"),
    ffprobe: await has("ffprobe"),
    dir: currentDir,
    items: scanned.length,
  });
});

/**
 * The scan. Slow by nature (two ffmpeg passes per item), which is exactly why the S3 screen
 * shows thumbnails arriving rather than a spinner: the wait is the content.
 */
app.post("/api/scan", async (req, res) => {
  const dir = String(req.body?.dir ?? "").trim();
  if (!dir) return res.status(400).json({ error: "dir is required" });

  try {
    const items = await scanFolder(dir);
    currentDir = resolve(dir);
    scanned = items;
    if (items.length === 0) {
      // Not an error: an empty or unreadable folder is a real cold-start case, and the
      // frontend has a screen for it. Saying 200-with-nothing keeps that path simple.
      return res.json({ dir: currentDir, items: [], note: "no readable photos or videos" });
    }
    res.json({ dir: currentDir, items });
  } catch (err: any) {
    res.status(400).json({ error: err?.message ?? "could not read that folder" });
  }
});

/**
 * What the engine chose. Separate from /api/scan so the frontend can re-run selection with
 * different limits without paying for the measurement pass again.
 */
app.post("/api/select", (req, res) => {
  const items: Probed[] = Array.isArray(req.body?.items) && req.body.items.length
    ? req.body.items
    : scanned;
  if (items.length === 0) return res.status(409).json({ error: "nothing scanned yet" });

  const selection = selectClips(items.map(toCandidate));
  const byId = new Map(items.map((i) => [i.id, i]));

  res.json({
    clips: selection.clips.map((c) => byId.get(c.id)).filter(Boolean),
    bookends: selection.bookends
      ? {
          oldest: byId.get(selection.bookends.oldest.id),
          newest: byId.get(selection.bookends.newest.id),
        }
      : null,
    monthsCovered: selection.monthsCovered,
    rejected: selection.rejected,
    // The spec's hard gate: below eight clips the app shows stat cards instead of a montage,
    // because a clean ten seconds beats a blurry thirty.
    meetsQualityFloor: selection.clips.length >= 8,
  });
});

app.post("/api/render", async (req, res) => {
  try {
    if (req.body?.dir && resolve(String(req.body.dir)) !== currentDir) {
      scanned = await scanFolder(String(req.body.dir));
      currentDir = resolve(String(req.body.dir));
    }
    if (scanned.length === 0) return res.status(409).json({ error: "nothing scanned yet" });

    await mkdir(OUT_DIR, { recursive: true });
    const name = `montage-${Date.now()}.mp4`;
    const result = await renderMontage(scanned, join(OUT_DIR, name), {
      bpm: Number(req.body?.bpm) || 100,
      beatsPerClip: Number(req.body?.beatsPerClip) || 2,
      music: req.body?.music ? resolve(String(req.body.music)) : undefined,
    });
    res.json({ url: `/out/${name}`, clips: result.clips, seconds: result.seconds });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? "render failed" });
  }
});

app.listen(PORT, () => {
  console.log(`pet diary backend on http://localhost:${PORT}`);
  console.log(`  POST /api/scan   {"dir":"/path/to/photos"}`);
});
