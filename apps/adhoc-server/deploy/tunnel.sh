#!/bin/sh
# Puts the dashboard (127.0.0.1:8888) on the web through a Cloudflare Tunnel,
# with Cloudflare Access in front of it: see the README's "The dashboard from
# anywhere". Run as root on the machine the server runs on, once, with the
# tunnel's token on stdin, so it stays out of the shell's history and the
# process list. The token is kept in a root-only 0600 environment file read by
# the service, never on the command line or in the unit file:
#
#   scp apps/adhoc-server/deploy/tunnel.sh <you>@<server>:
#   ssh -t <you>@<server> "sudo sh tunnel.sh"     (then paste the token, Enter, Ctrl-D)
#
# It installs cloudflared from Cloudflare's apt repository, so it updates with
# the system's other packages, and runs it as the cloudflared service, which
# only makes connections out: no port is opened. Running it again with a new
# token replaces the old one.
#
# Run it on one machine at a time: a tunnel with two machines on it shares its
# requests between them. On moving the server, run it on the new machine, then
# `systemctl disable --now cloudflared` on the old one.
set -eu

[ "$(id -u)" = 0 ] || {
  echo "run it as root" >&2
  exit 2
}
echo "Paste the tunnel's token (Zero Trust › Networks › Tunnels), then Enter and Ctrl-D:" >&2
TOKEN="$(cat | tr -d '[:space:]')"
case "$TOKEN" in
ey*) ;;
*)
  echo "that isn't a tunnel token (they start with ey)" >&2
  exit 2
  ;;
esac

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl
install -d -m 755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  > /etc/apt/sources.list.d/cloudflared.list
apt-get update -q
apt-get install -y -q cloudflared

# A token given before is replaced: the service is installed afresh.
if [ -e /etc/systemd/system/cloudflared.service ]; then cloudflared service uninstall; fi

# Keep the token out of argv and unit files: a 0600 root-owned env file that
# cloudflared reads as TUNNEL_TOKEN when it runs `tunnel run`.
install -d -m 755 /etc/cloudflared
rm -f /etc/cloudflared/tunnel.env
(umask 077; printf 'TUNNEL_TOKEN=%s\n' "$TOKEN" > /etc/cloudflared/tunnel.env)
chown root:root /etc/cloudflared/tunnel.env
chmod 600 /etc/cloudflared/tunnel.env

cloudflared_bin="$(command -v cloudflared)"
cat > /etc/systemd/system/cloudflared.service << EOF
[Unit]
Description=Cloudflare Tunnel client
After=network-online.target
Wants=network-online.target

[Service]
TimeoutStartSec=15
Type=notify
EnvironmentFile=/etc/cloudflared/tunnel.env
ExecStart=$cloudflared_bin --no-autoupdate tunnel run
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable cloudflared
systemctl restart cloudflared

echo
echo "Done. cloudflared is running; check the tunnel shows HEALTHY in Zero Trust › Networks › Tunnels."
