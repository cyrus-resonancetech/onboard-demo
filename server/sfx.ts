/**
 * The sound design layer: the effects that sit under and around the music.
 *
 *   hiss    — tape hiss for the whole cut. The musicStyle brief keeps asking for it because it
 *             is the sound of "recorded a long time ago"; laying it under the montage makes
 *             pixel-sharp phone photos feel like found footage.
 *   whoosh  — a transition swell for the structural seams (title→first frame, last frame→end
 *             card), so the biggest cuts are felt as well as seen.
 *   shutter — a camera click on the opening photo: the sound of a photograph being taken, at
 *             the moment the montage shows the first one ever taken.
 *   riser   — tension climbing through the breath card and stopping dead at its end.
 *   impact  — the hit on the first frame of the second rush.
 *
 * The last two are new, and they are the pair that makes a drop *land*. The breath card was
 * previously silence between two whooshes: the video stopped, the music stopped, and then
 * the rush simply resumed. A riser through the pause and an impact on the downbeat is the
 * oldest trick in the edit, and it is the difference between a cut and a release.
 *
 * ## Where the files come from
 *
 * Preferred: real generated audio vendored in `server/assets/audio`, made with ElevenLabs'
 * sound-effects model. Synthesized ffmpeg stand-ins remain for every one of them, because a
 * fresh checkout with no assets still has to render a complete video — but the synthesized
 * shutter is a decaying sine pretending to be a mirror slap, and it sounds like it. Real
 * samples where we have them, synthesis where we do not.
 */
import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const SFX_DIR = resolve(process.cwd(), "server/cache/sfx");
/** Vendored, generated, checked in — not a cache, and never cleared with one. */
const ASSET_DIR = resolve(process.cwd(), "server/assets/audio");
const exists = (p: string) => stat(p).then(() => true, () => false);

const building = new Map<string, Promise<string>>();

/**
 * A vendored sample if it is on disk, otherwise the synthesized stand-in.
 *
 * The check is per call rather than cached at import: assets arriving (or being regenerated)
 * mid-session should be picked up without a restart, and a `stat` is nothing next to the
 * ffmpeg run it guards.
 */
async function sample(name: string, fallback: () => Promise<string>): Promise<string> {
  const vendored = join(ASSET_DIR, name);
  return (await exists(vendored)) ? vendored : fallback();
}

function buildOnce(name: string, make: (out: string) => Promise<unknown>): Promise<string> {
  const out = join(SFX_DIR, name);
  const running = building.get(out);
  if (running) return running;
  const promise = (async () => {
    await mkdir(SFX_DIR, { recursive: true });
    if (!(await exists(out))) await make(out);
    return out;
  })().finally(() => building.delete(out));
  building.set(out, promise);
  return promise;
}

/** Tape hiss: pink noise, rolled off hard, barely there. Length covers any cut we make. */
export function hiss(seconds = 60): Promise<string> {
  return buildOnce(`hiss-${seconds}.wav`, (out) =>
    run("ffmpeg", ["-y", "-f", "lavfi",
      "-i", `anoisesrc=color=pink:sample_rate=44100:duration=${seconds}`,
      "-af", "lowpass=f=5500,highpass=f=300,volume=0.035",
      out], { maxBuffer: 8 << 20 }),
  );
}

/** A transition swell — air moving across the seam. */
export function whoosh(): Promise<string> {
  return sample("whoosh.mp3", () =>
    buildOnce("whoosh.wav", (out) =>
      run("ffmpeg", ["-y", "-f", "lavfi",
        "-i", "anoisesrc=color=brown:sample_rate=44100:duration=0.9",
        "-af", "bandpass=f=650:width_type=o:w=2,afade=t=in:d=0.45,afade=t=out:st=0.45:d=0.45,volume=1.4",
        out], { maxBuffer: 8 << 20 }),
    ),
  );
}

/**
 * A camera shutter. The synthesized stand-in is two damped clicks 70ms apart (mirror up,
 * mirror down), built from exponentially decaying bursts of high-frequency tone.
 */
export function shutter(): Promise<string> {
  const click = (at: number, gain: number) =>
    `${gain}*exp(-90*max(t-${at},0))*sin(2*PI*3200*(t-${at}))*gte(t,${at})`;
  return sample("shutter.mp3", () =>
    buildOnce("shutter.wav", (out) =>
      run("ffmpeg", ["-y", "-f", "lavfi",
        "-i", `aevalsrc='${click(0.0, 0.5)}+${click(0.07, 0.35)}':d=0.3:s=44100`,
        "-af", "volume=0.5",
        out], { maxBuffer: 8 << 20 }),
    ),
  );
}

/**
 * The riser into the drop: two seconds of climbing tension that stops dead on the downbeat.
 * Synthesized stand-in is filtered noise swept upward under a rising gain ramp.
 */
export function riser(): Promise<string> {
  return sample("riser.mp3", () =>
    buildOnce("riser.wav", (out) =>
      run("ffmpeg", ["-y", "-f", "lavfi",
        "-i", "anoisesrc=color=white:sample_rate=44100:duration=2",
        "-af", "highpass=f=400,volume='0.05+0.55*pow(t/2,2)':eval=frame,afade=t=out:st=1.9:d=0.1",
        out], { maxBuffer: 8 << 20 }),
    ),
  );
}

/** The hit the rush lands on. Stand-in is a fast-decaying low sine with a bright transient. */
export function impact(): Promise<string> {
  return sample("impact.mp3", () =>
    buildOnce("impact.wav", (out) =>
      run("ffmpeg", ["-y", "-f", "lavfi",
        "-i", "aevalsrc='0.7*exp(-7*t)*sin(2*PI*62*t)+0.25*exp(-40*t)*sin(2*PI*1400*t)':d=1.2:s=44100",
        out], { maxBuffer: 8 << 20 }),
    ),
  );
}
