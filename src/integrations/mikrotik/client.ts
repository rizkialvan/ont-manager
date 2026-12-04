import net from "node:net";
import tls from "node:tls";
import { createHash } from "node:crypto";

/**
 * Minimal RouterOS API (protocol v1) client.
 * Supports 6.43+ plaintext login and the legacy challenge-response flow.
 * The adapter is read-only: any command outside the allowlist is refused here.
 */

const READ_ONLY_COMMANDS = new Set([
  "/system/resource/print",
  "/system/identity/print",
  "/interface/print",
  "/ppp/active/print",
  "/ppp/secret/print",
  "/queue/simple/print",
  "/ip/address/print",
]);

export interface RouterOsOptions {
  host: string;
  port: number;
  tls: boolean;
  user: string;
  password: string;
  timeoutMs: number;
}

export type RouterOsRow = Record<string, string>;

export class RouterOsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface RawReply {
  ok: boolean;
  trap: string | null;
  ret: string | null;
  rows: RouterOsRow[];
}

interface Pending {
  resolve: (reply: RawReply) => void;
  reject: (err: Error) => void;
  rows: RouterOsRow[];
  trap: string | null;
  ret: string | null;
  timer: NodeJS.Timeout;
}

export class RouterOsClient {
  private socket: net.Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private queue: Pending[] = [];
  private connecting: Promise<void> | null = null;
  private dead = false;

  constructor(private readonly opts: RouterOsOptions) {}

  async connect(): Promise<void> {
    if (this.socket && !this.dead) return;
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(new RouterOsError("connect_failed", err.message));
      };
      const socket = this.opts.tls
        ? tls.connect({ host: this.opts.host, port: this.opts.port, servername: this.opts.host })
        : net.connect({ host: this.opts.host, port: this.opts.port });

      socket.setTimeout(this.opts.timeoutMs);
      socket.once("error", fail);
      socket.once("timeout", () => {
        socket.destroy();
        fail(new Error("timeout koneksi ke RouterOS"));
      });
      socket.once(this.opts.tls ? "secureConnect" : "connect", () => {
        if (settled) return;
        socket.setTimeout(0);
        socket.off("error", fail);
        settled = true;
        this.socket = socket;
        this.dead = false;
        socket.on("data", (chunk: Buffer) => this.onData(chunk));
        socket.on("error", (err) => this.destroyWith(new RouterOsError("socket_error", err.message)));
        socket.on("close", () => {
          this.dead = true;
          this.destroyWith(new RouterOsError("socket_closed", "Koneksi RouterOS tertutup"));
        });
        this.login()
          .then(() => resolve())
          .catch((err: Error) => {
            this.close();
            reject(err instanceof RouterOsError ? err : new RouterOsError("login_failed", err.message));
          });
      });
    }).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async login(): Promise<void> {
    let direct: RawReply;
    try {
      direct = await this.raw(["/login", `=name=${this.opts.user}`, `=password=${this.opts.password}`]);
    } catch (err) {
      const message = err instanceof RouterOsError ? err.message : (err as Error).message;
      throw new RouterOsError("login_failed", `Autentikasi RouterOS gagal: ${message}`);
    }
    // RouterOS >= 6.43 answers a plain login with !done and no challenge.
    if (direct.ok && !direct.trap && !direct.ret) return;
    if (direct.ret) {
      // Legacy challenge-response (RouterOS < 6.43 and some 6.x builds).
      const response = md5Challenge(this.opts.password, direct.ret);
      const legacy = await this.raw(["/login", `=name=${this.opts.user}`, `=response=${response}`]);
      if (legacy.ok && !legacy.trap) return;
      throw new RouterOsError("login_failed", legacy.trap ?? "Autentikasi RouterOS gagal");
    }
    throw new RouterOsError("login_failed", direct.trap ?? "Autentikasi RouterOS gagal");
  }

  async execute(command: string, words: string[] = []): Promise<RouterOsRow[]> {
    if (!READ_ONLY_COMMANDS.has(command)) {
      throw new RouterOsError("command_not_allowed", `Perintah ${command} tidak termasuk allowlist read-only`);
    }
    await this.connect();
    const reply = await this.raw([command, ...words]);
    if (reply.trap) throw new RouterOsError("routeros_trap", reply.trap);
    return reply.rows;
  }

  private raw(sentence: string[]): Promise<RawReply> {
    if (!this.socket || this.dead) {
      return Promise.reject(new RouterOsError("not_connected", "Koneksi RouterOS belum terbuka"));
    }
    const socket = this.socket;
    return new Promise<RawReply>((resolve, reject) => {
      const pending: Pending = {
        rows: [],
        trap: null,
        ret: null,
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this.queue.indexOf(pending);
          if (idx >= 0) this.queue.splice(idx, 1);
          this.close();
          reject(new RouterOsError("timeout", "RouterOS tidak merespons dalam batas waktu"));
        }, this.opts.timeoutMs),
      };
      this.queue.push(pending);
      socket.write(encodeSentence(sentence));
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const parsed = decodeSentence(this.buffer);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.consumed);
      if (parsed.words.length === 0) continue;
      this.dispatch(parsed.words);
    }
  }

  private dispatch(words: string[]): void {
    const pending = this.queue[0];
    if (!pending) return;
    const type = words[0];
    if (type === "!re") {
      const row: RouterOsRow = {};
      for (const w of words.slice(1)) {
        if (!w.startsWith("=")) continue;
        const eq = w.indexOf("=", 1);
        if (eq === -1) continue;
        row[w.slice(1, eq)] = w.slice(eq + 1);
      }
      pending.rows.push(row);
      return;
    }
    if (type === "!trap" || type === "!fatal") {
      const message = words.slice(1).find((w) => w.startsWith("=message="));
      pending.trap = message ? message.slice("=message=".length) : words.slice(1).join(" ");
      return;
    }
    if (type === "!done") {
      this.queue.shift();
      clearTimeout(pending.timer);
      const retWord = words.slice(1).find((w) => w.startsWith("=ret="));
      pending.ret = retWord ? retWord.slice("=ret=".length) : null;
      if (pending.trap) {
        pending.reject(new RouterOsError("routeros_trap", pending.trap));
      } else {
        pending.resolve({ ok: true, trap: null, ret: pending.ret, rows: pending.rows });
      }
    }
  }

  private destroyWith(err: Error): void {
    for (const p of this.queue.splice(0)) {
      clearTimeout(p.timer);
      p.reject(err);
    }
  }

  close(): void {
    this.dead = true;
    this.socket?.destroy();
    this.socket = null;
  }
}

export function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const w of words) {
    const b = Buffer.from(w, "utf8");
    parts.push(Buffer.from(`${b.length}=`, "ascii"), b);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

export function decodeSentence(buffer: Buffer): { words: string[]; consumed: number } | null {
  const words: string[] = [];
  let offset = 0;
  for (;;) {
    if (offset >= buffer.length) return null;
    // Sentence terminator: a zero-length word. Accept both encodings seen in the wild:
    // a raw NUL byte and the literal "0=".
    if (buffer[offset] === 0x00) return { words, consumed: offset + 1 };
    const eq = buffer.indexOf(0x3d, offset); // "="
    if (eq === -1) return null;
    const lenStr = buffer.subarray(offset, eq).toString("ascii");
    if (!/^\d+$/.test(lenStr)) {
      throw new RouterOsError("protocol_error", `Panjang kata tidak valid: ${lenStr.slice(0, 20)}`);
    }
    const len = Number(lenStr);
    if (len === 0) return { words, consumed: eq + 1 };
    const start = eq + 1;
    const end = start + len;
    if (buffer.length < end) return null;
    words.push(buffer.subarray(start, end).toString("utf8"));
    offset = end;
  }
}

export function md5Challenge(password: string, challengeHex: string): string {
  const challenge = Buffer.from(challengeHex, "hex");
  const hash = createHash("md5")
    .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, "utf8"), challenge]))
    .digest("hex");
  return `00${hash}`;
}
