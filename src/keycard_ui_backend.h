#pragma once

#include <functional>

#include <QJsonObject>
#include <QObject>
#include <QString>
#include <QTimer>

#include "rep_keycard_ui_source.h"
#include "logos_module_context.h"

// The Keycard's app backend: every call to keycard_module is made here, over the generated typed
// client. An export runs once the PIN is checked, so it is polled. It runs as the core module
// keycard_ui_backend, so the modules it calls see that name as their caller.
class KeycardUiBackend : public KeycardUiSimpleSource,
                         public LogosModuleContext
{
public:
    bool refresh() override;
    QString administer(QString paramsJson) override;
    bool identifyWallet(QString serial) override;
    bool verifyWallet(QString walletId, QString serial) override;
    bool addAccounts(QString walletId, QString connectionId, QString requestJson, QString pin) override;
    bool renameAccount(QString walletId, QString accountId, QString name) override;
    bool removeWalletAccount(QString walletId, QString accountId) override;
    bool offer(QString reader, QString familiesJson, QString chain, int account, QString label,
               QString pin) override;
    bool removeAccount(QString id) override;
    bool renameCard(QString id, QString name) override;
    bool forgetSavedCard(QString id) override;
    bool pair(QString reader, QString pairingPassword) override;
    bool changePin(QString reader, QString pin, QString newPin) override;
    bool unblockPin(QString reader, QString puk, QString newPin) override;
    bool trustCard(QString reader, QString identity) override;
    bool forgetCard(QString identity) override;

    /// intents_module's delivery of `evm.accounts.manage` (the generated glue lets no one else
    /// call it). A hand-off: being brought here is the whole request, so it is answered on arrival.
    /// Refused once the unload is done (m_unloadDone).
    QString deliver(const QString &dispatch, const QString &intent, const QString &paramsJson,
                    const QString &requester);

    void askUnlock() override;

protected:
    void onContextReady() override;
    /// The app is closing: no new work, and the answers and withdrawals already out are waited for.
    LogosShutdown aboutToUnload() override;

private:
    /// Read the newest unlock ask's result, once intents_module has settled it.
    void fetchUnlockResult(const QString &handle);
    /// Withdraw the unlock ask still open, if any.
    bool withdrawUnlock();
    /// intents_module went away, or came back as a new instance: what it held is gone, so an ask
    /// still open will never settle and ends as failed.
    void intentsLost();
    /// The unlock ask ended with neither a yes nor a no (a timeout, a failure, a restart): the
    /// Signer app may have unlocked the wallets all the same, so they are read again.
    void unlockEndedUnknown(const QString &error);
    void setUnlockAsk(const QString &state, const QString &error = QString());
    /// A call to intents_module an unload must wait for: started, and its callback has run. The
    /// last one out while closing finishes the unload, once.
    void holdOne();
    void releaseOne();
    /// Closing: no new work. Says so in lastError.
    bool closing();
    bool offerChecked(QString reader, QString families, QString chain, int account, QString label, QString pin, QString expectedCard);
    /// A new action: the last one's error and notice no longer apply.
    void startAction();
    /// Surface the module's refusal and report whether the call succeeded.
    bool ok(const QJsonObject &reply, const QString &context);
    void poll();

    int m_unlockAsk = 0;
    // Calls to intents_module out now (see holdOne()).
    int m_inFlight = 0;
    bool m_unloading = false;
    // Set on a Synchronous return from aboutToUnload(), or right before the one unloadFinished().
    bool m_unloadDone = false;
    // The establishment of intents_module this backend's asks were made on; 0 before the first.
    quint64 m_intentsGeneration = 0;
    QString m_unlockHandle;
    QString m_unlockReceipt;
    QString m_job;
    bool m_shellJob = false;
    bool m_preview = false;
    QTimer m_poll;
};
