import "./_env.ts";
import { expect, test } from "vite-plus/test";
import { order } from "../src/network.ts";

const at = (name: string, address: string) => ({ name, address });

test("addresses: the one connections leave from first, without containers' and virtual machines' networks", () => {
  const wifi = at("wlan0", "192.168.1.2");
  const cable = at("enp3s0", "10.0.0.7");
  const all = [
    at("docker0", "172.17.0.1"),
    cable,
    at("virbr0", "192.168.122.1"),
    wifi,
    at("br-1f", "172.18.0.1"),
  ];
  expect(order(all, wifi.address)).toEqual([wifi, cable]);
  expect(order(all, null)).toEqual([cable, wifi]);
  expect(order([], null)).toEqual([]);
});
