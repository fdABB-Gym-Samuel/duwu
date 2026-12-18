{
  description = "duwu: personalised Mandarin reading, written by AI";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

      # Python with Anki's own library (nixpkgs' `anki`, lib output), for the
      # read-only sync-server client.
      ankiPython = pkgs: pkgs.python3.withPackages (_: pkgs.anki.dependencies);
      ankiPythonPath = pkgs: "${pkgs.anki.lib}/${pkgs.python3.sitePackages}";

      duwuSync = pkgs: pkgs.writeShellScriptBin "duwu-sync" ''
        export PYTHONPATH=${ankiPythonPath pkgs}''${PYTHONPATH:+:$PYTHONPATH}
        exec ${ankiPython pkgs}/bin/python3 ${./helper/duwu_sync.py} "$@"
      '';

      duwu = pkgs: pkgs.callPackage ./nix/package.nix { duwuSync = duwuSync pkgs; };
    in {
      packages = forAll (pkgs: {
        default = duwu pkgs;
        duwu-sync = duwuSync pkgs;
      });

      nixosModules.default = import ./nix/module.nix self;

      devShells = forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.nodejs_24 pkgs.sqlite (ankiPython pkgs) pkgs.anki-sync-server (duwuSync pkgs) ];
          shellHook = ''
            export PYTHONPATH=${ankiPythonPath pkgs}''${PYTHONPATH:+:$PYTHONPATH}
            export DUWU_SYNC_HELPER=duwu-sync
          '';
        };
      });

      checks.x86_64-linux =
        let
          pkgs = nixpkgs.legacyPackages.x86_64-linux;
          pkg = duwu pkgs;
        in {
          # Reuses the package's source and prefetched npm deps; no network needed.
          unit = pkgs.stdenv.mkDerivation {
            name = "duwu-unit";
            inherit (pkg) src npmDeps;
            nativeBuildInputs = [ pkgs.nodejs_24 pkgs.npmHooks.npmConfigHook ];
            dontBuild = true;
            doCheck = true;
            checkPhase = ''
              npm test
              npm run check
            '';
            installPhase = "touch $out";
          };

          vm = import ./nix/vm-test.nix self { inherit pkgs; };

          # The sync-server client against a real anki-sync-server.
          sync-helper = pkgs.runCommand "duwu-sync-helper-test" {
            nativeBuildInputs = [ (ankiPython pkgs) pkgs.anki-sync-server ];
          } ''
            export PYTHONPATH=${ankiPythonPath pkgs}
            export HOME=$TMPDIR
            cp ${./helper/duwu_sync.py} duwu_sync.py
            cp ${./helper/test_duwu_sync.py} test_duwu_sync.py
            python3 test_duwu_sync.py
            touch $out
          '';
        };
    };
}
