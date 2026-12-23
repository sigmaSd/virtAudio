// Imported first by every test file: tests never touch the real data, microphones or pipes.
import { mkdirSync, mkdtempSync } from "node:fs";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("../node_modules/.cache/virtaudio-tests/", import.meta.url));
mkdirSync(folder, { recursive: true });
process.env.VIRTAUDIO_DATA = mkdtempSync(`${folder}data-`);
process.env.XDG_RUNTIME_DIR = mkdtempSync(`${folder}run-`);

/** A new empty folder. */
export const scratch = () => mkdtempSync(`${folder}scratch-`);
