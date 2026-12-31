# ---------- build stage ----------
ARG BUN_VERSION
# This stage and the next run on the build machine's own platform, whatever the image is for: Bun can hang
# forever under emulation. The build's output is JavaScript and assets, the same for every platform.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine AS build

# Bun workspace: the root lockfile covers every package, so the root and each
# workspace package.json must be present for a frozen install.
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
COPY packages/aislist/package.json packages/aislist/package.json
COPY packages/app/package.json packages/app/package.json
COPY packages/player/package.json packages/player/package.json
COPY packages/shaka/package.json packages/shaka/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/website/package.json packages/website/package.json
# The root package (`sousvide`) is installed too: its devDependencies hold the tsconfig bases
# (@configg/bases, @tsconfig/bases) that workspace tsconfigs extend, and the build resolves them.
RUN bun install --frozen-lockfile --ignore-scripts --filter sousvide --filter @sousvide/app

COPY packages/ui packages/ui
COPY packages/player packages/player
COPY packages/aislist packages/aislist
# The documentation: its Markdown is rendered at build time and ends up in the server bundle, so only the
# build stage needs these, and the runtime image stays free of them.
COPY packages/website/content packages/website/content
COPY packages/website/src packages/website/src
COPY packages/app packages/app

WORKDIR /app/packages/app
RUN bun --bun astro build
# The admin CLI (invites, promote, reset-password), bundled because the runtime has no app sources
RUN bun build scripts/admin.ts --target=bun --outdir=dist/cli

# ---------- runtime dependencies stage ----------
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-alpine AS dependencies
ARG TARGETARCH

WORKDIR /app

# Only production dependencies of the app package, with the native ones (sharp) for the image's CPU
COPY package.json bun.lock bunfig.toml ./
COPY packages/aislist/package.json packages/aislist/package.json
COPY packages/app/package.json packages/app/package.json
COPY packages/player/package.json packages/player/package.json
COPY packages/shaka/package.json packages/shaka/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/website/package.json packages/website/package.json
RUN case "$TARGETARCH" in amd64) cpu=x64 ;; *) cpu="$TARGETARCH" ;; esac && \
    bun install --frozen-lockfile --production --ignore-scripts --filter @sousvide/app --cpu="$cpu"

# config.ts imports @sousvide/aislist; the list itself is in the server bundle, and its license ships with the image
COPY packages/aislist/src packages/aislist/src
COPY packages/aislist/data/LICENSE packages/aislist/data/LICENSE
# The build compiled most dependencies into dist: /runtime gets only the packages that dist and start.ts still
# import, and the script fails if anything doesn't resolve from there
RUN --mount=type=bind,from=build,source=/app,target=/build \
    bun /build/packages/app/scripts/copy-runtime-packages.ts /app /runtime

# ---------- runtime stage ----------
FROM oven/bun:${BUN_VERSION}-alpine AS runtime

WORKDIR /app

COPY --from=dependencies /runtime ./

WORKDIR /app/packages/app

# Copy the built server and migration files
COPY packages/app/package.json ./package.json
COPY --from=build /app/packages/app/dist ./dist
# The license and the notices of the bundled third-party code ship with the image
COPY LICENSE THIRD_PARTY_NOTICES.md /app/
COPY packages/app/src/db/migrations ./src/db/migrations
# Start wrapper, its config, the HTTP redirect listener and the Bonjour responder with its shutdown hooks
COPY packages/app/src/start.ts ./src/start.ts
COPY packages/app/src/server/precompressed-assets.ts packages/app/src/server/accept-encoding.ts packages/app/src/server/config.ts packages/app/src/server/config-renamed.ts packages/app/src/server/validation.ts packages/app/src/server/http-redirect.ts packages/app/src/server/bonjour.ts packages/app/src/server/bonjour-address.ts packages/app/src/server/bonjour-goodbye.ts packages/app/src/server/bonjour-log.ts packages/app/src/server/bonjour-records.ts packages/app/src/server/bonjour-transport.ts packages/app/src/server/early-shutdown.ts packages/app/src/server/shutdown-hooks.ts ./src/server/

# Non-root user for security; create /data before VOLUME so Docker sets the
# right ownership on first mount (volumes inherit the directory's owner/mode).
# 0700: the database, backups and signing key in it are the sousvide user's alone.
RUN addgroup -S sousvide && adduser -S sousvide -G sousvide && \
    install -d -o sousvide -g sousvide -m 0700 /data && \
    printf '#!/bin/sh\nexec bun /app/packages/app/dist/cli/admin.js "$@"\n' > /usr/local/bin/sousvide-admin && \
    chmod +x /usr/local/bin/sousvide-admin
USER sousvide

# /data holds the SQLite database and backups; mount a volume here for persistence
VOLUME /data

ENV NODE_ENV=production
ENV SOUSVIDE_DATABASE_PATH=/data/sousvide.db
ENV SOUSVIDE_MIGRATIONS_PATH=/app/packages/app/src/db/migrations
ENV SOUSVIDE_HOST=0.0.0.0
# No SOUSVIDE_PORT: the server listens on 7676 unless it is set, or a platform such as Cloud Run sets PORT

EXPOSE 7676

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const tls = Boolean(Bun.env.SOUSVIDE_TLS_CERT_PATH); const port = Bun.env.SOUSVIDE_PORT || Bun.env.PORT || '7676'; const r = await fetch((tls ? 'https' : 'http') + '://localhost:' + port + '/healthz', tls ? { tls: { rejectUnauthorized: false } } : undefined); process.exit(r.ok ? 0 : 1)"

# OCI image labels
LABEL org.opencontainers.image.source="https://github.com/crutchcrew/sousvide"
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
LABEL org.opencontainers.image.description="sousvide — self-hosted YouTube history and feed"

CMD ["bun", "run", "src/start.ts"]
