// The secret code: only a device that has it may stream. It is in the QR code's link, after the #, which browsers never
// send to a server nor show it in a referrer; the page hands it over itself (app/ui/main.ts). It is kept from one launch
// to the next, so a phone that was let in once stays in, until "New code" replaces it.

import { randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "./data.ts";

/** No vowels (no words), nor what is misread for something else: the code may have to be typed. */
const LETTERS = "23456789bcdfghjkmnpqrstvwxyz";
const LENGTH = 12; // 57 bits: out of reach of guesses sent over a network

export const newCode = () =>
  Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/** As typed or pasted: capitals, spaces and dashes don't matter. */
export const cleanCode = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "bcdf-ghjk-mnpq", to be read. */
export const spell = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? "";

export function sameCode(given: string, code: string): boolean {
  const a = Buffer.from(cleanCode(given)),
    b = Buffer.from(code);
  return code.length === LENGTH && a.length === b.length && timingSafeEqual(a, b);
}

const valid = (code: string) => new RegExp(`^[${LETTERS}]{${LENGTH}}$`).test(code);

export class Pairing {
  #file: string;
  code: string;

  constructor(folder: string) {
    this.#file = join(folder, "code");
    let kept = "";
    try {
      kept = readFileSync(this.#file, "utf8").trim();
    } catch {
      // the first launch
    }
    this.code = kept;
    if (!valid(kept)) this.renew();
  }

  /** Another code: the devices that had the one before are out. */
  renew(): void {
    this.code = newCode();
    writePrivate(this.#file, this.code);
  }

  allows = (given: string) => sameCode(given, this.code);

  link = (address: string, port: number) => `https://${address}:${port}/#${this.code}`;
}
