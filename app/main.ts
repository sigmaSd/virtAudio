// VirtAudio: a phone's microphone, made one of this computer's. This file starts the parts and ties them together:
//   src/server.ts  the page the phone opens and the socket its sound comes through (HTTPS, src/cert.ts)
//   src/pairing.ts the secret code that lets a phone in
//   src/mics.ts    the microphones, one per phone
//   app/window.ts  the window (GTK and libadwaita, through jsGTK)

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Application, ApplicationFlags } from "@sigmasd/gtk/gtk4";
import { EventLoop } from "@sigmasd/gtk/eventloop";
import { qrPng } from "@sigmasd/qrpng";
import { removeLeftovers } from "../src/audio.ts";
import { identity } from "../src/cert.ts";
import { dataFolder, writePrivate } from "../src/data.ts";
import { Mics } from "../src/mics.ts";
import { addresses, type Address } from "../src/network.ts";
import { Pairing, spell } from "../src/pairing.ts";
import { type RunningServer, serve } from "../src/server.ts";
import { MainWindow, soon } from "./window.ts";

declare const __APP_VERSION__: string;

const ID = "io.github.sigmasd.VirtAudio";
const PORT = 8383; // the same as ever: phones have it in their history, and some firewalls let it in

const app = new Application(ID, ApplicationFlags.NONE);
const loop = new EventLoop();
let window: MainWindow | null = null;

async function start(main: MainWindow): Promise<() => Promise<void>> {
  const folder = dataFolder();
  const pairing = new Pairing(folder);
  let networks: Address[] = await addresses();
  let chosen = ""; // an address the user picked, as long as it's there
  const selected = () =>
    Math.max(
      0,
      networks.findIndex((a) => a.address === chosen),
    );
  const link = () => pairing.link(networks[selected()]?.address ?? "localhost", server.port);

  await removeLeftovers().catch((e: Error) => console.error("pactl:", e.message));
  const mics = new Mics(() => main.showMics(mics.list()));
  const options = {
    identity: await identity(
      folder,
      networks.map((a) => a.address),
    ),
    page: fileURLToPath(new URL("../../app/ui/dist", import.meta.url)),
    allows: pairing.allows,
    onDevice: (device: Parameters<Mics["add"]>[0]) => mics.add(device),
  };
  // taken by another program: any other port, which the QR code has too
  const server: RunningServer = await serve({ ...options, port: PORT }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "EADDRINUSE") throw e;
    return serve({ ...options, port: 0 });
  });

  const show = () => {
    let qr: string | null = null;
    if (networks.length) {
      qr = join(folder, "qr.png");
      writePrivate(qr, qrPng(new TextEncoder().encode(link())));
    }
    const { port } = server;
    main.show({ addresses: networks, selected: selected(), port, code: spell(pairing.code), qr });
  };
  Object.assign(actions, {
    choose(i: number) {
      chosen = networks[i]?.address ?? "";
      show();
    },
    newCode() {
      pairing.renew();
      server.dropAll();
      show();
    },
    link,
    play: (mic: number, on: boolean) => mics.play(mic, on),
  });
  show();

  // another Wi-Fi, a cable: the QR code follows
  const watch = setInterval(async () => {
    const now = await addresses();
    if (JSON.stringify(now) === JSON.stringify(networks)) return;
    networks = now;
    show();
  }, 3000);

  return async () => {
    clearInterval(watch);
    await mics.close();
    await server.close();
  };
}

const actions = {
  choose(_address: number) {},
  newCode() {},
  link: () => "",
  play(_mic: number, _on: boolean) {},
  close: () => loop.stop(),
};
const running: { app?: Promise<() => Promise<void>> } = {};

app.register();
if (app.getIsRemote()) {
  app.activate(); // already open: its window comes to the front
  process.exit();
}
function open(): void {
  if (window) return window.window.present(); // opened a second time
  window = new MainWindow(app, __APP_VERSION__, ID, actions);
  window.window.present();
  running.app = start(window);
  running.app.catch((e: Error) => {
    console.error(e);
    process.exitCode = 1;
    loop.stop();
  });
}
app.onActivate(() => soon(open));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => loop.stop());

await loop.start(app);
try {
  const end = await running.app;
  await end?.();
} catch {
  // it couldn't start: said above
}
process.exit();
