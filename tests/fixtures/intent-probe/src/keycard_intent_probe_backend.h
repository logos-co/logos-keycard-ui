#pragma once

#include "rep_keycard_intent_probe_source.h"
#include "logos_module_context.h"

#include <QString>

// Asks intents_module for one intent at a time, as itself, and publishes the outcome. Provides
// wallets.unlock: a delivery waits for the test to answer it.
class KeycardIntentProbeBackend : public KeycardIntentProbeSimpleSource,
                                   public LogosModuleContext
{
public:
    void ask(QString intent, QString paramsJson) override;
    void answer(bool ok, QString error) override;

    // intents_module's delivery (the generated glue lets no one else call it).
    QString deliver(const QString& dispatch, const QString& intent, const QString& paramsJson,
                    const QString& requester);

protected:
    void onContextReady() override;

private:
    void fetchResult(const QString& handle);

    QString m_handle;
    QString m_receipt;
    QString m_dispatch;
    int m_deliveries = 0;
};
