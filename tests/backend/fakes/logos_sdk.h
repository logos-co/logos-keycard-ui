#pragma once

// The logos_sdk.h logos-module-builder generates for keycard_ui_backend, faked: the calls
// KeycardUiBackend makes, with the generated signatures (`nix build .#generate`). keycard_module
// and keycard_shell_module have no card, reader or Shell. intents_module records each call, and
// answers from the event loop, or, for a respond while holdResponds, when the test releases it.

#include <QList>
#include <QObject>
#include <QString>
#include <QStringList>

#include <cstdint>
#include <functional>
#include <string>
#include <utility>

#include "logos_module_context.h"

struct Timeout {
    Timeout() = default;
    explicit Timeout(int ms) : ms(ms) {}
    int ms = 0;
};

namespace logos {
struct CallError {
    std::string code;
    std::string message;
    std::string origin;
    bool ok() const { return code.empty(); }
};
template <typename T>
struct AsyncResult {
    T value{};
    CallError error;
    bool ok() const { return error.ok(); }
};
enum class SubStatus { Armed = 1, Lost = 2, Abandoned = 3, Held = 4 };
} // namespace logos

// keycard_module and keycard_shell_module: every call answers {"ok":true}, so there is nothing
// to show, and their events are never raised.
struct FakeSignerModule {
    static QString ok() { return QStringLiteral("{\"ok\":true}"); }
    bool onSigner_accounts_changed(std::function<void(qlonglong)>) { return true; }
    bool onSigner_changed(std::function<void(const QString&)>) { return true; }
    QString add_accounts(const QString&) { return ok(); }
    QString add_status(const QString&) { return ok(); }
    QString remove_account(const QString&) { return ok(); }
    QString rename_account(const QString&, const QString&) { return ok(); }
};

struct KeycardModule : FakeSignerModule {
    QString cards() { return ok(); }
    QString readers() { return ok(); }
    QString signer_accounts() { return ok(); }
    QString card_groups() { return ok(); }
    QString account_previews(const QString&) { return ok(); }
    QString pair(const QString&) { return ok(); }
    QString change_pin(const QString&) { return ok(); }
    QString unblock_pin(const QString&) { return ok(); }
    QString trust_card(const QString&) { return ok(); }
    QString forget_card(const QString&) { return ok(); }
    QString rename_card(const QString&, const QString&) { return ok(); }
    QString forget_saved_card(const QString&) { return ok(); }
    QString administer(const QString&) { return ok(); }
};

struct KeycardShellModule : FakeSignerModule {
    QString devices() { return ok(); }
    QString wallet_groups() { return ok(); }
    QString rename_wallet(const QString&, const QString&) { return ok(); }
    QString forget_wallet(const QString&) { return ok(); }
};

// What intents_module was asked, and how it answers.
struct IntentsState {
    struct Respond {
        QString module, dispatch;
        bool ok;
        QString dataJson, error;
    };
    QList<Respond> responds;
    // While holdResponds, a respond's reply waits for releaseRespond(), oldest first.
    bool holdResponds = false;
    QList<std::function<void()>> heldResponds;
    void releaseRespond() {
        if (!heldResponds.isEmpty()) heldResponds.takeFirst()();
    }
    // A request is taken as h-<n>, and its result read as still open.
    QStringList requests;
    QStringList cancels;
    // A cancel answered before cancelAsync() returns, as the generated client does when it has
    // no transport to the module.
    bool cancelAnswersAtOnce = false;
    QObject events;  // the replies still pending when a test ends go with it
    void later(std::function<void()> fn) {
        QMetaObject::invokeMethod(&events, std::move(fn), Qt::QueuedConnection);
    }
};

struct Intents {
    QString module;
    IntentsState* s;

    bool onSettled(std::function<void(const QString&)>) { return true; }
    void onSubscriptionStatus(std::function<void(logos::SubStatus, std::uint64_t)>) {}

    void requestAsyncResult(const QString& intent, const QString&,
                            std::function<void(logos::AsyncResult<QString>)> callback,
                            Timeout = Timeout()) {
        s->requests << intent;
        const QString n = QString::number(s->requests.size());
        logos::AsyncResult<QString> r;
        r.value = QStringLiteral("{\"ok\":true,\"handle\":\"h-%1\",\"receipt\":\"r-%1\"}").arg(n);
        s->later([callback, r] { callback(r); });
    }
    void resultAsyncResult(const QString&, const QString&,
                           std::function<void(logos::AsyncResult<QString>)> callback,
                           Timeout = Timeout()) {
        logos::AsyncResult<QString> r;
        r.value = QStringLiteral("{\"ok\":true,\"state\":\"open\"}");
        s->later([callback, r] { callback(r); });
    }
    void cancelAsync(const QString& handle, const QString&, std::function<void(QString)> callback,
                     Timeout = Timeout()) {
        s->cancels << handle;
        const QString reply = QStringLiteral("{\"ok\":true}");
        if (s->cancelAnswersAtOnce) callback(reply);
        else s->later([callback, reply] { callback(reply); });
    }
    void respondAsync(const QString& dispatch, bool ok, const QString& dataJson, const QString& error,
                      std::function<void(QString)> callback, Timeout = Timeout()) {
        s->responds.append({module, dispatch, ok, dataJson, error});
        const auto reply = [callback] { callback(QStringLiteral("{\"ok\":true}")); };
        if (s->holdResponds) s->heldResponds.append(reply);
        else s->later(reply);
    }
};

struct LogosModules {
    KeycardModule keycard_module;
    KeycardShellModule keycard_shell_module;
    IntentsState intents;
    Intents bind_intents(const QString& moduleName) { return Intents{moduleName, &intents}; }
};
