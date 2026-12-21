---
title: Docker と Compose
description: docker run または Compose で sousvide を動かし、データをボリュームに保存して、最初の管理者アカウントを作成します。
---

イメージは `ghcr.io/crutchcrew/sousvide:<version>` で、`linux/amd64` と `linux/arm64` に対応しています。
[GitHub の Releases ページ](https://github.com/crutchcrew/sousvide/releases)でバージョンを選び、そのタグを先頭の `v` を除いて使います。イメージタグは次のとおりです。

| タグ              | 指す先                                                               |
| ----------------- | -------------------------------------------------------------------- |
| `0.1.0`           | そのリリース。固定するならこれです。                                 |
| `0.1`             | 0.1 の最新のパッチリリース                                           |
| `latest`          | 最新の安定版リリース                                                 |
| `0.1.1-nightly.3` | `main` へのマージからビルドされた、1 つのナイトリープレリリース      |
| `nightly`         | 最新のナイトリープレリリース。壊れることもある未リリースの成果物です |
| `sha-<commit>`    | 1 つのコミットのナイトリー。コミットの先頭 7 文字で指定します        |

再起動したときに新しいリリースが黙って選ばれないよう、バージョンは明示的に固定してください。

イメージはポート **7676** で待ち受け、非 root ユーザーで動作し、SQLite データベースを
`/data/sousvide.db` に保存します。`/data` に名前付きボリュームをマウントしておけば、コンテナーを置き換えても、データベース、生成された署名鍵、画像キャッシュ、[バックアップ](../operate/backups.md)が残ります。Docker は新しい名前付きボリュームを、イメージのディレクトリの所有者で初期化します。代わりにホストのディレクトリを使う場合は、先にイメージのユーザーが書き込めるようにしておいてください。

イメージは `/data` をモード `0700` で作成するため、新しい名前付きボリュームは最初から非公開です。サーバーはデータベースとその `-wal`・`-shm` ファイル、各バックアップをモード `0600` で作成します。すでに存在するホストのディレクトリやボリュームのモードは、`SOUSVIDE_BACKUP_DIR` 用にマウントしたものも含めて変更しないので、自分でモード `0700` にしてください。既存のバックアップディレクトリをほかのユーザーが読める場合、サーバーはログに一度だけ警告を出します。手作業で復元したデータベースはコピーしたファイルのモードを保ち、それを新しい `-wal`・`-shm` ファイルにも引き継ぐので、復元したファイルは `0600` のままにしておいてください。

## docker run を使う

1. Docker をインストールし、GitHub Releases からイメージのバージョンを選びます。

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. 永続ストレージとローカル限定のアクセスでコンテナーを起動します。

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. 起動を確認します。

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   初回起動時にデータベースが作成され、マイグレーションが適用されます。イメージは 30 秒ごとに `/healthz` を確認します。起動時の猶予期間は 10 秒、タイムアウトは 5 秒、リトライは 3 回です。`healthy` になるまで待ち、起動に失敗した場合はログを確認してください。イメージに組み込まれたヘルスチェックはそのまま使ってください。

4. 下の[最初の管理者アカウントを作成する](#最初の管理者アカウントを作成する)に進みます。

## Compose を使う

1. Docker Engine と Docker Compose プラグインをインストールします。選んだリリースの `compose.yaml` を、インストール用の新しいディレクトリにダウンロードします。

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. `compose.yaml` の隣に `.env` ファイルを作成します。

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose はこのファイルを使ってサービスの設定を埋めます。`private` ではサインインが必須になり、
   `public` では匿名での閲覧と再生が許可されます。登録は `invite`、`open`、`closed` のいずれかにできます。最初のアカウントはどのモードでも登録でき、管理者になります。

3. プルして起動します。

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   サービスはイメージのヘルスチェックを引き継ぎ、`/data` には名前付きボリュームを使います。
   `docker compose down` ではそのボリュームは残ります。`docker compose down --volumes` はボリュームを削除し、アカウント、ライブラリ、署名鍵、バックアップも消えます。インスタンスを破棄するときだけ使ってください。

4. 下のアカウント設定に進みます。

## 最初の管理者アカウントを作成する

`http://localhost:7676` を開いて、自分のアカウントを登録します。空のインスタンスでは招待は不要です。最初のアカウントが管理者になります。この作業は、サービスにアクセスできるのが自分だけの状態で行ってください。

リモートホストの場合は、ループバックへのバインドはそのままにして、手元のコンピューターから SSH トンネル経由で接続します。

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

そのうえで、手元のコンピューターで `http://localhost:7676` を開いて登録します。

登録が済んだら、`SOUSVIDE_PUBLIC_ORIGIN` を、スキームとポートを含めてブラウザーが実際に使う URL と正確に同じ値に設定します。フォームの送信はこの値と照合されます。リバースプロキシの背後では、この設定は必須です。
Compose で LAN からアクセスできるようにするには、`SOUSVIDE_BIND_IP` にサーバーの LAN IP を設定し、
`docker compose up -d` でサービスを作り直します。`docker run` の場合は、コンテナーを停止して削除し、同じ名前付きボリュームを使ったまま、LAN へのバインドとオリジンを指定して run コマンドを実行し直します。

インターネット越しに認証情報を送る前に、HTTPS を使うようにしてください。リバースプロキシを追加する場合は、
`SOUSVIDE_TRUST_PROXY` にそのプロキシの接続元 IP または CIDR だけを設定し、`Host`、`X-Forwarded-Proto`、
`X-Forwarded-For` を転送してください。デプロイの詳細は[リバースプロキシと HTTPS のガイド](reverse-proxy.md)にあります。

## ローカルネットワークへの通知（Bonjour）

コンテナの環境変数で `SOUSVIDE_ENABLE_BONJOUR=on` を指定し、テレビからアクセスできる
`SOUSVIDE_PUBLIC_ORIGIN`（例 `https://sousvide.home.arpa`）を設定します。HTTPS の場合、
証明書はその名前に対して有効で、テレビに信頼されている必要があります。表示名は
`SOUSVIDE_BONJOUR_NAME` で設定します。Bonjour はデフォルトで無効で、`bun run start`
またはイメージからの起動時のみ動作します。[環境変数](../reference/environment-variables.md)

リポジトリの `compose.yaml` は Bonjour の設定を渡さないため、`.env` に `SOUSVIDE_ENABLE_BONJOUR=on` と書くだけでは何も通知されません。サービスの `environment:` に `SOUSVIDE_ENABLE_BONJOUR: 'on'` と、必要に応じて `SOUSVIDE_BONJOUR_NAME` を追加し、`docker compose up -d` でコンテナを作り直します。

Bonjour はリンクローカルの IPv4 マルチキャスト（`224.0.0.251`、UDP 5353）で
`_sousvide._tcp` を通知します。機器は同じ LAN に接続する必要があります。ゲストネットワーク、
Wi-Fi のクライアント分離、別々の VLAN は検出を妨げます。複数のインターフェースがある場合、送信に使うマルチキャストインターフェースは OS が選択します。通知に含まれるのは、そのインターフェース上のサーバーの IPv4 アドレスだけです。複数のネットワークに接続しているホスト（たとえば LAN、VPN、Docker ブリッジ）は、このアドレスだけを通知します。OS がアドレスを特定できない場合、アドレスレコードは送信されません。VPN がデフォルトのマルチキャストルートを
制御するコンテナでは、Bonjour の使用を避けてください。[RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **デフォルトの Docker ブリッジ。** リンクローカルマルチキャストは Docker のネットワーク内に留まると考えられます。実際の LAN では未検証です。
- **Linux のホストネットワーク。** コンテナを LAN に接続するには `network_mode: host` を設定し、このモードで Docker が無視する `ports:` を削除します。アプリはホストで直接待ち受けます。イメージは `SOUSVIDE_HOST=0.0.0.0` を設定しているため、ポート割り当てがないとアプリはホストのすべてのインターフェースで待ち受けます。アクセスはホストのファイアウォールで制限します。`SOUSVIDE_HOST` を単一のアドレスにしないでください。イメージのヘルスチェックは `localhost` に要求するため、コンテナが unhealthy になり、`docker compose up -d --wait` が失敗します。それでも設定する場合は、`healthcheck.test` を上書きしてそのアドレスに要求するようにします。例: `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`。この上書きは未検証で、TLS では変更が必要です。この構成は未検証です。Mac と Windows の Docker Desktop では、ホストネットワークは 4.34 以降で任意に有効化でき、ホストのインターフェースへ直接アクセスせずにレイヤー 4 で動作します。この環境で Bonjour による検出は期待できません。[Docker のホストネットワーク](https://docs.docker.com/engine/network/drivers/host/)
- **mDNS リフレクター。** Linux の Docker ホストでは、Avahi の `enable-reflector=yes` で Docker ブリッジと LAN の間の mDNS を中継できますが、これでインスタンスに到達できるようになるわけではありません。アプリが Docker ブリッジ上にある場合、アドレスはコンテナ内で調べられるため、通知される A レコードはコンテナのブリッジ上のアドレスで、LAN からは到達できません。リフレクターはパケットを転送するだけで、このアドレスは変わりません。Linux ではホストネットワークを使うか、ホスト上の Avahi 静的サービスファイルを使います。後者はホスト自身のアドレスを通知します。この構成は未検証です。[Avahi デーモンの設定](https://linux.die.net/man/5/avahi-daemon.conf)
- **ホスト上、またはホストネットワークのコンテナ上の Avahi。** `SOUSVIDE_ENABLE_BONJOUR=off` のままにし、`/etc/avahi/services/` の静的ファイルから `_sousvide._tcp` を公開します。ポートと TXT の値を自分のインスタンスに合わせます。この例は未検証です。[Avahi の静的サービスファイル](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

同じホスト上の Avahi との共存は、試作時に分離されたネットワーク名前空間でのみ確認しました。
Apple TV、macOS の mDNSResponder、実際の LAN は未検証です。起動時に同じ名前が既に使われて
いる場合、DNS ラベルには番号が付き、表示名はそのままです。同時に名前を確認した場合の
競合解決には対応していません。通知後の競合では警告だけが出ます。UDP ポート 5353 から送られた問い合わせにだけ応答し、ほかのポートからのレガシーユニキャストの問い合わせには応答しません。サーバーが OS の選んだポート（`PORT=0`）で待ち受ける場合、何も通知しません。

Bonjour を有効にすると、LAN 内の機器にオリジン、表示名、サーバーのアドレスが伝わります。
DNS ターゲットには生成した名前を使います。システムのホスト名やソフトウェアのバージョンは
送信しません。LAN 内の誰でも偽のインスタンスを通知できます。クライアントは、検出したアドレスを手入力したものと同じように扱い、ペアリングの前に `GET /api/instance` を呼び出す必要があります。クライアント側の検出はこのリリースに含まれません。
