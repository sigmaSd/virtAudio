// The microphones there are: one per device streaming (src/server.ts gives the devices, src/audio.ts makes the
// microphones). The window (app/window.ts) shows the list, and may play one on this computer.

import { freeNumber, listen, VirtualMic } from "./audio.ts";
import type { Device } from "./server.ts";

export interface Mic {
  number: number;
  name: string;
  /** "iPhone, 192.168.1.20" */
  from: string;
  playing: boolean;
}

export class Mics {
  #open = new Map<number, { mic: Mic; device: Device; source?: VirtualMic; quiet?: () => void }>();
  #changed: () => void;
  #busy = new Set<Promise<void>>();

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  /** Those ready, in order. */
  list(): Mic[] {
    return [...this.#open.values()]
      .filter((entry) => entry.source)
      .map((entry) => entry.mic)
      .sort((a, b) => a.number - b.number);
  }

  add(device: Device): void {
    const number = freeNumber(this.#open.keys()); // taken from here on, though it takes a moment to be made
    const mic = {
      number,
      name: `VirtualMic${number}`,
      from: `${device.kind}, ${device.address}`,
      playing: false,
    };
    const entry: { mic: Mic; device: Device; source?: VirtualMic; quiet?: () => void } = { mic, device };
    this.#open.set(number, entry);
    const { socket, format } = device;

    // what comes before the microphone is ready is kept: the recording can't be read without its beginning
    const early: Buffer[] = [];
    let gone = false;
    socket.on("message", (data: Buffer, binary: boolean) => {
      if (!binary) return;
      if (!entry.source) {
        if (early.length < 500) early.push(data);
      } else if (!entry.source.feed(data)) socket.close(4000, "The sound couldn't be read.");
    });
    socket.on("close", () => {
      gone = true;
      this.#track(this.#remove(number));
    });

    const make = async () => {
      try {
        const source = await VirtualMic.open(number, format, () => {
          if (!gone) socket.close(4000, "The sound couldn't be read.");
        });
        if (gone) return await source.close();
        entry.source = source;
        for (const data of early.splice(0)) source.feed(data);
        this.#changed();
      } catch (e) {
        console.error("microphone:", (e as Error).message);
        socket.close(4000, "The computer couldn't create the microphone.");
      } finally {
        if (gone) this.#open.delete(number);
      }
    };
    this.#track(make());
  }

  play(number: number, on: boolean): void {
    const entry = this.#open.get(number);
    if (!entry?.source || entry.mic.playing === on) return;
    entry.quiet?.();
    entry.quiet = on ? listen(entry.mic.name) : undefined;
    entry.mic.playing = on;
  }

  async #remove(number: number): Promise<void> {
    const entry = this.#open.get(number);
    if (!entry?.source) return; // still being made: `make` ends it
    entry.quiet?.();
    const { source } = entry;
    entry.source = undefined;
    this.#changed();
    await source.close();
    this.#open.delete(number); // its number is free once the sound server let it go
  }

  #track(work: Promise<void>): void {
    this.#busy.add(work);
    void work.finally(() => this.#busy.delete(work));
  }

  /** Ends them all, and waits until the sound server has none left. */
  async close(): Promise<void> {
    for (const { device } of this.#open.values()) device.socket.terminate();
    while (this.#busy.size) await Promise.allSettled(this.#busy);
    await Promise.allSettled([...this.#open.keys()].map((number) => this.#remove(number)));
  }
}
