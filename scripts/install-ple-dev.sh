#!/usr/bin/env bash
#
# install-ple-dev.sh — install the autostart service for the PLE app so
# `npm start` (which boots server.js on :8080 + img-server on :8081) comes up
# automatically on every login/boot and restarts if it crashes.
#
# Usage:
#     bash scripts/install-ple-dev.sh          # install + enable + start
#     bash scripts/install-ple-dev.sh remove   # stop + disable + uninstall

set -euo pipefail

SERVICE_NAME="ple-dev"
UNIT_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ple-dev.service"
UNIT_DEST="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/${SERVICE_NAME}.service"

if [[ "${1:-}" == "remove" ]]; then
  echo "==> Removing ${SERVICE_NAME}…"
  systemctl --user stop "${SERVICE_NAME}"  2>/dev/null || true
  systemctl --user disable "${SERVICE_NAME}" 2>/dev/null || true
  rm -f "$UNIT_DEST"
  systemctl --user daemon-reload
  echo "==> Removed."
  exit 0
fi

mkdir -p "$(dirname "$UNIT_DEST")"
cp "$UNIT_SRC" "$UNIT_DEST"

systemctl --user daemon-reload
systemctl --user enable "${SERVICE_NAME}"
systemctl --user start "${SERVICE_NAME}"

# A user service only starts at boot if the user's systemd instance is kept
# alive across reboots. `enable-linger` is what makes `WantedBy=default.target`
# actually fire on boot (rather than only at first login).
if loginctl enable-linger "$USER" 2>/dev/null; then
  echo "==> Linger enabled — the service will start on system boot."
else
  echo "==> WARNING: could not enable linger."
  echo "    Run manually: sudo loginctl enable-linger $USER"
  echo "    Without it the service starts at first login, not at boot."
fi

echo "==> Installed and started ${SERVICE_NAME} (node start.js)."
echo "    App:     http://localhost:8080"
echo "    Images:  http://localhost:8081"
echo "    Status:  systemctl --user status ${SERVICE_NAME}"
echo "    Logs:    journalctl --user -u ${SERVICE_NAME} -f"
echo "    Enabled-for-boot: systemctl --user is-enabled ${SERVICE_NAME}  (should say 'enabled')"
