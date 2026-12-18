self:
{ pkgs, ... }:
pkgs.testers.nixosTest {
  name = "duwu";
  nodes.machine = { pkgs, ... }: {
    imports = [ self.nixosModules.default ];
    virtualisation.memorySize = 2048;
    # Stands in for a sops-nix/agenix secret; the module takes a path string outside the store.
    environment.etc."duwu.env".text = ''
      DUWU_SECRET_KEY=dummy-secret-dummy-secret-dummy-secret
    '';
    services.duwu = {
      enable = true;
      origin = "http://localhost:3010";
      nginx.enable = false;
      environmentFile = "/etc/duwu.env";
    };
  };
  testScript = ''
    machine.wait_for_unit("duwu")
    machine.wait_for_open_port(3010)
    assert machine.succeed("curl -sf localhost:3010/healthz").strip() == "ok"
    # The sign-in page renders, and the API refuses signed-out requests.
    machine.succeed("curl -sf localhost:3010/ | grep -q 读物")
    assert machine.succeed("curl -s -o /dev/null -w '%{http_code}' localhost:3010/api/sources").strip() == "401"
    machine.succeed("systemctl restart duwu")
    machine.wait_for_unit("duwu")
    machine.wait_for_open_port(3010)
    machine.succeed("test -s /var/lib/private/duwu/duwu.db")
    # The sync helper runs (Anki's library loads).
    machine.succeed("echo '{\"op\":\"login\",\"endpoint\":\"http://127.0.0.1:9/\",\"username\":\"a\",\"password\":\"b\"}' | ${self.packages.${pkgs.stdenv.hostPlatform.system}.duwu-sync}/bin/duwu-sync | grep -q network")
  '';
}
