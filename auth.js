"use strict";

(() => {
  const form = document.getElementById("login");
  const error = document.getElementById("login-error");
  const input = document.getElementById("password");
  const logout = document.getElementById("logout");
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("backtrack:auth") : null;
  let timer;
  let deadline = 0;
  let revision = 0;

  function lock(message = "") {
    revision++;
    deadline = 0;
    clearTimeout(timer);
    document.getElementById("preferences")?.close();
    document.body.classList.add("locked");
    error.textContent = message;
  }

  // The server supplies the remaining time, so reloads and tab switches never renew it.
  async function checkSession() {
    // A sleeping device may have suspended the timer past the deadline.
    if (deadline && Date.now() >= deadline) lock("Your 48-hour session has ended.");
    const current = ++revision;
    const start = Date.now();
    try {
      const response = await fetch("/", { method: "HEAD", cache: "no-store" });
      if (current !== revision) return;
      const expires = start + Number(response.headers.get("X-Session-Ms"));
      const remaining = expires - Date.now();
      if (!response.ok || !(remaining > 0)) {
        lock(logout
          ? "Enter your password again to unlock your diary."
          : "Enable cookies and use HTTPS to sign in.");
        return;
      }
      if (!logout) {
        // Only an authenticated request receives the diary HTML and code.
        location.replace("/");
        return;
      }
      clearTimeout(timer);
      deadline = expires;
      timer = setTimeout(() => lock("Your 48-hour session has ended."), remaining);
      document.body.classList.remove("locked");
    } catch {
      if (current === revision) lock("Couldn’t verify your session. Check your connection.");
    }
  }

  function post(path, data) {
    return fetch(path, {
      method: "POST",
      headers: { "X-Backtrack": "1", "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    error.textContent = "";
    try {
      const request = post("/login", { password: input.value });
      input.value = "";
      const response = await request;
      if (response.ok) await checkSession();
      else if (response.status === 401) error.textContent = "Incorrect password. Try again.";
      else if (response.status === 429) error.textContent = "Too many attempts. Try again in a minute.";
      else error.textContent = "Couldn’t sign in. Please try again.";
    } catch {
      error.textContent = "Couldn’t reach Backtrack. Check your connection.";
    } finally {
      button.disabled = false;
      if (error.textContent) input.focus();
    }
  });

  if (!logout) return;
  logout.addEventListener("click", async () => {
    logout.disabled = true;
    try {
      const response = await post("/logout");
      if (!response.ok) throw new Error();
      channel?.postMessage("lock");
      lock();
      input.focus();
    } catch {
      alert("Couldn’t end the session. Check your connection and try again.");
    } finally {
      logout.disabled = false;
    }
  });
  channel?.addEventListener("message", () => lock());
  window.addEventListener("pagehide", () => lock());
  window.addEventListener("pageshow", checkSession);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkSession();
  });
})();
