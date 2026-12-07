// On a desktop the dialogs keep the arrangement they had before the phone-width work: the design
// system's layouts change only what a phone's width needs. And a label that toggles answers taps on
// its text only, not on the rest of the line a layout stretches it across. ui-tests run with a
// simulated Keycard in a reader and an emulated Shell (see flake.nix). Run with
// `nix run .#ui-tests`.
import { resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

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
const admin = (app, expression) => evalOn(app, "adminReadingCard", expression);
const addFlow = (app, expression) => evalOn(app, "addFlowBack", expression);

async function until(app, expression, description, timeout = 30000, on = view) {
  let last;
  await app.waitFor(async () => {
    last = await on(app, expression);
    if (last !== true) throw new Error(`${description}: ${last}`);
  }, { timeout, interval: 250, description });
}

// An item's box in the window: { x, y, w, h }.
const box = (app, objectName) => evalOn(app, objectName,
  "(function () { var p = mapToItem(null, 0, 0); return JSON.stringify({ x: p.x, y: p.y, w: width, h: height, visible: visible }) })()")
  .then((s) => JSON.parse(s));

test("desktop: the app and a simulated card's wallet", async (app) => {
  await until(app, "root.ready", "the view and its backend", 60000);
  await until(app, "root.cards.length > 0 && root.visibleIdentified.length > 0", "the simulated card's wallet", 60000);
  const width = await view(app, "root.width");
  if (width < 900) throw new Error(`the view is ${width} px wide, not a desktop's`);
});

// They are 576 px (Add accounts) and 395 px (a card flow) tall on a desktop, in every phase: the
// height stays, while working too, when the footer shows no button. (560 and 380 before their
// buttons moved to the dialog's footer, whose padding is the design system's.)
test("desktop: Add accounts and a card flow keep their heights, working too", async (app) => {
  await view(app, "root.openAdd(root.visibleIdentified[0])");
  await until(app, "addSheet.opened", "the flow open", 5000);
  const add = await view(app, "addSheet.height");
  await addFlow(app, `flow.phase = "working"; true`);
  await new Promise((r) => setTimeout(r, 300));
  const addWorking = await view(app, "addSheet.height");
  await addFlow(app, `flow.phase = "input"; true`);
  await view(app, "addSheet.close()");
  await until(app, "!addSheet.visible", "the flow closed", 5000);
  await view(app, "adminSheet.preferredCard = root.cards[0].adminId; areaTabs.currentIndex = 1");
  await until(app, "admin.stateKnown && admin.actionGroups.length > 0", "the card's actions", 30000, admin);
  await admin(app, `admin.action = "change_pin"`);
  await until(app, "cardFlow.opened", "the change_pin flow open", 5000, admin);
  const card = await admin(app, "cardFlow.height");
  await evalOn(app, "cardFlowPin", `flow.phase = "working"; true`);
  await new Promise((r) => setTimeout(r, 300));
  const cardWorking = await admin(app, "cardFlow.height");
  await evalOn(app, "cardFlowPin", `flow.phase = "input"; true`);
  await admin(app, "cardFlow.close()");
  await until(app, "!cardFlow.visible", "the flow closed", 5000, admin);
  await view(app, "areaTabs.currentIndex = 0");
  const got = JSON.stringify({ add, addWorking, card, cardWorking });
  if ([add, addWorking].some((h) => Math.abs(h - 576) > 1) || [card, cardWorking].some((h) => Math.abs(h - 395) > 1))
    throw new Error(`heights ${got}`);
});

// It was one row: Previous, the page, how many are picked, Next.
test("desktop: choosing accounts, the count is on the pager's line", async (app) => {
  await view(app, "root.openAdd(root.visibleIdentified[0])");
  await until(app, "addSheet.opened", "the flow open", 5000);
  await evalOn(app, "coinEthereum", "clicked()");
  await evalOn(app, "addFlowContinue", "clicked()");
  await evalOn(app, "addPinDots", `value = "${PIN}"`);
  await evalOn(app, "addFlowShow", "clicked()");
  await until(app, "flow.step === 2 && flow.phase === 'input'", "the card's accounts", 90000, addFlow);
  await addFlow(app, "flow.toggle(flow.rows[0], true); flow.toggle(flow.rows[1], true); true");
  try {
    let line;
    await app.waitFor(async () => {
      const [count, previous, next] = [await box(app, "selectedCount"), await box(app, "previousAccounts"), await box(app, "nextAccounts")];
      line = JSON.stringify({ count, previous, next });
      const mid = count.y + count.h / 2;
      if (!count.visible || mid < previous.y || mid > previous.y + previous.h)
        throw new Error(`not on the line of Previous: ${line}`);
      if (count.x < previous.x + previous.w || count.x + count.w > next.x)
        throw new Error(`not between Previous and Next: ${line}`);
    }, { timeout: 4000, interval: 250, description: "the count beside the page" });
  } finally {
    await view(app, "addSheet.close()");
    await until(app, "!addSheet.visible", "the flow closed", 5000);
  }
});

// It was Unblock PIN (when the PIN is blocked), then Close, both at the end of the footer.
test("desktop: a failed card flow has Close at the end, after Unblock PIN", async (app) => {
  await view(app, "adminSheet.preferredCard = root.cards[0].adminId; areaTabs.currentIndex = 1");
  await until(app, "admin.stateKnown && admin.actionGroups.length > 0", "the card's actions", 30000, admin);
  await admin(app, `admin.action = "change_pin"`);
  await until(app, "cardFlow.opened", "the change_pin flow open", 5000, admin);
  try {
    for (const blocked of [true, false]) {
      await evalOn(app, "cardFlowPin", `flow.pinBlocked = ${blocked}; flow.errorMsg = "The PIN is blocked."; flow.phase = "error"; true`);
      let line;
      await app.waitFor(async () => {
        const close = await box(app, "cardFlowClose");
        const dialog = await admin(app, "(function () { var p = cardFlow.body.mapToItem(null, 0, 0); return JSON.stringify({ x: p.x, w: cardFlow.body.width }) })()").then(JSON.parse);
        line = JSON.stringify({ blocked, close, dialog });
        if (!close.visible || Math.abs(close.x + close.w - (dialog.x + dialog.w)) > 1) throw new Error(`Close is not at the end: ${line}`);
        if (blocked) {
          const unblock = await box(app, "cardFlowUnblock");
          if (!unblock.visible || unblock.x + unblock.w > close.x || Math.abs(unblock.y - close.y) > 1)
            throw new Error(`Unblock PIN is not just before Close: ${JSON.stringify(unblock)} ${line}`);
        }
      }, { timeout: 4000, interval: 250, description: "the failure's buttons" });
    }
  } finally {
    await admin(app, "cardFlow.close()");
    await until(app, "!cardFlow.visible", "the flow closed", 5000, admin);
    await view(app, "areaTabs.currentIndex = 0");
  }
});

// Advanced's label toggles the group, and a layout stretches a label across its line: a tap on the
// empty rest of the line must not toggle it.
test("desktop: a tap beside Advanced, on the empty rest of its line, does nothing", async (app) => {
  await view(app, "adminSheet.preferredCard = root.cards[0].adminId; areaTabs.currentIndex = 1");
  await until(app, "admin.stateKnown && admin.actionGroups.length > 0", "the card's actions", 30000, admin);
  await admin(app, "admin.advancedOpen = false");
  try {
    // A probe over the line past the label's text, in the view: a click at its centre reaches
    // whatever is under it, as a person's tap would.
    const line = await evalOn(app, "adminAdvancedToggle", `(function () {
      var view = parent; while (view && view.objectName !== "keycardRoot") view = view.parent;
      // The line is the Administration column's: the group's own column is as wide as what shows.
      var column = parent.parent, p = mapToItem(view, 0, 0);
      var from = p.x + Math.ceil(implicitWidth) + 24, to = column.mapToItem(view, column.width, 0).x;
      var probe = Qt.createQmlObject('import QtQuick; Item { objectName: "advancedLineProbe" }', view, "advancedLineProbe");
      probe.x = from; probe.y = p.y; probe.width = Math.max(0, to - from); probe.height = height;
      return JSON.stringify({ label: Math.round(width), text: Math.ceil(implicitWidth), probe: Math.round(probe.width) });
    })()`);
    if (JSON.parse(line).probe < 80) throw new Error(`no empty rest of the line to tap: ${line}`);
    const probe = ((await app.findByProperty("objectName", "advancedLineProbe")).matches ?? [])[0];
    await app.inspector.send("click", { objectId: probe.id });
    await new Promise((r) => setTimeout(r, 500));
    if (await admin(app, "admin.advancedOpen") !== false) throw new Error(`a tap beside the label opened Advanced: ${line}`);
    // The label itself still toggles it.
    const label = ((await app.findByProperty("objectName", "adminAdvancedToggle")).matches ?? [])[0];
    await app.inspector.send("click", { objectId: label.id });
    await until(app, "admin.advancedOpen === true", "Advanced opened by its label", 3000, admin);
  } finally {
    await view(app, `(function () { for (var i = 0; i < root.children.length; i++) if (root.children[i].objectName === "advancedLineProbe") root.children[i].destroy(); return true })()`);
    await admin(app, "admin.advancedOpen = false");
    await view(app, "areaTabs.currentIndex = 0");
  }
});

// The same for the trust dialog's attestation: a checkbox checks on a tap anywhere in its box. The
// simulated card is certified, so the test shows the line itself.
test("desktop: a tap beside the trust dialog's attestation, on the empty rest of its line, doesn't check it", async (app) => {
  await view(app, "trustSheet.open()");
  await until(app, "trustSheet.opened", "the trust dialog open", 5000);
  try {
    // As with a card under review: its identity on a line of its own, as wide as the dialog.
    await evalOn(app, "untrustedIdentity", `visible = true; text = "Its identity: ${"0a1b2c3d ".repeat(8).trim()}"; true`);
    await evalOn(app, "trustOwnCard", "visible = true; checked = false; true");
    // Where the dialog has laid the line out: it moves once, as the dialog grows to hold it.
    const at = () => evalOn(app, "trustOwnCard", "JSON.stringify([mapToItem(review.parent, 0, 0), width, height])");
    let last = await at();
    await app.waitFor(async () => {
      await new Promise((r) => setTimeout(r, 250));
      const now = await at();
      if (now !== last) { last = now; throw new Error(`moving: ${now}`); }
    }, { timeout: 5000, interval: 0, description: "the attestation's line laid out" });
    const line = await evalOn(app, "trustOwnCard", `(function () {
      // In the view, which the dialog is placed in.
      var column = parent, view = review.parent, p = mapToItem(view, 0, 0);
      var from = p.x + Math.ceil(implicitWidth) + 24, to = column.mapToItem(view, column.width, 0).x;
      var probe = Qt.createQmlObject('import QtQuick; Item { objectName: "trustLineProbe" }', view, "trustLineProbe");
      probe.x = from; probe.y = p.y; probe.width = Math.max(0, to - from); probe.height = height;
      return JSON.stringify({ box: Math.round(width), text: Math.ceil(implicitWidth), probe: Math.round(probe.width) });
    })()`);
    if (JSON.parse(line).probe < 80) throw new Error(`no empty rest of the line to tap: ${line}`);
    const probe = ((await app.findByProperty("objectName", "trustLineProbe")).matches ?? [])[0];
    await app.inspector.send("click", { objectId: probe.id });
    await new Promise((r) => setTimeout(r, 500));
    if (await evalOn(app, "trustOwnCard", "checked") !== false) throw new Error(`a tap beside the label checked it: ${line}`);
    // The box and its label still check it.
    const own = ((await app.findByProperty("objectName", "trustOwnCard")).matches ?? [])[0];
    await app.inspector.send("click", { objectId: own.id });
    await until(app, "checked === true", "the attestation checked by its label", 3000, (a, e) => evalOn(a, "trustOwnCard", e));
  } finally {
    await view(app, `(function () { for (var i = 0; i < root.children.length; i++) if (root.children[i].objectName === "trustLineProbe") root.children[i].destroy(); return true })()`);
    await evalOn(app, "trustOwnCard", "checked = false; visible = Qt.binding(function () { return review.reviewing }); true");
    await evalOn(app, "untrustedIdentity", `visible = Qt.binding(function () { return review.reviewing });
      text = Qt.binding(function () { return review.reviewing ? "Its identity: " + review.grouped(review.reviewIdentity) : "" }); true`);
    await view(app, "trustSheet.close()");
    await until(app, "!trustSheet.visible", "the trust dialog closed", 5000);
  }
});

run();
