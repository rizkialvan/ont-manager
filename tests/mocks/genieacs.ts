import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Minimal GenieACS 1.2 NBI emulator for integration tests.
 * Behaviour is controlled per device via `behavior`.
 */
export type TaskBehavior = "apply" | "apply-slow" | "fault" | "ignore" | "reject";

export interface MockDevice {
  [key: string]: unknown;
  _id: string;
}

interface PendingTask {
  _id: string;
  device: string;
  name: string;
  parameterValues?: Array<[string, string, string]>;
  createdAt: number;
}

export interface MockAcs {
  url: string;
  close: () => Promise<void>;
  devices: Map<string, MockDevice>;
  faults: Array<{ _id: string; device: string; code: string; message: string; timestamp: string }>;
  requests: Array<{ method: string; path: string }>;
  behavior: Map<string, TaskBehavior>;
  setParam: (deviceId: string, path: string, value: string) => void;
  lastTaskPayload: Array<[string, string, string]> | null;
}

function setDeep(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (typeof cur[key] !== "object" || cur[key] === null) cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1]!;
  const existing = cur[last];
  if (typeof existing === "object" && existing !== null) {
    (existing as Record<string, unknown>)["_value"] = value;
  } else {
    cur[last] = { _value: value, _writable: true, _object: false };
  }
}

export async function startMockAcs(devices: MockDevice[]): Promise<MockAcs> {
  const map = new Map(devices.map((d) => [d._id, structuredClone(d)]));
  const tasks: PendingTask[] = [];
  const faults: MockAcs["faults"] = [];
  const requests: MockAcs["requests"] = [];
  const behavior = new Map<string, TaskBehavior>();
  const state = { lastTaskPayload: null as Array<[string, string, string]> | null };
  let taskSeq = 0;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    requests.push({ method: req.method ?? "GET", path: url.pathname });
    const json = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && url.pathname === "/devices/") {
      const query = url.searchParams.get("query");
      let list = [...map.values()];
      if (query) {
        const parsed = JSON.parse(query) as Record<string, unknown>;
        list = list.filter((d) => Object.entries(parsed).every(([k, v]) => (d as Record<string, unknown>)[k] === v));
      }
      return json(200, list, { "genieacs-version": "1.2.13+test" });
    }

    const taskMatch = url.pathname.match(/^\/devices\/(.+)\/tasks$/);
    if (req.method === "POST" && taskMatch) {
      const deviceId = decodeURIComponent(taskMatch[1]!);
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}") as {
          name: string;
          parameterValues?: Array<[string, string, string]>;
        };
        const device = map.get(deviceId);
        if (!device) return json(404, { error: "device not found" });
        const mode = behavior.get(deviceId) ?? "apply";
        if (mode === "reject") return json(500, { error: { message: "CWMP fault: Invalid parameter value" } });

        const id = `task-${++taskSeq}`;
        const task: PendingTask = {
          _id: id, device: deviceId, name: payload.name,
          parameterValues: payload.parameterValues, createdAt: Date.now(),
        };
        if (payload.parameterValues) state.lastTaskPayload = payload.parameterValues;

        if (payload.name === "setParameterValues" && (mode === "apply" || mode === "apply-slow")) {
          for (const [path, value] of payload.parameterValues ?? []) setDeep(device, path, value);
          if (mode === "apply-slow") {
            // Apply but keep the task pending until the test polls it away.
            tasks.push(task);
            return json(202, task);
          }
          return json(200, task);
        }
        if (mode === "fault") {
          faults.push({
            _id: `${deviceId}:default`, device: deviceId, code: "9005",
            message: "Invalid parameter value", timestamp: new Date().toISOString(),
          });
          return json(200, task);
        }
        if (mode === "ignore") {
          tasks.push(task);
          return json(202, task);
        }
        // reboot / refresh: task completes immediately, no state change assumed
        return json(200, task);
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/tasks/") {
      const query = url.searchParams.get("query");
      let list = [...tasks];
      if (query) {
        const parsed = JSON.parse(query) as Record<string, unknown>;
        list = list.filter((t) => Object.entries(parsed).every(([k, v]) => (t as unknown as Record<string, unknown>)[k] === v));
      }
      return json(200, list);
    }

    if (req.method === "GET" && url.pathname === "/faults/") {
      const query = url.searchParams.get("query");
      let list = [...faults];
      if (query) {
        const parsed = JSON.parse(query) as Record<string, unknown>;
        list = list.filter((f) => Object.entries(parsed).every(([k, v]) => (f as unknown as Record<string, unknown>)[k] === v));
      }
      return json(200, list);
    }

    return json(404, { error: "not found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}`,
    devices: map,
    faults,
    requests,
    behavior,
    setParam: (deviceId, path, value) => {
      const d = map.get(deviceId);
      if (d) setDeep(d as Record<string, unknown>, path, value);
    },
    get lastTaskPayload() { return state.lastTaskPayload; },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  } as MockAcs;
}
