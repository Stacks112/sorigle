// Talks to the app's WebView over the Chrome DevTools protocol (port 9222,
// forwarded by smoke.sh) and reports what it finds as workflow notices.
const PORT = 9222, WAIT_MS = 300000;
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
    problems.push("console: " + m.params.args.map((a) => a.value || a.description || "").join(" ").slice(0, 200));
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
const shown = await run(`JSON.stringify({ buttons: document.querySelectorAll("button").length, text: document.body.innerText.length, dialogs: document.querySelectorAll("dialog[open]").length })`);
note("notice", "after " + (shown.value || shown.error));
note(problems.length ? "warning" : "notice", `page errors ${problems.length}` + (problems.length ? ": " + problems.slice(0, 4).join(" | ") : ""));
ws.close();
process.exit(failed ? 1 : 0);
