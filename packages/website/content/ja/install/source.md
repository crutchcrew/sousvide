---
title: ソースから
description: Bun で sousvide をビルドし、本番モードで起動して、Linux の systemd サービスとして動かします。
---

[`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json) で固定されているバージョン、**Bun 1.4.5** を使ってください。始める前に Git と Bun をインストールしておきます。計画上の見積もりとして、ビルドには少なくとも 2 GB の RAM を見込んでください。アプリケーションのコマンドは一般ユーザーで実行します。

## クローンしてビルドする

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

[GitHub の Releases ページ](https://github.com/crutchcrew/sousvide/releases)でリリースを選び、`<version>` をリリースタグのバージョン（先頭の `v` を除いたもの）に置き換えてください。インストールはリポジトリのルートで行います。1 つのロックファイルがすべてのワークスペースパッケージをカバーしています。ルートのビルドコマンドは、
`packages/app` にある Web アプリケーションをビルドします。

## 設定して起動する

アプリケーションのディレクトリに移動し、環境ファイルを作成します。

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

`.env` を編集して次の初期設定を入れます。ほかに必要な設定があれば残しておいてください。

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun は作業ディレクトリから `.env` を読み込みます。データベースとマイグレーションの相対パスは、そのディレクトリを基準に解決されます。この構成では `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations` のままにしておいてください。データディレクトリのデフォルトはデータベースのあるディレクトリなので、`.data` にデータベースと生成された署名鍵が置かれます。データベースのバックアップは、デフォルトで `.data/backups` に保存されます。バックアップジョブの最初の実行は、バックアップがまだない場合はサーバー起動の 1 分後、そうでない場合は最新のバックアップが 24 時間前のものになった時点です。その後はサーバーの動作中、±10% のゆらぎを持たせて約 24 時間ごとに実行されます。これらのデータベースのバックアップには署名鍵が含まれません。データベースのバックアップを保管したうえで、鍵を含む `.data` 全体のコピーも作っておいてください。

サーバーは、プロセスの umask に関係なく、データベースとバックアップを非公開にします。存在しないデータディレクトリやバックアップディレクトリはモード `0700` で、データベースとその `-wal`・`-shm` ファイル、各バックアップはモード `0600` で作成します。すでに存在するディレクトリやファイルのモードは変更しないため、別のディスク上の `SOUSVIDE_BACKUP_DIR` など自分で管理するパスは、サービスユーザーの所有でモード `0700` にしておいてください。既存のバックアップディレクトリをほかのユーザーが読める場合、サーバーはログに一度だけ警告を出します。手作業で復元したデータベースはコピーしたファイルのモードを保ち、それを新しい `-wal`・`-shm` ファイルにも引き継ぐので、復元したファイルは `0600` のままにしておいてください。

```sh
bun run start
```

起動時にデータベースが作成され、マイグレーションが実行されます。別のターミナルで
`curl --fail http://localhost:7676/healthz` を確認してから、`http://localhost:7676` を開いて登録します。最初のアカウントは、登録が閉じられていても、招待なしで管理者になります。リモートホストの場合は、サービスを公開する前に [SSH トンネルの例](docker.md#最初の管理者アカウントを作成する)を使って登録してください。

登録が済んだら、`SOUSVIDE_PUBLIC_ORIGIN` をブラウザーから見える URL に設定し、再起動します。リバースプロキシが同じホストで動いている場合は、ループバックへのバインドはそのままにしてください。HTTPS と転送ヘッダーについては[リバースプロキシのガイド](reverse-proxy.md)で説明しています。管理作業には、`packages/app` から、同じ `.env` とデータベースに対して `bun run admin -- promote <username>` を実行します。

## Linux の systemd サービス

この例では、専用の `sousvide` ユーザー、`/opt/sousvide` にあるビルド済みのチェックアウト、
`/usr/local/bin/bun` にある Bun、`/var/lib/sousvide` にあるデータを使います。`command -v bun` を確認し、
`ExecStart` をサービスユーザーが読み取れる実行ファイルの絶対パスに合わせてください。自分のホームディレクトリにインストールした Bun は、そのユーザーからアクセスできないことがあります。

サービスを有効にする前に、上の手順でチェックアウトをビルドしておいてください。チェックアウトとその依存関係は、サービスユーザーが読み取れる状態にしておきます。ユーザーとデータディレクトリを作成します。

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

所有者を root、モードを `0600` にして `/etc/sousvide.env` を作成します。

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

`/etc/systemd/system/sousvide.service` を作成します。

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

サービスを起動し、ログを確認します。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

上で説明したとおり、アクセスがローカルに限られているあいだに最初の管理者を登録してください。手動でのセットアップですでに登録している場合は、そのプロセスを停止し、systemd で起動する前に、その `.data` ディレクトリの中身（データベースとその `-wal`・`-shm` ファイル、署名鍵 `auth-secret`）を `/var/lib/sousvide` の直下に移動します。
`.data` ディレクトリそのものを移動するのではありません。所有者は `sousvide` に変更してください。
1 つのデータベースに対して 2 つのサーバーを動かさないでください。外部からのアクセスを設定するときに、
`/etc/sousvide.env` に最終的な `SOUSVIDE_PUBLIC_ORIGIN` を設定し、`sudo systemctl restart sousvide` を実行します。
