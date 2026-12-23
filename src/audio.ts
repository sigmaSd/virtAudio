// A device's sound, made a microphone of this computer:
//   what the browser records (Opus in WebM, or AAC in MP4 from older iPhones)
//     → ffmpeg → raw samples → a named pipe → PulseAudio's or PipeWire's module-pipe-source, "VirtualMic1"
// The pipe is in $XDG_RUNTIME_DIR/virtual_mics, a folder the Flatpak shares with the system: the sound server, outside
// the sandbox, opens it by the same path.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { closeSync, constants, mkdirSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const pactl = async (...args: string[]) => (await run("pactl", args)).stdout.trim();

const folder = () => join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`, "virtual_mics");

const FRAME = 4; // two channels of 16 bits
const SLICE = 4096; // a write this small to a pipe goes in whole or not at all (PIPE_BUF)

/** What the page may say it records, and ffmpeg's reader for each: never one ffmpeg guesses from the data. */
export const FORMATS = { webm: "matroska", mp4: "mov" } as const;
export type Format = keyof typeof FORMATS;
export const isFormat = (text: string | null): text is Format =>
  text !== null && Object.hasOwn(FORMATS, text);

/** The lowest number free: a phone that comes back gets the name it had, which other apps have selected. */
export function freeNumber(taken: Iterable<number>): number {
  const used = new Set(taken);
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/** The modules of ours in `pactl list short modules`: those reading a pipe in our folder. */
export function ourModules(list: string, inFolder: string): string[] {
  return list
    .split("\n")
    .filter((line) => line.includes("module-pipe-source") && line.includes(`file=${inFolder}/`))
    .map((line) => line.split("\t")[0]);
}

/** Removes the microphones a launch that crashed left behind (and nobody else's). */
export async function removeLeftovers(): Promise<void> {
  for (const id of ourModules(await pactl("list", "short", "modules"), folder())) {
    await pactl("unload-module", id).catch(() => {}); // gone meanwhile
  }
}

/** A pipe written without ever waiting: when nobody records from the microphone it fills up, and the oldest sound goes,
 *  so that whoever starts recording hears now, not what was said before. */
export class SoundPipe {
  #fd: number;
  #rest: Buffer = Buffer.alloc(0);

  constructor(path: string) {
    // for reading too: opening it doesn't wait for the sound server, and the oldest sound can be taken out
    this.#fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
  }

  write(chunk: Buffer): void {
    const sound = this.#rest.length ? Buffer.concat([this.#rest, chunk]) : chunk;
    const whole = sound.length - (sound.length % FRAME); // half a sample would turn all that follows into noise
    this.#rest = sound.subarray(whole);
    for (let at = 0; at < whole; at += SLICE) {
      const slice = sound.subarray(at, Math.min(at + SLICE, whole));
      if (this.#put(slice)) continue;
      this.#dropOldest();
      this.#put(slice);
    }
  }

  #put(slice: Buffer): boolean {
    try {
      writeSync(this.#fd, slice);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EAGAIN") return false; // full
      throw e;
    }
  }

  /** Half of what a pipe holds (64 kB: a third of a second). */
  #dropOldest(): void {
    const out = Buffer.alloc(SLICE);
    try {
      for (let i = 0; i < 8; i++) readSync(this.#fd, out);
    } catch {
      // empty: the sound server read it meanwhile
    }
  }

  close(): void {
    closeSync(this.#fd);
  }
}

export class VirtualMic {
  readonly number: number;
  readonly name: string;
  #path: string;
  #module: string;
  #pipe: SoundPipe;
  #ffmpeg: ChildProcess;
  #closed = false;

  private constructor(number: number, path: string, module: string, format: Format, ended: () => void) {
    this.number = number;
    this.name = `VirtualMic${number}`;
    this.#path = path;
    this.#module = module;
    this.#pipe = new SoundPipe(path);
    this.#ffmpeg = spawn(
      "ffmpeg",
      [
        "-hide_banner -loglevel error -protocol_whitelist pipe",
        `-fflags nobuffer -analyzeduration 0 -f ${FORMATS[format]} -i pipe:0`,
        "-map 0:a:0 -ac 2 -ar 48000 -f s16le -flush_packets 1 pipe:1",
      ].flatMap((words) => words.split(" ")),
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    this.#ffmpeg.stdout!.on("data", (sound: Buffer) => {
      if (!this.#closed) this.#pipe.write(sound);
    });
    this.#ffmpeg.stdin!.on("error", () => {}); // ended: said by "close", below
    this.#ffmpeg.on("error", (e) => {
      console.error("ffmpeg:", e.message);
      ended();
    });
    this.#ffmpeg.on("close", ended);
  }

  static async open(number: number, format: Format, ended: () => void): Promise<VirtualMic> {
    mkdirSync(folder(), { recursive: true, mode: 0o700 });
    const path = join(folder(), `virtual_mic_pipe${number}`);
    rmSync(path, { force: true }); // an earlier launch's
    await run("mkfifo", ["-m", "600", path]);
    const module = await pactl(
      "load-module",
      "module-pipe-source",
      `source_name=VirtualMic${number}`,
      `file=${path}`,
      "format=s16le",
      "rate=48000",
      "channels=2",
      `source_properties=device.description="VirtualMic${number}"`,
    );
    return new VirtualMic(number, path, module, format, ended);
  }

  /** What the device recorded; false when ffmpeg can't keep up with it (it isn't sound, or far too much). */
  feed(chunk: Buffer): boolean {
    const input = this.#ffmpeg.stdin!;
    if (this.#closed || !input.writable) return false;
    input.write(chunk);
    return input.writableLength < 1_000_000;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#ffmpeg.kill("SIGKILL"); // nothing of it is worth waiting for
    await pactl("unload-module", this.#module).catch(() => {}); // the sound server restarted: already gone
    this.#pipe.close();
    rmSync(this.#path, { force: true });
  }
}

/** Plays a microphone on this computer's speakers, until stopped. */
export function listen(mic: string): () => void {
  const quick = "--latency-msec=40";
  const record = spawn("pacat", ["--record", "-d", mic, quick], { stdio: ["ignore", "pipe", "ignore"] });
  const play = spawn("pacat", ["--playback", quick], { stdio: ["pipe", "ignore", "ignore"] });
  for (const child of [record, play]) child.on("error", (e) => console.error("pacat:", e.message));
  play.stdin.on("error", () => {}); // stopped before the other
  record.stdout.pipe(play.stdin);
  return () => {
    record.kill();
    play.kill();
  };
}
