// What a wallets.unlock that intents_module settled with a no is shown as (src/unlock_end.h).
// Built and run by `nix build .#checks.<system>.unlock-end`.
#include "unlock_end.h"

#include <cstdio>

static int failures = 0;

static void expect(const char *error, UnlockEnd want, const char *what)
{
    if (unlockEnd(error) != want) {
        std::printf("FAIL: \"%s\" should end %s\n", error, what);
        ++failures;
    }
}

int main()
{
    expect("cancelled", UnlockEnd::Cancelled, "cancelled");
    // Nothing could take it, as with no Signer app installed: a no, not an unknown outcome.
    expect("unavailable", UnlockEnd::Refused, "refused");
    expect("not_declared", UnlockEnd::Refused, "refused");
    expect("bad_request", UnlockEnd::Refused, "refused");
    // Neither a yes nor a no: the Signer app may have unlocked the wallets.
    expect("timeout", UnlockEnd::Unknown, "unknown");
    expect("failed", UnlockEnd::Unknown, "unknown");
    expect("", UnlockEnd::Unknown, "unknown");
    if (failures == 0)
        std::printf("PASS: unlock outcomes\n");
    return failures == 0 ? 0 : 1;
}
