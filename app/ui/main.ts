// The phone's page: the secret code (from the QR code's link, or typed), then one button. The microphone is recorded in
// pieces of 20 ms, each sent as it comes through a WebSocket (src/server.ts). When the connection drops (Wi-Fi, the app
// restarted), it is opened again with a new recording: a recording can only be read from its beginning.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pair = $<HTMLFormElement>("pair"),
  codeField = $<HTMLInputElement>("code"),
  stream = $("stream"),
  mic = $<HTMLButtonElement>("mic"),
  action = $("action"),
  bar = $("meter").firstElementChild as HTMLElement,
  choose = $("choose"),
  devices = $<HTMLSelectElement>("devices"),
  status = $("status");

const KEPT = "code";
/** What this browser can record of what the computer reads (src/audio.ts): iPhones before iOS 18.4 only do the second. */
const FORMATS = [
  ["webm", "audio/webm;codecs=opus"],
  ["mp4", "audio/mp4"],
] as const;

let code = "";
let sound: MediaStream | null = null;
let socket: WebSocket | null = null;
let recorder: MediaRecorder | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let awake: WakeLockSentinel | null = null;
let context: AudioContext | null = null;

function say(text: string, bad = false): void {
  status.textContent = text;
  status.classList.toggle("bad", bad);
}

// ---- the code ----

/** Without the dashes, spaces and capitals it may be typed with (as src/pairing.ts reads it). */
const clean = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

function keep(value: string): void {
  code = value;
  try {
    localStorage.setItem(KEPT, value);
  } catch {
    // private browsing: this visit only
  }
}
function kept(): string {
  try {
    return localStorage.getItem(KEPT) ?? "";
  } catch {
    return "";
  }
}

type Answer = "right" | "wrong" | "unreachable";
async function check(value: string): Promise<Answer> {
  if (!value) return "wrong";
  try {
    const res = await fetch("/check", { method: "POST", headers: { authorization: `Bearer ${value}` } });
    return res.ok ? "right" : "wrong";
  } catch {
    return "unreachable";
  }
}

function ask(why = "", bad = false): void {
  pair.hidden = false;
  stream.hidden = true;
  say(why, bad);
}

async function enter(text: string): Promise<void> {
  const value = clean(text);
  const answer = await check(value);
  if (answer === "unreachable") return ask("The computer doesn't answer. Is VirtAudio open?", true);
  if (answer === "wrong") return ask("That code isn't the right one, or it was replaced.", true);
  keep(value);
  pair.hidden = true;
  stream.hidden = false;
  say("");
}

pair.addEventListener("submit", (e) => {
  e.preventDefault();
  void enter(codeField.value);
});

// ---- the sound ----

function show(live: boolean, text: string): void {
  mic.setAttribute("aria-pressed", String(live));
  action.textContent = text;
}

const TROUBLE: Record<string, string> = {
  NotAllowedError: "This page may not use the microphone. Allow it in the browser's settings for this site.",
  NotFoundError: "This device has no microphone.",
  NotReadableError: "Another app is using the microphone.",
};

async function start(): Promise<void> {
  if (!navigator.mediaDevices) return say("The microphone needs https:// in the address.", true);
  const format = FORMATS.find(([, type]) => window.MediaRecorder?.isTypeSupported(type));
  if (!format) return say("This browser can't record sound. Update it, or try another one.", true);
  mic.disabled = true;
  try {
    const deviceId = devices.value ? { exact: devices.value } : undefined;
    sound = await navigator.mediaDevices.getUserMedia({ audio: { deviceId } });
  } catch (e) {
    const { name, message } = e as Error;
    return say(TROUBLE[name] ?? `The microphone can't be opened: ${message}`, true);
  } finally {
    mic.disabled = false;
  }
  sound.getAudioTracks()[0].addEventListener("ended", () => stop("The microphone was taken away."));
  show(true, "Connecting…");
  say("");
  meter(sound);
  void stayAwake();
  void listDevices();
  connect(format);
}

function connect(format: (typeof FORMATS)[number]): void {
  const [name, type] = format;
  const ws = new WebSocket(`wss://${location.host}/audio?format=${name}`, ["virtaudio", code]);
  socket = ws;
  ws.addEventListener("open", () => {
    if (!sound) return ws.close();
    recorder = new MediaRecorder(sound, { mimeType: type });
    recorder.addEventListener("dataavailable", ({ data }) => {
      // behind by a second or so: drop the connection and begin again, rather than be late for good
      if (ws.bufferedAmount > 32_000) return ws.close();
      if (data.size && ws.readyState === WebSocket.OPEN) ws.send(data);
    });
    recorder.start(20);
    show(true, "Tap to stop");
    say("Your computer hears this microphone.");
  });
  ws.addEventListener("close", async ({ code: why, reason }) => {
    if (socket !== ws) return; // stopped here
    if (recorder?.state === "recording") recorder.stop();
    recorder = null;
    if (why === 4000) return stop(reason, true);
    show(true, "Tap to stop");
    say("Connection lost. Trying again…", true);
    if ((await check(code)) === "wrong") {
      stop();
      return ask("The code was replaced. Scan the new one.", true);
    }
    if (socket === ws) retry = setTimeout(() => connect(format), 1500);
  });
}

function stop(why = "", bad = false): void {
  clearTimeout(retry);
  const ws = socket;
  socket = null;
  if (recorder?.state === "recording") recorder.stop();
  recorder = null;
  ws?.close();
  for (const track of sound?.getTracks() ?? []) track.stop();
  sound = null;
  void context?.close();
  context = null;
  bar.style.transform = "";
  void awake?.release();
  awake = null;
  show(false, "Tap to start");
  say(why, bad);
}

mic.addEventListener("click", () => (sound ? stop() : void start()));
devices.addEventListener("change", async () => {
  if (!sound) return;
  stop();
  await start();
});

/** The other microphones, once the browser lets their names be known. */
async function listDevices(): Promise<void> {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audioinput" && d.deviceId,
  );
  const current = sound?.getAudioTracks()[0]?.getSettings().deviceId;
  devices.replaceChildren(
    ...all.map(
      (d, i) => new Option(d.label || `Microphone ${i + 1}`, d.deviceId, false, d.deviceId === current),
    ),
  );
  choose.hidden = all.length < 2;
}

/** How loud it is, so that one sees the microphone works. */
function meter(source: MediaStream): void {
  const audio = new AudioContext();
  context = audio;
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(source).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const draw = () => {
    if (context !== audio) return;
    analyser.getFloatTimeDomainData(samples);
    const loud = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
    bar.style.transform = `scaleX(${Math.min(1, Math.sqrt(loud) * 1.6)})`;
    requestAnimationFrame(draw);
  };
  draw();
}

/** A phone whose screen goes off stops recording. */
async function stayAwake(): Promise<void> {
  try {
    awake = (await navigator.wakeLock?.request("screen")) ?? null;
  } catch {
    // the battery is low: it goes off when it does
  }
}
document.addEventListener("visibilitychange", () => {
  if (sound && document.visibilityState === "visible") void stayAwake();
});

const fromLink = () => clean(location.hash);
window.addEventListener("hashchange", () => {
  if (fromLink()) void enter(fromLink());
});
const first = fromLink() || kept();
if (first) void enter(first);
else ask();
