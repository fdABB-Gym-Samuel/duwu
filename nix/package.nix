{ lib, buildNpmPackage, nodejs_24, duwuSync }:

buildNpmPackage {
  pname = "duwu";
  version = "0.0.1";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../package.json
      ../package-lock.json
      ../tsconfig.json
      ../vite.config.ts
      ../src
      ../static
      ../data
    ];
  };

  nodejs = nodejs_24;
  npmDepsHash = "sha256-k/pROPXM8enVyrkV43EDlXf+XufGff1AxMAX/VEzqOQ=";

  npmBuildScript = "build";

  # adapter-node bundles what it needs; production node_modules and the
  # dictionary data are installed alongside.
  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --no-audit --no-fund
    mkdir -p $out/lib/duwu $out/bin
    cp -r build package.json data $out/lib/duwu/
    cp -r node_modules $out/lib/duwu/node_modules
    cat > $out/bin/duwu <<SH
    #!/bin/sh
    export DUWU_DATA=\''${DUWU_DATA:-$out/lib/duwu/data}
    export DUWU_SYNC_HELPER=\''${DUWU_SYNC_HELPER:-${duwuSync}/bin/duwu-sync}
    exec ${nodejs_24}/bin/node $out/lib/duwu/build
    SH
    chmod +x $out/bin/duwu
    runHook postInstall
  '';

  meta = {
    description = "duwu: personalised Mandarin reading";
    mainProgram = "duwu";
  };
}
