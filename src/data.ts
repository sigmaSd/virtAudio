// The app's folder: the certificate, the secret code and the QR code's picture. In the Flatpak, XDG_DATA_HOME is the
// app's own. All of it is for this user only (0700, files 0600): whoever reads it can stream to this computer.

import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function dataFolder(): string {
  const folder =
    process.env.VIRTAUDIO_DATA ??
    join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "virtaudio");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export const writePrivate = (file: string, content: string | Uint8Array) =>
  writeFileSync(file, content, { mode: 0o600 });
