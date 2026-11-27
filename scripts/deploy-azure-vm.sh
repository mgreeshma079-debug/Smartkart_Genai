#!/usr/bin/env bash
set -euo pipefail

archive="${1:-}"
app="/opt/smartcart/app"

if [[ "$EUID" -ne 0 || ! -f "$archive" ]]; then
    echo "Run with sudo and provide the uploaded application archive." >&2
    exit 1
fi

apt-get update
if ! command -v node >/dev/null || ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)'; then
    apt-get install -y ca-certificates curl
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
fi

id smartcart >/dev/null 2>&1 || useradd --system --home-dir /opt/smartcart --shell /usr/sbin/nologin smartcart
systemctl stop smartcart 2>/dev/null || true
install -d -o smartcart -g smartcart "$app" /var/lib/smartcart
rm -rf "$app"/*
tar -xzf "$archive" -C "$app"
chown -R smartcart:smartcart /opt/smartcart
runuser -u smartcart -- npm ci --omit=dev --prefix "$app"

cat >/etc/systemd/system/smartcart.service <<'UNIT'
[Unit]
Description=SmartCart AI
After=network.target

[Service]
User=smartcart
WorkingDirectory=/opt/smartcart/app
Environment=PORT=3000
Environment=SMARTCART_DB_PATH=/var/lib/smartcart/smartcart.sqlite
ExecStart=/usr/bin/node /opt/smartcart/app/server.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT

chown smartcart:smartcart /var/lib/smartcart
systemctl daemon-reload
systemctl enable --now smartcart
rm -f "$archive" /tmp/smartcart-install.sh
echo "SmartCart is running on port 3000."
