.pragma library
// What to tell someone whose card readers can't be reached, from keycard_module.readers():
// `service` is ok, not_installed or not_loadable (Linux: the host's pcsc-lite), not_running (no
// smart-card service answers) or not_allowed (polkit allows only the active desktop session);
// `os` is { platform, id, idLike, ostree }. Keycard uses the system's smart-card service, never
// one of its own, so the fix is always on the system's side.

function isLinux(os) {
    if (os && os.platform) return os.platform === "linux"
    // Without `platform`, only Linux fills in the /etc/os-release fields.
    return !!(os && (os.id || os.idLike))
}

function family(os) {
    if (!isLinux(os)) return ""
    var ids = ((os && os.id) || "") + " " + ((os && os.idLike) || "")
    if (/\bnixos\b/i.test(ids)) return "nixos"
    // Image-based (Silverblue, Bazzite): the package manager's usual command doesn't work there.
    if (os.ostree) return ""
    if (/\b(debian|ubuntu)\b/i.test(ids)) return "debian"
    if (/\b(fedora|rhel|centos)\b/i.test(ids)) return "fedora"
    if (/\b(arch)\b/i.test(ids)) return "arch"
    if (/\b(suse|opensuse)\b/i.test(ids)) return "suse"
    return ""
}

// One command that works whether the service is missing or only stopped. Empty: no known one, or
// none helps.
function commandFor(info) {
    if (!shown(info) || info.service === "not_allowed") return ""
    var start = " && sudo systemctl enable --now pcscd.socket"
    switch (family(info.os)) {
    case "debian": return "sudo apt install pcscd" + start
    case "fedora": return "sudo dnf install pcsc-lite ccid" + start
    case "arch": return "sudo pacman -S --needed pcsclite ccid" + start
    case "suse": return "sudo zypper install pcsc-lite pcsc-ccid" + start
    case "nixos":
        // The service alone doesn't put the client library where apps can find it.
        return "services.pcscd.enable = true;" + (info.service === "not_running"
            ? "" : " environment.systemPackages = [ pkgs.pcsclite.lib ];")
    }
    return ""
}

function shown(info) {
    return !!info && ["not_installed", "not_loadable", "not_running", "not_allowed"].indexOf(info.service) >= 0
}

function title(info) {
    switch (info && info.service) {
    case "not_allowed": return "Basecamp isn't allowed to use the card reader"
    case "not_installed": return "Card reader support isn't installed"
    case "not_loadable": return "Card reader support can't be loaded"
    }
    return "The smart-card service isn't running"
}

function message(info) {
    var os = info && info.os
    var service = info && info.service
    var linux = isLinux(os) || service === "not_installed" || service === "not_loadable"
    if (service === "not_allowed") {
        return linux
            ? "Your system lets only apps started from your desktop session use card readers. Close Basecamp and start it from your desktop, not over SSH or as a background service."
            : "Your system refused access to the smart-card service. Check your system permissions or restart Basecamp."
    }
    if (!linux) {
        return "Keycard reads cards through your system's smart-card service, and it isn't answering. Make sure the smart-card service is enabled and try reconnecting your reader."
    }
    var what = service === "not_installed"
        ? "Keycard reads cards through your system's smart-card service, pcsc-lite, and it isn't installed."
        : service === "not_loadable"
        ? "Keycard reads cards through your system's pcsc-lite library. One is installed, but it doesn't work with Basecamp; it may be for another processor type."
        : "Keycard reads cards through your system's smart-card service, pcscd, and it isn't answering."
    if (family(os) === "nixos")
        return what + " Add this to your configuration.nix and rebuild; readers show up here once it runs."
    return commandFor(info).length > 0
        ? what + " Run this in a terminal; readers show up here once it's running."
        : what + " Install pcsc-lite (pcscd) and a CCID reader driver with your package manager, then start pcscd."
}
