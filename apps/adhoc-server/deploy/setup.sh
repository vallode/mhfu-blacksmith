#!/bin/sh
# One-time setup of the ad hoc server's machine (Ubuntu 22.04+ or Debian 12+),
# run as root from a copy of this directory:
#
#   scp -r apps/adhoc-server/deploy root@<server>:adhoc-deploy
#   ssh root@<server> sh adhoc-deploy/setup.sh "<the deploy key's public half>"
#
# After it, GitHub Actions (.github/workflows/deploy.yml) sends
# each release; nothing else needs doing on the machine. Running it again is
# safe, and is how a new receive.sh, unit or key gets there; it restarts the
# server, which drops whoever is playing.
#
# It installs Node 26 (the active LTS) from NodeSource's apt repository, so
# it updates with the system's other packages (Debian and Ubuntu ship older
# ones), and curl, and has automatic updates take Node too; makes two users
# (adhoc runs the server and owns nothing; deploy receives releases and can
# only run receive.sh, and reload or restart the service through sudo), installs the
# systemd unit, lets deploy log in if sshd has an AllowUsers list, and opens
# 27312 to 27314 in ufw if ufw is on.
set -eu

KEY="${1:-}"
# A key is one authorized_keys line: reject embedded newlines so it can't
# inject extra lines or options into authorized_keys.
nl='
'
cr="$(printf '\r')"
case "$KEY" in
*"$nl"* | *"$cr"*)
  echo "the deploy key must be a single line (no newlines or carriage returns)" >&2
  exit 2
  ;;
esac
case "$KEY" in
ssh-ed25519\ * | ssh-rsa\ * | ecdsa-*) ;;
*)
  echo "usage: sh setup.sh \"ssh-ed25519 AAAA... comment\"" >&2
  exit 2
  ;;
esac
[ "$(id -u)" = 0 ] || {
  echo "run it as root" >&2
  exit 2
}
here="$(cd "$(dirname "$0")" && pwd)"

NODE_MAJOR=26
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl sudo
install -d -m 755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o /etc/apt/keyrings/nodesource.asc
cat > /etc/apt/sources.list.d/nodesource.sources << EOF
Types: deb
URIs: https://deb.nodesource.com/node_$NODE_MAJOR.x
Suites: nodistro
Components: main
Signed-By: /etc/apt/keyrings/nodesource.asc
EOF
# NodeSource's nodejs over the distribution's, whatever their versions.
cat > /etc/apt/preferences.d/nodesource << EOF
Package: nodejs
Pin: origin deb.nodesource.com
Pin-Priority: 600
EOF
apt-get update -q
apt-get install -y -q nodejs
major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" != "$NODE_MAJOR" ]; then
  echo "Node $major got installed, not $NODE_MAJOR" >&2
  exit 1
fi

# Automatic updates take NodeSource's packages too: by themselves they're the distribution's only. A
# new Node is used from the next deploy on.
apt-get install -y -q unattended-upgrades
echo 'Unattended-Upgrade::Origins-Pattern:: "site=deb.nodesource.com";' > /etc/apt/apt.conf.d/52adhoc-server

id adhoc > /dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin adhoc
id deploy > /dev/null 2>&1 || useradd --system --create-home --home-dir /home/deploy --shell /bin/sh deploy

install -d -o deploy -g deploy -m 755 /opt/adhoc-server /opt/adhoc-server/releases
install -m 755 "$here/receive.sh" /usr/local/bin/adhoc-server-receive
install -m 644 "$here/adhoc-server.service" /etc/systemd/system/adhoc-server.service

sudoers=/etc/sudoers.d/adhoc-server
echo 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl reload adhoc-server, /usr/bin/systemctl restart adhoc-server' > "$sudoers.new"
chmod 440 "$sudoers.new"
visudo -cf "$sudoers.new" > /dev/null
mv "$sudoers.new" "$sudoers"

install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
printf 'command="/usr/local/bin/adhoc-server-receive",restrict %s\n' "$KEY" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

# If sshd only lets some users in (AllowUsers), let deploy in too: AllowUsers
# lines add up, wherever they are. Without any, everyone may log in already,
# and adding one would shut the others out.
dropin=/etc/ssh/sshd_config.d/adhoc-server.conf
if sshd -T 2> /dev/null | grep -qi '^allowusers ' && ! sshd -T 2> /dev/null | grep -qix 'allowusers deploy'; then
  echo 'AllowUsers deploy' > "$dropin"
  if sshd -t; then
    systemctl reload ssh 2> /dev/null || systemctl reload sshd
  else
    rm -f "$dropin"
    echo "sshd didn't accept $dropin; left it out" >&2
    exit 1
  fi
fi

# The settings hold secrets; systemd reads them as root.
if [ -e /etc/adhoc-server.env ]; then chmod 600 /etc/adhoc-server.env; fi

systemctl daemon-reload
systemctl enable adhoc-server
# A release that's already here comes back up with the new unit.
if [ -e /opt/adhoc-server/current ]; then systemctl restart adhoc-server; fi

if command -v ufw > /dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 27312/tcp
  ufw allow 27313/tcp
  ufw allow 27314/tcp
fi

echo
echo "Done. Set the GitHub secret ADHOC_SERVER_HOST_KEY to this machine's host key:"
cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d' ' -f1,2
