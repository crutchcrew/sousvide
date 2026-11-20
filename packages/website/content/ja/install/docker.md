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
