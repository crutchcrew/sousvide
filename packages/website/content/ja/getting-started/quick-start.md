---
title: クイックスタート
description: Docker Compose でインスタンスを起動し、最初の管理者アカウントを作成して、次のステップを確認します。
---

公開インスタンスはありません。自分で動かしてください。このページでは Docker Compose を使います。`docker run`、ソースからのビルド、インターネットに公開するサービスについては、末尾のリンクを参照してください。

## 始める前に

Compose プラグイン付きの Docker をインストールしてください。CPU、メモリー、ディスク、ネットワークの要件は[要件](requirements.md)を参照してください。
[GitHub の Releases ページ](https://github.com/crutchcrew/sousvide/releases)でバージョンを選び、そのタグを先頭の `v` を除いて使います。再起動したときに新しいリリースが黙って選ばれないよう、バージョンは明示的に固定してください。[イメージタグ](../install/docker.md)には、最新の安定版を指す `latest` と、`main` の最新ビルドを指す `nightly` もあります。

## インスタンスを起動する

1. リリースの `compose.yaml` を新しいディレクトリにダウンロードします。

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. その隣に `.env` ファイルを作成します。

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. 起動して、正常に動いていることを確認します。

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   初回起動時にデータベースが作成され、マイグレーションが適用されます。`SOUSVIDE_BIND_IP` を設定するまで、ポートは `127.0.0.1` にバインドされます。

4. <http://localhost:7676> を開いて登録します。空のインスタンスでは、最初のアカウントが招待なしで、どの登録モードでも管理者になります。

この作業は、サービスにアクセスできるのが自分だけの状態で行ってください。リモートホストの場合は、
[Docker と Compose](../install/docker.md#最初の管理者アカウントを作成する) の SSH トンネルを使います。

## 次のステップ

- ほかの人のために招待を作成する：[アクセスとアカウント](../configure/access.md)を参照してください。
- データを移行する：[登録チャンネル](../use/subscriptions.md#データをインポートする)を参照してください。
- インスタンスを HTTPS の背後に置く：[リバースプロキシと HTTPS](../install/reverse-proxy.md) を読み、続けて[公開インスタンスのチェックリスト](../configure/public-instance.md)を確認してください。
- [バックアップ](../operate/backups.md)と[モニタリング](../operate/monitoring.md)を設定する。
- [エージェントスキル](../ai/skills.md)を使って、AI アシスタントにセットアップを任せる。
