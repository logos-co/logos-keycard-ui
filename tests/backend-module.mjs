// The backend runs as the core module keycard_ui_backend ("backend": "module"): it is loaded and
// restricted to this app, it reaches keycard_module and keycard_shell_module, keycard_module admits
// it to administer a card, and the view shows what it answers. ui-tests run with a simulated
// Keycard in a reader (see flake.nix). Run with `nix run .#ui-tests`.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

const APP = "keycard_ui";
const BACKEND = `${APP}_backend`;
const REFUSED = "Only the Keycard app or trusted host can administer cards";

function sessionLog() {
  const logs = join(process.env.BASECAMP_TEST_USER_DIR, "logs");
  const file = readdirSync(logs).filter((f) => /^basecamp_.*\.log$/.test(f)).sort().pop();
  if (!file) throw new Error(`no session log in ${logs}`);
  return readFileSync(join(logs, file), "utf8");
}

// Evaluated in the context of the object, so the view's ids resolve.
async function evalOn(app, objectName, expression) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("evaluate", { objectId: match.id, expression });
  if (res.error) throw new Error(res.error);
  return res.result;
}

test("backend module: the view shows the backend's answer from keycard_module", async (app) => {
  let v;
  await app.waitFor(async () => {
    v = await evalOn(app, "keycardRoot",
      `JSON.stringify({ ready: root.ready, status: root.ready ? root.backend.statusText : "" })`);
    const s = JSON.parse(v);
    if (!s.ready || !["Ready", "No Keycard in a reader"].includes(s.status)) throw new Error(v);
  }, { timeout: 60000, interval: 500, description: "the backend to reach keycard_module" });
});

test("backend module: keycard_module and keycard_shell_module answered", async (app) => {
  // refresh() puts a module's refusal in lastError, by what it read.
  const err = await evalOn(app, "keycardRoot", "root.backend.lastError");
  if (err) throw new Error(`lastError: ${err}`);
  const readers = await evalOn(app, "keycardRoot", "root.backend.readersJson");
  if (!Array.isArray(JSON.parse(readers))) throw new Error(`readersJson: ${readers}`);
});

// keycard_module admits administer() from one caller name. It checks the caller before it touches
// the card, so a status read of the simulated card (its name, PIN and PUK tries) tells a refused
// caller from an admitted one.
test("backend module: keycard_module admits the backend to administer the card", async (app) => {
  await app.waitFor(async () => {
    if (await evalOn(app, "keycardRoot", "root.ready && root.cards.length > 0") !== true) throw new Error("not yet");
  }, { timeout: 60000, interval: 500, description: "the simulated card in the reader" });
  // The reply lands on a probe object created for this test, beside the view.
  await evalOn(app, "keycardRoot", `(function () {
    var probe = Qt.createQmlObject('import QtQml; QtObject { objectName: "adminCallerProbe"; property string reply: "" }', root, "adminCallerProbe")
    var c = root.cards[0]
    var p = { action: "status", reader: c.reader, cardId: c.adminId, keyUid: c.keyUid || "" }
    logos.watch(root.backend.administer(JSON.stringify(p)),
                function (raw) { probe.reply = raw }, function () { probe.reply = "lost" })
    return true
  })()`);
  let reply = "";
  await app.waitFor(async () => {
    reply = await evalOn(app, "adminCallerProbe", "reply");
    if (!reply) throw new Error("no reply yet");
  }, { timeout: 20000, interval: 250, description: "keycard_module's reply" });
  if (reply === "lost") throw new Error("the call was lost");
  const r = JSON.parse(reply);
  if (String(r.error || "").includes(REFUSED))
    throw new Error(`keycard_module refused the backend as a caller: ${reply}`);
  if (r.ok !== true || typeof r.pinRetries !== "number") throw new Error(`the card's status: ${reply}`);
});

test("backend module: loaded as a core module, restricted to the app", async () => {
  const log = sessionLog();
  const restricted = log.indexOf(`Restricted ${BACKEND} to ${APP}`);
  const loaded = log.indexOf(`Module loaded: ${BACKEND}`);
  if (restricted < 0) throw new Error("no restriction line in the session log");
  if (loaded < 0) throw new Error("no load line for the backend in the session log");
  if (restricted > loaded) throw new Error("the backend was loaded before its restriction");
});

test("backend module: no ui-host deprecation for the app", async () => {
  const hit = sessionLog().split("\n").find((l) => l.includes("DEPRECATED") && l.includes(APP));
  if (hit) throw new Error(`deprecation logged: ${hit}`);
});

test("backend module: no stopped panel", async (app) => {
  const res = await app.findByProperty("objectName", "appStopped.root");
  const shown = (res.matches ?? []).filter((m) => m.visible !== false);
  if (shown.length) throw new Error("the app's stopped panel is shown");
});

// Two clients for one dependency each mint a token, and the dependency keeps one per caller: the
// other's calls are refused.
test("backend module: no call refused for a stale token", async () => {
  const hit = sessionLog().split("\n").find((l) => /auth token not recognized|rejecting unauthorized call/.test(l));
  if (hit) throw new Error(`refused: ${hit}`);
});

run();
