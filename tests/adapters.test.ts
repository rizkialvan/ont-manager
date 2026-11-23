import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MockAcs } from "./mocks/genieacs";
import { startMockRouterOs, type MockRouterOs } from "./mocks/routeros";
import { loadDevices } from "./helpers";
import * as acs from "../src/integrations/genieacs/client";
import { encodeDeviceId } from "../src/integrations/genieacs/client";
import { isReadOnlyCommand, pppoeInterfaceName, probe, samplePppoe } from "../src/integrations/mikrotik/adapter";
import type { MikrotikSettings } from "../src/integrations/mikrotik/config";

const mock = (globalThis as unknown as { __mockAcs: MockAcs }).__mockAcs;
let ros: MockRouterOs;

beforeAll(async () => {
  ros = await startMockRouterOs();
});

afterAll(async () => {
  await ros.close();
});

describe("GenieACS NBI adapter", () => {
  it("membaca daftar perangkat dan versi dari header", async () => {
    const devices = await acs.listDevices();
    expect(devices.length).toBe(loadDevices().length);
    const health = await acs.healthcheck();
    expect(health.ok).toBe(true);
    expect(health.deviceCount).toBe(loadDevices().length);
  });

  it("encode device id dua kali agar %2D tidak hilang", () => {
    expect(encodeDeviceId("1C25E1-GM220%2DS-CIOT1")).toBe("1C25E1-GM220%252DS-CIOT1");
  });

  it("mengambil satu perangkat berdasarkan _id", async () => {
    const dev = await acs.getDevice("1C25E1-GM630-CIOT25888E28");
    expect(dev).not.toBeNull();
    expect((dev as { _id: string })._id).toBe("1C25E1-GM630-CIOT25888E28");
    expect(await acs.getDevice("tidak-ada")).toBeNull();
  });

  it("mengirim setParameterValues dan menerima task id", async () => {
    const res = await acs.createTask("1C25E1-GM630-CIOT25888E28", {
      name: "setParameterValues",
      parameterValues: [["InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID", "Uji ACS", "xsd:string"]],
    });
    expect(res.status).toBe(200);
    expect(res.task?._id).toMatch(/^task-/);
    expect(res.queued).toBe(false);
  });

  it("mengembalikan queued=true untuk task yang diantrekan (202)", async () => {
    mock.behavior.set("001392-ZoneFlex-151302001695", "ignore");
    const res = await acs.createTask("001392-ZoneFlex-151302001695", { name: "reboot" });
    expect(res.status).toBe(202);
    expect(res.queued).toBe(true);
    const pending = await acs.findTask("001392-ZoneFlex-151302001695", res.task!._id);
    expect(pending).not.toBeNull();
  });

  it("memetakan penolakan ACS menjadi error yang jelas", async () => {
    mock.behavior.set("00259E-HG8245H5-48575443236BCD9E", "reject");
    await expect(acs.createTask("00259E-HG8245H5-48575443236BCD9E", { name: "reboot" }))
      .rejects.toMatchObject({ code: "acs_task_rejected" });
  });

  it("membaca fault perangkat", async () => {
    const faults = await acs.listFaults("001392-ZoneFlex-151302001695");
    expect(Array.isArray(faults)).toBe(true);
  });

  it("perangkat tidak dikenal menghasilkan 404 terpetakan", async () => {
    await expect(acs.createTask("000000-XX-1", { name: "reboot" }))
      .rejects.toMatchObject({ code: "not_found" });
  });
});

describe("RouterOS adapter (node-routeros-v2 + server tiruan)", () => {
  const cfg = (overrides: Partial<MikrotikSettings> = {}): MikrotikSettings => ({
    enabled: true,
    host: "127.0.0.1",
    port: ros.port,
    tls: false,
    user: "telemetry",
    password: "secret",
    pppoePrefix: "pppoe-",
    readPppoe: true,
    readInterfaces: true,
    source: "db",
    ...overrides,
  });

  it("probe mengembalikan identity, versi, dan latensi", async () => {
    const r = await probe(cfg(), 5000);
    expect(r.ok).toBe(true);
    expect(r.identity).toBe("METRO-CORE");
    expect(r.version).toBe("7.16.2");
    expect(r.board).toBe("CCR2004-1G-12S+2XS");
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("samplePppoe menggabungkan sesi dengan counter interface", async () => {
    ros.sessions.push({ name: "RizalKC3", address: "10.20.0.5", uptime: "1h2m", "caller-id": "AA:BB" });
    ros.interfaces.push({ name: pppoeInterfaceName("pppoe-", "RizalKC3"), "rx-byte": "1250000", "tx-byte": "250000", running: "true" });
    const sample = await samplePppoe(cfg(), 5000);
    const s = sample.sessions.find((x) => x.username === "RizalKC3");
    expect(s).toBeTruthy();
    // Mock: rx-byte 1.25 MB (upload from customer), tx-byte 250 kB (download to customer)
    expect(s!.upBytes).toBe(1250000);
    expect(s!.downBytes).toBe(250000);
    expect(s!.interfaceName).toBe("<pppoe-RizalKC3>");
    expect(s!.running).toBe(true);
  });

  it("hanya mengirim perintah read-only", async () => {
    ros.commands.length = 0;
    await samplePppoe(cfg(), 5000);
    expect(ros.commands.length).toBeGreaterThan(0);
    expect(ros.commands.every((c) => isReadOnlyCommand(c))).toBe(true);
    expect(isReadOnlyCommand("/ip/firewall/filter/add")).toBe(false);
    expect(isReadOnlyCommand("/system/reboot")).toBe(false);
  });

  it("password salah dilaporkan sebagai auth_failed, bukan error jaringan", async () => {
    const r = await probe(cfg({ password: "salah" }), 4000);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("auth_failed");
    expect(r.error).toMatch(/login ditolak/i);
  });

  it("port tertutup dilaporkan sebagai econnrefused", async () => {
    const r = await probe(cfg({ port: 1 }), 2500);
    expect(r.ok).toBe(false);
    expect(["econnrefused", "timeout"]).toContain(r.code);
  });

  it("konfigurasi kosong ditolak sebelum menyentuh jaringan", async () => {
    const r = await probe(cfg({ enabled: false }));
    expect(r.ok).toBe(false);
    expect(r.code).toBe("not_configured");
  });
});
