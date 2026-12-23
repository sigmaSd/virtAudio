import { scratch } from "./_env.ts";
import { X509Certificate } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { identity, newIdentity, usable } from "../src/cert.ts";

const DAY = 24 * 3600 * 1000;

test("certificate: names the computer's addresses, for no longer than iPhones accept (825 days)", async () => {
  const { cert } = await newIdentity(["192.168.1.2"]);
  const read = new X509Certificate(cert);
  expect(read.checkIP("192.168.1.2")).toBe("192.168.1.2");
  expect(Date.parse(read.validTo) - Date.parse(read.validFrom)).toBeLessThanOrEqual(825 * DAY);
});

test("certificate: not usable once it runs out, or when it isn't one", async () => {
  const now = Date.now();
  const made = await newIdentity(["192.168.1.2"], now);
  expect(usable(made, now)).toBe(true);
  expect(usable(made, now + 900 * DAY)).toBe(false);
  expect(usable({ cert: "", key: "" })).toBe(false);
  expect(usable({ ...made, key: (await newIdentity([])).key })).toBe(false);
});

test("certificate: kept, so that a phone is warned once; its key readable by the user alone", async () => {
  const folder = scratch();
  const first = await identity(folder, ["192.168.1.2"]);
  expect(await identity(folder, ["10.0.0.7"])).toEqual(first);
  for (const file of readdirSync(folder)) expect(statSync(join(folder, file)).mode & 0o777).toBe(0o600);
});
