// At a phone's width (the 290 px a 390 px window leaves the app beside Basecamp's sidebar) nothing
// on the Wallets or Administration page, or in any of their dialogs, passes the view's right edge,
// and every dialog is a sheet across the view's bottom.
// Widened again, each one is a centred dialog. Every test file shares one window size, so this
// narrows the view itself. ui-tests run with a simulated Keycard in a reader and an emulated Shell
// (see flake.nix), so a wallet, its device strips and the card's actions are on screen. Run with
// `nix run .#ui-tests`.
import { resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

const PHONE = 290;
const PIN = "123456"; // the simulated card's

// Evaluated in the context of the object, so the ids of its file resolve.
async function evalOn(app, objectName, expression) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("evaluate", { objectId: match.id, expression });
  if (res.error) throw new Error(res.error);
  return res.result;
}
const view = (app, expression) => evalOn(app, "keycardRoot", expression);
// Inside CardAdministration.qml, where its ids (admin, cardFlow, detailsDialog) resolve.
const admin = (app, expression) => evalOn(app, "adminReadingCard", expression);
// Inside AddAccountsFlow.qml, where its ids resolve.
const addFlow = (app, expression) => evalOn(app, "addFlowBack", expression);

async function until(app, expression, description, timeout = 30000, on = view) {
  let last;
  await app.waitFor(async () => {
    last = await on(app, expression);
    if (last !== true) throw new Error(`${description}: ${last}`);
  }, { timeout, interval: 250, description });
}

// The outermost visible items whose right edge passes the view's, on the page and in every popup
// that is up. A wallet card is checked as a whole: what is inside it is logos-account-kit's
// WalletCard, vendored as the kit has it, and tests/upstream-blocked.mjs checks that.
const PAST_THE_EDGE = `(function () {
  var out = [];
  var edge = root.mapToItem(null, 0, 0).x + root.width;
  function label(it) {
    return (it.objectName || String(it).replace(/\\(0x.*$/, "").replace(/_QMLTYPE_\\d+/, ""))
      + (it.text !== undefined && typeof it.text === "string" ? " '" + it.text.slice(0, 24) + "'" : "");
  }
  function walk(it, parentRight) {
    if (!it || !it.visible || it.width <= 0 || it.opacity === 0) return;
    var right = it.mapToItem(null, 0, 0).x + it.width;
    // A Flickable's content item is not where its children are drawn (a ListView keeps it far
    // off and its delegates at negative x): measure the children.
    if (it.parent && it.parent.contentItem === it && it.parent.contentX !== undefined) {
      for (var c = 0; c < it.children.length; c++) walk(it.children[c], parentRight);
      return;
    }
    if (right > edge + 1 && parentRight <= edge + 1) {
      var chain = [], p = it.parent;
      for (var k = 0; p && k < 3; k++, p = p.parent) chain.push(label(p));
      out.push(label(it) + " to " + Math.round(right) + " (view " + Math.round(edge) + ", w " + Math.round(it.width) + ") in " + chain.join(" < "));
      return;
    }
    // A wallet card's insides are the kit's (tests/upstream-blocked.mjs).
    if (/^wallet\\d+_Card$/.test(it.objectName || "")) return;
    for (var i = 0; i < it.children.length; i++) walk(it.children[i], right);
  }
  walk(root, 0);
  // The popups that are up: their items, not the overlay's modal dimming.
  var ov = root.Overlay.overlay;
  for (var j = 0; ov && j < ov.children.length; j++)
    if (String(ov.children[j]).indexOf("QQuickPopupItem") === 0) walk(ov.children[j], 0);
  return JSON.stringify(out);
})()`;

async function nothingPastTheEdge(app, what) {
  let past = [];
  try {
    await app.waitFor(async () => {
      past = JSON.parse(await view(app, PAST_THE_EDGE));
      if (past.length) throw new Error(past.join(", "));
    }, { timeout: 4000, interval: 250, description: `${what} inside the view` });
  } catch (e) {
    throw new Error(`${what}: ${past.join(", ")}`);
  }
}

// Each dialog, opened as the page opens it. `sheet` reads the dialog's own property.
const DIALOGS = {
  "identify a Shell": { open: "root.selectWallet(root.wallets.find(function (g) { return g.transport === 'shell' }) || root.wallets[0]); identifySheet.open()", sheet: "identifySheet" },
  "rename the wallet": { open: "root.selectWallet(root.visibleIdentified[0]); renameWalletSheet.open()", sheet: "renameWalletSheet" },
  "rename an account": { open: `renameAccountSheet.walletId = root.visibleIdentified[0].id; renameAccountSheet.accountId = "a0";
      renameAccountSheet.accountDetails = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"; renameAccountSheet.open()`, sheet: "renameAccountSheet" },
  "remove an account": { open: `removeAccountSheet.walletId = root.visibleIdentified[0].id; removeAccountSheet.accountId = "a0";
      removeAccountSheet.accountDetails = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"; removeAccountSheet.open()`, sheet: "removeAccountSheet" },
  "review a card's identity": { open: "trustSheet.open()", sheet: "trustSheet" },
  "forget the wallet": { open: "forgetSheet.cardId = root.visibleIdentified[0].id; forgetSheet.cardName = root.groupName(root.visibleIdentified[0]); forgetSheet.open()", sheet: "forgetSheet" },
  "add accounts": { open: "root.openAdd(root.visibleIdentified[0])", sheet: "addSheet" },
};
async function closeAll(app) {
  await view(app, `root.sheets.forEach(function (s) { if (s && s.visible) s.close() })`);
  await until(app, "!root.sheets.some(function (s) { return s && s.visible })", "the dialogs closed", 5000);
}

let wide = 0;

test("narrow width: the app, a simulated card's wallet and a Shell", async (app) => {
  await until(app, "root.ready", "the view and its backend", 60000);
  await until(app, "root.cards.length > 0 && root.visibleIdentified.length > 0", "the simulated card's wallet", 60000);
  await until(app, "root.shellDevices.length > 0", "the emulated Shell", 30000);
  wide = await view(app, "root.width");
});

test("narrow width: the Wallets page fits, its chips under the title", async (app) => {
  await view(app, `root.anchors.fill = undefined; root.width = ${PHONE}`);
  await nothingPastTheEdge(app, "the Wallets page");
  if (await evalOn(app, "keycardHeader", "wrapped") !== true) throw new Error("the connection chips stay beside the title");
});

test("narrow width: every dialog on the page is a sheet that fits", async (app) => {
  for (const [what, d] of Object.entries(DIALOGS)) {
    await view(app, `(function () { ${d.open}; return true })()`);
    await until(app, `${d.sheet}.opened`, `${what} open`, 5000);
    await nothingPastTheEdge(app, what);
    if (await view(app, `${d.sheet}.sheet`) !== true) throw new Error(`${what} is not a sheet at ${PHONE}`);
    await closeAll(app);
  }
});

test("narrow width: Add accounts fits at every step", async (app) => {
  await view(app, "root.openAdd(root.visibleIdentified[0])");
  await until(app, "addSheet.opened", "the flow open", 5000);
  await nothingPastTheEdge(app, "Add accounts, step 1");
  await evalOn(app, "coinBitcoin", "clicked()");
  await nothingPastTheEdge(app, "Add accounts, step 1 with Bitcoin");
  await evalOn(app, "coinEthereum", "clicked()");
  await evalOn(app, "addFlowContinue", "clicked()");
  await nothingPastTheEdge(app, "Add accounts, the PIN");
  await evalOn(app, "addPinDots", `value = "${PIN}"`);
  await evalOn(app, "addFlowShow", "clicked()");
  await until(app, "flow.step === 2 && flow.phase === 'input'", "the card's accounts", 90000, addFlow);
  await addFlow(app, "flow.toggle(flow.rows[0], true); flow.toggle(flow.rows[1], true); true");
  await nothingPastTheEdge(app, "Add accounts, choosing accounts");
  await evalOn(app, "addFlowToNames", "clicked()");
  await nothingPastTheEdge(app, "Add accounts, naming them");
  await closeAll(app);
});

test("narrow width: Administration and its card flows fit", async (app) => {
  await view(app, "adminSheet.preferredCard = root.cards[0].adminId; areaTabs.currentIndex = 1");
  await until(app, "admin.stateKnown && admin.actionGroups.length > 0", "the card's actions", 30000, admin);
  await admin(app, "admin.advancedOpen = true");
  await nothingPastTheEdge(app, "the Administration page");
  // One flow per kind of step: a PIN, a 12-digit PUK, text, a typed confirmation, a warning.
  const FLOWS = [["change_pin", false], ["unblock_pin", false], ["set_name", true],
                 ["remove_key", true], ["generate_key", false], ["change_pairing_password", true]];
  for (const [action, pastThePin] of FLOWS) {
    await admin(app, `admin.action = "${action}"`);
    await until(app, "cardFlow.opened", `the ${action} flow open`, 5000, admin);
    if (pastThePin) await evalOn(app, "cardFlowPin", `value = "${PIN}"; if (flow.idx === 0) flow.continueStep(); true`);
    if (pastThePin) await until(app, "cardFlow.idx === 1", `the ${action} flow past its PIN`, 5000, admin);
    await nothingPastTheEdge(app, `the ${action} flow`);
    if (await admin(app, "cardFlow.sheet") !== true) throw new Error(`the ${action} flow is not a sheet at ${PHONE}`);
    await admin(app, "cardFlow.close()");
    await until(app, "!cardFlow.visible", `the ${action} flow closed`, 5000, admin);
  }
  // The recovery-phrase step, and its word-count select: a sheet in a phone-wide window.
  await admin(app, `admin.action = "verify_phrase"`);
  await until(app, "cardFlow.opened", "the verify_phrase flow open", 5000, admin);
  await evalOn(app, "cardFlowPin", `value = "${PIN}"; if (flow.idx === 0) flow.continueStep(); true`);
  await until(app, "cardFlow.isPhrase", "the recovery-phrase step", 5000, admin);
  await nothingPastTheEdge(app, "the recovery-phrase step");
  // The window's overlay, narrowed from the view (whose file imports QtQuick.Controls), then the
  // select opened from its own context.
  const overlayWidth = await view(app, "root.Overlay.overlay.width");
  await view(app, "root.Overlay.overlay.width = 360");
  const narrow = await evalOn(app, "cardFlowPhraseCount", "popup.open(); sheet");
  await evalOn(app, "cardFlowPhraseCount", "popup.close()");
  await view(app, `root.Overlay.overlay.width = ${overlayWidth}`);
  const desktop = await evalOn(app, "cardFlowPhraseCount", "popup.open(); sheet");
  await evalOn(app, "cardFlowPhraseCount", "popup.close()");
  if (narrow !== true || desktop !== false) throw new Error(`the word-count select: sheet ${narrow} narrow, ${desktop} wide`);
  await admin(app, "cardFlow.close()");
  await until(app, "!cardFlow.visible", "the verify_phrase flow closed", 5000, admin);
  await admin(app, "admin.runStatusOp('status')");
  await until(app, "detailsDialog.opened", "the card's details open", 5000, admin);
  await nothingPastTheEdge(app, "the card's details");
  if (await admin(app, "detailsDialog.sheet") !== true) throw new Error(`the card's details are not a sheet at ${PHONE}`);
  await until(app, "!admin.busy", "the details answered", 30000, admin);
  await admin(app, "detailsDialog.close()");
  await view(app, "areaTabs.currentIndex = 0");
});

// On a phone a card flow is a sheet across the bottom: its top edge stays put through every phase,
// whatever buttons its footer shows, and a recovery-phrase step starts under the title line.
test("narrow width: a card flow's sheet keeps its height, and a phrase step stays under its title", async (app) => {
  await view(app, "adminSheet.preferredCard = root.cards[0].adminId; areaTabs.currentIndex = 1");
  await until(app, "admin.stateKnown && admin.actionGroups.length > 0", "the card's actions", 30000, admin);
  await admin(app, `admin.action = "change_pin"`);
  await until(app, "cardFlow.opened && cardFlow.sheet", "the change_pin sheet", 5000, admin);
  const heights = {};
  try {
    const at = async (label, phase, setup) => {
      await evalOn(app, "cardFlowPin", `(function () { ${setup || ""}; flow.phase = "${phase}"; return true })()`);
      await new Promise((r) => setTimeout(r, 300));
      heights[label] = Math.round(await admin(app, "cardFlow.height"));
    };
    await at("input", "input");
    await at("working", "working");
    await at("error, Close", "error", "flow.pinBlocked = false; flow.errorMsg = 'Wrong PIN'");
    await at("error, Unblock PIN and Close", "error", "flow.pinBlocked = true; flow.errorMsg = 'The PIN is blocked.'");
    await at("success", "success");
    await evalOn(app, "cardFlowPin", `flow.pinBlocked = false; flow.errorMsg = ""; flow.phase = "input"; true`);
  } finally {
    await admin(app, "cardFlow.close()");
    await until(app, "!cardFlow.visible", "the flow closed", 5000, admin);
  }
  const hs = Object.values(heights);
  if (Math.max(...hs) - Math.min(...hs) > 1) throw new Error(`the sheet's height changes: ${JSON.stringify(heights)}`);
  await admin(app, `admin.action = "verify_phrase"`);
  await until(app, "cardFlow.opened", "the verify_phrase flow open", 5000, admin);
  try {
    if (await evalOn(app, "cardFlowPin", "flow.isPhrase") !== true)
      await evalOn(app, "cardFlowPin", `value = "${PIN}"; if (flow.idx === 0) flow.continueStep(); true`);
    await until(app, "cardFlow.isPhrase", "the recovery-phrase step", 5000, admin);
    await new Promise((r) => setTimeout(r, 300));
    const title = await evalOn(app, "cardFlowTitleLine", "(function () { var p = mapToItem(null, 0, 0); return p.y + height })()");
    const step = await evalOn(app, "cardFlowStepNumber", "mapToItem(null, 0, 0).y");
    if (step < title - 1) throw new Error(`the phrase step starts at ${Math.round(step)}, over the title line ending at ${Math.round(title)}`);
  } finally {
    await admin(app, "cardFlow.close()");
    await until(app, "!cardFlow.visible", "the flow closed", 5000, admin);
    await view(app, "areaTabs.currentIndex = 0");
  }
});

test("narrow width: widened again, every dialog is a centred one", async (app) => {
  await view(app, `root.width = ${wide}`);
  for (const [what, d] of Object.entries(DIALOGS)) {
    await view(app, `(function () { ${d.open}; return true })()`);
    await until(app, `${d.sheet}.opened`, `${what} open`, 5000);
    if (await view(app, `${d.sheet}.sheet`) !== false) throw new Error(`${what} is still a sheet at ${wide}`);
    await closeAll(app);
  }
  await view(app, "areaTabs.currentIndex = 1");
  await admin(app, `admin.action = "change_pin"`);
  await until(app, "cardFlow.opened", "a card flow open", 5000, admin);
  if (await admin(app, "cardFlow.sheet") !== false) throw new Error(`a card flow is still a sheet at ${wide}`);
  await admin(app, "cardFlow.close()");
  await view(app, "areaTabs.currentIndex = 0");
  await view(app, "root.anchors.fill = root.parent");
});

// An account's Remove said what it does only in a hover tooltip, and removed at once: on a phone
// the person learned nothing before it was gone. Now its trash button asks, saying it on screen, and
// only the dialog's Remove removes that account of that wallet.
test("narrow width: an account's Remove asks first, and removes only that account", async (app) => {
  // Two accounts on the simulated card's wallet, added as a person adds them.
  await view(app, "root.openAdd(root.visibleIdentified[0])");
  await until(app, "addSheet.opened", "the flow open", 5000);
  await evalOn(app, "coinEthereum", "clicked()");
  await evalOn(app, "addFlowContinue", "clicked()");
  await evalOn(app, "addPinDots", `value = "${PIN}"`);
  await evalOn(app, "addFlowShow", "clicked()");
  await until(app, "flow.step === 2 && flow.phase === 'input'", "the card's accounts", 90000, addFlow);
  await addFlow(app, "flow.toggle(flow.rows[0], true); flow.toggle(flow.rows[1], true); true");
  await evalOn(app, "addFlowToNames", "clicked()");
  await evalOn(app, "addFlowKeep", "clicked()");
  await until(app, "flow.phase === 'success'", "the accounts added", 90000, addFlow);
  await evalOn(app, "addFlowDone", "clicked()");
  await until(app, "root.rowsOf(root.visibleIdentified[0]).length >= 2", "the wallet's two accounts", 30000);
  const ids = () => view(app, "JSON.stringify(root.rowsOf(root.visibleIdentified[0]).map(function (r) { return r.id }))").then(JSON.parse);
  const before = await ids();
  const walletId = await view(app, "root.visibleIdentified[0].id");
  const press = async (name) => {
    const o = ((await app.findByProperty("objectName", name)).matches ?? [])[0];
    if (!o) throw new Error(`no ${name}`);
    await app.inspector.send("click", { objectId: o.id });
  };
  // The second account's trash button: it asks, and nothing is removed yet.
  await press("wallet0_Account_1_Remove");
  await new Promise((r) => setTimeout(r, 3000));
  if (JSON.stringify(await ids()) !== JSON.stringify(before)) throw new Error(`removed before it asked: ${JSON.stringify(await ids())}`);
  try { await until(app, "removeAccountSheet.opened", "the Remove dialog", 3000); }
  catch (e) { throw new Error(`Remove did not ask first: ${e.message}`); }
  const what = await evalOn(app, "removeAccountWhat", "visible && text.indexOf('Nothing on the card changes') >= 0");
  if (what !== true) throw new Error("it does not say what Remove does");
  const target = JSON.parse(await view(app, "JSON.stringify({ wallet: removeAccountSheet.walletId, account: removeAccountSheet.accountId })"));
  if (target.wallet !== walletId || target.account !== before[1]) throw new Error(`it would remove ${JSON.stringify(target)}, not ${before[1]} of ${walletId}`);
  // Cancel keeps it.
  await press("cancelRemoveAccount");
  await until(app, "!removeAccountSheet.visible", "the dialog closed", 5000);
  await new Promise((r) => setTimeout(r, 1000));
  if (JSON.stringify(await ids()) !== JSON.stringify(before)) throw new Error(`Cancel removed it: ${JSON.stringify(await ids())}`);
  // The dialog's Remove removes that account and no other.
  await press("wallet0_Account_1_Remove");
  await until(app, "removeAccountSheet.opened", "the Remove dialog again", 3000);
  await press("confirmRemoveAccount");
  await until(app, "!removeAccountSheet.visible", "the dialog closed once removed", 30000);
  let after = [];
  await app.waitFor(async () => {
    after = await ids();
    if (after.includes(before[1]) || !after.includes(before[0])) throw new Error(JSON.stringify(after));
  }, { timeout: 15000, interval: 250, description: `${before[1]} gone and ${before[0]} kept` });
});

// A press outside, or a phone sheet's drag, must not close the dialog while it forgets the wallet.
test("narrow width: the forget dialog stays up while it forgets", async (app) => {
  await view(app, `(function () { ${DIALOGS["forget the wallet"].open}; return true })()`);
  await until(app, "forgetSheet.opened", "the forget dialog open", 5000);
  const policy = await view(app, "forgetSheet.working = true; forgetSheet.closePolicy === Popup.NoAutoClose");
  await view(app, "forgetSheet.working = false; forgetSheet.close()");
  if (policy !== true) throw new Error("it closes on a press outside while it forgets");
});

run();
