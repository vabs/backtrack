import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "./server.js";

const password = "test-only 🍃 & =";
const duration = 48 * 60 * 60 * 1000;

async function start(t, options = {}) {
  const server = createApp({ password, ...options });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stop = async () => {
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
  };
  t.after(stop);
  const base = "http://127.0.0.1:" + server.address().port;
  const get = (path, cookie = "", method = "GET") => fetch(base + path, { headers: { cookie }, method });
  const post = (path, value, cookie = "") => fetch(base + path, {
    method: "POST",
    headers: { "X-Backtrack": "1", "Content-Type": "application/json", cookie },
    body: JSON.stringify({ password: value }),
  });
  async function login() {
    const result = await post("/login", password);
    assert.equal(result.status, 204);
    const header = result.headers.get("set-cookie");
    assert.match(header, /HttpOnly; SameSite=Strict; Max-Age=172800/);
    assert.ok(!header.includes(password));
    return header.split(";")[0];
  }
  return { get, post, login, stop, base };
}

test("missing or blank password prevents startup", () => {
  for (const value of [undefined, "", " "]) {
    assert.throws(() => createApp({ password: value }), /BACKTRACK_PASSWORD/);
  }
});

test("public requests get the login form only, never private markup, data or code", async (t) => {
  const { get, post, base } = await start(t);
  for (const path of ["/", "/index.html?test=1"]) {
    const response = await get(path);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const html = await response.text();
    assert.match(html, /type="password"/);
    assert.doesNotMatch(html, /Daily check-in|backtrack:v1|readStorage|entry-form/);
    assert.ok(!html.includes(password));
  }
  for (const path of ["/.env", "/server.js", "/sessions.sqlite", "/diary.html"]) {
    assert.equal((await get(path)).status, 404);
  }
  assert.equal((await fetch(base + "/login", { method: "POST" })).status, 403);
  const result = await post("/login", "wrong");
  assert.equal(result.status, 401);
  assert.equal(result.headers.get("set-cookie"), null);
});

test("session expires exactly 48 hours after login, even after a recent visit", async (t) => {
  let time = Date.now();
  const { get, login } = await start(t, { now: () => time });
  const cookie = await login();
  assert.equal((await get("/", cookie, "HEAD")).headers.get("x-session-ms"), String(duration));
  assert.doesNotMatch(await (await get("/", cookie + "a")).text(), /Daily check-in/);
  time += duration - 1;
  const response = await get("/index.html", cookie);
  assert.equal(response.headers.get("x-session-ms"), "1");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.match(await response.text(), /Daily check-in/);
  time++;
  assert.doesNotMatch(await (await get("/", cookie)).text(), /Daily check-in/);
  assert.match(await (await get("/", await login())).text(), /Daily check-in/);
});

test("public domains receive a secure, host-only cookie behind the HTTPS proxy", async (t) => {
  const { base } = await start(t);
  const req = request(base + "/login", {
    method: "POST",
    headers: { Host: "diary.example.org", "X-Backtrack": "1", "Content-Type": "application/json" },
  });
  req.end(JSON.stringify({ password }));
  const [response] = await once(req, "response");
  response.resume();
  const [cookie] = response.headers["set-cookie"];
  assert.match(cookie, /^__Host-backtrack=[a-f0-9]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=172800; Secure$/);
});

test("locking revokes only the current browser session", async (t) => {
  const { get, login, post } = await start(t);
  const first = await login();
  const second = await login();
  const response = await post("/logout", undefined, first);
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
  assert.doesNotMatch(await (await get("/", first)).text(), /Daily check-in/);
  assert.match(await (await get("/", second)).text(), /Daily check-in/);
});

test("sessions survive a restart with the same volume and password", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "backtrack-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const database = join(dir, "sessions.sqlite");
  const first = await start(t, { database });
  const cookie = await first.login();
  await first.stop();
  const next = await start(t, { database });
  assert.match(await (await next.get("/", cookie)).text(), /Daily check-in/);
  await next.stop();
  const rotated = await start(t, { database, password: "new password" });
  assert.doesNotMatch(await (await rotated.get("/", cookie)).text(), /Daily check-in/);
});

test("repeated failures are throttled for a minute", async (t) => {
  let time = Date.now();
  const { post, login } = await start(t, { now: () => time });
  for (let i = 0; i < 10; i++) assert.equal((await post("/login", "no")).status, 401);
  assert.equal((await post("/login", password)).status, 429);
  time += 60_000;
  await login();
});
