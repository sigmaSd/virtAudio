import "./_env.ts";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json")) as { version: string };

test("release: this version has its notes, written before it is tagged", () => {
  expect(existsSync(new URL(`../docs/releases/${version}.md`, import.meta.url))).toBe(true);
});

test("release: the store page has this version first, with this version's screenshots", () => {
  const metainfo = read("distro/io.github.sigmasd.VirtAudio.metainfo.xml");
  expect(/<release version="([^"]+)"/.exec(metainfo)?.[1]).toBe(version);
  const images = [...metainfo.matchAll(/<image>[^<]*\/virtAudio\/([^/]+)\/([^<]+)/g)];
  expect(images.length).toBeGreaterThan(0);
  for (const [, tag, path] of images) {
    expect(tag).toBe(version);
    expect(existsSync(new URL(`../${path}`, import.meta.url))).toBe(true);
  }
});
