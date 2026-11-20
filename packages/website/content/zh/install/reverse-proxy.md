---
title: 反向代理与 HTTPS
sidebarLabel: 反向代理
description: 使用 Caddy、nginx、Traefik 或内置 TLS 选项设置公开 URL、终止 TLS 并转发正确的请求头。
---

先通过 [Docker 或 Compose](docker.md) 或[从源码](source.md)安装 sousvide，然后在服务只有你能访问时创建第一个管理员账户。从下面的代理示例中选择一个，或者使用[内置 TLS](#内置-tls)。把
`sousvide.example.com` 替换为你的域名，将其 DNS 记录指向服务器，并放行入站 TCP 端口 80 和 443。

## 应用设置

将 `SOUSVIDE_PUBLIC_ORIGIN` 设置为浏览器所访问的确切源（origin），包括协议和任何非默认端口，不带路径，也不带结尾斜杠：

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

在反向代理之后，这一项是必需的。表单提交和 API 写入请求都会以它为准进行校验；否则注册和登录会失败，返回 403“Cross-origin request rejected”。仅靠转发请求头无法替代这项设置。修改 sousvide 的环境后，请重启或重新创建它。

将 `SOUSVIDE_TRUST_PROXY` 设置为仅包含代理发起连接所用的 IP 或 CIDR，多个值用逗号分隔。对于通过 IPv4
回环地址直接连接源码安装的代理，使用 `SOUSVIDE_TRUST_PROXY=127.0.0.1`。如果是宿主机上的代理连接 Docker
发布的端口，应用看到的可能是 Docker 网桥网关的地址。请检查容器的网络，并使用那个连接地址。

使用 Compose 时，在安装目录中执行：

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

使用 `docker run` 时：

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

下面的 Traefik 示例为代理分配了固定地址，并且只信任该地址。切勿使用 `0.0.0.0/0` 或 `::/0`。
sousvide 只信任来自列表中对端的 `X-Forwarded-For`，从右往左读取地址链并跳过受信任的跃点。在代理之后把 `SOUSVIDE_TRUST_PROXY` 留空，会导致所有用户共享同一个 IP 速率限制，于是一个访客就能把所有人都锁在登录之外。

代理必须保留 `Host`，并发送 `X-Forwarded-Proto` 和 `X-Forwarded-For`。每个代理都应追加其直接对端的地址，或者用该地址替换不受信任的传入地址链。如果前面还有另一层代理或 CDN，也要在每一跳上配置其受信任地址。这些示例假定代理直接接受浏览器连接。

当由代理终止 TLS 时，请不要设置 `SOUSVIDE_TLS_CERT_PATH`、`SOUSVIDE_TLS_KEY_PATH` 和 `SOUSVIDE_HTTP_REDIRECT_PORT`。当 sousvide 自己提供 TLS，或 `SOUSVIDE_PUBLIC_ORIGIN` 以 `https:` 开头时，sousvide 都会以 HTTPS 模式运行，因此即使代理终止 TLS 后以明文 HTTP 与 sousvide 通信，也同样处于 HTTPS 模式。在 HTTPS 模式下，登录 Cookie
带有 `Secure` 属性，名称为 `__Host-at` 和 `__Host-rt`；除非设置了 `SOUSVIDE_HSTS=off`，否则会发送 HSTS；带有内容安全策略（Content Security Policy）的响应还会加上 `upgrade-insecure-requests`。否则 Cookie
名称为 `at` 和 `rt`，并且没有这些保护。如果你的代理已经添加了 HSTS，请在 sousvide 中设置
`SOUSVIDE_HSTS=off`，以避免重复的响应头。请保持端口 7676 不对外开放：对于宿主机上的代理，只将其发布在回环地址上；对于容器中的代理，使用共享的 Docker 网络而不发布该端口。

## 上传与视频流

为了导入 Google Takeout，请在 `/api/imports/` 上允许 **256 MB**（268,435,456 字节，即 256 MiB）的请求体。在 `/api/account/avatar` 上允许 3 MiB，用于 2 MiB 的头像文件加上封装开销。其他位置保持较小的限制。这些是代理层面的上限；sousvide 仍会执行自己的限制，包括历史记录、文件导出和 Takeout 上传的 200 MiB，以及其他导入格式更小的限制。

经由 `/player/proxy` 的视频响应可能会持续数分钟。请使用较长的上游读取超时，例如两次读取之间 300 秒，并以流式方式传输响应，而不是缓冲整个视频。不要为整个响应的总时长设置较短的超时；直播可能持续更久。

引入共享片段（snippet）时，不要重复设置同一条指令。在添加请求头、请求体限制或超时之前，先检查片段中已经包含了什么。在 nginx 中，在同一配置作用域内重复 `proxy_read_timeout` 之类的指令可能导致无法启动。
location 中的请求体限制可以有意覆盖从 server 继承的限制，如下面的示例所示。

## 响应压缩

当浏览器接受 gzip 时，sousvide 会对自己的 HTML、JSON 和文本响应进行 gzip 压缩，而不处理视频、图片和已编码的响应。在代理之后，只应由一方负责压缩。如果你的代理会压缩响应，请在它转发给 sousvide 的请求中移除浏览器的 `Accept-Encoding` 请求头。这样 sousvide 会发送未压缩的响应体，由代理统一压缩一次，并在支持时使用 brotli 或 zstd。忘了这一步也不会让页面出错，因为代理会跳过已经带有 `Content-Encoding`
的响应，但压缩工作就会在 sousvide 唯一的事件循环中进行，代理更好的编码器也就用不上了。

请把代理的压缩限制在文本和 JSON 类型上，让 `/player/proxy` 的视频和 `/_image` 的缩略图原样通过。

- nginx：在 HTTPS server 中，于其他 `proxy_set_header` 行旁边添加 `proxy_set_header Accept-Encoding "";`，并启用 `gzip on;`、`gzip_vary on;`，以及一个列出文本和 JSON 类型的 `gzip_types`。默认的 `gzip_types`
  已经排除了视频和图片。
- Caddy：在 `reverse_proxy` 内添加 `header_up -Accept-Encoding`，并在站点块中添加 `encode zstd gzip` 指令。
  `encode` 默认只压缩类文本类型。
- Traefik：挂载一个 `compress` 中间件，其 `includedcontenttypes` 列出 `text/html`、`text/css`、
  `application/javascript` 和 `application/json`；再挂载一个带有 `customrequestheaders.Accept-Encoding=`
  的 `headers` 中间件（空值会移除该请求头）。

如果代理不做压缩，则无需任何改动：sousvide 负责压缩，代理直接透传 gzip 响应体。

## Caddy

这个 Caddy 2 示例运行在宿主机上，通过 `127.0.0.1:7676` 访问 sousvide。Caddy 会自动获取和续期证书，并自动把 HTTP 重定向到 HTTPS。将以下内容保存为 `/etc/caddy/Caddyfile`：

```caddyfile
(sousvide_upstream) {
    reverse_proxy 127.0.0.1:7676 {
        transport http {
            read_timeout 300s
        }
    }
}

sousvide.example.com {
    handle /api/imports/* {
        request_body {
            max_size 268435456
        }
        import sousvide_upstream
    }

    handle /api/account/avatar {
        request_body {
            max_size 3145728
        }
        import sousvide_upstream
    }

    handle {
        request_body {
            max_size 1048576
        }
        import sousvide_upstream
    }
}
```

Caddy 默认会保留 `Host` 并提供转发请求头；这里不需要额外的 `header_up` 指令。共享片段在每个互斥的处理器中各引入一次。请参阅 Caddy 的[代理默认值与超时](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
和[请求体限制](https://caddyserver.com/docs/caddyfile/directives/request_body)。

验证并重新加载：

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

这个站点运行在宿主机上，由 nginx 终止 TLS。请先获取证书，例如使用 Certbot 的 DNS 质询。如果使用 HTTP-01，一开始只启用下面监听 80 端口的 server，并使用
`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com`；请先创建 webroot 目录。证书文件存在之后再启用 HTTPS server。将该站点保存在 nginx 所引入的站点目录中，位于 `http` 上下文内：

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name sousvide.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    location / {
        return 308 https://sousvide.example.com$request_uri;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name sousvide.example.com;

    ssl_certificate /etc/letsencrypt/live/sousvide.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sousvide.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    client_max_body_size 1m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 300s;
    proxy_buffering off;

    location /api/imports/ {
        client_max_body_size 256m;
        proxy_pass http://127.0.0.1:7676;
    }

    location = /api/account/avatar {
        client_max_body_size 3m;
        proxy_pass http://127.0.0.1:7676;
    }

    location / {
        proxy_pass http://127.0.0.1:7676;
    }
}
```

[nginx 读取超时](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)作用于两次读取之间，而不是把视频流限制在五分钟以内。在这个示例中，HSTS 由 sousvide 提供。请配置 Certbot 续期的 deploy hook，在续期后重新加载 nginx，然后验证并重新加载站点：

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## 使用 Compose 标签配置 Traefik

这个独立的 Compose 文件用于替换仅包含应用的 Compose 文件，而不是叠加在它之上。请先按照
[Docker 指南](docker.md#创建第一个管理员账户)创建第一个管理员账户，然后停止该部署，但不要删除其数据卷。在下面使用它现有的卷名（对于 `docker run` 示例是 `sousvide`；对于 Compose 通常是 `<project>_sousvide`）。可以用 `docker volume ls` 列出所有卷。在新文件旁边创建一个 `.env`：

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

将以下内容保存为 `compose.yaml`。修改其中每一处 `sousvide.example.com`。该示例使用 Traefik v3.6 和一个专用子网；如果它与你现有的网络重叠，请选择另一个子网。

```yaml
services:
  traefik:
    image: traefik:v3.6
    restart: unless-stopped
    command:
      - --providers.docker=true
      - --providers.docker.exposedbydefault=false
      - --entrypoints.web.address=:80
      - --entrypoints.web.http.redirections.entrypoint.to=websecure
      - --entrypoints.web.http.redirections.entrypoint.scheme=https
      - --entrypoints.websecure.address=:443
      - --entrypoints.websecure.transport.respondingtimeouts.readtimeout=300s
      - --entrypoints.websecure.transport.respondingtimeouts.writetimeout=0s
      - --certificatesresolvers.letsencrypt.acme.email=${ACME_EMAIL:?set ACME_EMAIL}
      - --certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json
      - --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - certificates:/letsencrypt
    networks:
      proxy:
        ipv4_address: 172.30.76.2

  sousvide:
    image: ghcr.io/crutchcrew/sousvide:${SOUSVIDE_VERSION:?set SOUSVIDE_VERSION}
    restart: unless-stopped
    volumes:
      - sousvide:/data
    environment:
      SOUSVIDE_PUBLIC_ORIGIN: https://sousvide.example.com
      SOUSVIDE_TRUST_PROXY: 172.30.76.2
      SOUSVIDE_ACCESS: private
      SOUSVIDE_REGISTRATION: invite
    networks:
      - proxy
    labels:
      - traefik.enable=true
      - traefik.docker.network=sousvide-proxy
      - traefik.http.services.sousvide.loadbalancer.server.port=7676
      - traefik.http.services.sousvide.loadbalancer.passhostheader=true
      - traefik.http.routers.sousvide.rule=Host(`sousvide.example.com`)
      - traefik.http.routers.sousvide.entrypoints=websecure
      - traefik.http.routers.sousvide.tls.certresolver=letsencrypt
      - traefik.http.routers.sousvide.service=sousvide
      - traefik.http.routers.imports.rule=Host(`sousvide.example.com`) && PathPrefix(`/api/imports/`)
      - traefik.http.routers.imports.entrypoints=websecure
      - traefik.http.routers.imports.tls.certresolver=letsencrypt
      - traefik.http.routers.imports.service=sousvide
      - traefik.http.routers.imports.middlewares=takeout-limit
      - traefik.http.middlewares.takeout-limit.buffering.maxrequestbodybytes=268435456
      - traefik.http.middlewares.takeout-limit.buffering.memrequestbodybytes=1048576
      - traefik.http.routers.avatar.rule=Host(`sousvide.example.com`) && Path(`/api/account/avatar`)
      - traefik.http.routers.avatar.entrypoints=websecure
      - traefik.http.routers.avatar.tls.certresolver=letsencrypt
      - traefik.http.routers.avatar.service=sousvide
      - traefik.http.routers.avatar.middlewares=avatar-limit
      - traefik.http.middlewares.avatar-limit.buffering.maxrequestbodybytes=3145728

networks:
  proxy:
    name: sousvide-proxy
    ipam:
      config:
        - subnet: 172.30.76.0/24

volumes:
  sousvide:
    external: true
    name: ${SOUSVIDE_DATA_VOLUME:?set the existing data volume name}
  certificates:
```

Traefik 默认会转发主机名并设置转发请求头。更具体的上传路由器优先于只匹配主机名的路由器。
[buffering 中间件](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)
只应挂载到上传路由上：它同样会缓冲响应，如果挂在通用路由器上，就会妨碍视频流式传输。其他路由保留
sousvide 自身更小的请求体限制。请为 Traefik 预留磁盘空间，以容纳并发缓冲的上传。它的[入口点超时](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)
允许用五分钟读取一次上传，并且不设响应写入的总时限，因此长视频可以持续流式传输。对于较慢的上传连接，请增大 `readtimeout`。

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## 内置 TLS

sousvide 可以直接提供 HTTPS。将 `SOUSVIDE_TLS_CERT_PATH` 和 `SOUSVIDE_TLS_KEY_PATH` 都设置为其运行用户可读的
PEM 文件。这个示例使用现有证书，并开放一个单独的 HTTP 重定向监听器。将 `SOUSVIDE_VERSION` 设置为你选定的版本，然后停止并删除正在运行的容器，同时保留其数据卷。该示例挂载的是
[`docker run` 指南](docker.md#使用-docker-run)中的 `sousvide` 卷；如果是用 Compose 安装的，卷名通常是
`<project>_sousvide`（可用 `docker volume ls` 列出），请把这个名称填入两处 `-v sousvide:/data` 选项中。如果卷名错误，或者卷中的实例从未创建过第一个管理员，下一个注册的人就会成为管理员，因此该命令会先以只读方式检查卷中的数据库是否有管理员账户，没有就停止。容器启动后，请立即确认你现有的账户能够登录。

```sh
docker run --rm --entrypoint bun -v sousvide:/data "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION" -e \
  'import { Database } from "bun:sqlite"; const db = new Database("/data/sousvide.db", { readonly: true }); if (!db.query("SELECT 1 FROM users WHERE role = ?").get("admin")) { console.error("No admin account on this volume: not starting."); process.exit(1) }' \
  && docker run -d \
  --name sousvide \
  --restart unless-stopped \
  -p 443:7676 -p 80:8080 \
  -v sousvide:/data \
  -v /etc/sousvide-certs:/certs:ro \
  -e SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com \
  -e SOUSVIDE_TLS_CERT_PATH=/certs/fullchain.pem \
  -e SOUSVIDE_TLS_KEY_PATH=/certs/privkey.pem \
  -e SOUSVIDE_HTTP_REDIRECT_PORT=8080 \
  -e SOUSVIDE_ACCESS=private \
  -e SOUSVIDE_REGISTRATION=invite \
  "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
```

HTTP 监听器会发送 308 重定向到 `SOUSVIDE_PUBLIC_ORIGIN`，后者必须使用 `https:`。镜像的健康检查能够处理 TLS。当客户端直接连接时，请将 `SOUSVIDE_TRUST_PROXY` 留空。

镜像的用户通常是 UID 100、GID 101；可以用
`docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"` 检查你所用版本的情况。请把续期后的证书复制到一个该用户可读的专用目录中，而不是挂载 Certbot 的符号链接却不带上它们指向的目标文件：

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

请在续期后通过 Certbot 的 deploy hook 运行这些命令。证书不支持热重载，必须重启。证书文件缺失或不可读会导致无法启动。对于源码安装，请改用服务用户的所有权，并重启其 systemd 服务。

## 在互联网上运行

- 在对外开放实例之前先注册第一个管理员，即使注册已关闭也是如此。
- 除非你打算允许匿名使用，否则请保持 `SOUSVIDE_ACCESS=private`。公开播放会占用你服务器的 IP 和带宽；匿名请求和视频流仍然受应用层面的额度限制。
- 优先使用 `SOUSVIDE_REGISTRATION=invite`。用[管理命令行工具](../reference/admin-cli.md)创建邀请码：使用 Compose 时用 `docker compose exec sousvide sousvide-admin create-invite`，使用 `docker run` 时用 `docker exec sousvide sousvide-admin create-invite`，从源码安装时则在 `packages/app` 中用 `bun run admin -- create-invite`。
- 设置确切的 HTTPS `SOUSVIDE_PUBLIC_ORIGIN`，并且只信任发起连接的代理。
- 如果需要指标，请将 `SOUSVIDE_METRICS_TOKEN` 设置为至少 32 个字符，或者在代理上屏蔽 `/metrics`。在生产环境中，没有令牌时 `/metrics` 返回 404。
- 请妥善保管数据卷和备份，不要外泄。`SOUSVIDE_DATA_DIR` 中的 `auth-secret` 可被用来伪造会话；数据库备份不包含它。请以镜像默认的非 root 用户运行镜像。

要轮换签名密钥，请把新密钥放在以逗号分隔的 `SOUSVIDE_AUTH_SECRETS` 的最前面（每个密钥至少 32 个字符），重启，并将旧密钥保留至少 6 小时，以免中断播放（如果只考虑登录会话，10 分钟就够了）；如果未使用的邀请码必须保持有效，则保留 72 小时（请参阅[访问控制](../configure/access.md#邀请码与管理命令行工具)），然后再移除旧密钥并再次重启。

漏洞报告方式请参阅 [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md)。

## 验证部署

这些示例需要在你自己的主机上，结合其证书、网络和代理版本进行验证。先运行上文相应的配置检查，然后执行：

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

预期 HTTPS 返回 200 并带有 `Strict-Transport-Security`，HTTP 则重定向到 HTTPS。登录一次以检查表单提交；跨源 403 通常意味着 `SOUSVIDE_PUBLIC_ORIGIN` 与浏览器的源不一致。导入一个 Takeout 文件，并播放一段视频超过五分钟。代理生成的 413 指向其请求体限制；应用层面的拒绝则可能是 sousvide 更小的导入限制所致。如果播放在固定的时间间隔后停止，请检查每个代理的响应超时和上游读取超时。
