// Talks to the app's WebView over the Chrome DevTools protocol (port 9222,
// forwarded by smoke.sh) and reports what it finds as workflow notices.
import { execFileSync } from "node:child_process";

const PORT = 9222, WAIT_MS = 300000, APP = "io.github.stacks112.sorigul";
const adb = (...args) => { try { return execFileSync("adb", args, { encoding: "utf8", timeout: 30000 }); } catch (e) { return ""; } };
const focus = () => (adb("shell", "dumpsys", "window").match(/mCurrentFocus=.*/) || [""])[0];
// A slow emulator sometimes puts up the system's "isn't responding" box for one of its own apps (the launcher).
// It takes the focus, so key presses never reach the app. Press its Wait button; if the box is about this app, that is a failure.
let waited = 0, stuck = false;
const clearNotResponding = async () => {
  for (let i = 0; i < 5; i++) {
    const f = focus();
    if (!/Application Not Responding/.test(f)) return;
    if (f.includes(APP)) { stuck = true; return; }
    adb("shell", "uiautomator", "dump", "/sdcard/smoke-ui.xml");
    const m = adb("shell", "cat", "/sdcard/smoke-ui.xml").match(/text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (m) adb("shell", "input", "tap", String((+m[1] + +m[3]) >> 1), String((+m[2] + +m[4]) >> 1));
    else adb("shell", "input", "keyevent", "4");
    waited++;
    await sleep(1500);
  }
};
const pressBack = async () => { await clearNotResponding(); adb("shell", "input", "keyevent", "4"); await sleep(1500); await clearNotResponding(); };
const note = (kind, text) => console.log(`::${kind} title=smoke::${String(text).replace(/[\r\n]+/g, " ").slice(0, 900)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 30; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((p) => p.type === "page" && p.webSocketDebuggerUrl);
      if (page) return page;
    } catch (e) { /* not up yet */ }
    await sleep(2000);
  }
  throw new Error("no page in the WebView");
}

const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("socket refused")); });
let seq = 0;
const waiting = new Map(), problems = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    problems.push("uncaught: " + ((d.exception && d.exception.description) || d.text || "").slice(0, 200));
  } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    const show = (a) => a.value !== undefined ? String(a.value)
      : a.preview && a.preview.properties ? a.preview.properties.map((p) => `${p.name}=${p.value}`).join(",") : (a.description || "");
    problems.push("console: " + m.params.args.map(show).join(" ").slice(0, 200));
  }
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const run = async (expression, timeout = 20000) => {
  const r = await Promise.race([
    send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    sleep(timeout).then(() => ({ timedOut: true })),
  ]);
  if (r.timedOut) return { error: "timed out" };
  if (r.result && r.result.exceptionDetails) return { error: (r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text };
  return { value: r.result && r.result.result ? r.result.result.value : undefined };
};

await send("Runtime.enable");
const facts = await run(`JSON.stringify({
  origin: location.origin, title: document.title,
  chrome: (navigator.userAgent.match(/Chrome\\/(\\d+)/) || [])[1] || "",
  buttons: document.querySelectorAll("button").length,
  text: document.body.innerText.length,
  gpu: !!navigator.gpu, mic: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
  worker: typeof Worker === "function", idb: typeof indexedDB === "object",
  isolated: !!self.crossOriginIsolated, cores: navigator.hardwareConcurrency || 0,
  width: innerWidth, height: innerHeight
})`);
note("notice", "page " + (facts.value || facts.error));

// The in-page backend answers /api/state once it has started.
const began = Date.now();
let state = { error: "not asked" };
while (Date.now() - began < WAIT_MS) {
  state = await run(`fetch("/api/state").then(r => r.json()).then(j => JSON.stringify({ keys: Object.keys(j).length, version: j.version || "" }))`, 60000);
  if (state.value) break;
  await sleep(5000);
}
const secs = Math.round((Date.now() - began) / 1000);
let failed = false;
if (state.value) note("notice", `backend ready after ${secs}s ${state.value}`);
else { failed = true; note("error", `backend did not answer in ${secs}s: ${state.error}`); }

if (!failed) {
  const recs = await run(`fetch("/api/records").then(r => r.json()).then(j => JSON.stringify({ records: (j.records || j).length }))`, 60000);
  note("notice", "records " + (recs.value || recs.error));
  if (!recs.value) failed = true;
}
const shown = await run(`JSON.stringify({ buttons: document.querySelectorAll("button").length, text: document.body.innerText.length, dialogs: document.querySelectorAll(".modal:not(.hidden)").length })`);
note("notice", "after " + (shown.value || shown.error));

// What the app adds on top of the web page (native.js): saving files, the back button, the screen staying on.
const passed = [];
const check = (name, ok, detail) => {
  if (ok) { passed.push(detail ? `${name} (${detail})` : name); return; }
  failed = true; note("error", `${name} FAILED ${detail || ""}`);
};
if (!failed) {
  const shell = await run(`JSON.stringify({ native: !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()), hook: !!window.sorigulNative })`);
  check("shell", /"native":true,"hook":true/.test(shell.value || ""), /"native":true,"hook":true/.test(shell.value || "") ? "" : shell.value || shell.error);

  await clearNotResponding();
  // Saving: the page clicks a link with a download attribute; the app writes the file and opens the share sheet.
  await run(`(function () { var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["smoke test"], { type: "text/plain" })); a.download = "smoke-test.txt"; document.body.appendChild(a); a.click(); a.remove(); })()`);
  let size = -1;
  for (let i = 0; i < 10 && size < 0; i++) {
    await sleep(1000);
    const st = await run(`Capacitor.nativePromise("Filesystem", "stat", { path: "smoke-test.txt", directory: "CACHE" }).then(s => s.size)`, 10000);
    if (typeof st.value === "number") size = st.value;
  }
  check("save file", size === 10, `size ${size}`);
  await sleep(1500);
  await clearNotResponding();
  const sheet = focus();
  check("share sheet", /chooser|resolver/i.test(sheet), /chooser|resolver/i.test(sheet) ? "" : sheet.replace(/[{}]/g, " ").slice(-70));
  await pressBack();
  check("sheet closed", focus().includes(APP), "");

  const keep = /KEEP_SCREEN_ON/.test(adb("shell", "dumpsys", "window", "windows"));
  check("screen stays on", keep, "");

  // Back button: closes a dialog, leaves a view for home, and on home puts the app in the background.
  await run(`window.sorigul.openSettings()`);
  await sleep(700);
  const opened = await run(`!document.getElementById("dlg-settings").classList.contains("hidden")`);
  await pressBack();
  const closed = await run(`document.getElementById("dlg-settings").classList.contains("hidden")`);
  check("back closes a dialog", opened.value === true && closed.value === true && focus().includes(APP), `${opened.value} ${closed.value}`);
  await run(`window.sorigul.records()`);
  await sleep(500);
  await pressBack();
  const home = await run(`!document.getElementById("view-home").classList.contains("hidden")`);
  check("back goes home", home.value === true && focus().includes(APP), String(home.value));
  await pressBack();
  let where = focus();
  for (let i = 0; i < 8 && where.includes(APP); i++) { await sleep(1000); where = focus(); }   // the task slides away, give it time
  const alive = adb("shell", "pidof", APP).trim();
  if (where.includes(APP)) {   // say why: ask for the same thing directly and look again
    const direct = await run(`Capacitor.nativePromise("App", "minimizeApp", {}).then(() => "resolved", e => "rejected " + ((e && e.message) || e))`, 10000);
    const open = await run(`JSON.stringify({ menu: !!document.querySelector(".menu:not(.hidden)"), modal: !!document.querySelector(".modal:not(.hidden)"), home: !document.getElementById("view-home").classList.contains("hidden") })`);
    await sleep(1500);
    const tasks = (adb("shell", "dumpsys", "activity", "activities").match(/\* Task\{[^\n]*/g) || []).map((t) => (t.match(/ A=\S+/) || [t.slice(0, 50)])[0].trim()).slice(0, 6).join(", ");   // is there a home screen to go behind to?
    note("warning", `home back: direct call ${direct.value || direct.error}; page ${open.value || open.error}; focus then ${focus().replace(/[{}]/g, " ").slice(-60)}; tasks ${tasks || "none listed"}`);
  }
  check("back on home hides the app", !where.includes(APP) && alive !== "", `alive ${alive !== ""} focus ${where.replace(/[{}]/g, " ").slice(-60)}`);
}
if (stuck) { failed = true; note("error", "the app itself stopped responding"); }
if (waited) note("notice", `pressed Wait on a system not-responding box ${waited} time(s)`);
if (passed.length) note("notice", "ok: " + passed.join("; "));
// Closing the share sheet above makes the share call end as cancelled; that one is expected.
const real = problems.filter((p) => !/Share canceled/i.test(p));
problems.length = 0; problems.push(...real);
note(problems.length ? "warning" : "notice", `page errors ${problems.length}` + (problems.length ? ": " + problems.slice(0, 4).join(" | ") : ""));
ws.close();
process.exit(failed ? 1 : 0);
