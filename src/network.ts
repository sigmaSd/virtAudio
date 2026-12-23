// The addresses a phone may reach this computer at: the one its connections leave from first (the Wi-Fi's, usually).

import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";

export interface Address {
  address: string;
  name: string;
}

/** Networks between this computer and its own containers and virtual machines: no phone is on them. */
const INNER = /^(docker|br-|veth|virbr|vnet|lxc|lxd|podman|cni|flannel)/;

export function order(all: Address[], main: string | null): Address[] {
  return all
    .filter((a) => !INNER.test(a.name))
    .sort((a, b) => Number(b.address === main) - Number(a.address === main));
}

/** The address connections leave from. Nothing is sent: a UDP "connection" only looks the route up. */
function mainAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    const done = (address: string | null) => {
      socket.close();
      resolve(address);
    };
    socket.once("error", () => done(null)); // no network
    socket.connect(9, "192.0.2.1", () => done(socket.address().address)); // an address kept for documentation
  });
}

export async function addresses(): Promise<Address[]> {
  const all = Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map(({ address }) => ({ address, name })),
  );
  return order(all, await mainAddress());
}
