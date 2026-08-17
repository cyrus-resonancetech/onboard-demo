/**
 * Music for the montage.
 *
 * Preferred path: ElevenLabs Music, driven by a composition plan whose sections mirror the
 * cut itself — nostalgic and sparse over the cold open and the long-held first photo, warmth
 * building through the early years, a stripped-back breath under the interlude card, a
 * joyful full-band rush for the second acceleration, and a bright, open resolve under the
 * newest frame and the end card. The brief: nostalgic, but happier as it goes. This video is
 * about memories still being made, so the track must never read as an elegy — "sad" is on
 * the negative list at every level.
 *
 * The story engine supplies only the instrument palette (`style`); the emotional arc lives
 * here, tied to the real timing marks of the plan the renderer is about to cut. Generated
 * once per (palette, plan shape) and cached — music costs seconds and credits, and every
 * montage from the same library wants the same track.
 *
 * Fallback path one: the same API with a prose prompt describing the arc, for the day the
 * composition-plan schema drifts.
 *
 * Fallback path two: **the vendored scores in `server/assets/audio`** — real generated music,
 * made once through the same model and checked in. This exists because the synthesized
 * stand-in was what every montage actually played (no key has ever been set here), and four
 * sine chords on a four-second loop is precisely as laid-back and repetitive as it sounds.
 * A checked-in score is not a per-cut composition, but it is *music*, and the alignment pass
 * below still lands its drop on this cut's rush.
 *
 * Fallback path three: the synthesizer, for a checkout with no key and no assets. It has to
 * exist — the render must produce a complete video regardless — but it is now the last
 * resort rather than the default experience.
 *
 * Whatever the source, the track is measured and slid so its quietest moment sits on the
 * montage's breath card. The model treats a plan's durations as intent, not contract, and an
 * unaligned drop is the difference between a release and a coincidence.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const MUSIC_DIR = resolve(process.cwd(), "server/cache/music");
/** Vendored, generated, checked in — not a cache, and never cleared with one. */
const ASSET_DIR = resolve(process.cwd(), "server/assets/audio");

const exists = (p: string) => stat(p).then(() => true, () => false);

/** One request per plan in flight, same reason as the decode cache: callers race. */
const building = new Map<string, Promise<string>>();

/**
 * The structural timing of the cut, so the music's sections land on the video's seams.
 * All in seconds on the montage timeline; the optional pair is absent when the library is
 * too small to earn an interlude.
 */
export interface MusicArc {
  totalSec: number;
  /** Cold-open title card ends; the first-ever photo appears. */
  titleEndSec: number;
  /** The long-held first photo releases into the montage proper. */
  firstHoldEndSec: number;
  /** The mid-video breath card, when the cut has one. */
  interludeStartSec?: number;
  interludeEndSec?: number;
  /** The held newest frame begins — the start of the landing. */
  outroStartSec: number;
}

/** Music runs past the last frame so the render's fade-out lands on sound, not on silence. */
const TAIL_SEC = 3;

export async function getMusic(style: string, arc: MusicArc): Promise<string> {
  await mkdir(MUSIC_DIR, { recursive: true });
  const sections = planSections(style, arc);
  // Keyed on the section shape (names + half-second-bucketed lengths), not the exact float
  // timings, so re-renders of the same library reuse the track. "v2" retires the pre-arc
  // cache: those tracks were cut for the old sad brief and would defeat this whole change.
  const shape = sections.map((s) => `${s.section_name}:${Math.round(s.duration_ms / 500)}`).join("|");
  const key = createHash("sha1").update(`v2|${style}|${shape}`).digest("hex").slice(0, 12);
  const out = join(MUSIC_DIR, `${key}.mp3`);

  if (await exists(out)) return out;
  const running = building.get(out);
  if (running) return running;

  const promise = (async () => {
    if (process.env.ELEVENLABS_API_KEY) {
      try {
        await elevenLabsPlan(style, sections, out);
        return align(out, arc);
      } catch (err) {
        console.warn("elevenlabs composition plan failed, trying prompt:", (err as Error).message);
        try {
          await elevenLabsPrompt(style, arc, out);
          return align(out, arc);
        } catch (err2) {
          console.warn("elevenlabs music failed:", (err2 as Error).message);
        }
      }
    }
    // No key: the vendored scores, which are real generated music rather than a synth patch.
    // Whichever one lands closest to this cut's breath wins — the two paces have arcs three
    // seconds apart and no single track can serve both without either a late drop or a
    // gutted intro, so the library holds more than one and the arc picks.
    const vendored = await bestVendored(arc);
    if (vendored) return vendored;

    await synthesize(arc, out);
    return out;
  })().finally(() => building.delete(out));

  building.set(out, promise);
  return promise;
}

// ---------------------------------------------------------------------------
// Alignment
// ---------------------------------------------------------------------------

/**
 * Where a track goes quietest — its breath — in seconds.
 *
 * Measured with EBU R128 momentary loudness rather than peak or RMS, because that is the
 * curve that tracks *perceived* level, and the breath is a perceptual event: the moment the
 * arrangement empties out. Only the middle of the track is searched, since the true minimum
 * of any piece of music is its first or last frame and neither is a musical event.
 */
async function breathAt(file: string): Promise<number | null> {
  try {
    const { stderr, stdout } = await run(
      "ffmpeg",
      ["-v", "error", "-i", file,
       "-filter_complex", "ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-",
       "-f", "null", "-"],
      { maxBuffer: 16 << 20 },
    );
    const text = `${stdout}${stderr}`;
    const samples: { t: number; m: number }[] = [];
    let t: number | null = null;
    for (const line of text.split("\n")) {
      const time = line.match(/pts_time:([\d.]+)/);
      if (time) t = Number(time[1]);
      const level = line.match(/lavfi\.r128\.M=(-?[\d.]+)/);
      if (level && t !== null) samples.push({ t, m: Number(level[1]) });
    }
    if (samples.length < 8) return null;

    const end = samples[samples.length - 1].t;
    // The breath lives in the back half of the arc but before the outro, so search there.
    const window = samples.filter((s) => s.t > end * 0.35 && s.t < end * 0.82);
    if (window.length === 0) return null;
    return window.reduce((lo, s) => (s.m < lo.m ? s : lo), window[0]).t;
  } catch {
    return null;
  }
}

/**
 * Slide a track so its quietest moment sits on the montage's breath card.
 *
 * The generated model treats a composition plan's chunk durations as intent, not contract —
 * measured on the vendored track, a plan asking for the breath at 22.8s produced one at 26.0s.
 * That drift is exactly what the whole arc apparatus exists to prevent: the point of shaping
 * music to the cut is that the release lands on the frame the rush starts, and three seconds
 * late means the drop fires over footage that is already flying.
 *
 * So rather than trust the plan, the track is measured and moved. Shifting earlier costs the
 * head of the intro, which is why the correction is clamped — beyond a few seconds the cure
 * is worse than the drift, and a slightly late drop beats a decapitated hook.
 */
const MAX_SHIFT_SEC = 6;

/** Seconds, via ffprobe. Null if the file will not probe, which `align` treats as "leave it". */
async function duration(file: string): Promise<number | null> {
  try {
    const { stdout } = await run("ffprobe", [
      "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
    ]);
    const n = Number(stdout.trim());
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * How far a track would still be out after the best shift available to it.
 *
 * Trimming the head is bounded twice over: by taste (`MAX_SHIFT_SEC`, past which the intro is
 * gutted) and by arithmetic — cut more off the front than the track has spare and the music
 * now ends before the video does, which is a far worse defect than a late drop. Silence under
 * the closing card is the one thing the montage must never do.
 */
async function shiftFor(file: string, arc: MusicArc): Promise<{ shift: number; residual: number } | null> {
  if (arc.interludeStartSec === undefined) return null;
  const [found, len] = await Promise.all([breathAt(file), duration(file)]);
  if (found === null || len === null) return null;

  const spare = Math.max(0, len - arc.totalSec);
  const drift = found - arc.interludeStartSec;
  const shift =
    drift > 0
      ? Math.min(drift, MAX_SHIFT_SEC, spare)   // trimming the head eats the spare tail
      : Math.max(drift, -MAX_SHIFT_SEC);        // padding the head only ever adds length
  return { shift, residual: Math.abs(drift - shift) };
}

/**
 * The vendored score that fits this cut best, already aligned — or null if none are shipped.
 *
 * Any `montage-track*.mp3` in the asset directory is a candidate, so adding a score to the
 * library is a file copy and nothing else. Tracks shorter than the montage are refused
 * outright rather than ranked: the music must outlast the picture.
 */
async function bestVendored(arc: MusicArc): Promise<string | null> {
  let names: string[];
  try {
    names = (await readdir(ASSET_DIR))
      .filter((f) => /^montage-track.*\.mp3$/i.test(f))
      .sort();
  } catch {
    return null;
  }
  if (names.length === 0) return null;

  const scored = await Promise.all(
    names.map(async (name) => {
      const file = join(ASSET_DIR, name);
      const len = await duration(file);
      if (len === null || len < arc.totalSec) return null;
      const plan = await shiftFor(file, arc);
      return { file, residual: plan?.residual ?? Infinity };
    }),
  );

  const usable = scored.filter((s): s is { file: string; residual: number } => s !== null);
  if (usable.length === 0) return null;
  const pick = usable.reduce((lo, s) => (s.residual < lo.residual ? s : lo));
  return align(pick.file, arc);
}

async function align(file: string, arc: MusicArc): Promise<string> {
  const plan = await shiftFor(file, arc);
  if (!plan) return file;

  const { shift } = plan;
  if (Math.abs(shift) < 0.2) return file;

  const key = createHash("sha1")
    .update(`align|${file}|${shift.toFixed(2)}`)
    .digest("hex")
    .slice(0, 12);
  const out = join(MUSIC_DIR, `${key}.mp3`);
  if (await exists(out)) return out;

  try {
    // Positive drift: the breath is late, so drop that much off the front. Negative: the
    // breath is early, so delay the whole track by padding silence in front of it.
    const filter =
      shift > 0
        ? `atrim=start=${shift.toFixed(3)},asetpts=PTS-STARTPTS`
        : `adelay=${Math.round(-shift * 1000)}:all=1`;
    await run(
      "ffmpeg",
      ["-y", "-i", file, "-af", filter, "-c:a", "libmp3lame", "-q:a", "4", out],
      { maxBuffer: 16 << 20 },
    );
    return out;
  } catch (err) {
    console.warn("music alignment failed, using the track as generated:", (err as Error).message);
    return file;
  }
}

// ---------------------------------------------------------------------------
// ElevenLabs
// ---------------------------------------------------------------------------

/** Wire shape for the API: snake_case, per the composition-plan schema. */
interface PlanSection {
  section_name: string;
  positive_local_styles: string[];
  negative_local_styles: string[];
  duration_ms: number;
  lines: string[];
}

/**
 * The arc as sections. Five when the cut has an interlude, three when it doesn't; any
 * section the timing marks squeeze under the API's 3s floor is merged into its neighbour
 * rather than sent — a malformed plan costs the whole request.
 */
function planSections(style: string, arc: MusicArc): PlanSection[] {
  const end = arc.totalSec + TAIL_SEC;
  const hasBreath =
    arc.interludeStartSec !== undefined &&
    arc.interludeEndSec !== undefined &&
    arc.interludeEndSec > arc.interludeStartSec;

  const moods: { name: string; pos: string[]; neg: string[]; at: number }[] = [
    {
      name: "First memory",
      at: 0,
      pos: ["sparse", "intimate", "wistful but warm", "music-box delicacy", "slow", "nostalgic glow"],
      neg: ["drums", "full arrangement", "mournful"],
    },
    {
      name: "The early days",
      at: arc.firstHoldEndSec,
      pos: ["warm", "gently building", "hopeful", "soft rhythm arriving", "growing brighter"],
      neg: ["melancholy", "heavy percussion"],
    },
    ...(hasBreath
      ? [
          {
            name: "A breath",
            at: arc.interludeStartSec!,
            pos: ["stripped back", "suspended", "airy", "tender", "expectant"],
            neg: ["drums", "busy", "loud"],
          },
          {
            name: "Making memories",
            at: arc.interludeEndSec!,
            pos: ["upbeat", "joyful", "playful", "driving rhythm", "handclaps", "celebratory", "major key"],
            neg: ["sad", "slow", "wistful"],
          },
        ]
      : []),
    {
      name: "Still going",
      at: arc.outroStartSec,
      pos: ["bright warm resolve", "triumphant and tender", "uplifting", "open-hearted", "major key ending"],
      neg: ["sad ending", "minor key", "dying away"],
    },
  ];

  const sections: PlanSection[] = [];
  for (let i = 0; i < moods.length; i++) {
    const start = Math.max(0, moods[i].at);
    const stop = i + 1 < moods.length ? Math.max(start, moods[i + 1].at) : end;
    const durationMs = Math.round((stop - start) * 1000);
    const prev = sections[sections.length - 1];
    // Sections must sit between 3s and 120s; a squeezed one folds into its predecessor.
    if (durationMs < 3000) {
      if (prev) prev.duration_ms += durationMs;
      else if (moods[i + 1]) moods[i + 1].at = start; // fold the opener forward instead
      continue;
    }
    sections.push({
      section_name: moods[i].name,
      positive_local_styles: moods[i].pos,
      negative_local_styles: moods[i].neg,
      duration_ms: Math.min(durationMs, 120_000),
      lines: [], // instrumental: no lyrics anywhere
    });
  }
  return sections;
}

function globalStyles(style: string) {
  return {
    positive_global_styles: [
      ...style.split(",").map((s) => s.trim()).filter(Boolean),
      "instrumental",
      "nostalgic home-video warmth",
      "organic",
      "hopeful",
      "intimate but bright",
    ],
    negative_global_styles: [
      "vocals", "singing", "spoken word", "lyrics",
      "sad", "mournful", "melancholic", "somber", "dark",
      "aggressive", "harsh electronic",
    ],
  };
}

async function elevenLabsFetch(body: unknown, out: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const res = await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", {
      method: "POST",
      headers: {
        "xi-api-key": process.env.ELEVENLABS_API_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`elevenlabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
    await writeFile(out, Buffer.from(await res.arrayBuffer()));
  } finally {
    clearTimeout(timer);
  }
}

/** The composition plan: section-by-section control, which is what keeps the arc honest. */
function elevenLabsPlan(style: string, sections: PlanSection[], out: string): Promise<void> {
  return elevenLabsFetch(
    {
      composition_plan: { ...globalStyles(style), sections },
      force_instrumental: true,
      // The sections are cut to the montage's real seams; without this they are guidance,
      // with it the joyful turn lands on the video's second rush instead of near it.
      respect_sections_durations: true,
    },
    out,
  );
}

/**
 * The prose fallback: one prompt describing the same journey, `music_length_ms` padded past
 * the cut because the render fades the tail anyway, and a track that ends before the video
 * reads as the app breaking at the worst moment.
 */
function elevenLabsPrompt(style: string, arc: MusicArc, out: string): Promise<void> {
  return elevenLabsFetch(
    {
      force_instrumental: true,
      prompt:
        `Instrumental only, no vocals. Palette: ${style}. ` +
        "A nostalgic home-video underscore that starts sparse, intimate and wistful-but-warm, " +
        "then steadily gathers warmth, rhythm and joy as it goes — like memories accumulating — " +
        "peaking upbeat and celebratory, and resolving bright, hopeful and open. " +
        "Never sad, never mournful: this is an ongoing story, not a farewell.",
      music_length_ms: Math.min(Math.max((arc.totalSec + 2 * TAIL_SEC) * 1000, 10_000), 300_000),
    },
    out,
  );
}

// ---------------------------------------------------------------------------
// Synthesized fallback
// ---------------------------------------------------------------------------

/** Frequencies around middle C, tempered. */
const NOTE: Record<string, number> = {
  C3: 130.81, F3: 174.61, G3: 196.0, A3: 220.0,
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
  C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880.0,
};

/**
 * The keyless stand-in makes the same emotional journey as the generated track, in two
 * phases split where the interlude sits (or at 45% when there isn't one).
 *
 * Phase one is the old music box: I–vi–IV–V, four seconds a chord, soft attacks, an echo —
 * "remembered from another room". Phase two doubles the pulse, drops the minor vi for an
 * all-major I–V–IV–I loop voiced an octave brighter, and lays a plucked arpeggio on top:
 * still the same room, but the lights are on. It is not a song, but it is warm, in tune,
 * gets happier as it goes, and beats silence.
 */
async function synthesize(arc: MusicArc, out: string): Promise<void> {
  const total = Math.ceil(arc.totalSec + TAIL_SEC);
  const split = Math.min(
    Math.max(4, arc.interludeEndSec ?? arc.totalSec * 0.45),
    Math.max(4, total - 8),
  );

  const wistful: string[][] = [
    ["C3", "G3", "C4", "E4", "G4"],   // I
    ["A3", "E4", "A4", "C5", "E5"],   // vi
    ["F3", "C4", "F4", "A4", "C5"],   // IV
    ["G3", "D4", "G4", "B4", "G5"],   // V
  ];
  const joyful: string[][] = [
    ["C4", "G4", "C5", "E5", "G5"],   // I, up the octave
    ["G3", "D4", "G4", "B4", "D5"],   // V
    ["F3", "C4", "F4", "A4", "C5"],   // IV
    ["C4", "G4", "C5", "E5", "G5"],   // I again — home, brighter
  ];

  const voices: string[] = [];

  /** One chord: each note a sine with a half-sine envelope over its window. */
  const pad = (chord: string[], t0: number, dur: number, gain: number) => {
    for (const [i, name] of chord.entries()) {
      const f = NOTE[name];
      const amp = (gain / (1 + i * 0.35)).toFixed(4);
      voices.push(
        `${amp}*sin(2*PI*${f}*t)` +
        `*between(t,${t0.toFixed(2)},${(t0 + dur).toFixed(2)})` +
        `*sin(PI*min(max((t-${t0.toFixed(2)})/${dur.toFixed(2)},0),1))`,
      );
    }
  };

  // Phase one: wistful, slow.
  const slow = 4;
  let t = 0;
  for (let i = 0; t < split; i++, t += slow) {
    pad(wistful[i % wistful.length], t, Math.min(slow, split - t) + 0.4, 0.045);
  }

  // Phase two: brighter, twice the pulse, with a plucked melody on the chord tones.
  const quick = 2;
  for (let i = 0; t < total; i++, t += quick) {
    const chord = joyful[i % joyful.length];
    const dur = Math.min(quick, total - t);
    pad(chord, t, dur + 0.3, 0.055);
    // Four plucks a chord, walking up the top of the voicing — the "making memories" sparkle.
    const tops = [chord[2], chord[3], chord[4], chord[3]];
    for (let k = 0; k < 4; k++) {
      const at = t + k * (quick / 4);
      if (at >= total - 0.3) break;
      const f = NOTE[tops[k]] * 2; // an octave above the pad
      voices.push(
        `0.028*exp(-6*max(t-${at.toFixed(2)},0))*sin(2*PI*${f}*(t-${at.toFixed(2)}))` +
        `*between(t,${at.toFixed(2)},${(at + 0.6).toFixed(2)})`,
      );
    }
  }

  const expr = voices.join("+");
  await run(
    "ffmpeg",
    ["-y", "-f", "lavfi",
     "-i", `aevalsrc='${expr}':d=${total}:s=44100`,
     "-af", "aecho=0.7:0.6:250|450:0.3|0.18,lowpass=f=4200,afade=t=in:d=1.5",
     "-c:a", "libmp3lame", "-q:a", "4", out],
    { maxBuffer: 16 << 20 },
  );
}
