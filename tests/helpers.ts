import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface FixtureDevice {
  _id: string;
  [key: string]: unknown;
}

export function loadDevices(): FixtureDevice[] {
  return JSON.parse(readFileSync(path.join(here, "fixtures/devices.json"), "utf8")) as FixtureDevice[];
}

export function deviceById(idPrefix: string): FixtureDevice {
  const found = loadDevices().find((d) => d._id.startsWith(idPrefix));
  if (!found) throw new Error(`Fixture tidak ditemukan: ${idPrefix}`);
  return found;
}

export const THRESHOLDS = { onlineMaxAgeSeconds: 900, staleMaxAgeSeconds: 86400 };
