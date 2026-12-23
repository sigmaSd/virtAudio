import { scratch } from "./_env.ts";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { cleanCode, newCode, Pairing, sameCode, spell } from "../src/pairing.ts";

test("code: 12 letters and digits, different every time", () => {
  const codes = Array.from({ length: 200 }, newCode);
  for (const code of codes) expect(code).toMatch(/^[a-z0-9]{12}$/);
  expect(new Set(codes).size).toBe(200);
});

test("code: may be typed as it is shown, or in capitals", () => {
  const code = newCode();
  expect(cleanCode(spell(code))).toBe(code);
  expect(cleanCode(` ${spell(code).toUpperCase()} `)).toBe(code);
});

test("code: only the whole of it is right", () => {
  const code = newCode();
  expect(sameCode(code, code)).toBe(true);
  for (const wrong of ["", code.slice(1), `${code}a`, newCode()]) expect(sameCode(wrong, code)).toBe(false);
});

test("pairing: the code stays from one launch to the next, in a file only the user reads", () => {
  const folder = scratch();
  const { code } = new Pairing(folder);
  expect(new Pairing(folder).code).toBe(code);
  expect(readFileSync(join(folder, "code"), "utf8").trim()).toBe(code);
  expect(statSync(join(folder, "code")).mode & 0o777).toBe(0o600);
});

test("pairing: a new code shuts the old one out, after a restart too", () => {
  const folder = scratch();
  const pairing = new Pairing(folder);
  const old = pairing.code;
  pairing.renew();
  expect(pairing.allows(old)).toBe(false);
  expect(pairing.allows(pairing.code)).toBe(true);
  expect(new Pairing(folder).allows(old)).toBe(false);
});

test("pairing: a damaged or emptied file never lets an empty code in", () => {
  const folder = scratch();
  for (const broken of ["", "\n", "short"]) {
    writeFileSync(join(folder, "code"), broken);
    const pairing = new Pairing(folder);
    expect(pairing.code).toHaveLength(12);
    expect(pairing.allows("")).toBe(false);
    expect(pairing.allows(broken)).toBe(false);
  }
});

test("pairing: the code goes after the #, which browsers never send", () => {
  const pairing = new Pairing(scratch());
  const link = new URL(pairing.link("192.168.1.2", 8383));
  expect(link.origin).toBe("https://192.168.1.2:8383");
  expect(link.hash).toBe(`#${pairing.code}`);
  expect(link.pathname + link.search).toBe("/");
});
