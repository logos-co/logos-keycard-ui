// evm.accounts.manage through KeycardUiBackend::deliver(), as intents_module delivers it, and the
// unload, with fakes of the generated SDK (fakes/). The unload waits until intents_module has
// replied to the answer of every delivery deliver() took, closing too; once it is done, a delivery
// is refused. It is done once, by unloadFinished() or a Synchronous return.

#include "keycard_ui_backend.h"
#include "logos_sdk.h"

#include <QtTest>

#include <memory>

namespace {
QStringList g_warnings;
void capture(QtMsgType type, const QMessageLogContext&, const QString& message) {
    if (type == QtWarningMsg) g_warnings << message;
}
bool logged(const QString& dispatch) {
    for (const QString& w : g_warnings)
        if (w.contains(QStringLiteral("evm.accounts.manage")) && w.contains(dispatch)) return true;
    return false;
}
const QString kOk = QStringLiteral("{\"ok\":true}");
const QString kRefused = QStringLiteral("{\"ok\":false}");
} // namespace

class UnloadTest : public QObject {
    Q_OBJECT

    std::unique_ptr<LogosModules> m_modules;
    std::unique_ptr<KeycardUiBackend> m_backend;
    IntentsState& intents() { return m_modules->intents; }

    void startBackend() {
        m_backend = std::make_unique<KeycardUiBackend>();
        m_backend->_logosCoreSetLogosModulesPtr_(m_modules.get());
        m_backend->_logosCoreSetContext_({}, {}, {});
    }

    QString deliver(const QString& dispatch) {
        return m_backend->deliver(dispatch, QStringLiteral("evm.accounts.manage"), QStringLiteral("{}"),
                                  QStringLiteral("eth_wallet_ui_backend"));
    }

    int m_finished = 0;  // unloadFinished() calls
    LogosShutdown unload() {
        m_backend->_logosCoreSetUnloadFinished_([this] { ++m_finished; });
        return m_backend->_logosCoreAboutToUnload_();
    }

private slots:
    void init() {
        m_finished = 0;
        g_warnings.clear();
        qInstallMessageHandler(capture);
        m_modules = std::make_unique<LogosModules>();
    }

    void cleanup() {
        m_backend.reset();
        m_modules.reset();
        qInstallMessageHandler(nullptr);
    }

    void answersOnArrival() {
        startBackend();
        QCOMPARE(deliver("d-1"), kOk);
        QTRY_COMPARE(intents().responds.size(), 1);
        const IntentsState::Respond r = intents().responds.first();
        QCOMPARE(r.module, QStringLiteral("intents_module"));
        QCOMPARE(r.dispatch, QStringLiteral("d-1"));
        QVERIFY(r.ok);
        QTest::qWait(100);
        QCOMPARE(intents().responds.size(), 1);
    }

    // An answer sent, intents_module's reply still to come: the unload waits for it.
    void anUnloadWaitsForAnAnswerInFlight() {
        startBackend();
        intents().holdResponds = true;
        deliver("d-2");
        QTRY_COMPARE(intents().responds.size(), 1);
        QVERIFY(unload() == LogosShutdown::Asynchronous);
        QTest::qWait(100);
        QCOMPARE(m_finished, 0);
        intents().releaseRespond();
        QCOMPARE(m_finished, 1);
    }

    // A delivery while the unload waits is taken, not refused (intents_module would wait for its
    // backstop), answered, and waited for too.
    void aDeliveryDuringTheUnloadIsAnsweredAndWaitedFor() {
        startBackend();
        intents().holdResponds = true;
        deliver("d-3");
        QTRY_COMPARE(intents().responds.size(), 1);
        QVERIFY(unload() == LogosShutdown::Asynchronous);
        QCOMPARE(deliver("d-4"), kOk);
        QTRY_COMPARE(intents().responds.size(), 2);
        intents().releaseRespond();
        QTest::qWait(100);
        QCOMPARE(m_finished, 0);
        intents().releaseRespond();
        QCOMPARE(m_finished, 1);
    }

    // The last reply has finished the unload, and the glue's queued unloadFinished() hasn't reached
    // the host yet: a delivery now is refused, so nothing is sent, held or finished again.
    void aDeliveryAfterTheUnloadIsDoneIsRefused() {
        startBackend();
        intents().holdResponds = true;
        deliver("d-5");
        QTRY_COMPARE(intents().responds.size(), 1);
        QVERIFY(unload() == LogosShutdown::Asynchronous);
        intents().releaseRespond();
        QCOMPARE(m_finished, 1);
        QCOMPARE(deliver("d-6"), kRefused);
        QTest::qWait(200);
        QCOMPARE(intents().responds.size(), 1);
        QVERIFY(intents().heldResponds.isEmpty());
        QCOMPARE(m_finished, 1);
        QVERIFY2(logged("d-6"), qPrintable(g_warnings.join(u'\n')));
    }

    // ...and the same after an unload that was done at once.
    void aDeliveryAfterASynchronousUnloadIsRefused() {
        startBackend();
        intents().holdResponds = true;
        QVERIFY(unload() == LogosShutdown::Synchronous);
        QCOMPARE(deliver("d-7"), kRefused);
        QTest::qWait(200);
        QVERIFY(intents().responds.isEmpty());
        QVERIFY(intents().heldResponds.isEmpty());
        QCOMPARE(m_finished, 0);
        QVERIFY2(logged("d-7"), qPrintable(g_warnings.join(u'\n')));
    }

    // The unload withdraws the open Unlock ask. A withdrawal answered before cancelAsync() returns,
    // as the generated client answers when it has no transport, finishes the unload only once.
    void aWithdrawalAnsweredAtOnceFinishesTheUnloadOnce() {
        startBackend();
        m_backend->askUnlock();
        QTRY_VERIFY(m_backend->unlockAskJson().contains(QStringLiteral("\"waiting\"")));
        intents().cancelAnswersAtOnce = true;
        QVERIFY(unload() == LogosShutdown::Synchronous);
        QCOMPARE(intents().cancels, QStringList{QStringLiteral("h-1")});
        QTest::qWait(100);
        QCOMPARE(m_finished, 0);
    }
};

QTEST_GUILESS_MAIN(UnloadTest)
#include "unload_test.moc"
