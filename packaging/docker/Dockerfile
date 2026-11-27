# Image « Gestion des stocks » : exécutable unique (Node SEA) dans une image distroless, non-root.
# Construction depuis la racine du dépôt :
#   docker build -f packaging/docker/Dockerfile -t gestion-stock .
# Le conteneur n'écoute que sur 8080 (HTTP) et 8443 (HTTPS) ; données dans le volume /data.

# --- Construction : même chaîne que le CI (npm ci sans scripts, SPA, exécutable unique) ---
FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --ignore-scripts \
 && npm run check:no-native \
 && npm run build -w web \
 && node packaging/sea/build-sea.mjs --no-verify

# --- Exécution : glibc + libstdc++ seulement (pas de shell, pas de gestionnaire de paquets) ---
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build --chown=65532:65532 /src/packaging/sea/dist/gestion-stock /app/gestion-stock
ENV GS_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8080 8443
USER 65532:65532
ENTRYPOINT ["/app/gestion-stock"]
CMD ["start", "--lan", "--data-dir", "/data"]
