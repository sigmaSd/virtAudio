import { scratch } from "./_env.ts";
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { freeNumber, isFormat, ourModules, SoundPipe } from "../src/audio.ts";

test("microphones: the lowest free number, so that a phone coming back gets its name again", () => {
  expect(freeNumber([])).toBe(1);
  expect(freeNumber([1, 2, 4])).toBe(3);
});

test("formats: only the two there are", () => {
  expect(isFormat("webm")).toBe(true);
  expect(isFormat("mp4")).toBe(true);
  for (const other of [null, "", "concat", "constructor", "WEBM"]) expect(isFormat(other)).toBe(false);
});

test("leftovers: our own microphones, never someone else's", () => {
  const list = [
    "7\tmodule-pipe-source\tsource_name=VirtualMic1 file=/run/user/1000/virtual_mics/virtual_mic_pipe1\t",
    "8\tmodule-pipe-source\tsource_name=other file=/run/user/1000/other/pipe\t",
    "9\tmodule-null-sink\tsink_name=virtual_mics\t",
    "10\tmodule-pipe-source\tsource_name=x file=/run/user/1000/virtual_mics_old/pipe\t",
  ].join("\n");
  expect(ourModules(list, "/run/user/1000/virtual_mics")).toEqual(["7"]);
  expect(ourModules("", "/run/user/1000/virtual_mics")).toEqual([]);
});

/** A sound pipe and what comes out of it. */
function pipe() {
  const path = join(scratch(), "pipe");
  execFileSync("mkfifo", [path]);
  const sound = new SoundPipe(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  const read = () => {
    const out = Buffer.alloc(1_000_000);
    let length = 0;
    try {
      for (let n; (n = readSync(fd, out, length, 65536, null));) length += n;
    } catch {
      // empty
    }
    return out.subarray(0, length);
  };
  const close = () => {
    closeSync(fd);
    sound.close();
  };
  return { sound, read, close };
}

/** `count` frames, each its own number. */
function frames(from: number, count: number): Buffer {
  const out = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i++) out.writeUInt32LE(from + i, i * 4);
  return out;
}

test("pipe: what goes in comes out, even cut in the middle of a sample", () => {
  const { sound, read, close } = pipe();
  const all = frames(0, 1000);
  sound.write(all.subarray(0, 1001));
  sound.write(all.subarray(1001, 1003));
  sound.write(all.subarray(1003));
  expect(read().equals(all)).toBe(true);
  close();
});

test("pipe: nobody listens, it never waits, and keeps the newest sound in whole samples", () => {
  const { sound, read, close } = pipe();
  const total = 200_000; // 4 seconds: far more than a pipe holds
  for (let at = 0; at < total; at += 960) sound.write(frames(at, Math.min(960, total - at)));
  const out = read();
  expect(out.length % 4).toBe(0);
  expect(out.length).toBeGreaterThan(0);
  expect(out.readUInt32LE(out.length - 4)).toBe(total - 1);
  const first = out.readUInt32LE(0);
  expect(out.equals(frames(first, total - first))).toBe(true); // nothing missing in between
  close();
});
