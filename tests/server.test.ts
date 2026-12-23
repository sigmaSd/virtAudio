import { scratch } from "./_env.ts";
import { writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request, type RequestOptions } from "node:https";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, expect, test } from "vite-plus/test";
import { WebSocket } from "ws";
import { newIdentity } from "../src/cert.ts";
import { type Device, kindOf, PROTOCOL, type RunningServer, serve } from "../src/server.ts";

const CODE = "abcdefghjkmn";
const identity = await newIdentity(["127.0.0.1"]);
let server: RunningServer;
let devices: Device[] = [];

async function start(): Promise<string> {
  const page = scratch();
  writeFileSync(join(page, "index.html"), "<title>page</title>");
  writeFileSync(join(page, "secret.txt"), "not a page file");
  devices = [];
  const allows = (code: string) => code === CODE;
  server = await serve({ port: 0, identity, page, allows, onDevice: (device) => devices.push(device) });
  return `127.0.0.1:${server.port}`;
}
afterEach(() => server.close());

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: string;
}
const ask = (host: string, path: string, options: RequestOptions = {}, plain = false) =>
  new Promise<Answer>((resolve, reject) => {
    const [hostname, port] = host.split(":");
    const send = plain ? httpRequest : request;
    const req = send({ hostname, port, path, rejectUnauthorized: false, ...options }, (res) => {
      let body = "";
      res.on("data", (piece) => (body += piece));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject).end();
  });

/** Opens the socket as a page would: "open", or the status it was refused with. */
function dial(
  host: string,
  { code = CODE, origin = `https://${host}`, query = "?format=webm", path = "/audio" } = {},
) {
  const ws = new WebSocket(`wss://${host}${path}${query}`, [PROTOCOL, ...(code ? [code] : [])], {
    origin,
    rejectUnauthorized: false,
  });
  const result = new Promise<number | "open">((resolve) => {
    ws.on("open", () => resolve("open"));
    ws.on("unexpected-response", (_req, res) => {
      resolve(res.statusCode!);
      ws.terminate();
    });
    ws.on("error", () => {});
  });
  return { ws, result };
}

test("server: the page over HTTPS, locked down, and never told to insist on HTTPS", async () => {
  const { status, headers, body } = await ask(await start(), "/");
  expect([status, body]).toEqual([200, "<title>page</title>"]);
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["strict-transport-security"]).toBeUndefined();
});

test("server: nothing but the page's own files", async () => {
  const host = await start();
  for (const path of ["/secret.txt", "/../package.json", "/%2e%2e/package.json", "/code", "/certificate.pem"])
    expect((await ask(host, path)).status).toBe(404);
});

test("server: the old http:// address leads to https://", async () => {
  const host = await start();
  const { status, headers } = await ask(host, "/", {}, true);
  expect([status, headers.location]).toEqual([307, `https://${host}/`]);
});

test("server: says whether a code is right", async () => {
  const host = await start();
  const check = async (authorization?: string) =>
    (await ask(host, "/check", { method: "POST", headers: authorization ? { authorization } : {} })).status;
  expect(await check(`Bearer ${CODE}`)).toBe(204);
  expect(await check("Bearer wrong")).toBe(401);
  expect(await check()).toBe(401);
});

test("server: a device with the code gets in, and its sound arrives", async () => {
  const { ws, result } = dial(await start());
  expect(await result).toBe("open");
  expect(ws.protocol).toBe(PROTOCOL); // the code isn't sent back
  expect(devices).toHaveLength(1);
  expect(devices[0]).toMatchObject({ format: "webm", address: "127.0.0.1" });
  const sound = new Promise((resolve) => devices[0].socket.on("message", resolve));
  ws.send(Buffer.from("sound"));
  expect(String(await sound)).toBe("sound");
  ws.terminate();
});

test("server: refused before there is a device: no code, a wrong one, another site, another format", async () => {
  const host = await start();
  expect(await dial(host, { code: "" }).result).toBe(401);
  expect(await dial(host, { code: "bbbbbbbbbbbb" }).result).toBe(401);
  expect(await dial(host, { origin: "https://evil.example" }).result).toBe(403);
  expect(await dial(host, { origin: `http://${host}` }).result).toBe(403);
  expect(await dial(host, { query: "?format=concat" }).result).toBe(400);
  expect(await dial(host, { path: "/other" }).result).toBe(404);
  expect(devices).toHaveLength(0);
});

test("server: eight devices at most", async () => {
  const host = await start();
  const eight = Array.from({ length: 8 }, () => dial(host));
  for (const { result } of eight) expect(await result).toBe("open");
  expect(await dial(host).result).toBe(503);
  for (const { ws } of eight) ws.terminate();
});

test("server: a new code cuts off those connected", async () => {
  const { ws, result } = dial(await start());
  await result;
  const closed = new Promise((resolve) => ws.on("close", resolve));
  server.dropAll();
  expect(await closed).toBe(4001);
});

test("server: garbage and half connections don't stop it", async () => {
  const host = await start();
  for (const bytes of [Buffer.from([22, 3, 1, 0, 0]), Buffer.from("\0\0\0"), Buffer.from("GET")]) {
    const socket = connect(server.port, "127.0.0.1");
    socket.on("error", () => {});
    await new Promise<void>((resolve) => socket.write(bytes, () => resolve()));
    socket.destroy();
  }
  expect((await ask(host, "/")).status).toBe(200);
});

test("device: what it is, from what its browser says", () => {
  expect(kindOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
  expect(kindOf("Mozilla/5.0 (Linux; Android 10; K)")).toBe("Android");
  expect(kindOf()).toBe("Browser");
});
