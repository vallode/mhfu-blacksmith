#!/bin/sh
# One-time setup of the ad hoc server's machine (Ubuntu 22.04+ or Debian 12+),
# run as root from a copy of this directory:
#
#   scp -r apps/adhoc-server/deploy root@<server>:adhoc-deploy
#   ssh root@<server> sh adhoc-deploy/setup.sh "<the deploy key's public half>"
#
# After it, GitHub Actions (.github/workflows/adhoc-server-deploy.yml) sends
# each release; nothing else needs doing on the machine. Running it again is
# safe, and is how a new receive.sh, unit or key gets there.
#
# It installs Node and curl from the system's packages, makes two users
# (adhoc runs the server and owns nothing; deploy receives releases and can
# only run receive.sh, and restart the service through sudo), installs the
# systemd unit, and opens 27312 and 27313 in ufw if ufw is on.
set -eu

KEY="${1:-}"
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

apt-get update -q
DEBIAN_FRONTEND=noninteractive apt-get install -y -q nodejs curl sudo
major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt 18 ]; then
  echo "Node $major is too old: the server needs 18 or later" >&2
  exit 1
fi

id adhoc > /dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin adhoc
id deploy > /dev/null 2>&1 || useradd --system --create-home --home-dir /home/deploy --shell /bin/sh deploy

install -d -o deploy -g deploy -m 755 /opt/adhoc-server /opt/adhoc-server/releases
install -m 755 "$here/receive.sh" /usr/local/bin/adhoc-server-receive
install -m 644 "$here/adhoc-server.service" /etc/systemd/system/adhoc-server.service

sudoers=/etc/sudoers.d/adhoc-server
echo 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart adhoc-server' > "$sudoers.new"
chmod 440 "$sudoers.new"
visudo -cf "$sudoers.new" > /dev/null
mv "$sudoers.new" "$sudoers"

install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
printf 'command="/usr/local/bin/adhoc-server-receive",restrict %s\n' "$KEY" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

systemctl daemon-reload
systemctl enable adhoc-server
# A release that's already here comes back up with the new unit.
if [ -e /opt/adhoc-server/current ]; then systemctl restart adhoc-server; fi

if command -v ufw > /dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 27312/tcp
  ufw allow 27313/tcp
fi

echo
echo "Done. Set the GitHub secret ADHOC_SERVER_HOST_KEY to this machine's host key:"
cat /etc/ssh/ssh_host_ed25519_key.pub | cut -d' ' -f1,2
