// The app's own certificate: browsers give a page the microphone only over HTTPS, and nobody can issue a certificate for
// an address at home. So the app makes one, and the phone warns the first time ("not private"); the user goes on, once.
// It is kept, so that the phone isn't asked again: a new one only when it is about to expire (a browser remembers the
// exception for an address and a certificate together).

import "reflect-metadata"; // what @peculiar/x509 needs loaded first
import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import * as x509 from "@peculiar/x509";
import { writePrivate } from "./data.ts";

const DAY = 86_400_000;
const LASTS = 800 * DAY; // iPhones refuse a certificate made for more than 825 days

export interface Identity {
  cert: string;
  key: string;
}

export async function newIdentity(addresses: string[], now = Date.now()): Promise<Identity> {
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const serial = crypto.getRandomValues(new Uint8Array(16));
  serial[0] = (serial[0] & 0x3f) | 0x40; // positive, and never a leading zero
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: Buffer.from(serial).toString("hex"),
    name: "CN=VirtAudio on this computer",
    notBefore: new Date(now - DAY), // a phone's clock may be late
    notAfter: new Date(now + LASTS),
    signingAlgorithm: algorithm,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true), // it can't vouch for any other site
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension(["1.3.6.1.5.5.7.3.1"]), // a server's
      new x509.SubjectAlternativeNameExtension([
        { type: "dns", value: "virtaudio.local" },
        ...addresses.filter((a) => isIP(a)).map((value) => ({ type: "ip" as const, value })),
      ]),
    ],
  });
  const key = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64");
  return {
    cert: `${cert.toString("pem")}\n`,
    key: `-----BEGIN PRIVATE KEY-----\n${key.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`,
  };
}

/** Whether it can still be used: a certificate and its own key, not about to expire. */
export function usable({ cert, key }: Identity, now = Date.now()): boolean {
  try {
    const parsed = new X509Certificate(cert);
    return parsed.checkPrivateKey(createPrivateKey(key)) && Date.parse(parsed.validTo) - now > 30 * DAY;
  } catch {
    return false;
  }
}

/** The one kept in `folder`, or a new one. */
export async function identity(folder: string, addresses: string[]): Promise<Identity> {
  const file = join(folder, "certificate.pem"); // both in one file: never a certificate without its key
  try {
    const [cert, key] = readFileSync(file, "utf8").split(/(?<=END CERTIFICATE-----\n)/);
    if (usable({ cert, key })) return { cert, key };
  } catch {
    // the first launch
  }
  const made = await newIdentity(addresses);
  writePrivate(file, made.cert + made.key);
  return made;
}
