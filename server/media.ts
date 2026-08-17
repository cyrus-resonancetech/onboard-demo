/**
 * The media backend: read a folder, measure what is in it, render a montage.
 *
 * Ported from the Expo prototype's CLI, unchanged in substance. ffprobe reads the metadata,
 * ffmpeg measures quality and does the render, and `select.ts` decides what goes in. Nothing
 * here knows about HTTP; `index.ts` wraps it.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { bestSegment, monthKey, selectClips, type Candidate, type SelectionLimits } from "./select.js";
import {
  assetId,
  assignCluster,
  clustersForDir,
  freshRow,
  indexMetadata,
  recomputeHomeScores,
  rowsForDir,
  saveVision,
  type MediaRow,
} from "./db.js";
import type { MusicArc } from "./music.js";
import { hiss, impact, riser, shutter, whoosh } from "./sfx.js";
import { BORDER, COLOR, DURATION, SAFE_X, SPACE, TYPE } from "./design.js";
import { faceFor, hasDrawtext as probeDrawtext, textWidth, type FontRole } from "./fonts.js";

const run = promisify(execFile);

const PHOTO = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp"]);
const VIDEO = new Set([".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"]);

/**
 * The formats that need decoding before anything else can touch them.
 *
 * This is the whole reason a real iPhone library looked empty. ffmpeg only reads a HEIC when
 * the file happens to carry an embedded JPEG preview; a modern HEVC-coded one fails with
 * "moov atom not found", and `probeOne` swallowed that as "not usable media". A 2,000-photo
 * library scanned down to the 300 files that were already JPEG. Browsers are no better —
 * Chromium will not paint a HEIC at all — so the same gap emptied the scan grid.
 *
 * libheif, via ImageMagick, reads them properly. Decode once into a cached JPEG and every
 * stage downstream — probe, measure, render, and the `<img>` in the scan grid — works
 * unchanged on a format they all already understand.
 */
const HEIC = new Set([".heic", ".heif", ".avif"]);

const CACHE = resolve(process.cwd(), "server/cache");

/**
 * Decoding is CPU-bound, so fan out — but leave headroom.
 *
 * ImageMagick threads internally, so a pool near the core count saturates the machine and the
 * thumbnails the scan screen is waiting on end up queued behind the scan itself. Half the
 * cores keeps the interactive path responsive at almost no cost to the pass.
 */
const CONCURRENCY = Math.max(2, Math.min(8, Math.floor(cpus().length / 2)));

const exists = (p: string) => stat(p).then(() => true, () => false);

/**
 * One build per derived file, however many callers want it.
 *
 * The scan grid asks for hundreds of thumbnails at once and the measuring pass asks for the
 * same decodes from twelve workers, so the same photo gets requested several times within a
 * few milliseconds. Without this they race: each writes the same path, and a reader can be
 * handed a JPEG that is still half-written — which is what a broken frame in the grid is.
 */
const building = new Map<string, Promise<string>>();

function buildOnce(out: string, make: (tmp: string) => Promise<unknown>): Promise<string> {
  const running = building.get(out);
  if (running) return running;

  const promise = (async () => {
    if (await exists(out)) return out;
    // Write aside and rename: rename is atomic, so a concurrent reader sees either no file or
    // the finished one, never a partial.
    const tmp = `${out}.${process.pid}.${building.size}.tmp`;
    try {
      await make(tmp);
      await rename(tmp, out);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return out;
  })().finally(() => building.delete(out));

  building.set(out, promise);
  return promise;
}

/** Cache key from identity plus mtime, so editing a photo invalidates its derived files. */
async function cacheFile(file: string, suffix: string): Promise<string> {
  const s = await stat(file);
  const key = createHash("sha1")
    .update(`${file}:${s.size}:${s.mtimeMs}`)
    .digest("hex")
    .slice(0, 16);
  return join(CACHE, `${key}-${suffix}.jpg`);
}

/**
 * A path to this photo that ffmpeg and the browser can both read.
 *
 * Anything already web-safe is returned untouched: no copy, no re-encode, no quality lost.
 * Only HEIC pays the decode, and only once — the result is cached on disk.
 */
export async function normalise(file: string): Promise<string> {
  if (!HEIC.has(extname(file).toLowerCase())) return file;

  await mkdir(CACHE, { recursive: true });
  const out = await cacheFile(file, "full");

  // `[0]` takes the primary image: Live Photos and burst containers hold several, and without
  // it ImageMagick writes one JPEG per frame and the path we return is not the file it made.
  // 1920 is a cap, not a target — `>` never upscales a small photo.
  return buildOnce(out, (tmp) =>
    run(
      "convert",
      [`${file}[0]`, "-auto-orient", "-resize", "1920x1920>", "-quality", "88", `JPEG:${tmp}`],
      { maxBuffer: 8 << 20, env: { ...process.env, MAGICK_THREAD_LIMIT: "2" } },
    ),
  );
}

/**
 * A small JPEG for the scan grid.
 *
 * Separate from `normalise` because the grid shows thumbnails at 160pt: sending it a 1920px
 * photo costs about twenty times the bytes for pixels the layout throws away, and a scan of a
 * real library puts hundreds of these on screen.
 *
 * Built *from* the normalised copy rather than from the original, which matters more than it
 * looks. The grid asks for the same photos the measuring pass is decoding at that moment, and
 * decoding each HEIC twice — once for each purpose — meant the interactive path queued behind
 * a saturated CPU and the grid stayed empty. Going through `normalise` puts both behind the
 * same `buildOnce`, so the decode happens once and the thumbnail is a cheap downscale.
 */
export async function thumbnail(file: string, width = 480): Promise<string> {
  await mkdir(CACHE, { recursive: true });
  const out = await cacheFile(file, `t${width}`);
  const ext = extname(file).toLowerCase();

  if (VIDEO.has(ext)) {
    return buildOnce(out, (tmp) =>
      // A poster frame, taken a moment in rather than at 0s where the camera is still settling.
      run("ffmpeg", ["-y", "-ss", "0.5", "-i", file, "-frames:v", "1",
                     "-vf", `scale=${width}:-2`, "-q:v", "4", `${tmp}.jpg`],
          { maxBuffer: 8 << 20 }).then(() => rename(`${tmp}.jpg`, tmp)),
    );
  }

  const source = await normalise(file);
  return buildOnce(out, (tmp) =>
    run(
      "convert",
      [`${source}[0]`, "-auto-orient", "-resize", `${width}x${width}>`, "-quality", "82",
       `JPEG:${tmp}`],
      { maxBuffer: 8 << 20, env: { ...process.env, MAGICK_THREAD_LIMIT: "1" } },
    ),
  );
}

/** Portrait, the only orientation the video ships in. */
const W = 1080;
const H = 1920;

/**
 * Videos measured per scan, however many the folder holds.
 *
 * A ceiling exists only so a library that is mostly footage cannot turn the metadata pass
 * into a full decode of every clip; at this size it never binds on a phone library, where
 * video is a rounding error next to the photos.
 */
const VIDEO_MEASURE_CAP = 24;

const DAY = 86_400_000;

export interface Probed {
  id: string;
  file: string;
  /**
   * The decoded stand-in ffmpeg reads for measuring and rendering. Same as `file` for
   * everything web-native; a cached JPEG for HEIC, which ffmpeg cannot open directly.
   */
  source: string;
  /** Path the browser can load, relative to the static mount in index.ts. */
  url: string;
  kind: "photo" | "video";
  capturedAt: number;
  durationSec?: number;
  width: number;
  height: number;
  sharpness: number;
  exposure: number;
  /** EXIF GPS, when the camera wrote it. Fuel for the story engine, not for the cut. */
  lat?: number;
  lon?: number;
  /** EXIF lens string, carried only far enough to derive camera facing for the index. */
  lens?: string;
  /**
   * Seconds into the source to start playing, for one slice of a long video.
   *
   * Set only by `videoMoments`. When absent the renderer picks the best second itself; when
   * present it is an instruction, because the whole point of a mined segment is that it is a
   * *different* part of the recording from the one scoring picked.
   */
  segmentStart?: number;
}

/**
 * A file dated without opening it: the metadata pass the whole pipeline now hangs off.
 *
 * Phone cameras write the capture time into the filename (IMG20251115150303, VID_20260506_…,
 * 20240809_153020) and messenger exports use epoch milliseconds, so for a real library the
 * date of nearly every file is free. That observation is what lets the scan stop measuring
 * two thousand photos: dates come first at readdir speed, candidates get chosen from the
 * dates, and only candidates pay for a decode.
 */
export interface DatedFile {
  name: string;
  file: string;
  kind: "photo" | "video";
  capturedAt: number;
  /** File size, read from the same stat that gave us mtime. Bigger ≈ more detail at equal
   * resolution, which is the only quality signal available before anything is decoded. */
  size: number;
  /** Modification time, the media index's staleness key: an edited file re-analyzes. */
  mtime: number;
  /** True when the date came from the filename or EXIF rather than mtime, so downstream can
   * distrust mtime-dated files when picking bookends. */
  dateTrusted: boolean;
}

/** Capture time from the filename alone, or null. */
export function filenameDate(name: string): number | null {
  // IMG20251115150303 / VID_20260506_133807 / 20240809_153020 — date and time, any separators.
  let m = name.match(/(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})/);
  if (m) {
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
    if (Number.isFinite(t)) return t;
  }
  // Date only.
  m = name.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (m) {
    const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T12:00:00`);
    if (Number.isFinite(t)) return t;
  }
  // Epoch milliseconds, the shape messenger exports use.
  m = name.match(/^(1[5-9]\d{11})\b/);
  if (m) return Number(m[1]);
  return null;
}

/** Date every media file in a folder without decoding anything. Seconds, not minutes. */
export async function dateFolder(dir: string): Promise<DatedFile[]> {
  const root = resolve(dir);
  const names = mediaNames(await readdir(root));
  const out: DatedFile[] = [];
  for (const name of names) {
    const file = join(root, name);
    const fromName = filenameDate(name);
    let capturedAt = fromName;
    let size = 0;
    let mtime = 0;
    try {
      const s = await stat(file);
      size = s.size;
      mtime = s.mtimeMs;
      if (capturedAt === null) capturedAt = s.mtimeMs;
    } catch {
      continue;
    }
    out.push({
      name,
      file,
      kind: VIDEO.has(extname(name).toLowerCase()) ? "video" : "photo",
      capturedAt,
      size,
      mtime,
      dateTrusted: fromName !== null,
    });
  }
  return out.sort((a, b) => a.capturedAt - b.capturedAt);
}

/**
 * Choose which files are worth measuring, from dates and sizes alone.
 *
 * The montage wants at most `perMonth` clips from any month, so measuring fifty photos from
 * one enthusiastic afternoon buys nothing: the engine would throw away forty-eight of them.
 * Per month this keeps the best-spread handful — distinct days first, largest file per burst —
 * so two thousand files become a couple of hundred before a single pixel is decoded, and the
 * measured set still contains everything the final cut could plausibly want.
 */
export function planCandidates(dated: DatedFile[], perMonth = 6, cap = 220): DatedFile[] {
  // Every video is measured, always, before the month spread gets a say.
  //
  // The spread picks by position within a month (`collapsed[i * step]`) and knows nothing
  // about kind, so in a library that is 2,068 photos and 3 videos it selects footage about
  // six percent of the time. Anything it skips is never measured, and `loadIndexedProbed`
  // drops unmeasured rows — so the video was being eliminated two stages before the
  // selection engine, which is why a quota alone would not have produced a single frame of
  // movement. Videos are rare and cheap to measure next to a 2,000-file HEIC decode pass;
  // reserving them costs almost nothing and is the difference between a montage and a
  // slideshow.
  const videos = dated.filter((d) => d.kind === "video");
  const reserved = videos.slice(0, VIDEO_MEASURE_CAP);
  const reservedIds = new Set(reserved.map((d) => d.file));

  const byMonth = new Map<string, DatedFile[]>();
  for (const d of dated) {
    if (reservedIds.has(d.file)) continue; // already guaranteed a slot
    const dt = new Date(d.capturedAt);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const bucket = byMonth.get(key);
    if (bucket) bucket.push(d);
    else byMonth.set(key, [d]);
  }

  const picked: DatedFile[] = [];
  for (const bucket of byMonth.values()) {
    // Collapse bursts: within a ten-second window keep the largest file.
    const collapsed: DatedFile[] = [];
    for (const d of bucket) {
      const last = collapsed[collapsed.length - 1];
      if (last && d.capturedAt - last.capturedAt < 10_000) {
        if (d.size > last.size) collapsed[collapsed.length - 1] = d;
      } else {
        collapsed.push(d);
      }
    }
    // Spread across the month: evenly spaced picks cover more distinct days than the top of
    // any sort would, and distinct days are what make a month feel lived-in.
    if (collapsed.length <= perMonth) {
      picked.push(...collapsed);
    } else {
      const step = collapsed.length / perMonth;
      for (let i = 0; i < perMonth; i++) picked.push(collapsed[Math.floor(i * step)]);
    }
  }

  picked.sort((a, b) => a.capturedAt - b.capturedAt);
  // Thin the photo spread, never the reserved footage, then merge back in date order.
  const room = Math.max(0, cap - reserved.length);
  const thinned: DatedFile[] = [];
  if (picked.length <= room) {
    thinned.push(...picked);
  } else if (room > 0) {
    // Over the cap, thin evenly rather than truncating: cutting the tail would delete the
    // most recent months, and the newest frame is half the growth story.
    const step = picked.length / room;
    for (let i = 0; i < room; i++) thinned.push(picked[Math.floor(i * step)]);
  }
  return [...thinned, ...reserved].sort((a, b) => a.capturedAt - b.capturedAt);
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

/** EXIF "10/1, 50/1, 3189/100" DMS triple, with hemisphere, as a signed decimal degree. */
function dmsToDecimal(raw: string, ref: string): number | null {
  const parts = raw.split(",").map((p) => {
    const [num, den] = p.trim().split("/").map(Number);
    return den ? num / den : num;
  });
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  const deg = parts[0] + (parts[1] ?? 0) / 60 + (parts[2] ?? 0) / 3600;
  return /[SW]/i.test(ref) ? -deg : deg;
}

/**
 * Date and GPS from EXIF via a ping, which reads headers without decoding pixels — ~60ms even
 * on a HEIC. The GPS is for the story engine: where the photos were taken is one of the few
 * things the library knows that the user forgot.
 */
async function exifPing(
  file: string,
): Promise<{ date?: string; lat?: number; lon?: number; lens?: string }> {
  try {
    const { stdout } = await run(
      "identify",
      ["-ping", "-format",
       "%[EXIF:DateTimeOriginal]\t%[EXIF:GPSLatitude]\t%[EXIF:GPSLatitudeRef]\t%[EXIF:GPSLongitude]\t%[EXIF:GPSLongitudeRef]\t%[EXIF:LensModel]",
       `${file}[0]`],
      { env: { ...process.env, MAGICK_THREAD_LIMIT: "1" } },
    );
    const [date, latRaw, latRef, lonRaw, lonRef, lens] = stdout.split("\t");
    const lat = latRaw ? dmsToDecimal(latRaw, latRef ?? "") : null;
    const lon = lonRaw ? dmsToDecimal(lonRaw, lonRef ?? "") : null;
    return {
      date: date?.trim() || undefined,
      lat: lat ?? undefined,
      lon: lon ?? undefined,
      // Phones write "… back camera 5.1mm f/1.8" here — the only free facing signal there is.
      lens: lens?.trim() || undefined,
    };
  } catch {
    return {};
  }
}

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

  // ffprobe reads the container, and the container we hand it for a HEIC is a JPEG we just
  // wrote, whose creation time is now. The original still has its EXIF, so ask libheif for it.
  // Without this the whole library dates to this afternoon and the montage has nothing to say.
  if (HEIC.has(extname(file).toLowerCase())) {
    const exif = await exifPing(file);
    if (exif.date) candidates.unshift(exif.date);
  }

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
    // node's stat rather than the `stat` binary: `-f` means "format" on BSD and "filesystem"
    // on GNU, so shelling out dated every Linux scan to now and flattened the timeline.
    return (await stat(file)).mtimeMs;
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
    const source = await normalise(file);
    const { stdout } = await run("ffprobe", [
      "-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", source,
    ]);
    const json = JSON.parse(stdout);
    const v = (json.streams ?? []).find((s: any) => s.codec_type === "video");
    if (!v) return null;

    const tags = { ...(json.format?.tags ?? {}), ...(v.tags ?? {}) };
    const duration = Number(json.format?.duration);
    const durationSec = kind === "video" && Number.isFinite(duration) ? duration : undefined;
    const quality = await measure(source, kind, durationSec);
    // GPS from the original, not the decoded copy — ImageMagick strips location on resize.
    const gps = kind === "photo" ? await exifPing(file) : {};

    return {
      id: basename(file),
      file,
      source,
      // Served re-encoded rather than as the raw file: the grid needs pixels a browser will
      // actually paint, and for a HEIC the original is not that.
      url: `${urlBase}/${encodeURIComponent(basename(file))}`,
      kind,
      capturedAt: await captureDate(file, tags),
      durationSec,
      width: Number(v.width) || 0,
      height: Number(v.height) || 0,
      ...quality,
      lat: gps.lat,
      lon: gps.lon,
      lens: gps.lens,
    };
  } catch {
    return null;
  }
}

/** Every file in the folder this app considers media, without opening any of them. */
export function mediaNames(names: string[]): string[] {
  return names.filter((n) => {
    if (n.startsWith(".")) return false;
    const ext = extname(n).toLowerCase();
    return PHOTO.has(ext) || VIDEO.has(ext);
  });
}

/**
 * A folder's contents, immediately.
 *
 * The measuring pass takes minutes on a real library, and the scan screen needs something true
 * on it in the first second. Names and thumbnail URLs come straight from `readdir`, so the
 * grid fills with the user's own photos while the slow pass is still running behind it.
 */
export async function listFolder(dir: string, urlBase = "/thumb") {
  const names = mediaNames(await readdir(resolve(dir)));
  return names.map((name) => ({
    id: name,
    url: `${urlBase}/${encodeURIComponent(name)}`,
    kind: VIDEO.has(extname(name).toLowerCase()) ? ("video" as const) : ("photo" as const),
  }));
}

/**
 * Scan a folder. This is what stands in for the photo-library permission: on device it is
 * expo-media-library or PHPhotoLibrary, here it is a directory the user pointed us at.
 *
 * Two passes, deliberately lopsided. The first dates every file from names and stat alone —
 * milliseconds for thousands of files — and hands the full timeline to `onTimeline`, which is
 * everything the story engine and the scan screen's year strip need. The second decodes and
 * measures only the candidates `planCandidates` kept, because measuring a photo the month cap
 * would discard anyway is pure heat. A 2,000-file library costs ~200 decodes, not 2,000.
 *
 * The pool stays bounded well under core count so ImageMagick's own threads don't fight each
 * other, and so the thumbnails the scan screen requests keep rendering during the pass.
 */
export async function scanFolder(
  dir: string,
  urlBase = "/thumb",
  onProgress?: (done: number, total: number, item: Probed | null) => void,
  onTimeline?: (dated: DatedFile[]) => void,
): Promise<Probed[]> {
  const root = resolve(dir);
  const dated = await dateFolder(root);
  // Stage 1 lands in the index immediately: every file gets a metadata row before a single
  // pixel is decoded. This is what makes the montage, Wrapped and any future consumer agree
  // on what the library even is.
  indexMetadata(root, dated);
  onTimeline?.(dated);

  const centroids = clusterCentroids(root);
  const candidates = planCandidates(dated);
  const out: Probed[] = [];
  let next = 0;
  let done = 0;

  const worker = async () => {
    for (let i = next++; i < candidates.length; i = next++) {
      const d = candidates[i];
      const id = assetId(root, d.name);
      // The resume check. A row analyzed by the current analyzer with an unchanged mtime is
      // reconstructed from the index for free — kill the server mid-scan and the next pass
      // pays only for what it hadn't finished.
      const fresh = freshRow(id, d.mtime);
      let item: Probed | null;
      if (fresh && fresh.pet_detected !== null) {
        item = probedFromRow(fresh, urlBase, centroids);
      } else {
        item = await probeOne(d.file, urlBase);
        if (item) {
          const isPhoto = item.kind === "photo";
          saveVision(id, {
            // Pet detection is still the folder-grant assumption (see toCandidate); the
            // columns exist so a real detector slots in behind ANALYZER_VERSION+1.
            petDetected: true,
            petBboxRatio: 0.3,
            petCentering: 0.15,
            sharpness: item.sharpness,
            exposure: item.exposure,
            // Blur is the inverse of the Laplacian sharpness already measured — the same
            // number the montage uses to reject soft frames, kept here so Wrapped can
            // *celebrate* them instead. This is what makes Zoomies Incarnate possible.
            motionBlur: Math.max(0, Math.min(1, 1 - item.sharpness)),
            sceneClass: isPhoto ? await sceneOf(item.source) : null,
            cameraFacing: facingFromLens(item.lens),
            // Faces stay null on purpose: there is no detector here, and a guessed
            // co-appearance rate would put a fabricated number on a shareable card.
            humanFaceCount: null,
            dominantColors: isPhoto ? await dominantColors(item.source) : null,
            width: item.width,
            height: item.height,
            durationMs: item.durationSec !== undefined ? Math.round(item.durationSec * 1000) : null,
          });
          // The one moment raw GPS exists: it becomes a coarse cell id and is discarded.
          if (item.lat !== undefined && item.lon !== undefined) {
            assignCluster(root, id, item.lat, item.lon);
          }
        }
      }
      if (item) out.push(item);
      // Each item is handed over as it lands, not held back until the pass ends: the montage
      // only needs enough of the library to be worth watching, and the caller decides when.
      onProgress?.(++done, candidates.length, item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, worker),
  );

  recomputeHomeScores(root);
  return out.sort((a, b) => a.capturedAt - b.capturedAt);
}

/** Cluster centroids by id — the only location the index can hand back out. */
function clusterCentroids(dir: string): Map<number, { lat: number; lon: number }> {
  const map = new Map<number, { lat: number; lon: number }>();
  for (const c of clustersForDir(dir)) map.set(c.cluster_id, { lat: c.centroid_lat, lon: c.centroid_lng });
  return map;
}

/** An index row rehydrated into the shape the selection engine and renderer eat. */
function probedFromRow(
  row: MediaRow,
  urlBase: string,
  centroids: Map<number, { lat: number; lon: number }>,
): Probed {
  const at = row.location_cluster_id !== null ? centroids.get(row.location_cluster_id) : undefined;
  return {
    id: row.name,
    file: row.file,
    source: row.file, // re-derived by normalise() at render time; never trusted stale
    url: `${urlBase}/${encodeURIComponent(row.name)}`,
    kind: row.media_type === 1 ? "video" : "photo",
    capturedAt: row.captured_at,
    durationSec: row.duration_ms !== null ? row.duration_ms / 1000 : undefined,
    width: row.width ?? 0,
    height: row.height ?? 0,
    sharpness: row.sharpness ?? 0.5,
    exposure: row.exposure ?? 0.5,
    lat: at?.lat,
    lon: at?.lon,
  };
}

/**
 * The whole analyzed library from the index, no decoding: what /api/render and the story
 * hydrate from after a restart, and the reason "nothing scanned yet" stopped being a state
 * a rebooted server could be in.
 */
export function loadIndexedProbed(dir: string, urlBase = "/thumb"): Probed[] {
  const root = resolve(dir);
  const centroids = clusterCentroids(root);
  return rowsForDir(root)
    .filter((r) => r.analyzed_at !== null)
    .map((r) => probedFromRow(r, urlBase, centroids));
}

/** The index's dated timeline, for the story engine after a restart. */
export function loadIndexedTimeline(dir: string): DatedFile[] {
  return rowsForDir(resolve(dir)).map((r) => ({
    name: r.name,
    file: r.file,
    kind: r.media_type === 1 ? ("video" as const) : ("photo" as const),
    capturedAt: r.captured_at,
    size: r.size,
    mtime: r.mtime,
    dateTrusted: r.date_trusted === 1,
  }));
}

/**
 * Indoor or outdoor, from whole-frame HSL means in one ImageMagick call.
 *
 * 0 = indoor, 1 = outdoor. This is a heuristic and is treated as one everywhere downstream:
 * daylight is bright and saturated, indoor light is dim and washed, and a blue-dominant
 * frame is usually sky. It is deliberately *not* a gate in the archetype rules — a wrong
 * guess can nudge a classification but can never be the only reason one fires, because a
 * shareable card is the worst possible place to be confidently wrong.
 */
async function sceneOf(file: string): Promise<number | null> {
  try {
    const { stdout } = await run(
      "convert",
      [`${file}[0]`, "-auto-orient", "-resize", "160x160!", "-colorspace", "HSL",
       "-format", "%[fx:mean.r*360] %[fx:mean.g] %[fx:mean.b]", "info:"],
      { maxBuffer: 1 << 20, env: { ...process.env, MAGICK_THREAD_LIMIT: "1" } },
    );
    const [h, s, l] = stdout.trim().split(/\s+/).map(Number);
    if (![h, s, l].every(Number.isFinite)) return null;
    if (h >= 180 && h <= 265 && s > 0.12 && l > 0.42) return 1; // blue and bright: sky
    if (l < 0.40) return 0;                                     // dim: inside
    if (s > 0.28 && l > 0.52) return 1;                         // vivid daylight
    return 0;
  } catch {
    return null;
  }
}

/** Front or back camera, straight from the EXIF lens string when the phone wrote one. */
function facingFromLens(lens: string | undefined): number | null {
  if (!lens) return null;
  const l = lens.toLowerCase();
  if (l.includes("front")) return 1;
  if (l.includes("back") || l.includes("rear")) return 0;
  return null;
}

/**
 * Up to three dominant colours, for the palette poster. ImageMagick quantizes a 64px copy
 * down to three colours; the mode over a period of these is cheap and poster-ready.
 */
async function dominantColors(file: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      "convert",
      [`${file}[0]`, "-auto-orient", "-scale", "64x64", "-colors", "3", "-depth", "8",
       "-format", "%c", "histogram:info:"],
      { maxBuffer: 1 << 20, env: { ...process.env, MAGICK_THREAD_LIMIT: "1" } },
    );
    const hexes = [...stdout.matchAll(/#([0-9A-Fa-f]{6})/g)].map((m) => `#${m[1].toUpperCase()}`);
    return hexes.length ? [...new Set(hexes)].slice(0, 3).join(",") : null;
  } catch {
    return null;
  }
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
    // Mined segments are named `<file>#<n>`; the part before the marker is the recording
    // they all came out of, which is what the per-source cap counts.
    sourceId: p.id.split("#")[0],
    kind: p.kind,
    capturedAt: p.capturedAt,
    durationSec: p.durationSec,
    petDetected: true,
    petBoxArea: 0.3,
    offCentre: 0.15,
    hasFace: false,
    // Videos get a sharpness floor: the metric is built for stills, and a frame pulled from
    // motion scores "soft" even when the footage plays fine. Without this the montage came
    // out photos-only — every video in the library lost to the blur gate it never deserved.
    sharpness: p.kind === "video" ? Math.max(p.sharpness, 0.45) : p.sharpness,
    exposure: p.exposure,
  };
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

/** Day precision on purpose: the running stamp is the "time is advancing" ticker, and a
 * date that changes on every cut is what sells it — month-level barely moves. */
const stamp = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** Split a line for drawtext, which cannot wrap, at the word boundary nearest the middle. */
function splitLine(text: string, maxChars = 26): string[] {
  if (text.length <= maxChars) return [text];
  const words = text.split(" ");
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const left = words.slice(0, i).join(" ").length;
    const diff = Math.abs(left - text.length / 2);
    if (diff < bestDiff) { bestDiff = diff; best = i; }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Homebrew's default ffmpeg has no libfreetype, so a missing filter costs the date stamp only. */
let drawtext: boolean | null = null;
async function hasDrawtext(): Promise<boolean> {
  if (drawtext !== null) return drawtext;
  drawtext = await probeDrawtext(async () => {
    const { stdout } = await run("ffmpeg", ["-hide_banner", "-filters"], { maxBuffer: 8 << 20 });
    return stdout;
  });
  return drawtext;
}

/**
 * The Pawcast wordmark, rasterised out of the design system's own SVG.
 *
 * The DS's reuse rule is that an organism composes atoms and never redraws one, and the
 * wordmark is the atom people most want to redraw: it is `Pawc●st`, where the `a` is an
 * orange REC dot, and every hand-rolled version gets that dot wrong. The end card used to
 * set the literal string "Pet Diary" in Fetch Orange at body size — the wrong name, in a
 * colour the DS bans for text — so it is now the real mark, themed to cream by injecting
 * `color` for the file's `currentColor` fills and rasterised by librsvg at the width we
 * actually need. The Fetch dot is baked into the source and stays Fetch.
 */
const WORDMARK_SVG = resolve(process.cwd(), "server/assets/brand/wordmark.svg");

async function wordmark(dir: string, width: number): Promise<string | null> {
  try {
    const source = await readFile(WORDMARK_SVG, "utf8");
    const themed = join(dir, "wordmark.svg");
    const out = join(dir, "wordmark.png");
    // `currentColor` has nothing to inherit from in a standalone rasterise, so the cream is
    // supplied on the root element. The mirrored asset itself is never edited.
    await writeFile(themed, source.replace("<svg ", `<svg color="#${COLOR.textOnDark.slice(2)}" `));
    await run("ffmpeg", ["-y", "-width", String(Math.round(width)), "-i", themed, "-frames:v", "1", out]);
    return out;
  } catch (err) {
    // A missing wordmark costs a logo, not a video.
    console.warn("[render] wordmark unavailable:", (err as Error).message);
    return null;
  }
}

/** The lines the story engine wrote. Without them the render still works, just wordless. */
export interface StoryLines {
  title: string;
  subtitle: string;
  chapters: { month: string; caption: string }[];
  interlude?: string;
  closing: string;
}

/**
 * The numbers the montage puts on screen.
 *
 * Deliberately a flat bag of finished figures rather than the library: the arithmetic
 * belongs to `stats.ts`, which is pure, tested and already the source Pet Wrapped counts
 * from. Computing a second set here would give the same library two different totals
 * depending on which screen you were looking at, and the whole persuasive force of these
 * numbers is that they are true.
 */
export interface MontageStats {
  /** Photos + videos of the pet — what "moments" means everywhere in the product. */
  moments: number;
  photos: number;
  videos: number;
  /** First capture to last: how long you have been doing this. */
  spanDays: number;
  /** Days that actually have a capture — always ≤ spanDays, and a different feeling. */
  distinctDays: number;
  longestStreak: number;
  biggestDay: { date: string; count: number } | null;
  /** Distinct non-home places, already reduced to a count by stats.ts. */
  places: number;
  /** 'YYYY-MM' → the chapter chip's numbers. */
  byMonth: Record<string, { moments: number; days: number }>;
}

export interface RenderOptions {
  bpm?: number;
  beatsPerClip?: number;
  music?: string;
  story?: StoryLines;
  /** A plan already built by `planMontage`, so music and video agree on one timeline. */
  plan?: MontagePlan;
  /** The figures for the stat beats. Without them the montage renders wordless-by-numbers. */
  stats?: MontageStats;
}

/**
 * Colour, type and spacing all come from `design.ts`, which is the Pawcast design system
 * solved for this canvas. Nothing in this file may spell a hex or a font size directly:
 * that is how the montage drifted off-brand while the app around it stayed on it.
 */

/**
 * What the render will do before it does a frame of it: every clip length, every seam.
 * Existing so the music can be generated against the montage's real structure — the track
 * turns joyful at the exact second the second rush starts — instead of a guessed duration.
 */
export interface MontagePlan {
  /** Which rhythm produced these numbers. */
  pace: Pace;
  /** Chronological picks, bookends included. */
  chosen: Probed[];
  /** Seconds per chosen clip, same order. */
  clipSeconds: number[];
  titleSec: number;
  closingSec: number;
  interludeSec: number;
  /** Index into the middle run (chosen minus bookends) after which the breath card plays. */
  interludeAfter: number;
  totalSec: number;
  /** The structural seams, shaped for the music generator. */
  arc: MusicArc;
}

/**
 * The two rhythms, kept side by side so they can be compared on the same library.
 *
 *   story — the two-wave cut: clips breathe, accelerate, pause, rush, land.
 *   rapid — a flipbook: every middle clip the same half second, many more of them.
 *
 * Everything else about the two is identical — same story lines, same stickers, same
 * running clock, same music arc — so whichever lands harder, it is the pacing that did it.
 */
export type Pace = "story" | "rapid";

/** Flat half-second cuts, the flipbook's whole idea. */
const RAPID_CLIP_SEC = 0.5;

/** Rapid packs many more frames in, so it may take more per month and more overall. */
const LIMITS: Record<Pace, SelectionLimits> = {
  story: { minClips: 8, maxClips: 40, perMonth: 3, minVideos: 8, maxPerSource: 2 },
  rapid: { minClips: 8, maxClips: 60, perMonth: 5, minVideos: 10, maxPerSource: 3 },
};

/**
 * The shortest slot a video may be given, whatever the pacing curve wanted.
 *
 * Selecting footage and then handing it a 0.32s slot at the peak of the rush is the same as
 * not selecting it: at a third of a second a video is indistinguishable from a slightly
 * blurry still, and the one thing footage is in the montage *for* is movement. A second and
 * a half is enough to register a tail wag, which is the whole point.
 */
const VIDEO_MIN_SEC = 1.5;

/**
 * A long video is not one moment, it is several — so mine it for more than one.
 *
 * The library that prompted this holds three clips of 15s, 68s and 120s: **203 seconds of
 * footage**, of which the montage was using four and a half. The selection engine treats a
 * file as an atom, so a two-minute video competed for exactly one slot and then played a
 * second and a half of itself.
 *
 * Splitting it fixes that honestly rather than by repetition. Each extra segment is a
 * genuinely different part of the recording, and its `capturedAt` is the real wall-clock
 * moment it was filmed — the file's own timestamp plus the offset into it. That is not a
 * bookkeeping trick: it is when the footage happened, so the date ticker stays truthful, and
 * it puts the segments far enough apart in time that `dropDuplicateMoments` reads them as the
 * separate moments they are instead of collapsing them as a burst.
 */
const VIDEO_SEGMENT_EVERY_SEC = 14;
const VIDEO_SEGMENTS_MAX = 4;

export function videoMoments(items: Probed[]): Probed[] {
  const out: Probed[] = [];
  for (const p of items) {
    out.push(p);
    const dur = p.durationSec ?? 0;
    if (p.kind !== "video" || dur < VIDEO_SEGMENT_EVERY_SEC * 2) continue;

    const cuts = Math.min(VIDEO_SEGMENTS_MAX, Math.floor(dur / VIDEO_SEGMENT_EVERY_SEC));
    for (let k = 1; k < cuts; k++) {
      // Evenly spaced, and never the very end — a clip's last second is usually the hand
      // reaching for the stop button.
      const startSec = (dur * k) / cuts;
      if (startSec + VIDEO_MIN_SEC > dur - 0.5) break;
      out.push({
        ...p,
        id: `${p.id}#${k}`,
        segmentStart: startSec,
        capturedAt: p.capturedAt + Math.round(startSec * 1000),
      });
    }
  }
  return out;
}

/**
 * Decide the whole cut — what plays and for how long — without rendering anything.
 *
 * The target is a 30–45 second video cut like a 1 Second Everyday reel: quick from the
 * first minute, quicker as it goes. The pacing is still two waves, not one ramp. Wave one
 * opens around 1.15s a clip and accelerates as the months start flying. The interlude then
 * stops everything for one dark card — the breath — and wave two rides the release: quicker
 * onset, a harder peak (0.32s a clip, where the music turns joyful), then a short exhale
 * into the held newest frame. Acceleration is what "time flying" feels like; doing it twice
 * with a gap in between is what makes the second rush hit harder than the first. Small
 * libraries that can't feed two waves get a single ramp and no interlude.
 */
export function planMontage(items: Probed[], story?: StoryLines, pace: Pace = "story"): MontagePlan {
  // Long videos are split into their several moments before anything is chosen, so the
  // quota is competing over segments rather than files and 200 seconds of footage can
  // contribute more than one slot's worth.
  const moments = videoMoments(items);
  const selection = selectClips(moments.map(toCandidate), LIMITS[pace]);
  const byId = new Map(moments.map((i) => [i.id, i]));
  const chosen = selection.clips.map((c) => byId.get(c.id)!).filter(Boolean);
  if (chosen.length === 0) throw new Error("nothing usable in that folder");

  const titleSec = story ? 2.2 : 0;
  const closingSec = story ? 3.0 : 0;
  const oldestHold = 2.6;
  const newestHold = chosen.length > 1 ? 2.8 : 0;
  const m = Math.max(0, chosen.length - 2);

  const hasInterlude = Boolean(story?.interlude) && m >= 8;
  const interludeSec = hasInterlude ? 2.4 : 0;
  const interludeAfter = hasInterlude ? Math.floor(m * 0.55) : -1;

  const clipSeconds: number[] = [oldestHold];
  for (let i = 0; i < m; i++) {
    let s: number;
    if (pace === "rapid") {
      s = RAPID_CLIP_SEC;
    } else if (!hasInterlude) {
      const t = m <= 1 ? 0 : i / (m - 1);
      s = t < 0.72
        ? 1.1 - (1.1 - 0.45) * (t / 0.72)
        : 0.45 + (0.9 - 0.45) * ((t - 0.72) / 0.28);
    } else if (i <= interludeAfter) {
      const t = interludeAfter <= 0 ? 1 : i / interludeAfter;
      s = 1.15 - (1.15 - 0.5) * Math.pow(t, 1.15);
    } else {
      const rest = Math.max(1, m - interludeAfter - 2);
      const t = (i - interludeAfter - 1) / rest;
      s = t < 0.78
        ? 0.8 - (0.8 - 0.32) * Math.pow(t / 0.78, 1.25)
        : 0.32 + (0.9 - 0.32) * Math.pow((t - 0.78) / 0.22, 1.4);
    }
    // Footage overrides the curve. The rush is built out of stills; a video inside it is the
    // moment the montage stops being a slideshow, so it gets held long enough to be seen —
    // and the clip's own length caps it, since padding past the end just freezes a frame.
    const clip = chosen[1 + i];
    if (clip?.kind === "video") {
      s = Math.max(s, Math.min(VIDEO_MIN_SEC, clip.durationSec ?? VIDEO_MIN_SEC));
    }
    clipSeconds.push(Number(s.toFixed(3)));
  }
  if (chosen.length > 1) clipSeconds.push(newestHold);

  let clock = titleSec + oldestHold;
  const firstHoldEndSec = clock;
  let interludeStartSec: number | undefined;
  let interludeEndSec: number | undefined;
  for (let i = 0; i < m; i++) {
    clock += clipSeconds[1 + i];
    if (i === interludeAfter) {
      interludeStartSec = clock;
      clock += interludeSec;
      interludeEndSec = clock;
    }
  }
  const outroStartSec = clock;
  clock += newestHold + closingSec;
  const totalSec = Number(clock.toFixed(3));

  return {
    pace, chosen, clipSeconds, titleSec, closingSec, interludeSec, interludeAfter, totalSec,
    arc: { totalSec, titleEndSec: titleSec, firstHoldEndSec, interludeStartSec, interludeEndSec, outroStartSec },
  };
}

/**
 * The one number the breath card holds, chosen for this library rather than fixed.
 *
 * A hardcoded stat is wrong for somebody: "12 days in a row" is a lovely fact about a
 * devoted owner and a limp one about somebody whose best run is two. So the candidates are
 * ranked by how much they actually say, and a stat only qualifies once it clears a floor
 * that makes it worth putting on screen at display size. Falls through to null — and the
 * card then plays as the plain breath it was before — rather than showing a number nobody
 * would brag about.
 */
function pickBigStat(stats?: MontageStats): { value: string; label: string } | null {
  if (!stats) return null;
  const n = (x: number) => x.toLocaleString("en-GB");

  if (stats.longestStreak >= 7) {
    return { value: n(stats.longestStreak), label: "days in a row" };
  }
  if (stats.biggestDay && stats.biggestDay.count >= 20) {
    const when = new Date(`${stats.biggestDay.date}T00:00:00`);
    const month = Number.isNaN(when.getTime())
      ? null
      : when.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    return {
      value: n(stats.biggestDay.count),
      label: month ? `in one day, ${month}` : "in a single day",
    };
  }
  if (stats.distinctDays >= 30) {
    return { value: n(stats.distinctDays), label: "days you reached for the camera" };
  }
  if (stats.places >= 5) return { value: n(stats.places), label: "places, together" };
  if (stats.moments >= 100) return { value: n(stats.moments), label: "moments, so far" };
  return null;
}

/**
 * The closing stat grid: at most three figures, each one that survived being worth printing.
 *
 * Labels are single words on purpose. R1 makes body the floor for anything a user reads and
 * says sub-body hierarchy is colour and weight rather than size — so a label cannot be
 * shrunk to fit, which means it has to be short enough not to need shrinking. "days"
 * measures about 210px in a 300px column; "days together" would not fit and the honest fix
 * is a shorter word, not a smaller one.
 */
function statGrid(stats: MontageStats | undefined, videosInCut: number): { value: string; label: string }[] {
  if (!stats) return [];
  const n = (x: number) => x.toLocaleString("en-GB");
  const columns: { value: string; label: string }[] = [
    { value: n(stats.moments), label: "moments" },
    { value: n(stats.spanDays), label: "days" },
  ];
  // The third column is whichever fact this library actually has. Videos lead, because the
  // montage now guarantees footage and the count is the receipt for that promise.
  if (videosInCut > 0) columns.push({ value: n(videosInCut), label: "videos" });
  else if (stats.places >= 3) columns.push({ value: n(stats.places), label: "places" });
  else if (stats.distinctDays > 0) columns.push({ value: n(stats.distinctDays), label: "days shot" });
  return columns;
}

/**
 * Build the montage as a story, not a slideshow.
 *
 * The shape is the emotion. A cold-open title card names what you are about to feel. The
 * oldest frame is held long — long enough to register *how small they were* — then the
 * middle runs the two-wave acceleration from `planMontage`, with the interlude card as the
 * breath between waves. The rush eases off, the newest frame holds, and the end card does
 * the arithmetic ("2,011 photos. 214 days.") that turns a cute video into a lump in the
 * throat. Every still breathes with a slow Ken Burns drift, because a frozen photo reads as
 * a document and a moving one reads as a memory.
 *
 * The words live on their own layer. Captions used to be drawn inside individual clips and
 * died with them — at rush speed that meant lines flashing for half a second. Now every
 * chapter line is a sticker on the *finished* timeline: it slaps on with its month chip as
 * its clip cuts in, stays up while three or four clips rush past underneath, and leaves on a
 * cut. Cream face, ink rim, Martian Mono date — the app's sticker language, so the words
 * read as Pawcast and not as a subtitle track.
 */
export async function renderMontage(
  items: Probed[],
  outFile: string,
  opts: RenderOptions = {},
): Promise<{ out: string; clips: number; seconds: number; videos: number }> {
  const story = opts.story;
  const stats = opts.stats;
  const plan = opts.plan ?? planMontage(items, story);
  const { chosen, clipSeconds } = plan;
  const videosInCut = chosen.filter((c) => c.kind === "video").length;

  /** Days since the first frame in the cut, 1-based: the montage's own odometer. */
  const dayZero = chosen[0].capturedAt;
  const dayNumber = (ms: number) => Math.max(1, Math.round((ms - dayZero) / DAY) + 1);

  // Re-resolve every decode instead of trusting the path recorded at scan time. The cache is
  // derived data — safe to clear at any moment — and a stale path takes the whole filter graph
  // down with it rather than costing one clip. `normalise` is cached, so this is free when warm.
  await Promise.all(
    chosen.map(async (p) => {
      p.source = await normalise(p.file);
    }),
  );

  const canStamp = await hasDrawtext();

  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];
  /** Filter chains and ffmpeg inputs count separately: cards are lavfi sources that consume
   * no input, so using one counter for both makes every clip read its neighbour's file. */
  let n = 0;        // chains / concat segments
  let inputIdx = 0; // actual -i inputs
  let clock = 0;    // running total, so overlays, fades and the music trim agree on time

  const FPS = 30;

  // Every on-screen line goes through a textfile, not text=. The AI writes apostrophes and
  // the user writes names like "Cá", and ffmpeg's two-level filtergraph escaping turns both
  // into parse errors ("No such filter: '0.25)'") the moment a quote slips through. A file
  // sidesteps the entire escaping problem and is unicode-clean.
  const tmp = await mkdtemp(join(tmpdir(), "petdiary-"));
  let textCount = 0;
  const textWrites: Promise<void>[] = [];
  const textFile = (line: string): string => {
    const path = join(tmp, `text-${textCount++}.txt`);
    textWrites.push(writeFile(path, line));
    return path;
  };

  /**
   * One line of card copy, faded in and out.
   *
   * The face is chosen per line rather than per card, because that is the only level at
   * which the design system's two rules can both hold: Fredoka is a heading voice (H4 and
   * up, so a lead-sized subtitle is Rethink Sans even on a title card), and a line carrying
   * Vietnamese has to reach the one vendored face that can draw it. `faceFor` owns both
   * decisions — see fonts.ts.
   */
  const text = async (
    line: string, size: number, y: string, dur: number,
    { color = COLOR.textOnDark, delay = 0, role = "body" as FontRole, x = "(w-text_w)/2" }:
      { color?: string; delay?: number; role?: FontRole; x?: string } = {},
  ) => {
    const fade = DURATION.page;
    const out = DURATION.slow;
    const alpha =
      `if(lt(t,${delay}),0,if(lt(t,${delay + fade}),(t-${delay})/${fade},` +
      `if(gt(t,${(dur - out).toFixed(2)}),max(0,(${dur.toFixed(2)}-t)/${out}),1)))`;
    const face = await faceFor(role, line);
    return (
      `drawtext=textfile=${textFile(line)}` +
      (face ? `:fontfile=${face}` : "") +
      `:fontcolor=${color}:fontsize=${size}:alpha='${alpha}'` +
      // A card is a flat Forest panel, so the copy needs no rim to survive it. Only the
      // stickers that sit over photography carry one.
      `:x=${x}:y=${y}`
    );
  };

  /** Cut boundaries on the finished timeline: caption stickers enter and leave on these. */
  const cutTimes: number[] = [];
  /** Card windows, so a lower-third sticker never lingers over a full-frame card. */
  const cardRanges: { start: number; end: number }[] = [];

  /**
   * A full-frame card — in DS terms a **keepsake panel**: Forest Keep, cream copy, film grain.
   *
   * It used to be painted in `--color-text` ink, which is the body-text colour pressed into
   * service as a surface because it happened to be dark. Forest is the token that actually
   * means "dark panel you keep", it is the only dark surface the DS clears cream body copy
   * against (≥11:1), and it stops the montage's most emotional frames reading as a black
   * slate with words on it.
   */
  const card = async (
    seconds: number,
    lines: {
      line: string; size: number; y: string;
      delay?: number; role?: FontRole; color?: string; x?: string;
    }[],
  ) => {
    let chain =
      `color=c=${COLOR.secondary}:s=${W}x${H}:r=${FPS}:d=${seconds.toFixed(2)},format=yuv420p,` +
      `noise=alls=4:allf=t+u`;
    if (canStamp) {
      for (const l of lines) {
        chain += `,${await text(l.line, l.size, l.y, seconds, {
          color: l.color ?? COLOR.textOnDark, delay: l.delay ?? 0, role: l.role ?? "body",
          ...(l.x ? { x: l.x } : {}),
        })}`;
      }
    }
    chain +=
      `,fade=t=in:d=${DURATION.page},` +
      `fade=t=out:st=${(seconds - DURATION.page).toFixed(2)}:d=${DURATION.page}`;
    filters.push(`${chain}[v${n}]`);
    labels.push(`[v${n}]`);
    n += 1;
    cardRanges.push({ start: clock, end: clock + seconds });
    clock += seconds;
    cutTimes.push(clock);
  };

  /** Card copy keeps a gutter, same as any DS surface: nothing runs to the frame edge. */
  const SAFE_W = W - SPACE.s48 * 2;

  /** Thousands separators, because "2076" and "2,076" are different-sized feelings. */
  const num = (n: number) => n.toLocaleString("en-GB");

  /** "1 photo" / "2 photos" — a stat that misspells its own unit stops reading as true. */
  const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

  /**
   * Lay a line of card copy out so it fits the frame — wrap first, shrink only if it still
   * overhangs.
   *
   * `drawtext` centres on `(w-text_w)/2`, which for an over-wide line centres it off *both*
   * edges: the first and last words leave the video entirely. Nothing in ffmpeg reflows, so
   * the fitting has to happen here, and it has to use the font's real advance widths — the
   * old "roughly 0.58em a character" guess is what let a 1,142px subtitle onto a 1,080px
   * frame. Wrapping before shrinking keeps the type on its DS size in the common case, which
   * matters because the scale is the design; shrinking is the fallback, not the first move.
   */
  const fitLines = async (
    line: string, size: number, role: FontRole,
    { maxW = SAFE_W, wrapAt = 0 }: { maxW?: number; wrapAt?: number } = {},
  ) => {
    const face = await faceFor(role, line);
    const widthOf = (t: string, s: number) => textWidth(face, t, s);
    const measure = async (parts: string[], s: number) =>
      Math.max(...(await Promise.all(parts.map((p) => widthOf(p, s)))));

    // `wrapAt` is a deliberate wrap (the caption sticker wants a compact block whether or
    // not one line would have fitted); without it, wrapping is a response to overflow only.
    let lines = wrapAt ? splitLine(line, wrapAt) : [line];
    if ((await measure(lines, size)) <= maxW) return { lines, size };

    if (lines.length === 1) {
      lines = splitLine(line, Math.ceil(line.length / 2));
      if ((await measure(lines, size)) <= maxW) return { lines, size };
    }

    // Wrapped as far as it goes and still over: take the block down by exactly the overhang.
    const widest = await measure(lines, size);
    return { lines, size: Math.max(TYPE.fine, Math.floor(size * (maxW / widest))) };
  };

  /**
   * One clip. Photos get a Ken Burns drift (alternating in/out so consecutive stills don't
   * pump in the same direction); videos play straight. The story's words are drawn later on
   * the finished timeline, but the running date chip is burned here, per clip: it changes on
   * every single cut, which is the 1-Second-Everyday trick — the ticking date is what makes
   * the viewer feel time advancing under the rush.
   */
  const add = async (
    p: Probed, seconds: number,
    { zoom = "in", fadeIn = false, fadeOut = false, flash = false }: {
      zoom?: "in" | "out"; fadeIn?: boolean; fadeOut?: boolean;
      /** Open this clip with a white pop — the old slide-projector cut, used on chapter starts. */
      flash?: boolean;
    } = {},
  ) => {
    const src = p.source ?? p.file;
    const frames = Math.round(seconds * FPS);
    let chain: string;

    if (p.kind === "video") {
      // A mined segment already knows which part of the recording it is; only an unsliced
      // video asks the scorer where to start.
      const start = p.segmentStart ?? bestSegment(toCandidate(p), seconds).startSec;
      inputs.push("-ss", start.toFixed(3), "-t", seconds.toFixed(3), "-i", src);
      // Exact length is not optional: every overlay window and music seam downstream is
      // computed from the clock, and a source video shorter than its slot would silently
      // shift all of them. Clone-pad past the end, then trim to the frame.
      chain =
        `[${inputIdx}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,` +
        `crop=${W}:${H},setsar=1,fps=${FPS},` +
        `tpad=stop_mode=clone:stop_duration=${seconds.toFixed(3)},` +
        `trim=duration=${seconds.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p`;
    } else {
      // Single frame in; zoompan duplicates it for `frames` while drifting. The pre-scale
      // matters: zoompan zooming a small image up is a blur, zooming a cover-cropped one is
      // a camera move. 1.5× headroom (not 2×) keeps forty-odd simultaneous chains inside RAM.
      inputs.push("-i", src);
      const zw = W * 1.5;
      const zh = H * 1.5;
      const drift = 0.10; // total zoom travel — felt, not seen
      const z =
        zoom === "in"
          ? `min(1+${(drift / frames).toFixed(6)}*on,${(1 + drift).toFixed(2)})`
          : `max(${(1 + drift).toFixed(2)}-${(drift / frames).toFixed(6)}*on,1)`;
      chain =
        `[${inputIdx}:v]scale=${zw}:${zh}:force_original_aspect_ratio=increase,` +
        `crop=${zw}:${zh},setsar=1,` +
        `zoompan=z='${z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2'` +
        `:d=${frames}:s=${W}x${H}:fps=${FPS},format=yuv420p`;
    }
    inputIdx += 1;

    // The film look: a touch of vignette, living grain, slightly lifted saturation. Together
    // they push a clinical phone photo toward "footage of a memory" — felt, not noticed.
    chain += `,vignette=angle=PI/4.6,noise=alls=5:allf=t+u,eq=saturation=1.06:contrast=1.03`;

    // The chapter pop goes on before the clock, not after. Drawn the other way round it
    // washed the date out to pure white for two frames on every chapter start — the montage
    // did carry a stamp on all 40 clips, but on the flashed ones you could not see it.
    if (flash) chain += `,fade=t=in:d=${DURATION.fast}:color=white`;

    // The running clock, top-left where 1SE keeps it, on every single clip: the date as a
    // chip, and under it the day number counted from the first photo in the cut. Both are
    // deliberately large — at a third of a second a subtle stamp is invisible, and this is
    // the element carrying "time is advancing", so it has to survive the rush. The day
    // counter does the work the date can't: "day 1,326" is a number you feel.
    //
    // The chip follows the DS's chip rule rather than inverting it. It used to be Sunbeam
    // text on a near-opaque ink box — a saturated colour carrying small text, which the
    // system bans; a chip is a *soft tint behind ink*. Sunbeam-soft with ink copy is 14.3:1,
    // reads as the same sticker family as the captions below it, and survives being laid
    // over a bright photo, which Sunbeam-on-ink never reliably did. Both are body size:
    // under R1 body is the floor, and hierarchy between them is colour and weight, not size.
    if (canStamp) {
      const date = stamp(p.capturedAt);
      const day = `day ${dayNumber(p.capturedAt).toLocaleString()}`;
      const [dateFace, dayFace] = await Promise.all([faceFor("body", date), faceFor("bodyQuiet", day)]);
      chain +=
        `,drawtext=textfile=${textFile(date)}` +
        (dateFace ? `:fontfile=${dateFace}` : "") +
        `:fontcolor=${COLOR.text}:fontsize=${TYPE.body}` +
        `:box=1:boxcolor=${COLOR.sunSoft}@0.95:boxborderw=${SPACE.s16}` +
        // Title-safe, not flush left: the montage is watched full-bleed on a taller screen
        // and the crop was eating the day of the month. See SAFE_X in design.ts.
        `:x=${SAFE_X}:y=${SPACE.s64}` +
        `,drawtext=textfile=${textFile(day)}` +
        (dayFace ? `:fontfile=${dayFace}` : "") +
        `:fontcolor=${COLOR.textOnDark}:fontsize=${TYPE.body}` +
        `:borderw=${BORDER.medium}:bordercolor=${COLOR.text}@0.85` +
        `:x=${SAFE_X}:y=${SPACE.s64 + TYPE.body + SPACE.s40}`;
    }

    if (fadeIn) chain += `,fade=t=in:d=${DURATION.page}`;
    if (fadeOut) {
      chain += `,fade=t=out:st=${(seconds - DURATION.page).toFixed(2)}:d=${DURATION.page}`;
    }

    filters.push(`${chain}[v${n}]`);
    labels.push(`[v${n}]`);
    n += 1;
    clock += seconds;
    cutTimes.push(clock);
  };

  // --- the cut ---------------------------------------------------------------

  const oldest = chosen[0];
  const newest = chosen[chosen.length - 1];
  const middle = chosen.slice(1, Math.max(1, chosen.length - 1));

  const captionFor = (p: Probed): string | undefined =>
    story?.chapters.find((c) => c.month === monthKey(p.capturedAt))?.caption;

  /**
   * The narrative events: a chapter line plus its month, pinned to the moment its clip cuts
   * in. Collected here, drawn after the concat. Events keep a minimum gap so two stickers
   * never fight, and the last chapter is reserved for the held newest frame — the line that
   * says "today" belongs on today's photo, not wherever that month first appears in the rush.
   */
  const events: { caption: string; stat?: string; dateMs: number; startSec: number }[] = [];
  const MIN_EVENT_GAP = 2.0;
  const lastEventStart = () => (events.length ? events[events.length - 1].startSec : -Infinity);

  /**
   * The chapter's own numbers, so a caption is a claim with evidence under it rather than a
   * mood. "adventures filling the days" is a nice line; "adventures filling the days / 128
   * moments · 19 days" is that line plus the reason it is true.
   *
   * Months too thin to be worth a figure return null and the sticker stays a plain caption —
   * a chapter chip reading "2 moments · 1 day" undersells the month rather than selling it.
   */
  const statFor = (ms: number): string | undefined => {
    const m = stats?.byMonth[monthKey(ms)];
    if (!m || m.moments < 5) return undefined;
    return `${plural(m.moments, "moment")}  ·  ${plural(m.days, "day")}`;
  };

  // Cold open: name the feeling before showing a single frame. The title is the one Display
  // role in the montage and therefore the one place Fredoka belongs; the subtitle sits at
  // lead size, which is under the DS's H4 boundary, so it takes the body face in Sunbeam.
  if (story) {
    const title = await fitLines(story.title, TYPE.display, "display");
    const sub = await fitLines(story.subtitle, TYPE.lead, "body");
    // The scale of what you are about to watch, stated before the first frame. A montage
    // opening on "2,076 moments · 756 days" is making a claim the next forty seconds then
    // pay off; opening on a title alone is just a title.
    const scale = stats
      ? `${plural(stats.moments, "moment")}  ·  ${plural(stats.spanDays, "day")}`
      : null;
    const scaleLine = scale ? await fitLines(scale, TYPE.body, "body") : null;

    // Stacked from measured line heights rather than nudged with hand-picked offsets, so a
    // title that wrapped to two lines still sits centred against its subtitle.
    const titleRow = Math.round(title.size * 1.2);
    const subRow = Math.round(sub.size * 1.35);
    const scaleRow = scaleLine ? Math.round(scaleLine.size * 1.35) : 0;
    const block =
      title.lines.length * titleRow + SPACE.s48 + sub.lines.length * subRow +
      (scaleLine ? SPACE.s40 + scaleLine.lines.length * scaleRow : 0);
    const top = Math.round((H - block) / 2);
    const subTop = top + title.lines.length * titleRow + SPACE.s48;
    const scaleTop = subTop + sub.lines.length * subRow + SPACE.s40;
    await card(plan.titleSec, [
      ...title.lines.map((line, i) => ({
        line, size: title.size, role: "display" as FontRole, y: String(top + i * titleRow),
      })),
      ...sub.lines.map((line, i) => ({
        line, size: sub.size, role: "body" as FontRole, color: COLOR.accent,
        delay: DURATION.page,
        y: String(subTop + i * subRow),
      })),
      ...(scaleLine?.lines ?? []).map((line, i) => ({
        line, size: scaleLine!.size, role: "bodyQuiet" as FontRole,
        delay: DURATION.page * 2,
        y: String(scaleTop + i * scaleRow),
      })),
    ]);
  }

  // The beginning, held. This is the frame that does the emotional work: give it time.
  const openerCaption = captionFor(oldest) ?? story?.chapters[0]?.caption;
  if (openerCaption) events.push({
      caption: openerCaption, stat: statFor(oldest.capturedAt),
      dateMs: oldest.capturedAt, startSec: clock,
    });
  await add(oldest, clipSeconds[0], { zoom: "in", fadeIn: true });

  const lastChapterMonth = story?.chapters[story.chapters.length - 1]?.month;
  const shownMonths = new Set<string>(openerCaption ? [monthKey(oldest.capturedAt)] : []);
  /** Chapter-sticker moments, for the soft shutter clicks in the mix. */
  const flashTimes: number[] = [];

  // Sequential rather than `forEach`, because each clip now resolves its own typeface before
  // it can write a filter chain, and the chains have to land on the timeline in order.
  for (const [i, p] of middle.entries()) {
    const seconds = clipSeconds[1 + i];
    const month = monthKey(p.capturedAt);
    let caption: string | undefined;
    if (
      !shownMonths.has(month) &&
      month !== lastChapterMonth &&                    // saved for the newest frame
      clock >= lastEventStart() + MIN_EVENT_GAP        // stickers never overlap
    ) {
      caption = captionFor(p);
      if (caption) {
        shownMonths.add(month);
        events.push({
          caption, stat: statFor(p.capturedAt), dateMs: p.capturedAt, startSec: clock,
        });
        flashTimes.push(clock);
      }
    }
    await add(p, seconds, { zoom: i % 2 ? "out" : "in", flash: Boolean(caption) });

    // The breath between the waves: one keepsake panel, then the second rush. One line, so
    // it carries an H4 — the smallest size the display face is allowed to speak at.
    if (i === plan.interludeAfter && story?.interlude) {
      // The breath is the montage's one Big Stat: a single oversized numeral with its
      // meaning under it, which is exactly the DS's rule — one per page, and the caption
      // repeats what the number means so the figure never has to carry it alone. Sunbeam
      // rather than Fetch: Fetch on Forest measures 3.9:1 and fails even as large type,
      // where Sunbeam clears 7:1 and stays legible at a glance in a two-second card.
      const bigStat = pickBigStat(stats);
      const breath = await fitLines(story.interlude, TYPE.h4, "display");
      const breathRow = Math.round(breath.size * 1.25);
      const numeral = bigStat ? await fitLines(bigStat.value, TYPE.display, "display") : null;
      const numeralRow = numeral ? Math.round(numeral.size * 1.05) : 0;
      const statLabel = bigStat ? await fitLines(bigStat.label, TYPE.body, "body") : null;
      const labelRow = statLabel ? Math.round(statLabel.size * 1.35) : 0;

      const block =
        (numeral ? numeral.lines.length * numeralRow + SPACE.s24 : 0) +
        (statLabel ? statLabel.lines.length * labelRow + SPACE.s48 : 0) +
        breath.lines.length * breathRow;
      const top = Math.round((H - block) / 2);
      const labelTop = top + (numeral ? numeral.lines.length * numeralRow + SPACE.s24 : 0);
      const breathTop =
        labelTop + (statLabel ? statLabel.lines.length * labelRow + SPACE.s48 : 0);

      await card(plan.interludeSec, [
        ...(numeral?.lines ?? []).map((line, li) => ({
          line, size: numeral!.size, role: "display" as FontRole, color: COLOR.accent,
          y: String(top + li * numeralRow),
        })),
        ...(statLabel?.lines ?? []).map((line, li) => ({
          line, size: statLabel!.size, role: "body" as FontRole,
          delay: DURATION.fast, y: String(labelTop + li * labelRow),
        })),
        ...breath.lines.map((line, li) => ({
          line, size: breath.size, role: "display" as FontRole,
          delay: DURATION.slow, y: String(breathTop + li * breathRow),
        })),
      ]);
    }
  }

  // The present day, held longest, fading out into the closing card.
  if (newest !== oldest) {
    const closerCaption = captionFor(newest) ?? story?.chapters[story.chapters.length - 1]?.caption;
    if (closerCaption) events.push({
      caption: closerCaption, stat: statFor(newest.capturedAt),
      dateMs: newest.capturedAt, startSec: clock,
    });
    await add(newest, clipSeconds[clipSeconds.length - 1], { zoom: "out", fadeOut: true });
  }

  // The arithmetic. Numbers are the nostalgia payload: nobody knows how many photos they took.
  // Two short lines at H3 — the closing is the montage's loudest statement after the title,
  // and it is a heading role, so the display face carries it.
  const endCardStart = clock;
  if (story) {
    const closing = await fitLines(story.closing, TYPE.h3, "display");
    const row = Math.round(closing.size * 1.25);

    /**
     * The DS Stat grid: three figures across, numeral over label.
     *
     * Three because a row of stats is read by comparison and four columns at this width
     * would each get 270px — under a wrapped word. The numerals are cream, not Sunbeam:
     * the DS allows exactly one oversized accent numeral per surface and the breath card
     * already spent it, so these read as a set rather than competing with it.
     */
    const grid = statGrid(stats, videosInCut);
    const gridNumeralSize = TYPE.h4;
    const gridLabelSize = TYPE.body;
    const gridH = grid.length ? gridNumeralSize + SPACE.s16 + gridLabelSize : 0;

    const block = closing.lines.length * row + (gridH ? SPACE.s64 + gridH : 0);
    // Sat a little above centre: the wordmark takes the lower third of the card.
    const top = Math.round((H - block) / 2 - SPACE.s48);
    const gridTop = top + closing.lines.length * row + SPACE.s64;
    // Columns are laid out by centre, so each cell's copy centres on its own third.
    const cell = Math.round(SAFE_W / Math.max(grid.length, 1));
    const originX = Math.round((W - SAFE_W) / 2);

    await card(plan.closingSec, [
      ...closing.lines.map((line, i) => ({
        line, size: closing.size, role: "display" as FontRole, y: String(top + i * row),
      })),
      ...grid.flatMap((column, i) => {
        // `text_w` is the drawn line's own width, so this centres each cell without
        // measuring: the expression resolves per draw inside ffmpeg.
        const centre = originX + cell * i + cell / 2;
        const x = `${centre}-text_w/2`;
        return [
          {
            line: column.value, size: gridNumeralSize, role: "display" as FontRole,
            delay: DURATION.page + i * DURATION.fast, x, y: String(gridTop),
          },
          {
            line: column.label, size: gridLabelSize, role: "bodyQuiet" as FontRole,
            delay: DURATION.page + i * DURATION.fast, x,
            y: String(gridTop + gridNumeralSize + SPACE.s16),
          },
        ];
      }),
    ]);
  }

  filters.push(`${labels.join("")}concat=n=${n}:v=1:a=0[cat]`);

  // The narrative layer. Each event's window opens on its cut and closes on a later cut —
  // never mid-clip, never over a card, never into the next sticker — so a line gets ~3s of
  // screen time however fast the montage underneath is running.
  const capChain: string[] = [];
  if (canStamp) {
    for (const [idx, e] of events.entries()) {
      const nextStart = idx + 1 < events.length ? events[idx + 1].startSec : Infinity;
      const nextCard = Math.min(
        Infinity,
        ...cardRanges.filter((c) => c.start >= e.startSec - 1e-3).map((c) => c.start),
      );
      const limit = Math.min(e.startSec + 2.8, nextStart - 0.12, nextCard - 0.04, plan.totalSec);
      let end = e.startSec;
      for (const c of cutTimes) if (c <= limit + 1e-6) end = Math.max(end, c);
      if (end < e.startSec + 0.6) end = limit; // squeezed against a card: hold to the seam
      end = Math.min(end, limit);
      if (end - e.startSec < 0.35) continue;   // nothing readable fits here

      const enable = `enable='between(t,${e.startSec.toFixed(2)},${end.toFixed(2)})'`;
      // The chip's own inset comes off the frame before the copy is measured against it.
      const chipInset = (SPACE.s16 + BORDER.bold) * 2;
      const { lines, size } = await fitLines(e.caption, TYPE.body, "body", {
        maxW: SAFE_W - chipInset, wrapAt: 24,
      });
      /** Stacked up from the same baseline, so one- and two-line stickers sit on one line. */
      const baseline = H - SPACE.s64 * 3;
      const row = size + SPACE.s24;
      const capY = (li: number) => baseline - (lines.length - 1 - li) * row;

      /**
       * One sticker draw: a chip with a sticker rim, made of two boxes — the first is the
       * rim, the second insets by the border weight and covers it with the face. Both the
       * fill and the rim are DS tokens, and the rim is `--border-bold`, the 4px sticker edge
       * the system puts on every Button and Card, scaled to this canvas. Ink on cream or ink
       * on Sunbeam-soft: the only pairings legal for copy this small.
       */
      const chip = async (line: string, fontsize: number, y: number, fill: string) => {
        const tf = textFile(line);
        const face = await faceFor("body", line);
        const draw = (boxcolor: string, borderw: number) =>
          `drawtext=textfile=${tf}` +
          (face ? `:fontfile=${face}` : "") +
          `:fontcolor=${COLOR.text}:fontsize=${fontsize}` +
          `:box=1:boxcolor=${boxcolor}:boxborderw=${borderw}` +
          `:x=(w-text_w)/2:y=${y}:${enable}`;
        capChain.push(draw(COLOR.text, SPACE.s16 + BORDER.bold), draw(fill, SPACE.s16));
      };

      for (const [li, line] of lines.entries()) {
        await chip(line, size, capY(li), COLOR.creamSticker);
      }

      // The chapter's numbers, on a Sunbeam-soft chip directly under the caption — the same
      // tint as the date ticker top-left, so the montage has exactly one visual language for
      // "this is a fact" and one for "this is a line of story".
      if (e.stat) {
        const stat = await fitLines(e.stat, TYPE.body, "body", { maxW: SAFE_W - chipInset });
        for (const [li, line] of stat.lines.entries()) {
          await chip(
            line, stat.size,
            baseline + row + li * (stat.size + SPACE.s24),
            COLOR.sunSoft,
          );
        }
      }
    }
  }
  const totalSec = clock;
  filters.push(capChain.length ? `[cat]${capChain.join(",")}[capped]` : `[cat]null[capped]`);

  /**
   * The sign-off: the real Pawcast wordmark over the end card, as an image rather than as
   * text.
   *
   * It used to be the string "Pet Diary" set in Fetch Orange at 34px — the wrong product
   * name, in the one colour the DS forbids for type (Fetch on anything is 2.6:1 and fails at
   * any size), hand-set where an asset already exists. The mark is `Pawc●st` with the `a` as
   * an orange REC dot, and the rule is that an organism composes atoms and never redraws
   * one, so the montage now rasterises the DS's own `wordmark.svg`. It fades up once the
   * arithmetic has landed and leaves on the card's own fade.
   */
  const mark = story ? await wordmark(tmp, Math.round(W * 0.42)) : null;
  if (mark) {
    const markIn = Math.min(endCardStart + DURATION.page, totalSec);
    // Looped and length-bounded so the still carries real timestamps: an alpha fade needs a
    // clock, and an unbounded image input would never let the graph finish.
    inputs.push("-loop", "1", "-t", totalSec.toFixed(3), "-i", mark);
    filters.push(
      `[${inputIdx}:v]format=rgba,fade=t=in:st=${markIn.toFixed(2)}:d=${DURATION.page}:alpha=1[mark]`,
      `[capped][mark]overlay=x=(W-w)/2:y=H-${SPACE.s64 * 2 + TYPE.h4}:` +
      `enable='gte(t,${markIn.toFixed(2)})'[outv]`,
    );
    inputIdx += 1;
  } else {
    filters.push(`[capped]null[outv]`);
  }

  const map = ["-map", "[outv]"];

  if (opts.music) {
    // The soundtrack in layers: the music (already shaped to this cut's arc by music.ts), a
    // tape-hiss bed, a whoosh on each structural seam, a full shutter click as the first-ever
    // photo appears, and a quiet click each time a chapter sticker slaps on: the sound of
    // memories being taken, more and more often.
    //
    // Plus the pair that makes the second wave *land*. The breath used to be a hole in the
    // mix — the music stopped, the picture stopped, and the rush simply resumed, so the
    // biggest structural moment in the montage arrived without being announced. Now a riser
    // climbs through the breath card and cuts off dead on the downbeat, and an impact hits
    // the first frame of the rush. That is what a drop is; the arc was always shaped for one
    // and nothing was playing it. All fed through aformat so mono synth output and stereo
    // generated music mix without complaint.
    const [hissFile, whooshFile, shutterFile, riserFile, impactFile] = await Promise.all([
      hiss(), whoosh(), shutter(), riser(), impact(),
    ]);
    const stereo = "aformat=sample_rates=44100:channel_layouts=stereo";
    const at = (sec: number) => Math.max(0, Math.round(sec * 1000));

    const a = inputIdx; // music, hiss, whoosh, shutter, riser, impact in input order
    inputs.push(
      "-i", opts.music, "-i", hissFile, "-i", whooshFile,
      "-i", shutterFile, "-i", riserFile, "-i", impactFile,
    );

    const drop = plan.arc.interludeEndSec;
    // No whoosh out of the breath any more: the riser and the impact own that seam, and a
    // third element on the same beat is mud rather than emphasis.
    const seams = [
      plan.titleSec - 0.45,
      ...(plan.arc.interludeStartSec !== undefined ? [plan.arc.interludeStartSec - 0.4] : []),
      endCardStart - 0.45,
    ];
    const clicks = flashTimes.slice(0, 6);

    filters.push(
      `[${a}:a]${stereo},atrim=0:${totalSec.toFixed(3)},` +
      `afade=t=in:d=0.8,afade=t=out:st=${Math.max(0, totalSec - 2.4).toFixed(3)}:d=2.4[am]`,
      `[${a + 1}:a]${stereo},atrim=0:${totalSec.toFixed(3)},` +
      `afade=t=out:st=${Math.max(0, totalSec - 1.5).toFixed(3)}:d=1.5[ah]`,
      `[${a + 2}:a]${stereo},asplit=${seams.length}${seams.map((_, i) => `[w${i}]`).join("")}`,
      ...seams.map((s, i) => `[w${i}]adelay=${at(s)}:all=1[aw${i}]`),
    );
    if (clicks.length > 0) {
      filters.push(
        `[${a + 3}:a]${stereo},asplit=${clicks.length + 1}[s0]${clicks.map((_, i) => `[c${i}]`).join("")}`,
        `[s0]adelay=${at(plan.titleSec + 0.4)}:all=1[as0]`,
        ...clicks.map((c, i) => `[c${i}]volume=0.35,adelay=${at(c)}:all=1[ac${i}]`),
      );
    } else {
      filters.push(`[${a + 3}:a]${stereo},adelay=${at(plan.titleSec + 0.4)}:all=1[as0]`);
    }

    // The riser is timed to *end* on the downbeat rather than start on the breath: tension is
    // the run-up, so it has to arrive before the thing it is announcing. Its own length sets
    // where it starts, and it is clamped to the breath card so it never begins under the rush
    // that precedes it.
    const swell: string[] = [];
    if (drop !== undefined) {
      const riserSec = 2.0;
      const riserAt = Math.max(plan.arc.interludeStartSec ?? drop - riserSec, drop - riserSec);
      filters.push(
        `[${a + 4}:a]${stereo},volume=0.6,adelay=${at(riserAt)}:all=1[ar]`,
        `[${a + 5}:a]${stereo},volume=0.8,adelay=${at(drop)}:all=1[ai]`,
      );
      swell.push("[ar]", "[ai]");
    }

    const mixIns = [
      "[am]", "[ah]",
      ...seams.map((_, i) => `[aw${i}]`),
      "[as0]",
      ...clicks.map((_, i) => `[ac${i}]`),
      ...swell,
    ];
    filters.push(`${mixIns.join("")}amix=inputs=${mixIns.length}:duration=first:normalize=0[outa]`);
    map.push("-map", "[outa]", "-c:a", "aac", "-b:a", "160k", "-shortest");
  }

  const script = join(tmp, "filters.txt");
  // Past a handful of clips the graph is far longer than a shell argument can safely be.
  await Promise.all([...textWrites, writeFile(script, filters.join(";\n"))]);
  try {
    await run(
      "ffmpeg",
      ["-y", ...inputs, "-filter_complex_script", script, ...map, "-c:v", "libx264",
       "-preset", "fast", "-crf", "20", "-movflags", "+faststart", outFile],
      { maxBuffer: 32 << 20 },
    );
  } catch (err: any) {
    // execFile packs ffmpeg's entire stderr — banner, build flags, every input — into
    // err.message, and that once ended up rendered inside the phone UI. Log the full thing
    // here where it is useful, and throw the one line that says what actually went wrong.
    console.error("[render] ffmpeg failed:\n", err?.message ?? err);
    const lines = String(err?.stderr ?? err?.message ?? "").split("\n").filter(Boolean);
    const reason = lines.reverse().find((l) => /error|invalid|no such|failed|unable/i.test(l));
    throw new Error(`video render failed${reason ? `: ${reason.trim().slice(0, 160)}` : ""}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  return { out: outFile, clips: n, seconds: totalSec, videos: videosInCut };
}
