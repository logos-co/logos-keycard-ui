// Intents go through this app's backend, keycard_ui_backend, and intents_module only. The fixture app
// keycard_intent_probe (tests/fixtures/intent-probe) asks for evm.accounts.manage from its own
// backend, which this app's deliver() answers; and it answers wallets.unlock, which this app's
// backend asks for, through its deliver(), in the Signer app's place. A chooser offers the provider,
// and the test picks it. ui-tests open the probe beside this app (see flake.nix). Basecamp opens a
// request only soon after a click in the app that asks, so each ask follows a click there, as a
// person's would. Run with `nix run .#ui-tests`.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

const APP = "keycard_ui";
const BACKEND = `${APP}_backend`;
const PROBE = "keycard_intent_probe";

function sessionLog() {
  const logs = join(process.env.BASECAMP_TEST_USER_DIR, "logs");
  const file = readdirSync(logs).filter((f) => /^basecamp_.*\.log$/.test(f)).sort().pop();
  if (!file) throw new Error(`no session log in ${logs}`);
  return readFileSync(join(logs, file), "utf8");
}

// Evaluated in the context of the object, so the ids of its file resolve.
async function evalOn(app, objectName, expression) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("evaluate", { objectId: match.id, expression });
  if (res.error) throw new Error(res.error);
  return res.result;
}
const probe = (app, expression) => evalOn(app, "probe.root", expression);

// A click on the item, posted to its view as a person's would be: what Basecamp counts as the
// person having just clicked in that app.
async function clickOn(app, objectName) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("click", { objectId: match.id });
  if (res.error) throw new Error(`click on ${objectName}: ${res.error}`);
}
const view = (app, expression) => evalOn(app, "keycardRoot", expression);
const unlockAsk = async (app) => JSON.parse(await view(app, "root.backend.unlockAskJson"));
const delivered = async (app) => JSON.parse(await probe(app, "backend.deliveredJson"));

// The chooser that is up, from its Open button: an item inside its file, where the file's ids resolve.
async function chooser(app) {
  return JSON.parse(await evalOn(app, "intentChooserConfirm",
    `JSON.stringify({ visible: root.visible, dispatch: d.dispatchId, intent: d.intentName,
                      offered: d.providers.map(function (p) { return p.moduleName }) })`));
}

// Waits for the chooser for `intent` offering `provider`, other than the one `not` names; its dispatch.
async function chooserFor(app, intent, provider, not = "") {
  let shown = null;
  await app.waitFor(async () => {
    shown = await chooser(app);
    if (!shown.visible || shown.intent !== intent || !shown.offered.includes(provider) || shown.dispatch === not)
      throw new Error(JSON.stringify(shown));
  }, { timeout: 20000, interval: 250, description: `the chooser for ${intent} offering ${provider}` });
  return shown.dispatch;
}

const pick = (app, provider) => evalOn(app, "intentChooserConfirm", `d.answer("${provider}")`);

// The probe asks; the chooser offers the Keycard app, and it is picked; the probe's answer.
async function ask(app, intent, params) {
  await clickOn(app, "probe.root");
  await probe(app, `backend.ask(${JSON.stringify(intent)}, ${JSON.stringify(JSON.stringify(params))})`);
  await chooserFor(app, intent, APP);
  await pick(app, APP);
  let outcome = "";
  await app.waitFor(async () => {
    outcome = await probe(app, "backend.outcome");
    if (outcome === "asking" || outcome === "waiting") throw new Error(outcome);
  }, { timeout: 20000, interval: 250, description: `the answer to ${intent}` });
  return outcome;
}

// The first wallet's card shown locked, so its Unlock button is on screen.
async function lockedCard(app) {
  await app.waitFor(async () => {
    if (await view(app, "root.visibleIdentified.length + root.visibleUnidentifiedCards.length > 0") !== true)
      throw new Error("no wallet card yet");
  }, { timeout: 60000, interval: 500, description: "the simulated card's wallet" });
  await evalOn(app, "wallet0_Card", "(locked = true, true)");
  await app.waitFor(async () => {
    if (await evalOn(app, "wallet0_Action_unlock", "visible && enabled") !== true) throw new Error("not yet");
  }, { timeout: 5000, interval: 250, description: "the locked card's Unlock" });
}

// The person clicks Unlock on a locked wallet; the ask's number once intents_module has it, and when
// the click was.
async function pressUnlock(app) {
  const before = (await unlockAsk(app)).ask ?? 0;
  await lockedCard(app);
  const at = Date.now();
  await clickOn(app, "wallet0_Action_unlock");
  let ask = null;
  await app.waitFor(async () => {
    ask = await unlockAsk(app);
    if (ask.ask !== before + 1 || ask.state !== "waiting") throw new Error(JSON.stringify(ask));
  }, { timeout: 20000, interval: 250, description: "intents_module to take the backend's wallets.unlock" });
  return { ask: ask.ask, at };
}

// The probe has wallets.unlock from the backend, its delivery number `count`.
async function deliveredFromBackend(app, count) {
  await app.waitFor(async () => {
    const d = await delivered(app);
    if (d.count !== count || d.intent !== "wallets.unlock" || d.requester !== BACKEND)
      throw new Error(JSON.stringify(d));
  }, { timeout: 20000, interval: 250, description: "the probe to have the backend's wallets.unlock" });
}

// How often the session log has `text` so far.
const logCount = (text) => sessionLog().split(text).length - 1;
const REREAD = (error) => `${APP}: wallets.unlock ended as ${error}, which may cover an unlock; reading the wallets again`;

// The backend read the wallets again after an unlock that ended as `error`, its `before`+1th time.
async function rereadAfter(app, error, before) {
  await app.waitFor(async () => {
    if (logCount(REREAD(error)) <= before) throw new Error("not yet");
  }, { timeout: 10000, interval: 250, description: `the backend to read the wallets again after ${error}` });
}

// What the view shows of the last Unlock.
const unlockNotice = async (app) => JSON.parse(await evalOn(app, "unlockNotice",
  "JSON.stringify({ visible: visible, title: title })"));
async function noticeIs(app, title) {
  let n = null;
  await app.waitFor(async () => {
    n = await unlockNotice(app);
    if (title ? !n.visible || n.title !== title : n.visible) throw new Error(JSON.stringify(n));
  }, { timeout: 10000, interval: 250, description: title ? `the view to say "${title}"` : "the view to say nothing of it" });
}

async function ended(app, ask, state) {
  let last = null;
  await app.waitFor(async () => {
    last = await unlockAsk(app);
    if (last.ask !== ask || last.state !== state) throw new Error(JSON.stringify(last));
  }, { timeout: 20000, interval: 250, description: `the view to see the unlock ${state}` });
  return last;
}

test("intents: the Keycard app and the probe are up", async (app) => {
  await app.waitFor(async () => {
    if (await view(app, "root.ready") !== true) throw new Error("the Keycard app");
    if (await probe(app, "ready") !== true) throw new Error("the probe");
  }, { timeout: 60000, interval: 500, description: "both views and their backends" });
});

test("intents: evm.accounts.manage is answered by the Keycard app's backend", async (app) => {
  const outcome = await ask(app, "evm.accounts.manage", {});
  if (outcome !== "ok") throw new Error(`the probe got ${outcome}`);
  if (!sessionLog().includes(`${APP}: evm.accounts.manage for keycard_intent_probe`))
    throw new Error("the backend did not say it took evm.accounts.manage from the probe");
});

// Basecamp opens what the backend asks for only within 2 s of a click in this app's screen: with no
// click, the ask waits unseen. The next ask withdraws it.
test("intents: an Unlock with no click behind it is not opened", async (app) => {
  const before = (await unlockAsk(app)).ask ?? 0;
  await view(app, "(root.unlockInSigner(), true)");
  await app.waitFor(async () => {
    const a = await unlockAsk(app);
    if (a.ask !== before + 1 || a.state !== "waiting") throw new Error(JSON.stringify(a));
  }, { timeout: 20000, interval: 250, description: "intents_module to take it" });
  await new Promise((r) => setTimeout(r, 4000));
  const c = await chooser(app);
  if (c.visible) throw new Error(`a chooser opened with no click: ${JSON.stringify(c)}`);
});

test("intents: Unlock asks for wallets.unlock from the backend, and the view sees it met", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  const { ask, at } = await pressUnlock(app);
  // Up at all means the request left the backend inside Basecamp's 2 s after the click.
  await chooserFor(app, "wallets.unlock", PROBE);
  console.log(`    the Signer's chooser came up ${Date.now() - at} ms after the click`);
  await noticeIs(app, "Waiting for the Signer app");
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 1);
  await probe(app, `(backend.answer(true, ""), true)`);
  await ended(app, ask, "ok");
  await noticeIs(app, null);
  if (!sessionLog().includes(`${APP}: wallets.unlock is met; reading the wallets again`))
    throw new Error("the backend did not read the wallets again");
});

test("intents: an unlock the person puts off reaches the view as cancelled", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  const { ask } = await pressUnlock(app);
  await chooserFor(app, "wallets.unlock", PROBE);
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 1);
  await probe(app, `(backend.answer(false, "cancelled"), true)`);
  const last = await ended(app, ask, "cancelled");
  if (last.error !== "cancelled") throw new Error(JSON.stringify(last));
  await noticeIs(app, null);
});

// Neither a yes nor a no: a timeout or a failure may cover an unlock the Signer app made, so the
// backend reads the wallets again rather than take them as still locked, and asks no more by itself.
test("intents: an unlock that ends unknown reads the wallets again, and is not asked again", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  const { ask } = await pressUnlock(app);
  await chooserFor(app, "wallets.unlock", PROBE);
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 1);
  const rereads = { timeout: logCount(REREAD("timeout")), failed: logCount(REREAD("failed")) };
  await probe(app, `(backend.answer(false, "timeout"), true)`);
  const last = await ended(app, ask, "error");
  if (!(last.error in rereads)) throw new Error(`ended as ${JSON.stringify(last)}`);
  await rereadAfter(app, last.error, rereads[last.error]);
  await noticeIs(app, "The unlock didn't finish");
  await new Promise((r) => setTimeout(r, 3000));
  const d = await delivered(app);
  if (d.count !== count + 1) throw new Error(`asked again by itself: ${JSON.stringify(d)}`);
});

// One ask at a time: the newer withdraws the older, whose chooser goes and which no provider gets.
test("intents: a second Unlock withdraws the first, and only the second is delivered", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  await pressUnlock(app);
  const first = await chooserFor(app, "wallets.unlock", PROBE);
  const { ask } = await pressUnlock(app);
  await chooserFor(app, "wallets.unlock", PROBE, first);
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 1);
  await probe(app, `(backend.answer(true, ""), true)`);
  await ended(app, ask, "ok");
  // Nothing more comes: the first was withdrawn, not queued behind.
  await new Promise((r) => setTimeout(r, 3000));
  const d = await delivered(app);
  if (d.count !== count + 1) throw new Error(`the probe had ${d.count - count} deliveries: ${JSON.stringify(d)}`);
  const c = await chooser(app);
  if (c.visible) throw new Error(`a chooser is still up: ${JSON.stringify(c)}`);
});

// A module's process: its host is started with `--name <module>`, on Linux and macOS alike.
function modulePid(name) {
  for (const line of execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(.*)$/);
    if (m && new RegExp(`\\s--name\\s+${name}(\\s|$)`).test(m[2])) return Number(m[1]);
  }
  return null;
}
const intentsModulePid = () => modulePid("intents_module");

// A module held still: what is asked of it waits until the returned function lets it go on.
function pauseModule(name) {
  const pid = modulePid(name);
  if (!pid) throw new Error(`no ${name} process`);
  process.kill(pid, "SIGSTOP");
  let going = false;
  return () => { if (!going) { going = true; process.kill(pid, "SIGCONT"); } };
}
const pauseIntentsModule = () => pauseModule("intents_module");

// No answer from intents_module is not a no: it may have taken the request, and the Signer app may
// unlock all the same. The ask ends unknown and the wallets are read again; "refused" would say
// nothing was asked.
test("intents: an Unlock intents_module doesn't answer ends unknown, and the wallets are read again", async (app) => {
  const before = (await unlockAsk(app)).ask ?? 0;
  await lockedCard(app);
  const rereads = logCount(REREAD("failed"));
  const goOn = pauseIntentsModule();
  try {
    await clickOn(app, "wallet0_Action_unlock");
    const last = await ended(app, before + 1, "error");
    if (last.error !== "failed") throw new Error(JSON.stringify(last));
  } finally {
    goOn();
  }
  await rereadAfter(app, "failed", rereads);
  await noticeIs(app, "The unlock didn't finish");
});

// intents_module keeps nothing across a restart, so an ask open on it would wait for good: the
// backend ends it as failed, and asks again on the new instance.
test("intents: an unlock open when intents_module restarts ends as failed, and the next is answered", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  const { ask } = await pressUnlock(app);
  await chooserFor(app, "wallets.unlock", PROBE);
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 1);
  const pid = intentsModulePid();
  if (!pid) throw new Error("no intents_module process");
  const rereads = logCount(REREAD("failed"));
  process.kill(pid, "SIGKILL");
  const last = await ended(app, ask, "error");
  if (last.error !== "failed") throw new Error(JSON.stringify(last));
  // The Signer app may have unlocked them before the restart.
  await rereadAfter(app, "failed", rereads);
  await app.waitFor(async () => {
    if (!sessionLog().includes("intents_module: claimed again after it restarted")) throw new Error("not yet");
  }, { timeout: 30000, interval: 500, description: "Basecamp to claim intents_module again" });
  const next = await pressUnlock(app);
  await chooserFor(app, "wallets.unlock", PROBE);
  await pick(app, PROBE);
  await deliveredFromBackend(app, count + 2);
  await probe(app, `(backend.answer(true, ""), true)`);
  await ended(app, next.ask, "ok");
});

// Closing the app unloads its backend, which withdraws the ask it left open. Last: it reopens the app.
test("intents: closing the app withdraws its open unlock", async (app) => {
  const count = (await delivered(app)).count ?? 0;
  await pressUnlock(app);
  const open = await chooserFor(app, "wallets.unlock", PROBE);
  try {
    // Basecamp's own backend, in the chooser's context.
    await evalOn(app, "intentChooserConfirm", `(backend.unloadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      const c = await chooser(app);
      if (c.visible && c.dispatch === open) throw new Error(JSON.stringify(c));
    }, { timeout: 20000, interval: 250, description: "the chooser for the closed app's unlock to go" });
    if (!sessionLog().includes(`Module unloaded: ${BACKEND}`)) throw new Error("the backend was not unloaded");
    const d = await delivered(app);
    if ((d.count ?? 0) !== count) throw new Error(`the probe got a delivery: ${JSON.stringify(d)}`);
  } finally {
    await evalOn(app, "intentChooserConfirm", `(backend.loadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      if (await view(app, "root.ready") !== true) throw new Error("not yet");
    }, { timeout: 60000, interval: 500, description: "the Keycard app to open again" });
  }
});

// Closed before intents_module has answered its Unlock: it may take the request, with no handle here
// yet to withdraw it by. The unload waits for that answer, and the backend withdraws what it took
// (its log says so, but a closing module's last lines don't always reach Basecamp's log: the test
// holds to the wait).
test("intents: closing the app before intents_module answers its Unlock withdraws it once answered", async (app) => {
  const UNLOADED = `Module unloaded: ${BACKEND}`;
  await lockedCard(app);
  // The backend's line to intents_module up first (a backend just loaded opens it on its first
  // call, which a held intents_module never answers): an ask with no click behind it, which
  // intents_module takes but Basecamp doesn't open, and the click below withdraws.
  const warm = (await unlockAsk(app)).ask ?? 0;
  await view(app, "(root.unlockInSigner(), true)");
  await app.waitFor(async () => {
    const a = await unlockAsk(app);
    if (a.ask !== warm + 1 || a.state !== "waiting") throw new Error(JSON.stringify(a));
  }, { timeout: 20000, interval: 250, description: "intents_module to take the ask with no click" });
  const before = warm + 1;
  const unloaded = logCount(UNLOADED);
  const goOn = pauseIntentsModule();
  let wentOnAt = 0;
  const timer = setTimeout(() => { wentOnAt = Date.now(); goOn(); }, 1500);
  try {
    await clickOn(app, "wallet0_Action_unlock");
    await app.waitFor(async () => {
      const a = await unlockAsk(app);
      if (a.ask !== before + 1 || a.state !== "asking") throw new Error(JSON.stringify(a));
    }, { timeout: 1000, interval: 100, description: "the Unlock to be on its way" });
    const closedAt = Date.now();
    await evalOn(app, "intentChooserConfirm", `(backend.unloadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      if (logCount(UNLOADED) <= unloaded) throw new Error("not yet");
    }, { timeout: 30000, interval: 100, description: "the backend to unload" });
    console.log(`    unloaded ${Date.now() - closedAt} ms after the close; intents_module went on at ${wentOnAt ? wentOnAt - closedAt : "-"} ms`);
    if (!wentOnAt) throw new Error("the backend unloaded before intents_module answered its Unlock");
  } finally {
    clearTimeout(timer);
    // What waited on intents_module meanwhile gets its answers before the app opens again.
    if (!wentOnAt) { goOn(); await new Promise((r) => setTimeout(r, 5000)); }
    goOn();
    await evalOn(app, "intentChooserConfirm", `(backend.loadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      if (await view(app, "root.ready") !== true) throw new Error("not yet");
    }, { timeout: 60000, interval: 500, description: "the Keycard app to open again" });
  }
});

// An answer the app owes goes out before it closes. The delivery reaches the backend while it is
// held, and the close right after it: deliver() takes it, and the unload waits for its answer.
test("intents: closing right after taking evm.accounts.manage still answers it", async (app) => {
  const UNLOADED = `Module unloaded: ${BACKEND}`;
  // intents_module's line to the backend up first: a backend just loaded is reached on its first
  // delivery, which a held backend never answers.
  if (await ask(app, "evm.accounts.manage", {}) !== "ok") throw new Error("the first answer was not ok");
  const unloaded = logCount(UNLOADED);
  await clickOn(app, "probe.root");
  await probe(app, `backend.ask("evm.accounts.manage", ${JSON.stringify("{}")})`);
  await chooserFor(app, "evm.accounts.manage", APP);
  const goOn = pauseModule(BACKEND);
  const timer = setTimeout(goOn, 2000);
  try {
    await pick(app, APP);
    // intents_module has sent the delivery; it waits in the held backend.
    await new Promise((r) => setTimeout(r, 500));
    await evalOn(app, "intentChooserConfirm", `(backend.unloadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      if (logCount(UNLOADED) <= unloaded) throw new Error("not yet");
    }, { timeout: 30000, interval: 100, description: "the backend to unload" });
    let outcome = "";
    await app.waitFor(async () => {
      outcome = await probe(app, "backend.outcome");
      if (outcome === "asking" || outcome === "waiting") throw new Error(outcome);
    }, { timeout: 90000, interval: 250, description: "the probe's answer" });
    if (outcome !== "ok") throw new Error(`the probe got ${outcome}: the answer was dropped with the backend`);
  } finally {
    clearTimeout(timer);
    goOn();
    await evalOn(app, "intentChooserConfirm", `(backend.loadUiModule("${APP}"), true)`);
    await app.waitFor(async () => {
      if (await view(app, "root.ready") !== true) throw new Error("not yet");
    }, { timeout: 60000, interval: 500, description: "the Keycard app to open again" });
  }
});

run();
