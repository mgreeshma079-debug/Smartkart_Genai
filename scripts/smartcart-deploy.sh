#!/usr/bin/env bash
set -euo pipefail

archive="${1:-}"
app_root="/opt/smartcart/app"
new_app="/opt/smartcart/deploy-new"
backup="/opt/smartcart/deploy-backup"

if [[ "$EUID" -ne 0 ]]; then
    echo "Deployment must run as root through the restricted sudo command." >&2
    exit 1
fi
if [[ ! "$archive" =~ ^/tmp/smartcart-[A-Fa-f0-9-]+\.tar\.gz$ || ! -f "$archive" ]]; then
    echo "Invalid or missing deployment package." >&2
    exit 2
fi
if ! id smartcart >/dev/null 2>&1; then
    echo "The smartcart service account is missing; bootstrap the VM first." >&2
    exit 1
fi

install -d -o smartcart -g smartcart /opt/smartcart
rm -rf "$new_app" "$backup"
install -d -o smartcart -g smartcart "$new_app"
if tar -tzf "$archive" | grep -Eq '(^/|(^|/)\.\.(/|$))'; then
    echo "Deployment archive contains unsafe paths." >&2
    exit 1
fi
runuser -u smartcart -- tar -xzf "$archive" -C "$new_app"

cd "$new_app"
runuser -u smartcart -- npm ci --omit=dev --ignore-scripts --prefix "$new_app"

had_previous=0
if [[ -d "$app_root" ]]; then
    mv "$app_root" "$backup"
    had_previous=1
fi

rollback() {
    status=$?
    if [[ "$status" -ne 0 && "$had_previous" -eq 1 && -d "$backup" ]]; then
        rm -rf "$app_root"
        mv "$backup" "$app_root"
        systemctl restart smartcart || true
    fi
    rm -rf "$new_app"
    rm -f "$archive"
    exit "$status"
}
trap rollback EXIT

mv "$new_app" "$app_root"
systemctl restart smartcart

healthy=0
for attempt in {1..30}; do
    if curl --fail --silent http://127.0.0.1:3000/api/catalog >/dev/null; then
        healthy=1
        break
    fi
    sleep 2
done
if [[ "$healthy" -ne 1 ]]; then
    journalctl -u smartcart -n 50 --no-pager
    echo "SmartCart failed its local health check; deployment rolled back." >&2
    exit 1
fi

rm -rf "$backup"
trap - EXIT
rm -f "$archive"
echo "SmartCart deployment succeeded."
