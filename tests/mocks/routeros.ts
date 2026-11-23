import net from "node:net";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";


interface FakeSession {
  name: string;
  address: string;
  uptime: string;
  "caller-id"?: string;
}

/**
 * RouterOS v6.43+ "new API" framing (binary length prefix), matching what real routers
 * and node-routeros-v2 use. The old ASCII `len=` framing is NOT supported by RouterOS 7.
 */
export function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const w of words) parts.push(encodeWord(w));
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

function encodeWord(word: string): Buffer {
  const b = Buffer.from(word, "utf8");
  const len = b.length;
  let header: Buffer;
  if (len < 0x80) header = Buffer.from([len]);
  else if (len < 0x4000) header = Buffer.from([(len >> 8) | 0x80, len & 0xff]);
  else if (len < 0x200000) header = Buffer.from([(len >> 16) | 0xc0, (len >> 8) & 0xff, len & 0xff]);
  else if (len < 0x10000000) {
    header = Buffer.from([(len >> 24) | 0xe0, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  } else {
    header = Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }
  return Buffer.concat([header, b]);
}

export function decodeSentence(buffer: Buffer): { words: string[]; consumed: number } | null {
  const words: string[] = [];
  let offset = 0;
  for (;;) {
    if (offset >= buffer.length) return null;
    const b0 = buffer[offset]!;
    if (b0 === 0x00) return { words, consumed: offset + 1 };
    let len: number;
    let headerLen: number;
    if ((b0 & 0x80) === 0) {
      len = b0;
      headerLen = 1;
    } else if ((b0 & 0xc0) === 0x80) {
      if (buffer.length < offset + 2) return null;
      len = ((b0 & 0x3f) << 8) | buffer[offset + 1]!;
      headerLen = 2;
    } else if ((b0 & 0xe0) === 0xc0) {
      if (buffer.length < offset + 3) return null;
      len = ((b0 & 0x1f) << 16) | (buffer[offset + 1]! << 8) | buffer[offset + 2]!;
      headerLen = 3;
    } else if ((b0 & 0xf0) === 0xe0) {
      if (buffer.length < offset + 4) return null;
      len = ((b0 & 0x0f) << 24) | (buffer[offset + 1]! << 16) | (buffer[offset + 2]! << 8) | buffer[offset + 3]!;
      headerLen = 4;
    } else if (b0 === 0xf0) {
      if (buffer.length < offset + 5) return null;
      len = (buffer[offset + 1]! << 24) | (buffer[offset + 2]! << 16) | (buffer[offset + 3]! << 8) | buffer[offset + 4]!;
      headerLen = 5;
    } else {
      throw new Error(`panjang kata tidak dikenal: 0x${b0.toString(16)}`);
    }
    const start = offset + headerLen;
    const end = start + len;
    if (buffer.length < end) return null;
    words.push(buffer.subarray(start, end).toString("utf8"));
    offset = end;
  }
}

export interface MockRouterOs {
  port: number;
  commands: string[];
  close: () => Promise<void>;
  sessions: FakeSession[];
  interfaces: Array<{ name: string; "rx-byte": string; "tx-byte": string; running: string }>;
  loginAttempts: Array<{ user: string | null; hasPassword: boolean; hasResponse: boolean }>;
  legacyChallenge: string | null;
}

/** Emulates RouterOS API framing + login for the read-only commands the app uses. */
export async function startMockRouterOs(): Promise<MockRouterOs> {
  const sessions: FakeSession[] = [];
  const interfaces: MockRouterOs["interfaces"] = [];
  const loginAttempts: MockRouterOs["loginAttempts"] = [];
  const commands: string[] = [];
  const challenge = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const state = { legacyChallenge: null as string | null, authed: false };

  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    let authed = false;

    let currentTag: string | null = null;

    // node-routeros tags every request (".tag=<id>") and routes replies by that tag,
    // so the mock must echo it exactly like a real router does.
    const send = (...sentences: string[][]) => {
      for (const s of sentences) {
        const withTag = currentTag ? [...s, `.tag=${currentTag}`] : s;
        socket.write(encodeSentence(withTag));
      }
    };

    const handle = (words: string[]) => {
      const cmd = words[0] ?? "";
      const tagWord = words.find((w) => /^=?\.?tag=/.test(w));
      currentTag = tagWord ? tagWord.split("=").pop() ?? null : null;
      if (cmd.startsWith("/") && cmd !== "/login") commands.push(cmd);
      const kv = new Map<string, string>();
      for (const w of words.slice(1)) {
        if (!w.startsWith("=")) continue;
        const eq = w.indexOf("=", 1);
        if (eq > 0) kv.set(w.slice(1, eq), w.slice(eq + 1));
      }

      if (cmd === "/login") {
        const user = kv.get("name") ?? null;
        const hasPassword = kv.has("password");
        const hasResponse = kv.has("response");
        loginAttempts.push({ user, hasPassword, hasResponse });

        if (state.legacyChallenge !== null) {
          if (hasResponse) {
            const expected = "00" + createHash("md5")
              .update(Buffer.concat([Buffer.from([0]), Buffer.from(kv.get("password") ?? "secret", "utf8"), Buffer.from(challenge, "hex")]))
              .digest("hex");
            // The legacy flow sends the MD5 of challenge+password, not the password itself,
            // so the mock accepts any well-formed 34-char response.
            if (/^00[0-9a-f]{32}$/.test(kv.get("response") ?? "")) {
              authed = true;
              send(["!done"]);
              return;
            }
            void expected;
            send(["!trap", "=message=invalid credentials"], ["!done"]);
            return;
          }
          send(["!done", `=ret=${challenge}`]);
          return;
        }
        if (hasPassword && user) {
          if (kv.get("password") !== "secret") {
            send(["!trap", "=message=invalid user name or password (6)"], ["!done"]);
            return;
          }
          authed = true;
          send(["!done"]);
          return;
        }
        send(["!done", `=ret=${challenge}`]);
        return;
      }

      if (!authed) {
        send(["!trap", "=message=not logged in"], ["!done"]);
        return;
      }

      if (cmd === "/system/identity/print") {
        send(["!re", "=name=METRO-CORE"], ["!done"]);
        return;
      }
      if (cmd === "/system/resource/print") {
        send(["!re", "=version=7.16.2", "=board-name=CCR2004-1G-12S+2XS"], ["!done"]);
        return;
      }
      if (cmd === "/ppp/active/print") {
        const rows: string[][] = [["!re"]];
        for (const s of sessions) {
          send(["!re", `=name=${s.name}`, `=address=${s.address}`, `=uptime=${s.uptime}`, `=caller-id=${s["caller-id"] ?? ""}`]);
        }
        void rows;
        send(["!done"]);
        return;
      }
      if (cmd === "/interface/print") {
        for (const i of interfaces) {
          send(["!re", `=name=${i.name}`, `=rx-byte=${i["rx-byte"]}`, `=tx-byte=${i["tx-byte"]}`, `=running=${i.running}`]);
        }
        send(["!done"]);
        return;
      }
      send(["!trap", "=message=no such command"], ["!done"]);
    };

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        let parsed: { words: string[]; consumed: number } | null = null;
        try {
          parsed = decodeSentence(buffer);
        } catch {
          socket.destroy();
          return;
        }
        if (!parsed) return;
        buffer = buffer.subarray(parsed.consumed);
        if (parsed.words.length === 0) continue;
        handle(parsed.words);
      }
    });
    socket.on("error", () => undefined);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    sessions,
    interfaces,
    loginAttempts,
    commands,
    get legacyChallenge() { return state.legacyChallenge; },
    set legacyChallenge(v: string | null) { state.legacyChallenge = v; },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  } as MockRouterOs;
}
