#!/bin/bash
# Construit GestionStock-<version>-<arch>.pkg (pkgbuild + productbuild), NON signé ni notarisé
# (signature Developer ID reportée par décision du client : voir docs/guide-installation.md,
# ouverture manuelle Gatekeeper « clic droit > Ouvrir »).
#
# Usage : packaging/macos/build-pkg.sh <version> <arm64|x64> [chemin du binaire SEA]
# Par défaut le binaire est packaging/sea/dist/gestion-stock. À lancer sur macOS.
set -euo pipefail

VERSION="${1:?version attendue, ex. 0.1.0}"
ARCH="${2:?architecture attendue : arm64 ou x64}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BINARY="${3:-${HERE}/../sea/dist/gestion-stock}"
OUT="${HERE}/../sea/dist"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

case "${ARCH}" in arm64 | x64) ;; *) echo "Architecture inconnue : ${ARCH}" >&2; exit 2 ;; esac
[ -f "${BINARY}" ] || { echo "Binaire introuvable : ${BINARY} (npm run build:sea)" >&2; exit 2; }

ROOT="${WORK}/root"
mkdir -p "${ROOT}/usr/local/gestion-stock" "${ROOT}/Library/LaunchDaemons"
install -m 755 "${BINARY}" "${ROOT}/usr/local/gestion-stock/gestion-stock"
install -m 644 "${HERE}/fr.gestion-stock.plist" "${ROOT}/Library/LaunchDaemons/fr.gestion-stock.plist"

chmod 755 "${HERE}/scripts/postinstall"
pkgbuild \
  --root "${ROOT}" \
  --identifier "fr.gestion-stock.pkg" \
  --version "${VERSION}" \
  --scripts "${HERE}/scripts" \
  --install-location "/" \
  "${WORK}/component.pkg"

cat > "${WORK}/distribution.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1">
  <title>Gestion des stocks</title>
  <options customize="never" require-scripts="true" hostArchitectures="$([ "${ARCH}" = arm64 ] && echo arm64 || echo x86_64)"/>
  <allowed-os-versions><os-version min="13.0"/></allowed-os-versions>
  <choices-outline><line choice="default"/></choices-outline>
  <choice id="default" title="Gestion des stocks"><pkg-ref id="fr.gestion-stock.pkg"/></choice>
  <pkg-ref id="fr.gestion-stock.pkg" version="${VERSION}">component.pkg</pkg-ref>
</installer-gui-script>
EOF

mkdir -p "${OUT}"
productbuild --distribution "${WORK}/distribution.xml" --package-path "${WORK}" \
  "${OUT}/GestionStock-${VERSION}-${ARCH}.pkg"
echo "Paquet : ${OUT}/GestionStock-${VERSION}-${ARCH}.pkg"
