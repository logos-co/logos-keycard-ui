import QtQuick
import QtTest
import "../../src/qml"

// The trust review on its own, with two unverified cards: what a reader shows can change while it is
// open. Run by CI's QML job (.github/workflows/ci.yml) with the design system Basecamp 0.4.0 pins:
//   qmltestrunner -input tests/qml -import <logos-design-system>/src/qml
TestCase {
    id: root
    name: "TrustReview"
    when: windowShown
    width: 1280
    height: 800

    readonly property var cardA: ({ reader: "Reader A", untrusted: "aa".repeat(33) })
    readonly property var cardB: ({ reader: "Reader B", untrusted: "bb".repeat(33) })

    Component {
        id: reviewComponent
        TrustReview { ready: true }
    }
    SignalSpy { id: asked; signalName: "trustRequested" }

    function find(item, name) {
        if (!item)
            return null
        if (item.objectName === name)
            return item
        const kids = item.children || []
        for (let i = 0; i < kids.length; ++i) {
            const f = find(kids[i], name)
            if (f)
                return f
        }
        return null
    }
    function part(review, name) {
        return find(review.contentItem, name) || find(review.footer, name)
    }
    function opened(cards) {
        const review = createTemporaryObject(reviewComponent, root, { cards: cards })
        asked.clear()
        asked.target = review
        review.open()
        tryCompare(review, "opened", true)
        return review
    }
    function attest(review) {
        part(review, "trustOwnCard").checked = true
        verify(part(review, "trustButton").enabled)
    }
    function trust(review) {
        mouseClick(part(review, "trustButton"))
    }

    function init() {
        failOnWarning(/Binding loop/)
    }

    // The card reviewed goes: the next one is reviewed from the start, not with the first one's
    // attestation.
    function test_another_card_is_not_attested_by_the_first() {
        const review = opened([cardA, cardB])
        compare(review.reviewIdentity, cardA.untrusted)
        attest(review)
        review.cards = [cardB]
        compare(review.reviewIdentity, cardB.untrusted)
        verify(part(review, "untrustedIdentity").text.indexOf("bbbbbbbb") >= 0)
        compare(part(review, "trustOwnCard").checked, false)
        verify(!part(review, "trustButton").enabled)
        attest(review)
        trust(review)
        compare(asked.count, 1)
        compare(asked.signalArguments[0][0], cardB.reader)
        compare(asked.signalArguments[0][1], cardB.untrusted)
    }

    // Another card first in the list doesn't take the place of the one shown: Trust asks for that one.
    function test_trust_asks_for_the_card_shown() {
        const review = opened([cardA, cardB])
        attest(review)
        review.cards = [cardB, cardA]
        compare(review.reviewIdentity, cardA.untrusted)
        verify(part(review, "trustOwnCard").checked)
        trust(review)
        compare(asked.count, 1)
        compare(asked.signalArguments[0][0], cardA.reader)
        compare(asked.signalArguments[0][1], cardA.untrusted)
    }

    // One trust at a time: from the click until the answer, nothing asks again or closes it.
    function test_one_trust_at_a_time() {
        const review = opened([cardA])
        attest(review)
        trust(review)
        verify(review.trusting)
        verify(!part(review, "trustButton").enabled)
        verify(!part(review, "trustClose").enabled)
        compare(review.closePolicy, 0)
        trust(review)
        compare(asked.count, 1)
        // Refused: the attestation goes with it, and the card can be tried again.
        review.trustAnswered(false)
        verify(!review.trusting)
        compare(part(review, "trustOwnCard").checked, false)
        verify(review.opened)
        attest(review)
        trust(review)
        compare(asked.count, 2)
        review.trustAnswered(true)
        tryCompare(review, "visible", false)
    }

    // Nothing left to review: it closes.
    function test_it_closes_when_no_card_is_left() {
        const review = opened([cardA])
        review.cards = []
        tryCompare(review, "visible", false)
    }
}
