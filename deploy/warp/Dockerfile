# Cloudflare WARP in proxy mode, with an HTTP CONNECT front and a rotation endpoint for sousvide.
# The front is socat and shell (serve.sh): nothing but Debian packages and Cloudflare's.
# Built where it runs, as compose.yaml does from this directory. sousvide publishes no image of it:
# it contains Cloudflare's client, which sousvide has no licence to redistribute.
FROM debian:trixie-slim

ENV DEBIAN_FRONTEND=noninteractive

# Cloudflare's own apt repository, verified with its signing key. The package ships for amd64 and arm64.
# socat 1.8 (trixie) speaks SOCKS5, which WARP's proxy mode offers.
# The repository holds only Cloudflare's newest client, so a build cannot name a version: it gets
# the newest, and entrypoint.sh logs which.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl socat \
    && curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg -o /usr/share/keyrings/cloudflare-warp.asc \
    && echo 'deb [signed-by=/usr/share/keyrings/cloudflare-warp.asc] https://pkg.cloudflareclient.com/ trixie main' > /etc/apt/sources.list.d/cloudflare-client.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends cloudflare-warp \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

COPY common.sh entrypoint.sh rotate.sh serve.sh status.sh /usr/local/lib/warp/
RUN chmod +x /usr/local/lib/warp/*.sh

# The registration lives here: keep it on a volume so a restart keeps its identity.
VOLUME /var/lib/cloudflare-warp
# 1080: HTTP CONNECT proxy. 1081: rotation endpoint. Both for the Compose network only; nothing publishes them.
EXPOSE 1080 1081

HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
    CMD ["/usr/local/lib/warp/status.sh"]

ENTRYPOINT ["/usr/local/lib/warp/entrypoint.sh"]
