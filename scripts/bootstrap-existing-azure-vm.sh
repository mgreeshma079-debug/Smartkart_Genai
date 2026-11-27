#!/usr/bin/env bash
set -euo pipefail

domain="${1:-}"
email="${2:-}"
admin_user="${3:-}"
public_key_file="${4:-}"
deploy_user="smartcart-deploy"

if [[ "$EUID" -ne 0 ]]; then
    echo "Run this script with sudo." >&2
    exit 1
fi
if [[ -z "$domain" || -z "$email" || -z "$admin_user" || -z "$public_key_file" ]]; then
    echo "Usage: sudo bash bootstrap-existing-azure-vm.sh <public-domain> <email> <admin-user> <public-key-file>" >&2
    exit 2
fi
if [[ ! -s "$public_key_file" ]]; then
    echo "Deployment public key file is missing or empty." >&2
    exit 1
fi
trap 'rm -f -- "$public_key_file" /tmp/smartcart-deploy.sh "$0"' EXIT
if [[ ! "$admin_user" =~ ^[a-z_][a-z0-9_-]*\$?$ ]] || ! id "$admin_user" >/dev/null 2>&1; then
    echo "Administrator SSH user '$admin_user' must already exist on this VM." >&2
    exit 1
fi
if [[ ! "$domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,}$ ]]; then
    echo "Provide a DNS hostname that resolves to this VM's public IP for HTTPS." >&2
    exit 1
fi
if [[ ! "$email" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
    echo "Provide a valid email address for the HTTPS certificate." >&2
    exit 1
fi

if ! grep -qiE '^(ID=ubuntu|ID_LIKE=.*ubuntu)' /etc/os-release; then
    echo "This bootstrap supports Ubuntu Linux VMs." >&2
    exit 1
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl gnupg nginx certbot python3-certbot-nginx

install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
chmod 0644 /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
    >/etc/apt/sources.list.d/nodesource.list
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs

if ! command -v ollama >/dev/null 2>&1; then
    curl -fsSL https://ollama.com/install.sh | sh
fi
systemctl enable --now ollama
ollama pull llama3.2

if ! id smartcart >/dev/null 2>&1; then
    useradd --system --home-dir /opt/smartcart --shell /usr/sbin/nologin smartcart
fi
install -d -o smartcart -g smartcart /opt/smartcart /var/lib/smartcart
install -d -m 0755 /usr/local/lib/smartcart
install -o root -g root -m 0755 "$(dirname "$0")/smartcart-deploy.sh" /usr/local/lib/smartcart/deploy.sh
install -o root -g root -m 0755 /usr/local/lib/smartcart/deploy.sh /usr/local/sbin/smartcart-deploy
if ! id "$deploy_user" >/dev/null 2>&1; then
    useradd --create-home --shell /bin/bash "$deploy_user"
fi
generated_password="$(openssl rand -base64 48)"
printf '%s:%s\n' "$deploy_user" "$generated_password" | chpasswd
unset generated_password

cat >/etc/systemd/system/smartcart.service <<'UNIT'
[Unit]
Description=SmartCart AI Node.js application
After=network.target ollama.service

[Service]
Type=simple
User=smartcart
Group=smartcart
WorkingDirectory=/opt/smartcart/app
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=SMARTCART_DB_PATH=/var/lib/smartcart/smartcart.sqlite
Environment=OLLAMA_URL=http://127.0.0.1:11434
Environment=OLLAMA_MODEL=llama3.2:latest
Environment=AI_HORDE_URL=https://aihorde.net/api/v2
ExecStart=/usr/bin/node /opt/smartcart/app/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/smartcart

[Install]
WantedBy=multi-user.target
UNIT

cat >/etc/nginx/sites-available/smartcart <<NGINX
server {
    listen 80;
    server_name $domain;
    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 30s;
        proxy_send_timeout 420s;
        proxy_read_timeout 420s;
    }
}
NGINX

ln -sfn /etc/nginx/sites-available/smartcart /etc/nginx/sites-enabled/smartcart
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
systemctl daemon-reload
systemctl enable smartcart

ssh_home="$(getent passwd "$deploy_user" | cut -d: -f6)"
if [[ -z "$ssh_home" || ! -d "$ssh_home" ]]; then
    echo "Could not resolve the home directory of '$deploy_user'." >&2
    exit 1
fi
install -d -o "$deploy_user" -g "$(id -gn "$deploy_user")" -m 0700 "$ssh_home/.ssh"
authorized_keys="$ssh_home/.ssh/authorized_keys"
touch "$authorized_keys"
chmod 0600 "$authorized_keys"
chown "$deploy_user:$(id -gn "$deploy_user")" "$authorized_keys"
deploy_public_key="$(cat "$public_key_file")"
if ! grep -Fqx -- "$deploy_public_key" "$authorized_keys"; then
    printf '%s\n' "$deploy_public_key" >>"$authorized_keys"
fi

sudoers_file="/etc/sudoers.d/smartcart-deploy"
printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/smartcart-deploy\n' "$deploy_user" >"$sudoers_file"
chmod 0440 "$sudoers_file"
visudo -cf "$sudoers_file"

sshd_config="/etc/ssh/sshd_config"
if ! grep -Fq '# SmartCart GitHub deploy account' "$sshd_config"; then
    cat >>"$sshd_config" <<'SSH_CONFIG'

# SmartCart GitHub deploy account: key-only SSH access.
Match User smartcart-deploy
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PermitTTY no
    AllowAgentForwarding no
    AllowTcpForwarding no
    X11Forwarding no
    PermitTunnel no
SSH_CONFIG
fi
sshd -t
systemctl reload ssh

certbot --nginx --non-interactive --agree-tos --email "$email" --domains "$domain" --redirect
systemctl enable --now certbot.timer
echo "VM bootstrap completed."
echo "The GitHub workflow can deploy as $deploy_user using the matching private key."
echo "The app service starts on the first successful GitHub deployment."
echo "HTTPS is configured for https://$domain"
echo "The VM Network Security Group must allow inbound TCP 80/443 and SSH from your trusted IP."
