import QtQuick 2.15
import QtQuick.Controls 2.15
import QtQuick.Layouts 1.15
import Logos.Controls
import Logos.Layouts
import Logos.Theme
import "errors.js" as Errors

// Add accounts, as a guided one-step-per-screen flow matching the administration CardFlow: a title
// line that keeps the wallet + connection in view, a centred "Step N of 4" header, one concern per
// screen, a fixed modal size, and a working / success / error phase. It is not an `administer` flow
// (it reads public keys from the device and commits a selection), so it keeps its own small state
// machine rather than riding CardFlow's plan machine, but it reuses the same chrome and PinDots.
//
// Steps: 1 Choose accounts (type + first index) · 2 Authorise (card PIN as circles, or unlock on the
// Shell; pairing folds in here when a 3.x card needs it) · 3 Select (a page read from the device,
// with pagination) · 4 Name. Preview and commit go through backend.addAccounts; the outcome arrives
// on the polled `exporting` state, so a page read / commit shows the working phase and advances when
// the device answers.
LogosDialog {
    id: flow
    objectName: "addAccountsDialog"

    // Live state, bound from the view.
    property var backend: null
    property bool ready: false
    property string walletId: ""
    property var wallet: null
    property string walletName: "Wallet"
    property var connection: null
    property var connections: []
    property bool shell: false
    property var card: null
    // The card's id. `card` is re-parsed on every cards() refresh, so a swap is read from this.
    property string cardKey: ""
    property string reader: ""
    property bool needsPairing: false
    property bool connected: false
    property bool working: false
    property var exporting: ({})
    signal finished()
    // The card was asked for its PIN and refused: its retry counts may have changed.
    signal cardRefused()

    // 0 choose · 1 authorise · 2 select · 3 name
    property int step: 0
    property string phase: "input"      // input | working | success | error
    property int from: 0
    property var rows: []
    property var selected: []
    property var names: ({})
    property string notice: ""
    property string asked: ""            // "preview" | "keep" | ""
    property string workingText: ""
    property bool pairing: false
    // Choose-accounts config.
    property int coinIdx: 0              // 0 Ethereum · 1 Bitcoin
    property int scriptIdx: 0            // 0 Native SegWit · 1 Taproot
    property int networkIdx: 0           // 0 Bitcoin · 1 Test networks
    property string firstIndexText: "0"

    // A Shell skips the authorise step (nothing to enter; it asks on its own screen): three steps.
    readonly property int stepCount: flow.shell ? 3 : 4
    readonly property int stepNumber: flow.shell && flow.step > 1 ? flow.step : flow.step + 1
    readonly property string family: coinIdx === 0 ? "evm" : scriptIdx === 0 ? "bitcoin" : "bitcoin_taproot"
    readonly property string chain: networkIdx === 0 ? "main" : "test"
    // A Shell exports the EVM xpub once a connection and the module derives the addresses
    // (logos-keycard-shell-module#14), so EVM pages are five again. Bitcoin accounts are hardened:
    // each still needs its own export on the Shell, so those stay one at a time.
    readonly property bool shellPerKey: flow.shell && flow.family !== "evm"
    readonly property int pageSize: flow.shellPerKey ? 1 : 5
    readonly property bool taprootOk: flow.shell || (flow.card && flow.card.taproot)
    readonly property bool canPreview: flow.ready && flow.connected && !flow.needsPairing && !flow.working
                                       && flow.asked === "" && (flow.shell || pinDots.valid)
    // Why the step's button is off, once the person has typed something it can't take.
    readonly property string hint: flow.phase !== "input" ? ""
        : flow.step === 0 && !firstIndex.textInput.acceptableInput ? "Type the first index as a whole number, 0 or more."
        : flow.step === 1 && !flow.shell && !flow.needsPairing && pinDots.value.length > 0 && !pinDots.valid
            ? "Type all " + pinDots.count + " digits of the PIN."
        : ""
    readonly property var stepTitles: ["Choose accounts", "Authorise", "Select accounts", "Name accounts"]
    readonly property var stepDescs: [
        "Pick the account type and where to start. Only public information leaves the device.",
        flow.shell ? "Unlock the wallet on your Shell and confirm the public-key requests on its screen."
                   : (flow.needsPairing ? "This card needs pairing before it can show accounts."
                                        : "Enter the card's PIN. Only public keys leave the card."),
        "Choose the accounts to add. Already-added accounts are marked.",
        "Name each account, or leave it empty to show its kind and address."
    ]

    function route(c) { return !c ? "" : c.transport === "shell" ? "shell:" + c.serial + ":" : c.id }
    function shortId(id) { var s = (id || "").split(":").pop(); return s.length > 16 ? s.slice(0,8) + "…" + s.slice(-8) : s }
    function familyWords(f) { return f === "evm" ? "Ethereum" : f === "bitcoin" ? "Bitcoin · Native SegWit" : "Bitcoin · Taproot" }
    function connLabel(c) { return !c ? "" : c.transport === "shell" ? "Shell " + shortId(c.serial) : "Reader " + shortId(c.id) }

    function entry(family, chain, index, label) {
        var e = { family: family, account: index }
        if (family !== "evm") e.chain = chain
        if (label) e.label = label
        return e
    }
    function rowKey(r) { return r.family + ":" + r.chain + ":" + r.index }
    function chosen(key) { return flow.selected.some(function (r) { return r.key === key }) }
    function toggle(r, on) {
        var copy = flow.selected.filter(function (s) { return s.key !== r.key })
        if (on) copy.push(r)
        flow.selected = copy
    }
    function present(a) {
        return ((flow.wallet && flow.wallet.accounts) || []).some(function (b) {
            return a.id === b.id || (b.sources || []).some(function (o) { return o.id === a.id })
        })
    }
    function shown(accounts) {
        return accounts.map(function (a) {
            var r = { family: a.family, chain: a.family === "evm" ? "" : (a.chain || flow.chain),
                      index: parseInt((a.path || "").split("/").pop()), path: a.path || "",
                      address: (a.preview || {}).address || a.address || "", present: flow.present(a) }
            r.key = flow.rowKey(r)
            return r
        })
    }
    function preview(start) {
        flow.from = Math.max(0, start)
        var entries = []
        for (var i = 0; i < flow.pageSize; i++) entries.push(flow.entry(flow.family, flow.chain, flow.from + i, ""))
        flow.run("preview", { entries: entries, preview: true }, pinDots.value)
    }
    function keep() {
        var entries = flow.selected.map(function (r) { return flow.entry(r.family, r.chain, r.index, (flow.names[r.key] || "").trim()) })
        flow.run("keep", { entries: entries, fromPreview: true }, "")
    }
    function run(what, request, secret) {
        flow.notice = ""; flow.asked = what
        flow.workingText = what === "keep" ? "Adding the accounts…"
                         : flow.shell ? "Confirm the public-key requests on the Shell…"
                                      : "Reading the card's accounts…"
        flow.phase = "working"
        logos.watch(flow.backend.addAccounts(flow.walletId, flow.route(flow.connection), JSON.stringify(request), secret), function (ok) {
            // The real outcome arrives on the exporting state; a false here is a dispatch failure.
            if (!ok && flow.asked === what) {
                flow.asked = ""; flow.phase = "input"
                flow.notice = Errors.human(flow.backend ? flow.backend.lastError : "") || "The device did not answer."
            }
        }, function () {
            if (flow.asked === what) { flow.asked = ""; flow.notice = "The Keycard app did not answer. Try again."; flow.phase = "input" }
        })
    }
    function doPair(secret) {
        flow.pairing = true
        flow.notice = ""
        logos.watch(flow.backend.pair(flow.reader, secret), function (ok) {
            flow.pairing = false; pairField.text = ""
            // Refused: say why here, as the backend gave it then; the page behind does not show it.
            if (!ok) flow.notice = Errors.human(flow.backend ? flow.backend.lastError : "") || "The card was not paired."
        }, function () { flow.pairing = false; pairField.text = ""; flow.notice = "The Keycard app did not answer. Try again." })
    }
    function clearRows() { flow.rows = []; flow.selected = [] }

    onExportingChanged: {
        if (flow.phase !== "working" || flow.asked === "") return
        var st = (flow.exporting && flow.exporting.state) || ""
        if (st === "failed") {
            var wasF = flow.asked; flow.asked = ""
            flow.notice = Errors.human(flow.exporting && flow.exporting.error) || "The device did not answer."
            flow.phase = "input"
            // A failed preview drops the PIN, so one more click can't resend a wrong one.
            if (wasF === "preview" && !flow.shell) { pinDots.clear(); flow.cardRefused() }
            // preview fail → back to authorise (a Shell has none: back to choose); commit fail → back to name
            flow.step = wasF === "preview" ? (flow.shell ? 0 : 1) : 3
            return
        }
        if (st !== "done") return
        var was = flow.asked; flow.asked = ""
        if (was === "preview") { flow.rows = flow.shown((flow.exporting && flow.exporting.accounts) || []); flow.step = 2; flow.phase = "input" }
        else { flow.phase = "success" }
    }

    title: ""
    // Placed in the view: centred, or a sheet across its bottom when the view is phone-wide. Its
    // steps have a fixed height and its footer the same room (below), so the modal never changes
    // size. The body scrolls where the view is shorter, as a phone's with its keyboard up; the
    // footer stays.
    preferredWidth: 480
    closePolicy: flow.phase === "working" ? Popup.NoAutoClose : Popup.CloseOnEscape
    onOpened: {
        flow.step = 0; flow.from = 0; flow.rows = []; flow.selected = []; flow.names = ({})
        flow.notice = ""; flow.asked = ""; flow.phase = "input"; flow.pairing = false
        flow.coinIdx = 0; flow.scriptIdx = 0; flow.networkIdx = 0; flow.firstIndexText = "0"
        pinDots.clear(); pairField.text = ""
    }
    onClosed: { pinDots.clear(); pairField.text = ""; flow.rows = []; flow.selected = []; flow.names = ({}); flow.asked = ""; flow.notice = ""; flow.finished() }
    // On the PIN step the PIN row takes the keyboard, as CardFlow's steps do: reaching it, and coming
    // back to it after a wrong PIN, so typing works without clicking the circles first.
    function focusPin() {
        if (flow.opened && flow.step === 1 && flow.phase === "input" && !flow.shell && !flow.needsPairing)
            Qt.callLater(pinDots.forceActive)
    }
    onStepChanged: focusPin()
    onPhaseChanged: focusPin()
    onNeedsPairingChanged: focusPin()
    // If the active card is swapped while the dialog is open, drop the entered secret and any read page.
    onCardKeyChanged: if (flow.opened) { pinDots.clear(); pairField.text = ""; flow.clearRows() }

    body: ColumnLayout {
        spacing: Theme.spacing.medium

        // Title line: the flow name, and the wallet + connection beside it, or under it when narrow.
        // Persists across every phase.
        LogosItemLayout {
            objectName: "addFlowTitleLine"
            Layout.fillWidth: true
            spacing: Theme.spacing.small
            LogosText { text: "Add accounts"; color: Theme.palette.text; font.weight: Theme.typography.weightBold; font.pixelSize: Theme.typography.subtitleText }
            meta: LogosText {
                Layout.alignment: Qt.AlignVCenter
                Layout.fillWidth: true
                Layout.maximumWidth: Math.ceil(implicitWidth)
                horizontalAlignment: Text.AlignRight
                elide: Text.ElideRight; textFormat: Text.PlainText
                text: flow.walletName + (flow.connection ? "  ·  " + flow.connLabel(flow.connection) : "")
                color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText
            }
        }

        // One fixed-height body: every phase lives inside it so the modal never changes size.
        Item {
            id: stepBody
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.preferredHeight: 441 + flow.footerSlack

            // Input phase — a centred step header, then the step's one concern.
            ColumnLayout {
                visible: flow.phase === "input"
                anchors.fill: parent
                spacing: Theme.spacing.medium

                // Step header (step N of M, title, description) — centred, like the admin flows.
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: Theme.spacing.large
                    spacing: Theme.spacing.tiny
                    LogosText { Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; text: "Step " + flow.stepNumber + " of " + flow.stepCount; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                    LogosText { Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; text: flow.stepTitles[flow.step]; color: Theme.palette.text; font.weight: Theme.typography.weightBold; font.pixelSize: Theme.typography.subtitleText }
                    LogosText { Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap; text: flow.stepDescs[flow.step]; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                }

                // The step body fills the rest; each step's content is centred within it.
                Item {
                    Layout.fillWidth: true
                    Layout.fillHeight: true

                    // STEP 0 — choose account type + first index.
                    ColumnLayout {
                        visible: flow.step === 0
                        anchors.centerIn: parent
                        width: Math.min(parent.width, 320)
                        spacing: Theme.spacing.small

                        LogosText { text: "Account type"; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                        RowLayout {
                            spacing: Theme.spacing.large
                            LogosRadioButton { objectName: "coinEthereum"; text: "Ethereum"; checked: flow.coinIdx === 0; onClicked: { flow.coinIdx = 0; flow.clearRows() } }
                            LogosRadioButton { objectName: "coinBitcoin"; text: "Bitcoin"; checked: flow.coinIdx === 1; onClicked: { flow.coinIdx = 1; flow.clearRows() } }
                        }

                        // Bitcoin sub-options (script + network), shown only for Bitcoin.
                        ColumnLayout {
                            visible: flow.coinIdx === 1
                            Layout.fillWidth: true; Layout.topMargin: Theme.spacing.tiny
                            spacing: Theme.spacing.tiny
                            LogosText { text: "Address type"; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                            RowLayout {
                                spacing: Theme.spacing.large
                                LogosRadioButton { text: "Native SegWit"; checked: flow.scriptIdx === 0; onClicked: { flow.scriptIdx = 0; flow.clearRows() } }
                                LogosRadioButton { text: "Taproot"; visible: flow.taprootOk; checked: flow.scriptIdx === 1; onClicked: { flow.scriptIdx = 1; flow.clearRows() } }
                            }
                            LogosText { Layout.topMargin: Theme.spacing.tiny; text: "Network"; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                            RowLayout {
                                spacing: Theme.spacing.large
                                LogosRadioButton { text: "Bitcoin"; checked: flow.networkIdx === 0; onClicked: { flow.networkIdx = 0; flow.clearRows() } }
                                LogosRadioButton { text: "Test networks"; checked: flow.networkIdx === 1; onClicked: { flow.networkIdx = 1; flow.clearRows() } }
                            }
                        }

                        RowLayout {
                            Layout.fillWidth: true; Layout.topMargin: Theme.spacing.small
                            LogosText { text: "First index" }
                            LogosTextField {
                                id: firstIndex; objectName: "firstIndex"
                                Layout.fillWidth: true; text: flow.firstIndexText
                                validator: IntValidator { bottom: 0; top: 2147483643 }
                                onTextChanged: { flow.firstIndexText = text; flow.clearRows() }
                            }
                        }
                        LogosText {
                            Layout.fillWidth: true; wrapMode: Text.WrapAnywhere
                            text: flow.coinIdx === 0 ? "m/44'/60'/0'/0/index"
                                                     : "m/" + (flow.scriptIdx === 0 ? "84" : "86") + "'/" + (flow.networkIdx === 0 ? "0" : "1") + "'/index'"
                            color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText
                        }
                    }

                    // STEP 1 — authorise: Shell unlock, card pairing, or card PIN.
                    Item {
                        visible: flow.step === 1
                        anchors.fill: parent

                        // Shell: nothing to type; the footer's "Show accounts" sends the request.
                        ColumnLayout {
                            visible: flow.shell
                            anchors.centerIn: parent; width: Math.min(parent.width, 340)
                            spacing: Theme.spacing.small
                            LogosText {
                                Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap
                                text: flow.shellPerKey
                                      ? "Press Show accounts, then confirm each public-key request on the Shell. Bitcoin accounts are shown one at a time, each confirmed on the Shell; use Next for more."
                                      : "Press Show accounts, then confirm the public-key requests on the Shell. While it stays connected, Next shows more accounts with no further confirmations."
                                color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText
                            }
                        }

                        // Card needing pairing: a pairing password + "use the default" prefill.
                        ColumnLayout {
                            visible: !flow.shell && flow.needsPairing
                            anchors.centerIn: parent; width: Math.min(parent.width, 320)
                            spacing: Theme.spacing.small
                            LogosTextField {
                                id: pairField; objectName: "pairingField"
                                Layout.fillWidth: true
                                echoMode: (pairDefault.checked) ? TextInput.Normal : TextInput.Password
                                readOnly: pairDefault.checked
                                placeholderText: "Pairing password"
                            }
                            LogosCheckbox {
                                id: pairDefault; objectName: "pairingDefault"
                                text: "Use the default Keycard pairing password"
                                onToggled: pairField.text = checked ? "KeycardDefaultPairing" : ""
                            }
                        }

                        // Card, paired: PIN as circles.
                        PinDots {
                            id: pinDots
                            objectName: "addPinDots"
                            visible: !flow.shell && !flow.needsPairing
                            anchors.centerIn: parent
                            count: 6
                            onEntered: function (v) { if (flow.canPreview) flow.preview(Number(flow.firstIndexText)) }
                            onEdited: if (flow.notice) flow.notice = ""
                        }

                        LogosText {
                            visible: !flow.connected
                            anchors.horizontalCenter: parent.horizontalCenter
                            anchors.bottom: parent.bottom
                            text: "Connect this wallet to continue."; color: Theme.palette.error; font.pixelSize: Theme.typography.secondaryText
                        }
                    }

                    // STEP 2 — select accounts (a device-read page, with pagination).
                    ColumnLayout {
                        visible: flow.step === 2
                        anchors.fill: parent
                        spacing: Theme.spacing.small
                        LogosScrollView {
                            id: selectScroll
                            Layout.fillWidth: true; Layout.fillHeight: true
                            contentWidth: availableWidth
                            ColumnLayout {
                                width: selectScroll.availableWidth
                                spacing: Theme.spacing.small
                                Repeater {
                                    model: flow.rows
                                    // One tappable block per account, styled like the wallet-view account rows
                                    // (same background + hover). Tapping anywhere on the block toggles its box.
                                    delegate: Rectangle {
                                        required property var modelData
                                        required property int index
                                        readonly property bool canToggle: !flow.working && !modelData.present && (flow.chosen(modelData.key) || flow.selected.length < 20)
                                        Layout.fillWidth: true
                                        radius: Theme.spacing.radiusMedium
                                        // The dialog itself is backgroundSecondary, so each block uses a
                                        // darker inset fill + a border to read as its own card.
                                        color: modelData.present ? Theme.palette.backgroundMuted
                                               : rowHover.hovered ? Theme.palette.backgroundTertiary : Theme.palette.background
                                        border.width: Theme.size.borderWidth
                                        border.color: rowHover.hovered ? Theme.palette.border : Theme.palette.borderSubtle
                                        Behavior on color { ColorAnimation { duration: 120 } }
                                        opacity: modelData.present ? 0.6 : 1.0
                                        implicitHeight: rowInner.implicitHeight + 2 * Theme.spacing.small
                                        HoverHandler { id: rowHover; enabled: parent.canToggle }
                                        TapHandler { enabled: parent.canToggle; onTapped: flow.toggle(modelData, !flow.chosen(modelData.key)) }
                                        RowLayout {
                                            id: rowInner
                                            anchors.left: parent.left; anchors.right: parent.right
                                            anchors.verticalCenter: parent.verticalCenter
                                            anchors.leftMargin: Theme.spacing.medium; anchors.rightMargin: Theme.spacing.medium
                                            spacing: Theme.spacing.small
                                            // The box is a visual indicator; the whole block is the hit area.
                                            LogosCheckbox {
                                                objectName: "selectAccount_" + index
                                                enabled: false; opacity: 1.0
                                                checked: flow.chosen(modelData.key) || modelData.present
                                            }
                                            ColumnLayout {
                                                Layout.fillWidth: true; spacing: 2
                                                LogosText { text: "Index " + modelData.index + (modelData.present ? "  ·  Already added" : ""); color: modelData.present ? Theme.palette.textSecondary : Theme.palette.text }
                                                LogosText { Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; textFormat: Text.PlainText; text: modelData.address || "Address unavailable"; font.pixelSize: Theme.typography.secondaryText }
                                                LogosText { Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; color: Theme.palette.textTertiary; text: modelData.path; font.pixelSize: Theme.typography.secondaryText }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        // Previous, the page and how many are picked, Next; the count under the page when narrow.
                        LogosItemLayout {
                            objectName: "accountPager"
                            Layout.fillWidth: true
                            spacing: Theme.spacing.small
                            // The page is a short range: the count stays beside it while both fit.
                            minimumContentWidth: pageRange.implicitWidth
                            leading: LogosButton { objectName: "previousAccounts"; text: "Previous"; enabled: flow.canPreview && flow.from > 0; onClicked: flow.preview(Math.max(0, flow.from - flow.pageSize)) }
                            LogosText { id: pageRange; text: flow.pageSize > 1 ? (flow.from + "–" + (flow.from + flow.pageSize - 1)) : ("Index " + flow.from); color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                            meta: LogosText { objectName: "selectedCount"; visible: flow.selected.length > 0; text: flow.selected.length + " selected (up to 20)"; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
                            trailing: LogosButton { objectName: "nextAccounts"; text: "Next"; enabled: flow.canPreview && flow.from < 2147483639; onClicked: flow.preview(flow.from + flow.pageSize) }
                        }
                    }

                    // STEP 3 — name the picks.
                    LogosScrollView {
                        id: nameScroll
                        visible: flow.step === 3
                        anchors.fill: parent
                        contentWidth: availableWidth
                        ColumnLayout {
                            width: nameScroll.availableWidth
                            spacing: Theme.spacing.medium
                            Repeater {
                                model: flow.selected
                                // One block per picked account, each with its own background.
                                delegate: Rectangle {
                                    required property var modelData
                                    required property int index
                                    Layout.fillWidth: true
                                    radius: Theme.spacing.radiusMedium
                                    // The dialog itself is backgroundSecondary; a darker inset fill + a
                                    // border makes each named account read as its own separated block.
                                    color: Theme.palette.background
                                    border.width: Theme.size.borderWidth
                                    border.color: Theme.palette.borderSubtle
                                    implicitHeight: nameInner.implicitHeight + 2 * Theme.spacing.medium
                                    ColumnLayout {
                                        id: nameInner
                                        anchors.left: parent.left; anchors.right: parent.right
                                        anchors.verticalCenter: parent.verticalCenter
                                        anchors.leftMargin: Theme.spacing.medium; anchors.rightMargin: Theme.spacing.medium
                                        spacing: Theme.spacing.small
                                        LogosText {
                                            Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; textFormat: Text.PlainText
                                            text: flow.familyWords(modelData.family) + (modelData.chain === "test" ? " · Test" : "") + "  ·  " + modelData.path + "\n" + modelData.address
                                            color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText
                                        }
                                        LogosTextField {
                                            objectName: "addAccountName_" + index
                                            Layout.fillWidth: true
                                            placeholderText: "Account name (optional)"; textInput.maximumLength: 80
                                            text: flow.names[modelData.key] || ""
                                            onTextChanged: flow.names[modelData.key] = text
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // One reserved, fixed-height line for an error / note, so it never resizes the modal.
                Item {
                    Layout.fillWidth: true
                    Layout.preferredHeight: Theme.spacing.xlarge
                    LogosText {
                        anchors.fill: parent
                        horizontalAlignment: Text.AlignHCenter; verticalAlignment: Text.AlignTop
                        objectName: "addAccountsNotice"
                        wrapMode: Text.WordWrap; elide: Text.ElideRight
                        textFormat: Text.PlainText
                        text: flow.notice || flow.hint
                        color: flow.notice ? Theme.palette.error : Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText
                    }
                }
            }

            // Working — centred.
            ColumnLayout {
                visible: flow.phase === "working"
                anchors.centerIn: parent; width: parent.width
                spacing: Theme.spacing.small
                LogosText { Layout.alignment: Qt.AlignHCenter; text: flow.workingText; color: Theme.palette.text; font.weight: Theme.typography.weightBold }
                LogosText { Layout.alignment: Qt.AlignHCenter; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap; text: flow.shell ? "Keep the Shell connected and approve on its screen." : "Keep the card on the reader until it finishes."; color: Theme.palette.textSecondary; font.pixelSize: Theme.typography.secondaryText }
            }

            // Success — centred.
            ColumnLayout {
                visible: flow.phase === "success"
                anchors.centerIn: parent; width: parent.width
                spacing: Theme.spacing.small
                LogosText { Layout.alignment: Qt.AlignHCenter; text: "Done"; color: Theme.palette.success; font.weight: Theme.typography.weightBold; font.pixelSize: Theme.typography.subtitleText }
                LogosText { Layout.alignment: Qt.AlignHCenter; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; wrapMode: Text.WordWrap; text: "The accounts were added. Apps can now use them; spending still needs the device."; color: Theme.palette.text }
            }
        }
    }

    // The dialog's footer, which stays put while the body scrolls: per phase and step, the way back
    // on the left and the way on at the right.
    leftActions: [
        // Left: Cancel on the first step, Back after.
        LogosButton {
            id: backButton
            objectName: "addFlowBack"
            visible: flow.phase === "input"
            text: flow.step === 0 ? "Cancel" : "Back"
            enabled: !flow.working && !flow.pairing
            // A Shell skips the authorise step, so Back from its account list returns to choose.
            onClicked: {
                if (flow.step === 0) flow.close()
                else { flow.step = flow.shell && flow.step === 2 ? 0 : flow.step - 1; flow.notice = "" }
            }
        }
    ]
    rightActions: [
        // Step 0 → continue to authorise. A Shell has nothing to enter there (it asks on its own
        // screen), so it goes straight to reading the accounts.
        LogosButton {
            objectName: "addFlowContinue"
            visible: flow.phase === "input" && flow.step === 0
            text: flow.shell ? "Show accounts" : "Continue"; variant: LogosButton.Variant.Primary
            enabled: firstIndex.textInput.acceptableInput && (!flow.shell || flow.canPreview)
            onClicked: {
                flow.clearRows()
                if (flow.shell) flow.preview(Number(flow.firstIndexText))
                else flow.step = 1
            }
        },
        // Step 1 → pair (card needing it) or read the first page.
        LogosButton {
            objectName: "addFlowPair"
            visible: flow.phase === "input" && flow.step === 1 && !flow.shell && flow.needsPairing
            text: flow.pairing ? "Pairing…" : "Pair"; variant: LogosButton.Variant.Primary
            enabled: !!pairField.text && !flow.pairing
            onClicked: flow.doPair(pairField.text)
        },
        LogosButton {
            objectName: "addFlowShow"
            visible: flow.phase === "input" && flow.step === 1 && (flow.shell || !flow.needsPairing)
            text: "Show accounts"; variant: LogosButton.Variant.Primary
            enabled: flow.canPreview
            onClicked: flow.preview(Number(flow.firstIndexText))
        },
        // Step 2 → continue to naming.
        LogosButton {
            objectName: "addFlowToNames"
            visible: flow.phase === "input" && flow.step === 2
            text: "Continue"; variant: LogosButton.Variant.Primary
            enabled: flow.selected.length > 0 && !flow.working
            onClicked: { flow.notice = ""; flow.step = 3 }
        },
        // Step 3 → commit.
        LogosButton {
            objectName: "addFlowKeep"
            visible: flow.phase === "input" && flow.step === 3
            text: "Add " + flow.selected.length + (flow.selected.length === 1 ? " account" : " accounts")
            variant: LogosButton.Variant.Primary
            enabled: flow.selected.length > 0 && !flow.working
            onClicked: flow.keep()
        },
        LogosButton { objectName: "addFlowDone"; visible: flow.phase === "success"; text: "Done"; variant: LogosButton.Variant.Primary; onClicked: flow.close() }
    ]
    // The footer is a row, or on a phone one row per button, and shows only the buttons a phase
    // has: the body takes the rows it doesn't show, so the dialog is as tall in every phase.
    readonly property int footerButtons: {
        let n = 0
        for (let i = 0; i < leftActions.length; ++i) if (leftActions[i].visible) ++n
        for (let i = 0; i < rightActions.length; ++i) if (rightActions[i].visible) ++n
        return n
    }
    function footerRowsHeight(buttons) {
        const rows = flow.sheet ? buttons : Math.min(buttons, 1)
        return rows > 0 ? rows * backButton.implicitHeight + (rows - 1) * Theme.spacing.small : 0
    }
    readonly property real footerSlack: footerRowsHeight(2) - footerRowsHeight(footerButtons)
}
