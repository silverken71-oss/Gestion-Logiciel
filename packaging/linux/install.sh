#!/bin/bash
# Installe « Gestion des stocks » sur Linux (systemd), en root :
#   sudo ./install.sh [chemin du binaire gestion-stock]
# Crée l'utilisateur système gestion-stock, le dossier de données (0700), l'unité systemd durcie,
# démarre le service et affiche le jeton d'installation. Idempotent (mise à jour = relancer).
#
# Variables : PREFIX (défaut /opt/gestion-stock), DATA_DIR (défaut /var/lib/gestion-stock),
# DRY_RUN=1 pour afficher les actions sans les exécuter.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BINARY="${1:-${HERE}/gestion-stock}"
[ -f "${BINARY}" ] || BINARY="${HERE}/../sea/dist/gestion-stock"
PREFIX="${PREFIX:-/opt/gestion-stock}"
DATA_DIR="${DATA_DIR:-/var/lib/gestion-stock}"
SERVICE_USER="gestion-stock"
UNIT="/etc/systemd/system/gestion-stock.service"

run() {
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "+ $*"; else "$@"; fi
}

[ -f "${BINARY}" ] || { echo "Binaire introuvable : ${BINARY}" >&2; exit 2; }
if [ "${DRY_RUN:-0}" != "1" ] && [ "$(id -u)" -ne 0 ]; then
  echo "Ce programme doit être lancé en administrateur : sudo $0" >&2
  exit 1
fi

if ! id "${SERVICE_USER}" >/dev/null 2>&1; then
  run useradd --system --home-dir "${DATA_DIR}" --shell /usr/sbin/nologin --user-group "${SERVICE_USER}"
fi

run install -d -m 755 "${PREFIX}"
run install -m 755 "${BINARY}" "${PREFIX}/gestion-stock"
run install -d -m 700 -o "${SERVICE_USER}" -g "${SERVICE_USER}" "${DATA_DIR}"

# L'unité du dépôt pointe sur les chemins par défaut ; on les adapte si PREFIX/DATA_DIR changent.
unit_tmp="$(mktemp)"
trap 'rm -f "${unit_tmp}"' EXIT
sed -e "s#/opt/gestion-stock#${PREFIX}#g" -e "s#/var/lib/gestion-stock#${DATA_DIR}#g" \
  "${HERE}/gestion-stock.service" > "${unit_tmp}"
run install -m 644 "${unit_tmp}" "${UNIT}"

run systemctl daemon-reload
run systemctl enable --now gestion-stock.service

if [ "${DRY_RUN:-0}" != "1" ]; then
  token=""
  for _ in $(seq 1 20); do
    sleep 1
    token=$(sudo -u "${SERVICE_USER}" "${PREFIX}/gestion-stock" print-setup-token --data-dir "${DATA_DIR}" 2>/dev/null | head -n 1 || true)
    [ -n "${token}" ] && break
  done
  echo
  echo "Installation terminée. Ouvrez http://localhost:8080 sur ce serveur."
  echo "Pour les autres postes : http://<adresse-du-serveur>:8080/certificat.html (installer le certificat), puis https://<adresse-du-serveur>:8443"
  [ -n "${token}" ] && echo "Code d'installation (création du premier compte) : ${token}"
fi
