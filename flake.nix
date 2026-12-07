{
  description = "Logos keycard_ui — the Keycard's app: its cards and the accounts it offers.";

  inputs = {
    logos-module-builder.url = "github:logos-co/logos-module-builder";
    keycard_shell_module = {
      url = "github:logos-co/logos-keycard-shell-module";
      inputs.logos-module-builder.follows = "logos-module-builder";
    };
    keycard_module = {
      url = "github:logos-co/logos-keycard-module";
      inputs.logos-module-builder.follows = "logos-module-builder";
    };
    # metadata.json depends on signer_manager_module; the builder needs its LIDL.
    signer_manager_module = {
      url = "github:logos-co/logos-signer-manager-module";
      inputs.logos-module-builder.follows = "logos-module-builder";
      inputs.keycard_module.follows = "keycard_module";
      inputs.keycard_shell_module.follows = "keycard_shell_module";
    };
    # contracts/intents.lidl, for the backend's modules().bind_intents(): the file only, so it
    # builds nothing of intents_module.
    logos-intents-module = {
      url = "github:logos-co/logos-intents-module";
      inputs.logos-module-builder.follows = "logos-module-builder";
    };
  };

  # mkLogosQmlModule assembles the QML into the package, which the .lgx step needs.
  outputs = inputs@{ logos-module-builder, logos-intents-module, keycard_module, keycard_shell_module,
                     signer_manager_module, ... }:
    let
      app = logos-module-builder.lib.mkLogosQmlModule {
        src = ./.;
        configFile = ./metadata.json;
        flakeInputs = inputs;
      };

      # tests/intents-module.mjs: an app whose backend asks for evm.accounts.manage through
      # intents_module, and answers wallets.unlock in the Signer app's place. ui-tests open it
      # beside this app. Basecamp opens a request only within 2 s of a click in the asking app's
      # screen, and --intents-attention interactive asks that of every app, these too: the tests
      # click first, as a person would.
      probe = logos-module-builder.lib.mkLogosQmlModule {
        src = ./tests/fixtures/intent-probe;
        configFile = ./tests/fixtures/intent-probe/metadata.json;
        flakeInputs = { inherit logos-module-builder logos-intents-module; };
      };
      pkgsFor = system: logos-module-builder.inputs.nixpkgs.legacyPackages.${system};
      lib = logos-module-builder.inputs.nixpkgs.lib;

      # Dev runs only (ui-dev, ui-dev-portable, the default app, ui-tests). signer_manager_module
      # depends on keystore_module, but its flake exports only `packages`, no `configFor`, so the
      # builder can't see that dependency and Basecamp blocks this app for want of it. Named here,
      # at the revision signer_manager_module's lock pins, until that flake exports its config; an
      # installed package gets it from the catalogue as before. `portable`: as its portable .lgx,
      # the only kind ui-dev-portable's Basecamp loads.
      devDepArgsFor = portable: system: lib.concatStringsSep " " (lib.mapAttrsToList
        (n: pkg: lib.escapeShellArgs [ "--dep-package" "${n}=${pkg}" ])
        (logos-module-builder.lib.common.collectModuleDeps { inherit portable; } system
          { keystore_module = signer_manager_module.inputs.keystore_module; } [ "keystore_module" ]));
      devDepArgs = devDepArgsFor false;
      withDevDepsFor = portable: system: name: program: (pkgsFor system).writeShellScriptBin name ''
        exec ${program} ${devDepArgsFor portable system} "$@"
      '';
      withDevDeps = withDevDepsFor false;

      # Both dev runners name keystore_module, each in its own flavour. Read from the runners'
      # scripts as evaluated: nothing is built.
      devDeps = system:
        let
          runners = { ui-dev = "lgx"; ui-dev-portable = "lgx-portable"; };
          want = out: lib.escapeShellArgs [ "--dep-package" ("keystore_module="
            + builtins.unsafeDiscardStringContext signer_manager_module.inputs.keystore_module.packages.${system}.${out}) ];
          missing = lib.attrNames (lib.filterAttrs (attr: out:
            !(lib.hasInfix (want out)
                (builtins.unsafeDiscardStringContext (inputs.self.packages.${system}.${attr}.text or ""))))
            runners);
        in (pkgsFor system).runCommand "keycard-ui-dev-deps" { } (if missing == [ ] then ''
          echo "PASS: ui-dev and ui-dev-portable pass keystore_module, each as its own .lgx"
          touch $out
        '' else ''
          echo "FAIL: keystore_module is not passed as its own .lgx by: ${lib.concatStringsSep ", " missing}"
          exit 1
        '');

      # evm.accounts.manage through intents_module: the backend module takes deliveries (the
      # glue refuses them all when KeycardUiBackend has no deliver()), and its own metadata.json,
      # which intents_module reads, provides the intent as a hand-off and asks for wallets.unlock.
      intentProvider = system:
        let
          pkgs = pkgsFor system;
          lm = logos-module-builder.inputs.logos-module.packages.${system}.default;
          built = app.packages.${system}.default;
          ext = if pkgs.stdenv.hostPlatform.isDarwin then "dylib" else "so";
        in pkgs.runCommand "keycard-ui-intent-provider" { nativeBuildInputs = [ pkgs.jq lm ]; } ''
          set -euo pipefail
          plugin=${built}/lib/keycard_ui_backend_plugin.${ext}
          methods=$(lm methods "$plugin" --json | jq -c '[.[].name]')
          test "$methods" = '["view_endpoint","deliver"]' \
            || { echo "FAIL: the backend module's methods are $methods"; exit 1; }
          # grep: 0 found, 1 clean, anything else an error, which proves nothing.
          rc=0
          grep -aq "has no QString deliver" "$plugin" || rc=$?
          case $rc in
            0) echo "FAIL: KeycardUiBackend has no deliver(), so every delivery is refused"; exit 1 ;;
            1) ;;
            *) echo "FAIL: grep failed ($rc), so the plugin wasn't checked"; exit 1 ;;
          esac
          echo "PASS: the backend module hands deliveries to KeycardUiBackend::deliver()"
          jq -e '.provides | any(.intent == "evm.accounts.manage" and .handoff == true)' \
            ${built}/lib/keycard_ui_backend/metadata.json > /dev/null \
            || { echo "FAIL: the backend's metadata.json does not provide the hand-off"; exit 1; }
          echo "PASS: the backend's metadata.json provides evm.accounts.manage"
          jq -e '.uses | any(.intent == "wallets.unlock")' \
            ${built}/lib/keycard_ui_backend/metadata.json > /dev/null \
            || { echo "FAIL: the backend's metadata.json does not ask for wallets.unlock"; exit 1; }
          echo "PASS: the backend's metadata.json asks for wallets.unlock"
          touch $out
        '';

      # tests/backend: KeycardUiBackend itself against fakes of the SDK the builder generates:
      # deliver() and the unload.
      backendTests = system:
        let pkgs = pkgsFor system;
        in pkgs.stdenv.mkDerivation {
          name = "keycard-ui-backend-tests";
          src = ./.;
          nativeBuildInputs = [ pkgs.cmake pkgs.ninja ];
          buildInputs = [ pkgs.qt6.qtbase pkgs.qt6.qtremoteobjects ];
          dontWrapQtApps = true;
          cmakeDir = "../tests/backend";
          doCheck = true;
          checkPhase = "./unload_test";
          installPhase = "touch $out";
        };
    in
    app // {
      # Dev and test outputs for the hosts the tests run on; Windows is a cross target only.
      packages = builtins.mapAttrs (system: packages:
        if system == "x86_64-windows" then packages else
        packages // { intent-probe = probe.packages.${system}.install; }
        // lib.optionalAttrs (packages ? ui-dev) {
          ui-dev = withDevDeps system "run-logos-standalone-ui" "${packages.ui-dev}/bin/run-logos-standalone-ui";
        } // lib.optionalAttrs ((packages.ui-dev-portable or null) != null) {
          ui-dev-portable = withDevDepsFor true system "run-logos-standalone-ui-portable"
            "${packages.ui-dev-portable}/bin/run-logos-standalone-ui-portable";
        }) app.packages;
      # ui-tests: beside the probe, a simulated Keycard in a reader (the module's jCardSim one, PIN
      # 123456) and an emulated Shell over USB, both serving until the tests end. No card needed.
      apps = builtins.mapAttrs (system: apps:
        if system == "x86_64-windows" || !(apps ? ui-tests) then apps else apps // {
          default = {
            type = "app";
            program = "${withDevDeps system "run-logos-standalone-ui" apps.default.program}/bin/run-logos-standalone-ui";
          };
          ui-tests = {
            type = "app";
            program = toString ((pkgsFor system).writeShellScript "run-logos-ui-tests-with-a-simulated-keycard" ''
              set -u
              sim=$(mktemp -d)
              pids=()
              trap 'kill "''${pids[@]}" 2>/dev/null; rm -rf "$sim"' EXIT
              port=''${KEYCARD_SIMULATOR_PORT:-47335}
              ${keycard_module.packages.${system}.simulator}/bin/keycard-simulator "$port" > "$sim/card.log" 2>&1 &
              pids+=($!)
              for _ in $(seq 1 120); do grep -q ready "$sim/card.log" && break; sleep 1; done
              grep -q ready "$sim/card.log" || { cat "$sim/card.log"; echo "the simulated Keycard did not start" >&2; exit 1; }
              ${keycard_shell_module.packages.${system}.emulator}/bin/keycard-shell-emulator --listen 127.0.0.1:0 > "$sim/shell.log" 2>&1 &
              pids+=($!)
              for _ in $(seq 1 30); do [ -s "$sim/shell.log" ] && break; sleep 1; done
              export KEYCARD_SIMULATOR=127.0.0.1:$port KEYCARD_SHELL_EMULATOR=$(head -n1 "$sim/shell.log")
              ${apps.ui-tests.program} --module ${probe.packages.${system}.install} --intents-attention interactive ${devDepArgs system} "$@"
            '');
          };
        }) app.apps;
      checks = builtins.mapAttrs (system: checks:
        if system == "x86_64-windows" then checks
        else checks // {
          dev-deps = devDeps system;
          intent-provider = intentProvider system;
          backend-tests = backendTests system;
          # How an unlock intents_module settled with a no is shown (src/unlock_end.h).
          unlock-end = (pkgsFor system).runCommandCC "keycard-ui-unlock-end" { } ''
            $CXX -std=c++17 -Wall -Werror -I ${./src} ${./tests/unit/unlock_end_test.cpp} -o test
            ./test | tee $out
          '';
        }) app.checks;
    };
}
