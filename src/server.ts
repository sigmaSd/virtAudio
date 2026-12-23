// What a phone talks to, on the local network: the page (app/ui/, the same for everyone, nothing private in it) and the
// socket its sound comes through. Only a device with the secret code (src/pairing.ts) gets the socket: it is refused
// before anything of its is read, and before a microphone exists. Another website open on the phone is refused too
// (Origin). Before 0.1 anyone on the network could stream, over plain HTTP.
//
//   GET  /        the page, and its script and style
//   POST /check   whether the code (Authorization: Bearer …) is right, for the page to say so: 204 or 401
//   GET  /audio   the WebSocket, ?format=webm|mp4; the code goes as a subprotocol, the one header a page can set
//
// Plain HTTP on the same port is only sent to HTTPS: the address was http:// before 0.1.

import { readFileSync, readdirSync } from "node:fs";
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { createServer as createNet, type AddressInfo, type Socket } from "node:net";
import { extname, join } from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { type Format, isFormat } from "./audio.ts";
import type { Identity } from "./cert.ts";

export const PROTOCOL = "virtaudio";
const MOST = 8; // devices at once

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

/** The page loads its own files and opens its own socket, nothing else. No Strict-Transport-Security here, ever: a
 *  browser told to insist on HTTPS no longer lets the user past the warning about our own certificate. */
const HEADERS = {
  "content-security-policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self' wss:", // Safari doesn't count wss: as 'self'
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "permissions-policy": "microphone=(self), camera=(), geolocation=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

export interface Device {
  socket: WebSocket;
  format: Format;
  /** "iPhone", "Android": as its browser says. */
  kind: string;
  address: string;
}

export interface ServerOptions {
  port: number;
  identity: Identity;
  /** The folder of the built page. */
  page: string;
  allows: (code: string) => boolean;
  onDevice: (device: Device) => void;
}

export interface RunningServer {
  port: number;
  /** Cuts every device off (a new code). */
  dropAll(): void;
  close(): Promise<void>;
}

export function kindOf(userAgent = ""): string {
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return "Android";
  return "Browser";
}

/** The built page's files, by path: read once, so that no path a request makes up reaches the disk. */
function pageFiles(folder: string): Map<string, { type: string; body: Buffer }> {
  const files = new Map<string, { type: string; body: Buffer }>();
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(path.slice(folder.length).replace(/^\/?/, "/"), { type, body: readFileSync(path) });
  }
  const index = files.get("/index.html");
  if (!index) throw new Error(`no page in ${folder}: run vp build`);
  return files.set("/", index);
}

export function serve(options: ServerOptions): Promise<RunningServer> {
  const files = pageFiles(options.page.replace(/\/$/, ""));
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1_000_000, // a piece is some hundred bytes
    perMessageDeflate: false, // sound is compressed already
    handleProtocols: () => PROTOCOL, // never the code back
  });

  function answer(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "POST" && path === "/check") {
      const code = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
      res.writeHead(options.allows(code) ? 204 : 401, HEADERS).end();
      return;
    }
    const file = req.method === "GET" || req.method === "HEAD" ? files.get(path) : undefined;
    if (!file) return void res.writeHead(404, HEADERS).end();
    res.writeHead(200, { ...HEADERS, "content-type": file.type, "content-length": file.body.length });
    res.end(req.method === "HEAD" ? undefined : file.body);
  }

  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => {}); // gone while being answered
    const refuse = (status: string) => void socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    const url = URL.parse(req.url ?? "/", "https://virtaudio");
    if (url?.pathname !== "/audio") return refuse("404 Not Found");
    if (req.headers.origin !== `https://${req.headers.host}`) return refuse("403 Forbidden");
    const protocols = (req.headers["sec-websocket-protocol"] ?? "").split(",").map((p) => p.trim());
    if (protocols[0] !== PROTOCOL || !options.allows(protocols[1] ?? "")) return refuse("401 Unauthorized");
    const format = url.searchParams.get("format");
    if (!isFormat(format)) return refuse("400 Bad Request");
    if (sockets.clients.size >= MOST) return refuse("503 Service Unavailable");
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => ws.terminate());
      const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
      options.onDevice({ socket: ws, format, kind: kindOf(req.headers["user-agent"]), address });
    });
  }

  const https = createHttps({ cert: options.identity.cert, key: options.identity.key }, answer);
  https.on("upgrade", upgrade);
  https.on("tlsClientError", (_error, socket) => socket.destroy()); // the phone's warning page does this
  const http = createHttp((req, res) => {
    const host = /^[\w.-]+(:\d+)?$/.exec(req.headers.host ?? "")?.[0];
    if (!host) return void res.writeHead(400).end();
    res.writeHead(307, { location: `https://${host}${req.url?.startsWith("/") ? req.url : "/"}` }).end();
  });

  // one port for both: a TLS connection's first byte is 22, which no HTTP request starts with
  const open = new Set<Socket>();
  const net = createNet((socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(10_000, () => socket.destroy()); // says nothing
    socket.once("data", (first) => {
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(first);
      (first[0] === 22 ? https : http).emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
  });

  // a phone out of reach says no goodbye: it is asked every 5 s, and dropped when it didn't answer the last time
  const silent = new WeakSet<WebSocket>();
  const beat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (silent.has(ws)) {
        ws.terminate();
        continue;
      }
      silent.add(ws);
      ws.once("pong", () => silent.delete(ws));
      ws.ping();
    }
  }, 5000);

  const dropAll = () => {
    for (const ws of sockets.clients) ws.close(4001, "new code");
  };
  return new Promise((resolve, reject) => {
    net.once("error", reject);
    net.listen(options.port, () => {
      net.off("error", reject);
      net.on("error", (e) => console.error("server:", e.message));
      resolve({
        port: (net.address() as AddressInfo).port,
        dropAll,
        close: () =>
          new Promise<void>((closed) => {
            clearInterval(beat);
            net.close(() => closed());
            for (const socket of open) socket.destroy();
          }),
      });
    });
  });
}
