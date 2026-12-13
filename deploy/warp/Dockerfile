# Cloudflare WARP in proxy mode, with an HTTP CONNECT front and a control endpoint for sousvide.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

# Cloudflare's own apt repository, verified with its signing key. The package ships for amd64 and arm64.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl python3 \
    && curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg -o /usr/share/keyrings/cloudflare-warp.asc \
    && echo 'deb [signed-by=/usr/share/keyrings/cloudflare-warp.asc] https://pkg.cloudflareclient.com/ bookworm main' > /etc/apt/sources.list.d/cloudflare-client.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends cloudflare-warp \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

COPY common.sh entrypoint.sh rotate.sh status.sh control.py /usr/local/lib/warp/
RUN chmod +x /usr/local/lib/warp/*.sh

# The registration lives here: keep it on a volume so a restart keeps its identity.
VOLUME /var/lib/cloudflare-warp
# 1080: HTTP CONNECT proxy. 1081: control endpoint. Both for the Compose network only; nothing publishes them.
EXPOSE 1080 1081

HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
    CMD curl --fail --silent --max-time 9 http://127.0.0.1:1081/healthz || exit 1

ENTRYPOINT ["/usr/local/lib/warp/entrypoint.sh"]
