self:
{ config, lib, pkgs, ... }:
let
  cfg = config.services.duwu;
  # Host part of the origin (a stray path is rejected by an assertion below).
  host = builtins.head (
    lib.splitString "/" (lib.removePrefix "https://" (lib.removePrefix "http://" cfg.origin))
  );
in
{
  options.services.duwu = {
    enable = lib.mkEnableOption "duwu, personalised Mandarin reading";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "duwu.packages.\${system}.default";
      description = "The duwu package to run.";
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 3010;
      description = "Local port the Node server listens on (bound to 127.0.0.1).";
    };

    origin = lib.mkOption {
      type = lib.types.str;
      example = "https://duwu.example.com";
      description = "Public origin of the app. Passkeys are bound to its host name, so changing it later signs everyone out of their passkeys.";
    };

    environmentFile = lib.mkOption {
      # A string, not a path: a Nix path literal would be copied into the world-readable store.
      type = lib.types.pathWith { absolute = true; inStore = false; };
      example = "/run/secrets/duwu.env";
      description = ''
        Absolute path, outside the Nix store, of a file with KEY=value lines:
        DUWU_SECRET_KEY (required; seals stored sync-server and AnkiConnect keys)
        and optionally ANTHROPIC_API_KEY (the host's review of texts shared to the
        library; without it the admin approves them by hand).
      '';
    };

    openSignup = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Let anyone create an account. Off: the first account is the admin and others need an invite.";
    };

    reviewModel = lib.mkOption {
      type = lib.types.str;
      default = "claude-opus-5-5";
      example = "claude-haiku-5-5";
      description = "Anthropic model for the host's review and tagging of shared texts.";
    };

    library = {
      starterTexts = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Start an empty library with about twenty sample texts (added once; removing them later sticks).";
      };
      unreviewed = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Shared texts go public at once on an unreviewed shelf, which costs nothing. Off: every shared text waits, hidden, for review.";
      };
      reviewsPerDay = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 50;
        description = "Reviews the host's model runs in any 24 hours, for everyone together; this caps the host's bill. The rest wait.";
      };
      reviewsPerUser = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 3;
        description = "Reviews one reader can ask for in 24 hours.";
      };
      sharesPerUser = lib.mkOption {
        type = lib.types.ints.unsigned;
        default = 20;
        description = "Texts one reader can share in 24 hours.";
      };
    };

    allowPrivateAddresses = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Let the server reach private and loopback addresses when users connect a remote AnkiConnect or sync server (for a LAN-only instance).";
    };

    nginx.enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Serve duwu through an nginx virtualHost for the origin's host, with ACME and forced SSL.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = builtins.match "https?://[^/]+" cfg.origin != null;
        message = "services.duwu.origin must be scheme://host[:port] with no path or trailing slash, e.g. https://duwu.example.com (got ${cfg.origin}).";
      }
      {
        assertion = cfg.nginx.enable -> lib.hasPrefix "https://" cfg.origin;
        message = "services.duwu.origin must start with https:// when services.duwu.nginx.enable is set (nginx forces SSL).";
      }
    ];

    systemd.services.duwu = {
      description = "duwu";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ];
      environment = {
        NODE_ENV = "production";
        DUWU_STATE_DIR = "/var/lib/duwu";
        HOME = "/var/lib/duwu";
        PORT = toString cfg.port;
        ORIGIN = cfg.origin;
        HOST = "127.0.0.1";
        # .apkg uploads can be large.
        BODY_SIZE_LIMIT = "300M";
        DUWU_REVIEW_MODEL = cfg.reviewModel;
        DUWU_UNREVIEWED = if cfg.library.unreviewed then "1" else "0";
        DUWU_STARTER_TEXTS = if cfg.library.starterTexts then "1" else "0";
        DUWU_REVIEWS_PER_DAY = toString cfg.library.reviewsPerDay;
        DUWU_REVIEWS_PER_USER = toString cfg.library.reviewsPerUser;
        DUWU_SHARES_PER_USER = toString cfg.library.sharesPerUser;
        DUWU_OPEN_SIGNUP = if cfg.openSignup then "1" else "0";
        DUWU_ALLOW_PRIVATE_ADDRESSES = if cfg.allowPrivateAddresses then "1" else "0";
      };
      serviceConfig = {
        ExecStart = lib.getExe cfg.package;
        EnvironmentFile = cfg.environmentFile;
        DynamicUser = true;
        StateDirectory = "duwu";
        ProtectSystem = "strict";
        ProtectHome = true;
        PrivateTmp = true;
        NoNewPrivileges = true;
        RestrictAddressFamilies = "AF_INET AF_INET6 AF_UNIX";
        Restart = "on-failure";
      };
    };

    services.nginx = lib.mkIf cfg.nginx.enable {
      enable = true;
      virtualHosts.${host} = {
        enableACME = true;
        forceSSL = true;
        locations."/" = {
          proxyPass = "http://127.0.0.1:${toString cfg.port}";
          extraConfig = ''
            client_max_body_size 300m;
            # Model calls go from the browser, but syncing a big collection can take a while.
            proxy_read_timeout 5m;
          '';
        };
      };
    };
  };
}
