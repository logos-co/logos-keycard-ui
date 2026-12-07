# logos-keycard-ui

One Keycard app manages wallets through smart-card readers (`keycard_module`) and Keycard
Shell over USB (`keycard_shell_module`). The separate `keycard_shell_ui` is superseded;
install this UI and both backend modules, and remove the old Shell **UI plugin** from the
application's plugins directory. Keep its backend and module data: existing USB accounts
are loaded without importing them again. QR-based signing is outside this app.

The home screen lists wallets and their public accounts. **Add accounts** works like the
keystore's: choose Ethereum or Bitcoin (native SegWit or, on supported cards, Taproot, and the
network), and the card shows five accounts from the **First index**, the last part of the path,
with Previous and Next. Tick up to 20, across account types, then name each one or leave it
unnamed. The card's PIN is asked once, to show the accounts: the picks are kept from what it
showed, without asking the card again. A Shell asks to confirm each address it shows.
Ethereum uses `m/44'/60'/0'/0/i`; Bitcoin uses `m/84'/coin'/i'` or `m/86'/coin'/i'`.
Only public account material is saved. Signing stays with each transport's existing signer.

Wallets are grouped by `seed:<SHA256(SEC1-uncompressed-master-public-key)>`, matching
Keycard's key UID. The same seed on multiple cards, readers or USB Shells appears once.
Physical card IDs remain separate for pairing, trust and PIN operations. The add-account
connection selector chooses a reader or Shell; the backend checks the selected seed before
exporting accounts. Re-exporting an account preserves its saved label.

Reader wallet names are retained as the initial seed wallet names. Shell accounts saved by
older versions have only a four-byte fingerprint: **Identify wallet…** requests the master
public key and checks each saved account's full public key on the Shell before migrating it.
A short fingerprint alone never merges wallets. Existing names become aliases when named
wallets merge; duplicate accounts retain both labels until explicitly renamed. Account IDs
remain stable so existing app references survive. No private keys or chain codes are needed
for the wallet identity. All USB confirmations happen on the Shell.

Each wallet is [logos-account-kit](https://github.com/logos-co/logos-account-kit)'s
`WalletCard`, as in the Signer and Keys apps. Its **Wallet ID** is the master fingerprint its
accounts carry. Each account row shows its name and number, derivation path, and address (a
Bitcoin account's first receiving one), with its own **Rename…** and **Remove**. Each connected
device is a strip, a reader card's with **Card administration…**, and a card trusted without
Keycard's certificate adds a warning with **Stop trusting**. The wallet's own **Add accounts**,
**Rename…**, **Verify wallet…** and **Forget wallet…** sit together beside its name. A wallet's name is shared through
the signer manager, so a rename here shows in the Signer app. Forgetting a seed wallet removes
its local accounts and name, never card contents; its reader cards must be disconnected first. Pairing and trust remain physical-card metadata.
The signer modules retain their own account offers: merging the display does not silently
export extra accounts or authorize signing. Shell signing verifies the root again and can
use another previously identified Shell connection for the same wallet.

Each wallet's accounts are sealed under a key the Signer app releases once the person unlocks
that wallet there. Until then the wallet shows as **Locked**, with no accounts, and its **Unlock**
asks for `wallets.unlock` to open the Signer app.

It also answers `evm.accounts.manage`, so another app's **Manage accounts** can open it as well as
the keystore's app.

### Backend and intents

The backend runs as the core module `keycard_ui_backend` (`"backend": "module"`), not in ui-host.
It keeps no files of its own: cards, pairings, trust and accounts stay in `keycard_module` and
`keycard_shell_module`. The modules it calls see `keycard_ui_backend` as the caller. Card
administration (`administer`, which also reads a card's name and PIN and PUK tries) needs a
`keycard_module` that admits `keycard_ui_backend`: 0.2.0 admits only `keycard_ui` and refuses
those calls.

Intents go through the backend and `intents_module` only; the view makes no intent calls, and CI
fails if `src/qml` uses Basecamp's QML intent path (`logos.request(`, `logos.respond(`,
`onIntentRequested`). `evm.accounts.manage` is a hand-off, answered on arrival by the backend's
`deliver()`; one taken just before the app closes is still answered, as the close waits for every
answer and withdrawal already on its way, and starts nothing new. Once the close is done, a delivery
is refused and logged: the host may tear the backend down before an answer goes out. **Unlock** asks for `wallets.unlock` from the backend (`askUnlock()`); once the Signer
app has met it, the backend reads the wallets again; so it does when the ask ends with neither a
yes nor a no (a timeout or a failure may cover an unlock the Signer app made), and it never asks
again by itself. A newer Unlock withdraws the ask still open, and so does closing the app; closing
it before `intents_module` has answered the ask waits for that answer, then withdraws what it took.
One open when `intents_module` restarts ends as failed, as the restart takes it, and so does one it
doesn't answer at all: no answer is not a no. The view gets each step in `unlockAskJson` and shows
it: waiting for the Signer app, not sent, or not known to have finished. So this app needs a Signer
app that answers `wallets.unlock` through its backend, and reaches only apps that ask for
`evm.accounts.manage` from theirs.

Unsigned applet 4.0 cards still require explicit review of their identity and the existing
counterfeit warning before they can be trusted. A card used in a reader has no trusted display:
the transaction must be checked in the signer app before its PIN is entered.

Build with `ws build logos-keycard-ui --auto-local`. The runtime dependencies must be built
from matching source when using the wallet grouping APIs added in this change.

Tests, which need no card:

```bash
nix run .#ui-tests                                   # tests/*.mjs in Basecamp, beside
                                                     # tests/fixtures/intent-probe, with a
                                                     # simulated Keycard and an emulated Shell
nix build .#checks.<system>.intent-provider          # the backend answers the hand-off and
                                                     # asks for wallets.unlock
nix build .#checks.<system>.dev-deps                 # ui-dev and ui-dev-portable name
                                                     # keystore_module, each its own .lgx
nix build .#checks.<system>.unlock-end               # how an unlock that ended with a no
                                                     # is shown (tests/unit)
nix build .#checks.<system>.backend-tests            # deliver() and the close, the real
                                                     # backend on fake modules (tests/backend)
```

`tests/backend-module.mjs` checks that `keycard_module` lets the backend administer a card: the
pinned one admits `keycard_ui_backend` (logos-keycard-module#22); the released 0.2.0 refuses it.

Components a person can't reach on one simulated card, such as the trust review with two
unverified cards, have QML tests of their own, run with the design system Basecamp 0.4.0 pins:

```bash
qmltestrunner -input tests/qml -import <logos-design-system>/src/qml
```

CI runs all of these: the flake checks, the QML tests and `nix run .#ui-tests` (on Linux).

`tests/upstream-blocked.mjs` runs only with `KEYCARD_UPSTREAM_TESTS=1`: it fails until
logos-account-kit's `WalletCard` lets a device strip's action move under its text at a phone's
width (then `scripts/vendor.sh` from the kit, here). Dev runs, `ui-dev-portable` too, name `keystore_module` themselves (see
`flake.nix`) until `signer_manager_module`'s flake exports its config.

Licensed under MIT or Apache-2.0.

Account labels can be changed locally with `rename_account(id, name)` in the backing signer modules. Names are trimmed, limited to 80 characters, and an empty name clears the label. Keys and derivation paths are unchanged; updated labels are announced to account consumers. In Keycard UI, use **Rename…** on the account's row.

### Signing across connections

The signer manager shares saved public Keycard account offers between the reader and USB
Shell providers for each request. It does not copy account files: labels, wallet names and
removal continue to belong to the original saved offer. A matching, paired reader takes
priority over a USB Shell. The reader checks the seed before requesting the PIN and checks
the full master public key again after unlocking.

USB presence does not identify the card inside a Shell. On first use of each USB connection,
the user confirms the master public key. The public root is cached only in memory for that
attachment; later signatures and account exports reuse it. Removal, a changed attachment,
a link failure or module restart clears verification. On macOS, the HID path contains the
IORegistry service entry ID, detecting even a reconnect between polls; other backends also
invalidate on an observed removal or path change. Opening uses the enumerated attachment path.
The UI distinguishes an unverified connection, the verified wallet and a different wallet.
A confirmed mismatching root can advance to another connected Shell; refusal or cancellation
ends the request. Every returned signature is still checked by the signer manager against
the selected account and request before release, including if the seed changes while connected.
Active jobs remain pinned to the provider that started them, even after hotplug.

Only `signer_manager_module` may supply the optional `keycardAccount` public routing metadata
to `sign`. Legacy Shell accounts must first use “Identify wallet…” to establish their full
master key identity. No PIN or pairing data is shared between the providers.

Use the wallet's **Verify wallet…** to choose a connected Shell and request a fresh master-key
confirmation even when the connection is already verified. The action clears the prior cache
first; refusal leaves it unverified, and a different root is reported as a wallet mismatch.
The module accepts `add_accounts` with `verifyOnly: true`, empty `families`, and an optional
`masterKeyId` constraint. It reuses the asynchronous `add_status` flow without importing,
renaming or regrouping any saved accounts or wallets.

### Card administration

Use **Card administration…** in the toolbar, or on a connected reader card's strip in its
wallet. Choose the physical card before the operation. This remains
available for cards with no seed or accounts. A Shell-only connection explains that
administration requires moving its card to a direct reader.

The dialog exposes card status/authenticity, initialization, PIN/PUK recovery and changes,
3.x pairing password/slot management, BIP39 generation/import/backup verification,
on-card names, public NFC text and advanced public/Cash data. Phrase generation shows
12/15/18/21/24 numbered words and requires a backup acknowledgement before loading.
Credentials must be repeated when setting them. Erase/reset and non-recoverable key
generation require explicit typed confirmations. Existing keys are never silently
replaced. The module checks the selected card and seed again before acting.

Recovery words are transient dialog state, cleared on close, card/seed change or successful
loading; they are never copied into replicated backend properties. Changing credentials
or resetting a physical card does not rename/delete the seed wallet or accounts saved
on this computer. Operations and transport/version limits are documented in the
[keycard module](https://github.com/logos-co/logos-keycard-module#physical-card-administration).

Card setup uses the standard 3.x pairing password by default. Advanced options allow a custom password with confirmation. Device selectors and wallet connection summaries show only connected readers/Shells; saved wallets and accounts remain available offline.

Account rows show both the derivation path and a copyable address. Bitcoin shows the first receiving address (`0/0`), derived from the saved public account key even when disconnected, rather than implying that the account has only one address.
