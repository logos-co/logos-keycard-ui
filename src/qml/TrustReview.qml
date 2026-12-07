import QtQuick 2.15
import QtQuick.Controls 2.15
import QtQuick.Layouts 1.15
import Logos.Controls
import Logos.Theme

// Review of a Keycard whose identity Keycard didn't sign: the person attests that they put the
// applet on it, then trusts it. One card at a time: the card under review is taken when the dialog
// opens and kept while it is still there. The attestation is for that card alone: another one in its
// place unchecks it, and Trust asks for the identity shown, not whichever card is first by then.
// The view makes the call (trustRequested) and gives the answer back (trustAnswered).
LogosDialog {
    id: review
    objectName: "trustDialog"
    title: "Review Keycard identity"
    preferredWidth: 680

    // The cards Keycard didn't sign: { reader, untrusted }.
    property var cards: []
    property bool ready: false
    readonly property alias error: trustError

    property string reviewReader: ""
    property string reviewIdentity: ""
    readonly property bool reviewing: reviewIdentity !== ""
    // From the click until the view gives the answer: one trust at a time.
    property bool trusting: false

    signal trustRequested(string reader, string identity)

    function trustAnswered(trusted) {
        review.trusting = false
        ownCard.checked = false
        if (trusted)
            review.close()
    }
    function pickReview() {
        const kept = review.cards.some(function (c) { return c.reader === review.reviewReader && c.untrusted === review.reviewIdentity })
        if (kept && review.reviewing)
            return
        const next = review.cards.length > 0 ? review.cards[0] : null
        review.reviewReader = next ? next.reader : ""
        review.reviewIdentity = next ? next.untrusted : ""
        ownCard.checked = false
        trustError.clear()
    }
    function grouped(hex) { return (hex || "").replace(/(.{8})/g, "$1 ").trim() }

    // Trusted, or taken out of its reader: nothing is left to review. Another card's turn otherwise.
    onCardsChanged: {
        if (!review.visible)
            return
        if (review.cards.length === 0)
            review.close()
        else
            review.pickReview()
    }
    closePolicy: trusting ? Popup.NoAutoClose : (Popup.CloseOnEscape | Popup.CloseOnPressOutside)
    onAboutToShow: { review.reviewReader = ""; review.reviewIdentity = ""; review.pickReview() }
    onClosed: trustError.clear()

    body: ColumnLayout {
        spacing: Theme.spacing.small
        LogosNotice {
            objectName: "untrustedPanel"
            shown: review.reviewing
            Layout.fillWidth: true
            severity: LogosNotice.Error
            title: "This card is not certified by Keycard"
            message: "Keycard didn't sign this card's identity. It may be a card someone loaded "
                     + "the Keycard software onto, or a counterfeit made to look like a Keycard. "
                     + "A counterfeit could keep your PIN or your keys and send them to whoever "
                     + "made it. Trust it only if you put the Keycard applet on this card yourself, "
                     + "and its identity below is the one you gave it."
        }
        LogosText {
            objectName: "untrustedIdentity"
            visible: review.reviewing
            Layout.fillWidth: true
            wrapMode: Text.WrapAnywhere
            textFormat: Text.PlainText
            font.family: Theme.typography.mono
            text: review.reviewing ? "Its identity: " + review.grouped(review.reviewIdentity) : ""
        }
        LogosCheckbox {
            id: ownCard
            objectName: "trustOwnCard"
            visible: review.reviewing
            enabled: !review.trusting
            Layout.fillWidth: true
            Layout.maximumWidth: Math.ceil(implicitWidth)
            text: "I put the Keycard applet on this card myself"
        }
        SheetError { id: trustError; objectName: "trustError" }
    }
    leftActions: [ LogosButton { objectName: "trustClose"; text: "Close"; enabled: !review.trusting; onClicked: review.close() } ]
    rightActions: [
        LogosButton {
            objectName: "trustButton"
            visible: review.reviewing
            text: "Trust this card"
            enabled: review.ready && ownCard.checked && review.reviewing && !review.trusting
            onClicked: {
                trustError.clear()
                review.trusting = true
                review.trustRequested(review.reviewReader, review.reviewIdentity)
            }
        }
    ]
}
