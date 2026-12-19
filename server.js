import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";

const lifetime = 48 * 60 * 60;
const template = readFileSync(new URL("index.html", import.meta.url), "utf8");
const script = readFileSync(new URL("auth.js", import.meta.url));
const [start, diary, end] = template.split(/<!-- \/?diary -->/);
if (!diary || !end) throw new Error("Missing diary template boundaries");
const locked = start + end;
const unlocked = start + diary + end;
const digest = (value) => createHash("sha256").update(value).digest();
const diaryScript = diary.match(/<script>([\s\S]*?)<\/script>/)[1].replaceAll("\r\n", "\n");
const scriptHash = digest(diaryScript).toString("base64");

async function readPassword(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) return null;
    chunks.push(chunk);
  }
  try {
    const { password } = JSON.parse(Buffer.concat(chunks).toString());
    return typeof password === "string" ? password : null;
  } catch {
    return null;
  }
}

export function createApp({ password, database = ":memory:", now = Date.now }) {
  if (!password?.trim()) throw new Error("Set BACKTRACK_PASSWORD before starting Backtrack.");
  const expected = digest(password);
  // Bind each opaque token to the configured password without storing either in SQLite.
  const sessionId = (token) => createHmac("sha256", expected).update(token).digest("hex");
  const db = new DatabaseSync(database);
  db.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
  const lookup = db.prepare("SELECT expires FROM sessions WHERE id = ? AND expires > ?");
  const insert = db.prepare("INSERT INTO sessions VALUES (?, ?)");
  const revoke = db.prepare("DELETE FROM sessions WHERE id = ?");
  const cleanup = db.prepare("DELETE FROM sessions WHERE expires <= ?");
  cleanup.run(now());
  const failures = new Map();

  async function handle(req, res) {
    const path = req.url.split("?")[0];
    const send = (code, body = "", type = "text/plain") => {
      res.writeHead(code, { "Content-Type": type + "; charset=utf-8" });
      res.end(body);
    };
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; " +
      `script-src 'self' 'sha256-${scriptHash}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);

    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host);
    const name = local ? "backtrack" : "__Host-backtrack";
    const cookie = (value, age) => res.setHeader("Set-Cookie",
      `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${local ? "" : "; Secure"}`);
    const token = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(name + "="))?.slice(name.length + 1);
    const id = token && sessionId(token);

    if (req.method === "GET" || req.method === "HEAD") {
      if (path === "/auth.js") return send(200, script, "text/javascript");
      if (path !== "/" && path !== "/index.html") return send(404);
      const time = now();
      const session = id && lookup.get(id, time);
      res.setHeader("X-Session-Ms", session ? session.expires - time : 0);
      return send(200, session ? unlocked : locked, "text/html");
    }

    if (req.method !== "POST" || !["/login", "/logout"].includes(path)) return send(404);
    // Require a same-origin script. Cross-origin forms cannot set this header.
    if (req.headers["x-backtrack"] !== "1") return send(403);
    if (path === "/logout") {
      if (id) revoke.run(id);
      cookie("", 0);
      return send(204);
    }

    const candidate = await readPassword(req);
    if (candidate === null) return send(400);
    const time = now();
    const ip = req.socket.remoteAddress;
    for (const [address, limit] of failures) {
      if (limit.until <= time) failures.delete(address);
    }
    const limit = failures.get(ip) ?? { count: 0, until: time + 60_000 };
    if (limit.count >= 10) {
      res.setHeader("Retry-After", Math.ceil((limit.until - time) / 1000));
      return send(429);
    }
    if (!timingSafeEqual(expected, digest(candidate))) {
      limit.count++;
      failures.set(ip, limit);
      return send(401);
    }

    failures.delete(ip);
    cleanup.run(time);
    if (id) revoke.run(id);
    const value = randomBytes(32).toString("hex");
    insert.run(sessionId(value), time + lifetime * 1000);
    cookie(value, lifetime);
    send(204);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      res.writeHead(500);
      res.end();
    });
  });
  server.on("close", () => db.close());
  return server;
}

if (import.meta.main) {
  const app = createApp({
    password: process.env.BACKTRACK_PASSWORD,
    database: process.env.SESSION_DB || "sessions.sqlite",
  });
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  app.listen(port, host, () => console.log(`Backtrack listening on ${host}:${app.address().port}`));
}
