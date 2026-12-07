// What another repository has to change before this app works as it should, one test each. FAILS
// until they land, so it runs only when asked, and a new regression never hides behind it:
// `KEYCARD_UPSTREAM_TESTS=1 nix run .#ui-tests`. ui-tests run with a simulated Keycard in a reader
// and an emulated Shell (see flake.nix).
//
// logos-account-kit's WalletCard (vendored in src/qml/accountkit, which CI keeps identical to the
// kit) puts a device strip's action beside its text however narrow the card is: at a phone's width
// "Card administration" passes the card's edge. The fix is a kit change (LogosItemLayout for the
// strip and the locked row), then scripts/vendor.sh here.
import { resolve } from "node:path";

const root = process.env.LOGOS_QT_MCP || new URL("../result-mcp", import.meta.url).pathname;
const { test, run } = await import(resolve(root, "test-framework/framework.mjs"));

// Evaluated in the context of the object, so the view's ids resolve.
async function evalOn(app, objectName, expression) {
  const match = ((await app.findByProperty("objectName", objectName)).matches ?? [])[0];
  if (!match) throw new Error(`no ${objectName}`);
  const res = await app.inspector.send("evaluate", { objectId: match.id, expression });
  if (res.error) throw new Error(res.error);
  return res.result;
}

if (process.env.KEYCARD_UPSTREAM_TESTS !== "1") {
  console.log("  \x1b[33m○\x1b[0m upstream-blocked.mjs skipped: it fails until logos-account-kit's WalletCard moves a "
              + "device strip's action under its text at a phone's width. KEYCARD_UPSTREAM_TESTS=1 runs it.");
} else {
  test("upstream: the view, its backend and the simulated card are up", async (app) => {
    await app.waitFor(async () => {
      if (await evalOn(app, "keycardRoot", "root.ready && root.cards.length > 0") !== true) throw new Error("not yet");
    }, { timeout: 60000, interval: 500, description: "the view, its backend and a card in the reader" });
  });

  test("upstream account kit: at a phone's width nothing passes a wallet card's edge", async (app) => {
    const wide = await evalOn(app, "keycardRoot", "root.width");
    await evalOn(app, "keycardRoot", "root.anchors.fill = undefined; root.width = 290");
    let past = "[]";
    try {
      await app.waitFor(async () => {
        past = await evalOn(app, "keycardRoot", `(function () {
          var out = []
          function walk(it, box) {
            if (!it || !it.visible || it.width <= 0) return
            var right = it.mapToItem(null, 0, 0).x + it.width
            if (it.parent && it.parent.contentItem === it && it.parent.contentX !== undefined) {
              for (var c = 0; c < it.children.length; c++) walk(it.children[c], box)
              return
            }
            if (box && right > box.right + 1) { out.push((it.objectName || String(it).replace(/\\(0x.*$/, "")) + " to " + Math.round(right) + " past " + box.name + " " + Math.round(box.right)); return }
            var inner = /^wallet\\d+_Card$/.test(it.objectName || "") ? { name: it.objectName, right: right } : box
            for (var i = 0; i < it.children.length; i++) walk(it.children[i], inner)
          }
          walk(root, null)
          return JSON.stringify(out)
        })()`);
        if (JSON.parse(past).length) throw new Error(past);
      }, { timeout: 4000, interval: 250, description: "the wallet cards' parts inside them" });
    } finally {
      await evalOn(app, "keycardRoot", `root.width = ${wide}; root.anchors.fill = root.parent`);
    }
  });
}

run();
