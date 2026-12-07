#pragma once

#include <string>

// How a wallets.unlock ask ends when intents_module settles it with a no, from the error it gives.
// Qt-free, so tests/unit can check it without a backend.
enum class UnlockEnd {
    Cancelled,   // the person put it off
    Refused,     // nothing could take it: nothing was unlocked
    Unknown,     // a timeout or a failure, which may cover an unlock the Signer app made
};

inline UnlockEnd unlockEnd(const std::string &error)
{
    if (error == "cancelled")
        return UnlockEnd::Cancelled;
    // No Signer app, or none allowed to answer, or a request intents_module wouldn't open.
    if (error == "unavailable" || error == "not_declared" || error == "bad_request")
        return UnlockEnd::Refused;
    return UnlockEnd::Unknown;
}
