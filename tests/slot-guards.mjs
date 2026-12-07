// The backend runs as a core module, in another process: the view learns what a call started only
// after the call has run. A button that starts an operation is therefore off from its click until
// its call answers, so a second click can't start a second one whose refusal would hide the first's
// progress. ui-tests run with an emulated Shell, which approves at once (see flake.nix); this file
// runs after the others, as it identifies that Shell. Run with `nix run .#ui-tests`.
import { resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

// Evaluated in the context of the object, so its file's ids and its own properties resolve.
async function evalOn(app, objectName, expression) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("evaluate", { objectId: match.id, expression });
  if (res.error) throw new Error(res.error);
  return res.result;
}
const view = (app, expression) => evalOn(app, "keycardRoot", expression);

async function until(app, expression, description, timeout = 20000) {
  await app.waitFor(async () => {
    if (await view(app, expression) !== true) throw new Error("not yet");
  }, { timeout, interval: 250, description });
}

test("slot guards: Identify wallet takes one click until its call answers", async (app) => {
  await until(app, "root.ready && root.shellDevices.length > 0 && !root.working", "the app and the emulated Shell", 60000);
  await view(app, `root.selectWallet(root.wallets.find(function (g) { return g.transport === 'shell' }) || root.wallets[0]);
                   identifySheet.open(); true`);
  await until(app, "identifySheet.opened && root.connected", "the Identify wallet dialog, with the Shell connected");
  // A double click: the second lands before the backend's state comes back, and goes through only
  // if the button still takes it.
  const second = await evalOn(app, "identifyWalletButton", "(clicked(), enabled ? (clicked(), true) : false)");
  if (second !== false) throw new Error("Identify wallet took a second click before its call answered");
  await until(app, `identifySheet.asked && root.exporting.state === "done"`, "the Shell to be identified", 30000);
  const shown = JSON.parse(await view(app, `JSON.stringify({ error: identifyError.error || "", calling: identifySheet.calling })`));
  if (shown.error) throw new Error(`the dialog shows an error: ${shown.error}`);
  if (shown.calling) throw new Error("the dialog still waits for its call");
  await view(app, "identifySheet.close(); true");
});

run();
