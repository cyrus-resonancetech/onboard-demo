/**
 * The media backend: read a folder, measure what is in it, render a montage.
 *
 * Ported from the Expo prototype's CLI, unchanged in substance. ffprobe reads the metadata,
 * ffmpeg measures quality and does the render, and `select.ts` decides what goes in. Nothing
 * here knows about HTTP; `index.ts` wraps it.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { bestSegment, selectClips, type Candidate } from "./select.js";

const run = promisify(execFile);

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"]);
const VIDEO = new Set([".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"]);

/** Portrait, the only orientation the video ships in. */
const W = 1080;
const H = 1920;

export interface Probed {
  id: string;
  file: string;
  /** Path the browser can load, relative to the static mount in index.ts. */
  url: string;
  kind: "photo" | "video";
  capturedAt: number;
  durationSec?: number;
  width: number;
  height: number;
  sharpness: number;
  exposure: number;
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

/**
 * Capture date, in priority order: the EXIF/QuickTime tag the camera wrote, then the
 * container's creation time, then a date in the filename, and only then the file's mtime.
 *
 * mtime is last, and that matters: it is whenever the file was copied, so a library restored
 * from a backup has every photo "taken" on the same afternoon, and the montage loses the one
 * thing it is about.
 */
async function captureDate(file: string, tags: Record<string, string>): Promise<number> {
  const candidates = [
    tags["com.apple.quicktime.creationdate"],
    tags.creation_time,
    tags.date,
    tags.DateTimeOriginal,
  ].filter(Boolean) as string[];

  for (const raw of candidates) {
    // EXIF writes "2024:06:14 09:12:33", which Date cannot parse.
    const normalised = /^\d{4}:\d{2}:\d{2}/.test(raw)
      ? raw.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3").replace(" ", "T")
      : raw;
    const t = Date.parse(normalised);
    if (Number.isFinite(t)) return t;
  }

  const m = basename(file).match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (m) {
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T12:00:00`);
    if (Number.isFinite(t)) return t;
  }

  try {
    const { stdout } = await run("stat", ["-f", "%m", file]);
    return Number(stdout.trim()) * 1000;
  } catch {
    return Date.now();
  }
}

/**
 * Sharpness and exposure without a vision model.
 *
 * Sharpness is the mean of a Laplacian convolution: edges survive it, blur does not.
 * Exposure is the mean luma. Both are read back from `signalstats` as YAVG. Measured at 480px
 * because at full resolution the metric rewards big files rather than good photos.
 *
 * The sharpness divisor is empirical and is the main thing to tune against real output.
 */
async function measure(file: string, kind: "photo" | "video", durationSec?: number) {
  const seek = kind === "video" ? ["-ss", String(Math.min(0.5, (durationSec ?? 1) / 2))] : [];

  const stat = async (filters: string) => {
    try {
      const { stderr } = await run(
        "ffmpeg",
        [...seek, "-i", file, "-frames:v", "1", "-vf",
         `${filters},signalstats,metadata=print:key=lavfi.signalstats.YAVG`, "-f", "null", "-"],
        { maxBuffer: 8 << 20 },
      );
      const m = stderr.match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
      return m ? Number(m[1]) : null;
    } catch {
      return null;
    }
  };

  const base = "scale=480:-2,format=gray";
  const edges = await stat(`${base},convolution='0 -1 0 -1 4 -1 0 -1 0'`);
  const luma = await stat(base);

  return {
    sharpness: edges === null ? 0.5 : Math.min(edges / 12, 1),
    exposure: luma === null ? 0.5 : Math.min(luma / 255, 1),
  };
}

/** Read one file. Returns null for anything that is not usable media. */
async function probeOne(file: string, urlBase: string): Promise<Probed | null> {
  const ext = extname(file).toLowerCase();
  const kind = PHOTO.has(ext) ? "photo" : VIDEO.has(ext) ? "video" : null;
  if (!kind) return null;

  try {
    const { stdout } = await run("ffprobe", [
      "-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", file,
    ]);
    const json = JSON.parse(stdout);
    const v = (json.streams ?? []).find((s: any) => s.codec_type === "video");
    if (!v) return null;

    const tags = { ...(json.format?.tags ?? {}), ...(v.tags ?? {}) };
    const duration = Number(json.format?.duration);
    const durationSec = kind === "video" && Number.isFinite(duration) ? duration : undefined;
    const quality = await measure(file, kind, durationSec);

    return {
      id: basename(file),
      file,
      url: `${urlBase}/${encodeURIComponent(basename(file))}`,
      kind,
      capturedAt: await captureDate(file, tags),
      durationSec,
      width: Number(v.width) || 0,
      height: Number(v.height) || 0,
      ...quality,
    };
  } catch {
    return null;
  }
}

/**
 * Scan a folder. This is what stands in for the photo-library permission: on device it is
 * expo-media-library or PHPhotoLibrary, here it is a directory the user pointed us at.
 *
 * Measured serially on purpose: each item spawns two ffmpeg processes, and saturating the CPU
 * makes the whole pass slower rather than faster.
 */
export async function scanFolder(dir: string, urlBase = "/media"): Promise<Probed[]> {
  const names = await readdir(resolve(dir));
  const out: Probed[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const item = await probeOne(join(resolve(dir), name), urlBase);
    if (item) out.push(item);
  }
  return out.sort((a, b) => a.capturedAt - b.capturedAt);
}

/**
 * A scanned item as the selection engine wants it.
 *
 * Pet detection is the one thing this backend does not do: on device that is Vision or ML
 * Kit. A folder the user chose is assumed to be of their pet, so detection passes and quality
 * rejection still applies. Swap this when a detector is wired in and nothing downstream moves.
 */
export function toCandidate(p: Probed): Candidate {
  return {
    id: p.id,
    kind: p.kind,
    capturedAt: p.capturedAt,
    durationSec: p.durationSec,
    petDetected: true,
    petBoxArea: 0.3,
    offCentre: 0.15,
    hasFace: false,
    sharpness: p.sharpness,
    exposure: p.exposure,
  };
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

const stamp = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { month: "short", year: "numeric" });

const escapeDrawtext = (s: string) => s.replace(/[\\':]/g, (c) => `\\${c}`).replace(/,/g, "\\,");

/** Homebrew's default ffmpeg has no libfreetype, so a missing filter costs the date stamp only. */
let drawtext: boolean | null = null;
async function hasDrawtext(): Promise<boolean> {
  if (drawtext !== null) return drawtext;
  try {
    const { stdout } = await run("ffmpeg", ["-hide_banner", "-filters"], { maxBuffer: 8 << 20 });
    drawtext = /\bdrawtext\b/.test(stdout);
  } catch {
    drawtext = false;
  }
  return drawtext;
}

export interface RenderOptions {
  bpm?: number;
  beatsPerClip?: number;
  music?: string;
}

/**
 * Build the montage.
 *
 * The bookend cut goes first, oldest frame then newest, both held longer and stamped with
 * their date: that single edit carries the growth story. The rest follow in capture order.
 * Every clip is a whole number of beats long, so all cuts land on the grid; unsynced cuts read
 * as amateur no matter how good the frames are.
 */
export async function renderMontage(
  items: Probed[],
  outFile: string,
  opts: RenderOptions = {},
): Promise<{ out: string; clips: number; seconds: number }> {
  const bpm = opts.bpm ?? 100;
  const beatsPerClip = opts.beatsPerClip ?? 2;
  const beat = 60 / bpm;
  const clipSec = beat * beatsPerClip;
  const bookendSec = Math.max(clipSec, beat * 3);

  const selection = selectClips(items.map(toCandidate));
  const byId = new Map(items.map((i) => [i.id, i]));
  const chosen = selection.clips.map((c) => byId.get(c.id)!).filter(Boolean);
  if (chosen.length === 0) throw new Error("nothing usable in that folder");

  const canStamp = await hasDrawtext();
  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];
  let n = 0;

  const add = (p: Probed, startSec: number, seconds: number, dateStamp: boolean) => {
    if (p.kind === "video") inputs.push("-ss", startSec.toFixed(3), "-t", seconds.toFixed(3), "-i", p.file);
    else inputs.push("-loop", "1", "-t", seconds.toFixed(3), "-i", p.file);

    // Cover-crop to portrait, never letterbox: a montage of black bars looks like a mistake.
    let chain =
      `[${n}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,` +
      `crop=${W}:${H},setsar=1,fps=30,format=yuv420p`;
    if (dateStamp && canStamp) {
      chain +=
        `,drawtext=text='${escapeDrawtext(stamp(p.capturedAt))}':fontcolor=white:fontsize=64` +
        `:borderw=4:bordercolor=black@0.6:x=(w-text_w)/2:y=h-220`;
    }
    filters.push(`${chain}[v${n}]`);
    labels.push(`[v${n}]`);
    n += 1;
  };

  const oldest = chosen[0];
  const newest = chosen[chosen.length - 1];
  add(oldest, 0, bookendSec, true);
  if (newest !== oldest) add(newest, 0, bookendSec, true);

  const spent = new Set([oldest.id, newest.id]);
  for (const c of selection.clips) {
    const p = byId.get(c.id);
    if (!p || spent.has(p.id)) continue;
    add(p, p.kind === "video" ? bestSegment(c).startSec : 0, clipSec, false);
  }

  filters.push(`${labels.join("")}concat=n=${n}:v=1:a=0[outv]`);
  const map = ["-map", "[outv]"];
  const totalSec = 2 * bookendSec + (n - 2) * clipSec;

  if (opts.music) {
    inputs.push("-i", opts.music);
    filters.push(
      `[${n}:a]atrim=0:${totalSec.toFixed(3)},afade=t=out:st=${Math.max(0, totalSec - 1.2).toFixed(3)}:d=1.2[outa]`,
    );
    map.push("-map", "[outa]", "-c:a", "aac", "-b:a", "160k", "-shortest");
  }

  const tmp = await mkdtemp(join(tmpdir(), "petdiary-"));
  const script = join(tmp, "filters.txt");
  // Past a handful of clips the graph is far longer than a shell argument can safely be.
  await writeFile(script, filters.join(";\n"));
  try {
    await run(
      "ffmpeg",
      ["-y", ...inputs, "-filter_complex_script", script, ...map, "-c:v", "libx264",
       "-preset", "medium", "-crf", "20", "-movflags", "+faststart", outFile],
      { maxBuffer: 32 << 20 },
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  return { out: outFile, clips: n, seconds: totalSec };
}
