# ---------- build stage ----------
ARG BUN_VERSION
FROM oven/bun:${BUN_VERSION}-alpine AS build

# Bun workspace: the root lockfile covers every package, so the root and each
# workspace package.json must be present for a frozen install.
WORKDIR /app

COPY package.json bun.lock bunfig.toml ./
COPY patches patches
COPY packages/aislist/package.json packages/aislist/package.json
COPY packages/app/package.json packages/app/package.json
COPY packages/shaka/package.json packages/shaka/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/website/package.json packages/website/package.json
# The root package (`sousvide`) is installed too: its devDependencies hold the tsconfig bases
# (@configg/bases, @tsconfig/bases) that workspace tsconfigs extend, and the build resolves them.
RUN bun install --frozen-lockfile --ignore-scripts --filter sousvide --filter @sousvide/app

COPY packages/ui packages/ui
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

# ---------- engine build stage ----------
# sousvide-engine (engine/README.md): a static musl binary, built natively for each target platform, so a
# multi-arch build (`docker buildx build --platform linux/amd64,linux/arm64`) needs no cross toolchain.
FROM rust:1.100.1-alpine AS engine

# A C toolchain for aws-lc-sys (rustls' crypto)
RUN apk add --no-cache build-base cmake perl

WORKDIR /engine

# Dependencies first, in their own layer, so a source change doesn't rebuild them
COPY engine/Cargo.toml engine/Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && \
    cargo build --release --locked && \
    rm -rf src

COPY engine/src src
# COPY keeps the sources' modification times, which can be older than the placeholder's build
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

# ---------- runtime stage ----------
FROM oven/bun:${BUN_VERSION}-alpine AS runtime

# tini runs the engine as PID 1 and reaps zombies. sousvide-start runs the front door
# (engine/README.md), or the Bun server on its own as before the engine with SOUSVIDE_ENGINE=off.
# Both come first, so a rebuild of the app or the engine reuses this layer.
RUN apk add --no-cache tini && \
    printf '#!/bin/sh\nif [ "$SOUSVIDE_ENGINE" = off ]; then exec bun run src/start.ts; fi\nexec sousvide-engine\n' > /usr/local/bin/sousvide-start && \
    chmod +x /usr/local/bin/sousvide-start

WORKDIR /app

# Only production dependencies of the app package
COPY package.json bun.lock bunfig.toml ./
COPY patches patches
COPY packages/aislist/package.json packages/aislist/package.json
COPY packages/app/package.json packages/app/package.json
COPY packages/shaka/package.json packages/shaka/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/website/package.json packages/website/package.json
RUN bun install --frozen-lockfile --production --ignore-scripts --filter @sousvide/app

WORKDIR /app/packages/app

# Copy the built server and migration files; @sousvide/ui and @sousvide/aislist are workspace dependencies of the app
COPY packages/ui /app/packages/ui
# config.ts imports @sousvide/aislist, whose module reads the bundled CSV
COPY packages/aislist/src /app/packages/aislist/src
COPY packages/aislist/data /app/packages/aislist/data
COPY --from=build /app/packages/app/dist ./dist
# The license and the notices of the bundled third-party code ship with the image
COPY LICENSE THIRD_PARTY_NOTICES.md /app/
COPY packages/app/src/db/migrations ./src/db/migrations
# Start wrapper (bridges SOUSVIDE_TLS_*, SOUSVIDE_HOST and SOUSVIDE_PORT to the Node adapter), its config (and the engine settings it reads) and the HTTP redirect listener
COPY packages/app/src/start.ts ./src/start.ts
# and the benchmark-only upstream override it installs (a no-op unless SOUSVIDE_BENCH=1)
COPY packages/app/src/server/config.ts packages/app/src/server/config-renamed.ts packages/app/src/server/validation.ts packages/app/src/server/http-redirect.ts packages/app/src/server/engine.ts packages/app/src/server/constant-time.ts packages/app/src/server/upstream-override.ts ./src/server/

# Non-root user for security; create /data before VOLUME so Docker sets the
# right ownership on first mount (volumes inherit the directory's owner/mode).
# sousvide-admin runs beside the engine, not under it: it asks the engine which features it owns
# (SOUSVIDE_ENGINE_OWNS, as the engine's child gets it), so it doesn't migrate the live database
# the engine migrates; with SOUSVIDE_ENGINE=off it migrates as the Bun server does.
RUN addgroup -S sousvide && adduser -S sousvide -G sousvide && \
    mkdir -p /data && chown sousvide:sousvide /data && \
    printf '#!/bin/sh\nif [ "$SOUSVIDE_ENGINE" != off ]; then SOUSVIDE_ENGINE_OWNS="$(sousvide-engine --owned-features)" || exit 1; export SOUSVIDE_ENGINE_OWNS; fi\nexec bun /app/packages/app/dist/cli/admin.js "$@"\n' > /usr/local/bin/sousvide-admin && \
    chmod +x /usr/local/bin/sousvide-admin
# The front door (engine/README.md), last: an engine change rebuilds only this layer
COPY --from=engine /engine/target/release/sousvide-engine /usr/local/bin/sousvide-engine
USER sousvide

# /data holds the SQLite database and backups; mount a volume here for persistence
VOLUME /data

ENV NODE_ENV=production
ENV SOUSVIDE_DATABASE_PATH=/data/sousvide.db
ENV SOUSVIDE_MIGRATIONS_PATH=/app/packages/app/src/db/migrations
ENV SOUSVIDE_HOST=0.0.0.0
# Where the engine runs `bun src/start.ts`, on 127.0.0.1:SOUSVIDE_WEB_PORT (default 7677)
ENV SOUSVIDE_WEB_DIR=/app/packages/app
# No SOUSVIDE_PORT: the server listens on 7676 unless it is set, or a platform such as Cloud Run sets PORT

EXPOSE 7676

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const tls = Boolean(Bun.env.SOUSVIDE_TLS_CERT_PATH); const port = Bun.env.SOUSVIDE_PORT || Bun.env.PORT || '7676'; const r = await fetch((tls ? 'https' : 'http') + '://localhost:' + port + '/healthz', tls ? { tls: { rejectUnauthorized: false } } : undefined); process.exit(r.ok ? 0 : 1)"

# OCI image labels
LABEL org.opencontainers.image.source="https://github.com/crutchcrew/sousvide"
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
LABEL org.opencontainers.image.description="sousvide — self-hosted YouTube history and feed"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sousvide-start"]
