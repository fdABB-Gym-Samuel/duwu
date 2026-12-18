{
  description = "duwu: personalised Mandarin reading, written by AI";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      duwu = pkgs: pkgs.callPackage ./nix/package.nix { };
    in {
      packages = forAll (pkgs: { default = duwu pkgs; });

      devShells = forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.nodejs_24 pkgs.sqlite ];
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
        };
    };
}
