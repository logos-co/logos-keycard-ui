.pragma library
// What to tell someone whose card readers can't be reached, from keycard_module.readers():
// `service` is ok, not_installed (Linux: no pcsc-lite on the host), not_running (no smart-card
// service answers) or not_allowed (pcscd refuses Basecamp: polkit allows only the active desktop
// session); `os` is { platform, id, idLike } (with id/idLike from /etc/os-release on Linux).
// Keycard uses the system's smart-card service, never one of its own, so the fix is always on
// the system's side.

function isLinux(os) {
    if (os && os.platform) return os.platform === "linux"
    // Backward compatibility with builds that omit `platform`: Linux is the only OS that sets
    // /etc/os-release fields.
    return !!(os && (os.id || os.idLike))
}

function family(os) {
    if (!isLinux(os)) return ""
    var ids = ((os && os.id) || "") + " " + ((os && os.idLike) || "")
    if (/\bnixos\b/i.test(ids)) return "nixos"
    if (/\b(debian|ubuntu)\b/i.test(ids)) return "debian"
    if (/\b(fedora|rhel|centos)\b/i.test(ids)) return "fedora"
    if (/\b(arch)\b/i.test(ids)) return "arch"
    if (/\b(suse|opensuse)\b/i.test(ids)) return "suse"
    return ""
}

// One command that works whether the service is missing or only stopped. Empty: no known one.
function command(os) {
    if (!isLinux(os)) return ""
    var start = " && sudo systemctl enable --now pcscd.socket"
    switch (family(os)) {
    case "debian": return "sudo apt install pcscd" + start
    case "fedora": return "sudo dnf install pcsc-lite ccid" + start
    case "arch": return "sudo pacman -S --needed pcsclite ccid" + start
    case "suse": return "sudo zypper install pcsc-lite pcsc-ccid" + start
    case "nixos": return "services.pcscd.enable = true;"
    }
    return ""
}

function shown(info) {
    return !!info && (info.service === "not_installed" || info.service === "not_running"
                      || info.service === "not_allowed")
}

// A command only helps when something is missing or stopped.
function commandFor(info) {
    return info && info.service === "not_allowed" ? "" : command(info && info.os)
}

function title(info) {
    if (info && info.service === "not_allowed") return "Basecamp isn't allowed to use the card reader"
    return info && info.service === "not_installed"
        ? "Card reader support isn't installed"
        : "The smart-card service isn't running"
}

function message(info) {
    var os = info && info.os
    var linux = isLinux(os) || (info && info.service === "not_installed")
    if (info && info.service === "not_allowed") {
        return linux
            ? "Your system lets only apps started from your desktop session use card readers. Close Basecamp and start it from your desktop, not over SSH or as a background service."
            : "Your system refused access to the smart-card service. Check your system permissions or restart Basecamp."
    }
    if (!linux) {
        return "Keycard reads cards through your system's smart-card service, and it isn't answering. Make sure the smart-card service is enabled and try reconnecting your reader."
    }
    var what = info && info.service === "not_installed"
        ? "Keycard reads cards through your system's smart-card service, pcsc-lite, and it isn't installed."
        : "Keycard reads cards through your system's smart-card service, pcscd, and it isn't answering."
    if (family(os) === "nixos")
        return what + " Add this to your configuration.nix and rebuild; readers show up here once it runs."
    return command(os).length > 0
        ? what + " Run this in a terminal; readers show up here once it's running."
        : what + " Install pcsc-lite (pcscd) and a CCID reader driver with your package manager, then start pcscd."
}
