---
title: リバースプロキシと HTTPS
sidebarLabel: リバースプロキシ
description: Caddy、nginx、Traefik または組み込みの TLS で、公開 URL の設定、TLS の終端、正しいヘッダーの転送を行います。
---

sousvide を[Docker または Compose](docker.md)か[ソース](source.md)からインストールし、サービスに自分だけがアクセスできる状態のうちに最初の管理者アカウントを作成します。そのうえで、以下のプロキシの例から 1 つを選ぶか、[組み込み TLS](#組み込み-tls)を使います。`sousvide.example.com` を自分のドメインに置き換え、その DNS レコードをサーバーに向け、TCP ポート 80 と 443 へのインバウンド通信を許可してください。

## アプリケーションの設定

`SOUSVIDE_PUBLIC_ORIGIN` には、ブラウザーから見た正確なオリジンを、スキームとデフォルト以外のポートを含め、パスや末尾のスラッシュなしで設定します。

```dotenv
SOUSVIDE_PUBLIC_ORIGIN=https://sousvide.example.com
```

リバースプロキシの背後では、この設定が必須です。フォームの送信と API による書き込みはこの値と照合されるため、設定しないと登録とサインインが 403「Cross-origin request rejected」で失敗します。ヘッダーを転送するだけでは、この設定の代わりになりません。環境変数を変更したら、sousvide を再起動するか再作成してください。

`SOUSVIDE_TRUST_PROXY` には、プロキシの接続元の IP または CIDR だけをカンマ区切りで設定します。IPv4 のループバック経由でソースからのインストールに直接接続するプロキシなら、`SOUSVIDE_TRUST_PROXY=127.0.0.1` を使います。ホスト上のプロキシが Docker の公開ポートに接続する場合、アプリからは代わりに Docker ブリッジのゲートウェイが見えることがあります。コンテナーのネットワークを調べ、その接続元のアドレスを使ってください。

Compose の場合は、インストールディレクトリで次を実行します。

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$(docker compose ps -q sousvide)"
```

`docker run` の場合は次のとおりです。

```sh
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' sousvide
```

以下の Traefik の例では、プロキシに固定アドレスを割り当て、そのアドレスだけを信頼します。`0.0.0.0/0` や `::/0` は決して使わないでください。sousvide は、列挙されたピアからの `X-Forwarded-For` だけを信頼し、チェーンを右から読んで信頼済みのホップを読み飛ばします。プロキシの背後で `SOUSVIDE_TRUST_PROXY` を空のままにすると、全ユーザーが 1 つの IP のレート制限を共有することになり、1 人の訪問者が全員をサインインできない状態にしてしまうおそれがあります。

プロキシは `Host` を保持し、`X-Forwarded-Proto` と `X-Forwarded-For` を送信する必要があります。各プロキシは、直接の接続元ピアのアドレスを追加するか、信頼できない受信チェーンをそのアドレスで置き換えてください。前段にさらに別のプロキシや CDN がある場合は、各ホップでも信頼するアドレスを設定してください。これらの例は、プロキシがブラウザーからの接続を直接受け付けることを前提としています。

プロキシが TLS を終端する場合は、`SOUSVIDE_TLS_CERT_PATH`、`SOUSVIDE_TLS_KEY_PATH`、`SOUSVIDE_HTTP_REDIRECT_PORT` を未設定のままにしてください。sousvide は、自身で TLS を提供している場合、または `SOUSVIDE_PUBLIC_ORIGIN` が `https:` で始まる場合に HTTPS モードで動作します。そのため、TLS を終端して sousvide とは平文の HTTP で通信するプロキシでも、HTTPS モードになります。HTTPS モードでは、サインイン用の Cookie は `Secure` 属性付きで `__Host-at` と `__Host-rt` という名前になり、`SOUSVIDE_HSTS=off` でない限り HSTS が送信され、Content Security Policy を含むレスポンスには `upgrade-insecure-requests` が追加されます。それ以外の場合、Cookie の名前は `at` と `rt` になり、これらの保護はありません。プロキシがすでに HSTS を付加している場合は、ヘッダーの重複を避けるため、sousvide で `SOUSVIDE_HSTS=off` を設定してください。ポート 7676 は非公開にしておきます。ホスト上のプロキシならループバックでのみ公開し、コンテナーのプロキシなら公開せずに共有の Docker ネットワークを使ってください。

## アップロードと動画ストリーム

Google Takeout のインポートのため、`/api/imports/` では **256 MB**（268,435,456 バイト、つまり 256 MiB）のリクエストボディを許可します。`/api/account/avatar` では、2 MiB のアバターファイルとフレーミングの分として 3 MiB を許可します。それ以外の場所では、より小さい制限のままにしてください。これらはプロキシ側の上限です。sousvide は独自の制限も引き続き適用します。履歴、ファイルエクスポート、Takeout のアップロードは 200 MiB で、その他のインポート形式にはより小さい制限があります。

`/player/proxy` を経由する動画のレスポンスは、数分間開いたままになることがあります。読み取りの間隔を 300 秒にするなど、長めのアップストリーム読み取りタイムアウトを設定し、動画全体をバッファリングせずにレスポンスをストリーミングしてください。レスポンス全体の所要時間に短いタイムアウトを設定するのは避けてください。ライブ配信ははるかに長く続くことがあります。

共有スニペットをインクルードする場合は、同じディレクティブを二重に設定しないでください。ヘッダー、ボディの制限、タイムアウトを追加する前に、スニペットにすでに何が含まれているかを確認します。nginx では、`proxy_read_timeout` などのディレクティブを同じ設定スコープで繰り返すと、起動できなくなることがあります。なお、以下の例のように、location のボディ制限で、継承した server の制限を意図的に上書きすることはできます。

## レスポンスの圧縮

sousvide は、ブラウザーが gzip を受け付ける場合、自身の HTML、JSON、テキストのレスポンスを gzip で圧縮し、動画、画像、すでにエンコード済みのレスポンスはそのままにします。プロキシの背後では、どちらか一方だけに圧縮させてください。プロキシでレスポンスを圧縮する場合は、sousvide に転送するリクエストからブラウザーの `Accept-Encoding` ヘッダーを削除します。すると sousvide は圧縮していないボディを送り、プロキシがそれを 1 回だけ圧縮します。プロキシが対応していれば、brotli や zstd が使われます。この設定を忘れてもページが壊れることはありません。プロキシはすでに `Content-Encoding` が付いたレスポンスを圧縮しないためです。ただしその場合、圧縮処理は sousvide の単一のイベントループ内で行われ、プロキシのより優れたコーデックは使われません。

`/player/proxy` の動画と `/_image` のサムネイルがそのまま通過するよう、プロキシの圧縮対象はテキストと JSON のタイプに限定してください。

- nginx：HTTPS の server で、ほかの `proxy_set_header` 行の隣に `proxy_set_header Accept-Encoding "";` を追加し、`gzip on;`、`gzip_vary on;`、およびテキストと JSON のタイプを列挙した `gzip_types` を有効にします。デフォルトの `gzip_types` は、もともと動画と画像を除外しています。
- Caddy：`reverse_proxy` の中に `header_up -Accept-Encoding` を、サイトブロックに `encode zstd gzip` ディレクティブを追加します。`encode` はデフォルトでテキスト系のタイプだけを圧縮します。
- Traefik：`text/html`、`text/css`、`application/javascript`、`application/json` を列挙した `includedcontenttypes` を持つ `compress` ミドルウェアと、`customrequestheaders.Accept-Encoding=`（空の値でヘッダーが削除されます）を持つ `headers` ミドルウェアを適用します。

プロキシで圧縮しない場合は、何も変更する必要はありません。sousvide が圧縮し、プロキシは gzip のボディをそのまま通過させます。

## Caddy

この Caddy 2 の例はホスト上で動作し、`127.0.0.1:7676` で sousvide に接続します。Caddy は証明書の取得と更新、および HTTP から HTTPS へのリダイレクトを自動で行います。次の内容を `/etc/caddy/Caddyfile` として保存します。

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

Caddy はデフォルトで `Host` を保持し、転送用のヘッダーを付加するため、ここで `header_up` ディレクティブを追加する必要はありません。共有スニペットは、排他的なハンドラーごとに 1 回ずつインポートされます。Caddy の[プロキシのデフォルトとタイムアウト](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)と[リクエストボディの制限](https://caddyserver.com/docs/caddyfile/directives/request_body)を参照してください。

検証してリロードします。

```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

## nginx

このサイト設定はホスト上で動作し、nginx で TLS を終端します。まず、たとえば Certbot の DNS チャレンジで証明書を取得してください。HTTP-01 の場合は、最初は以下のポート 80 の server だけを有効にし、`certbot certonly --webroot -w /var/www/certbot -d sousvide.example.com` を使います。webroot は先に作成しておいてください。HTTPS の server は、証明書ファイルができてから有効にします。このサイト設定は、nginx がインクルードするサイト用ディレクトリに、`http` コンテキストの中に入るように保存します。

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

[nginx の読み取りタイムアウト](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout)は読み取りの間隔に適用されるもので、ストリームを 5 分に制限するものではありません。この例では、HSTS は sousvide が付加します。更新後に nginx をリロードするよう Certbot の更新用 deploy hook を設定し、その後サイトを検証してリロードします。

```sh
sudo nginx -t
sudo systemctl reload nginx
```

## Compose ラベルを使った Traefik

このスタンドアロンの Compose ファイルは、アプリケーションだけの Compose ファイルを置き換えるもので、それに重ねて使うものではありません。[Docker ガイド](docker.md#最初の管理者アカウントを作成する)に従って最初の管理者アカウントを作成し、データボリュームを削除せずにそのデプロイを停止します。以下では、その既存のボリューム名を使います（`docker run` の例なら `sousvide`、Compose なら通常は `<project>_sousvide`）。ボリュームは `docker volume ls` で一覧表示できます。新しいファイルの隣に `.env` を作成します。

```dotenv
SOUSVIDE_VERSION=<version>
SOUSVIDE_DATA_VOLUME=sousvide
ACME_EMAIL=you@example.com
```

次の内容を `compose.yaml` として保存します。`sousvide.example.com` はすべて書き換えてください。この例では Traefik v3.6 と専用のサブネットを使います。既存のネットワークと重なる場合は、別のサブネットを選んでください。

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

Traefik はデフォルトでホストを転送し、転送用のヘッダーを設定します。より具体的なアップロード用のルーターが、ホストだけを条件とするルーターより優先されます。[バッファリングミドルウェア](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)はアップロードにだけ適用してください。このミドルウェアはレスポンスもバッファリングするため、汎用のルーターに適用すると動画のストリーミングができなくなります。その他のルートには、sousvide 独自のより小さいボディ制限がそのまま適用されます。同時にバッファリングされるアップロードの分のディスク容量を、Traefik 側に確保しておいてください。Traefik の[エントリーポイントのタイムアウト](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)の設定では、アップロードの読み取りに 5 分を許容し、レスポンス書き込み全体の期限は設けていないため、長い動画もストリーミングが続きます。アップロード回線が遅い場合は `readtimeout` を引き上げてください。

```sh
docker compose config
docker compose up -d
docker compose logs traefik sousvide
```

## 組み込み TLS

sousvide は HTTPS を直接提供できます。`SOUSVIDE_TLS_CERT_PATH` と `SOUSVIDE_TLS_KEY_PATH` の両方に、実行ユーザーが読み取れる PEM ファイルを指定します。この例では既存の証明書を使い、HTTP リダイレクト用のリスナーを別に公開します。`SOUSVIDE_VERSION` を選んだリリースに設定し、データボリュームは残したまま、実行中のコンテナーを停止して削除します。この例では[`docker run` ガイド](docker.md#docker-run-を使う)の `sousvide` ボリュームをマウントします。Compose でインストールした場合、ボリュームは通常 `<project>_sousvide` なので（`docker volume ls` で一覧表示できます）、2 つの `-v sousvide:/data` オプションの両方にその名前を指定してください。名前を間違えたボリュームや、インスタンスに最初の管理者がまだ作られていないボリュームを使うと、次にサインアップした人が管理者になってしまうため、コマンドはまずボリュームのデータベースに管理者アカウントがあるかを読み取り専用で確認し、なければ停止します。起動したらすぐに、既存のアカウントでサインインできることを確認してください。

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

HTTP リスナーは `SOUSVIDE_PUBLIC_ORIGIN` への 308 リダイレクトを返します。このオリジンは `https:` でなければなりません。イメージのヘルスチェックは TLS に対応しています。クライアントが直接接続する場合は、`SOUSVIDE_TRUST_PROXY` を空のままにしてください。

イメージのユーザーは通常 UID 100、GID 101 です。使うリリースについては `docker run --rm --entrypoint id "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"` で確認してください。Certbot のシンボリックリンクをリンク先なしでマウントするのではなく、更新された証明書を、そのユーザーが読み取れる専用のディレクトリにコピーします。

```sh
sudo install -d -o 100 -g 101 -m 0750 /etc/sousvide-certs
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/fullchain.pem /etc/sousvide-certs/fullchain.pem
sudo install -o 100 -g 101 -m 0640 /etc/letsencrypt/live/sousvide.example.com/privkey.pem /etc/sousvide-certs/privkey.pem
docker restart sousvide
```

これらのコマンドは、更新後に Certbot の deploy hook で実行します。証明書のホットリロードには対応していないため、再起動が必要です。証明書ファイルが存在しない、または読み取れない場合は起動が停止します。ソースからのインストールでは、代わりにサービスユーザーの所有権を使い、その systemd サービスを再起動してください。

## インターネット上での運用

- 登録を閉じている場合でも、インスタンスを公開する前に最初の管理者を登録してください。
- 匿名での利用を許可するつもりがない限り、`SOUSVIDE_ACCESS=private` のままにしてください。公開状態での再生には、サーバーの IP と帯域幅が使われます。匿名のリクエストとストリームにも、アプリケーション側の予算は引き続き適用されます。
- `SOUSVIDE_REGISTRATION=invite` を推奨します。招待は[管理用 CLI](../reference/admin-cli.md)で作成します。Compose の場合は `docker compose exec sousvide sousvide-admin create-invite`、`docker run` の場合は `docker exec sousvide sousvide-admin create-invite`、ソースからインストールした場合は `packages/app` で `bun run admin -- create-invite` を実行します。
- 正確な HTTPS の `SOUSVIDE_PUBLIC_ORIGIN` を設定し、接続元のプロキシだけを信頼してください。
- メトリクスが必要な場合は `SOUSVIDE_METRICS_TOKEN` を 32 文字以上に設定するか、プロキシで `/metrics` をブロックしてください。本番環境では、トークンがないと `/metrics` は 404 を返します。
- データボリュームとバックアップは非公開にしてください。`SOUSVIDE_DATA_DIR` にある `auth-secret` を使うとセッションを偽造できます。データベースのバックアップにはこれが含まれません。イメージはデフォルトの非 root ユーザーで実行してください。

署名鍵をローテーションするには、カンマ区切りの `SOUSVIDE_AUTH_SECRETS` の先頭に新しい鍵を置き（各鍵は 32 文字以上必要です）、再起動します。再生が中断されないよう、古い鍵は少なくとも 6 時間（サインインセッションだけなら 10 分で足ります）、未使用の招待を有効なまま残す必要がある場合は 72 時間残しておき（[アクセス](../configure/access.md#招待と管理用-cli)を参照）、その後で削除してもう一度再起動します。

脆弱性の報告については[SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md)を参照してください。

## デプロイの確認

これらの例は、実際のホストで、その証明書、ネットワーク、プロキシのバージョンを使って検証する必要があります。上記の該当する設定チェックを実行してから、次を実行します。

```sh
curl --fail -I https://sousvide.example.com/healthz
curl -I http://sousvide.example.com/healthz
```

HTTPS では `Strict-Transport-Security` 付きで 200 が返り、HTTP では HTTPS にリダイレクトされるはずです。フォームの送信を確認するため、一度サインインしてください。クロスオリジンの 403 が返る場合、たいていは `SOUSVIDE_PUBLIC_ORIGIN` がブラウザーのオリジンと一致していません。Takeout ファイルをインポートし、動画を 5 分以上再生してみてください。プロキシが生成した 413 は、プロキシのボディ制限が原因です。アプリケーションによる拒否は、sousvide のより小さいインポート制限によるものかもしれません。再生が一定の間隔で止まる場合は、すべてのプロキシのレスポンスタイムアウトとアップストリームの読み取りタイムアウトを確認してください。
