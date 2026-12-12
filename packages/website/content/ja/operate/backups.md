---
title: バックアップと復元
description: 自動バックアップジョブの仕組み、整合性のあるコピーを手動で取る方法、そしてその復元方法を説明します。
---

## バックアップ

SQLite は WAL モードで動作します。稼働中の `sousvide.db` だけをコピーしないでください。コミット済みの最近のデータが、まだ `sousvide.db-wal` に残っていることがあります。SQLite のバックアップ機構を使うか、データディレクトリをコピーする前に、データベースに書き込むすべてのプロセスを停止してください。オフラインでコピーしているあいだは、管理 CLI を実行しないでください。

バックアップジョブの最初の実行は、バックアップがまだない場合はサーバー起動の 1 分後、そうでない場合は最新のバックアップが 24 時間前のものになった時点（ただし起動から少なくとも 1 分後）です。その後は、±10% のゆらぎを持たせて約 24 時間ごとに実行されます。`VACUUM INTO` で整合性のあるデータベースのコピーを取り、その整合性を確認して、直近 7 日分の日次コピーと 4 回分の日曜日のコピーを保持します（この 2 つの集合は重なることがあります）。コピーは `SOUSVIDE_BACKUP_DIR`（デフォルトはデータベースの隣の `backups`）に書き込まれます。バックアップの失敗はログで確認し、コピーは別のディスクやホストにも保管してください。同じボリューム内のバックアップでは、そのボリュームを失ったときに守れません。これらのデータベースのコピーには、署名鍵や設定は含まれません。データベースと、鍵がそこで生成された場合は `SOUSVIDE_DATA_DIR/auth-secret` を含むデータディレクトリ全体の、両方をバックアップしてください。

ソースから動かしている稼働中のインスタンスでは、ホストに `sqlite3` コマンドをインストールし、`.backup` を使います。
`packages/app` で実行し、`db` には設定した `SOUSVIDE_DATABASE_PATH`（[ソースのガイド](../install/source.md)では `.data/sousvide.db`）を指定してください。バックアップ先を変える場合はそのパスも置き換えます。
`mode=rw` を付けると、そのファイルがない場合に `sqlite3` は空のデータベースを作らず、エラーで止まります。

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

チェックでは `ok` の次にアカウント数が表示されるはずです。`no such table: users` のようなエラーは、コピーが空か別のファイルから作られたことを示します。`db` を確認して、もう一度バックアップしてください。
生成された `SOUSVIDE_DATA_DIR/auth-secret` があればそれもコピーし、環境ファイル、設定した `SOUSVIDE_AUTH_SECRETS`、Compose の設定、TLS 関連のファイルも安全に保存してください。
Docker イメージには `sqlite3` CLI は含まれていません。コンテナーのオフラインコピーなら、追加のツールは不要です。

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

Compose を使わない `sousvide` という名前のコンテナーでは、`docker stop sousvide`、
`docker cp sousvide:/data "$backup_dir/data"`、`docker start sousvide` を使います。WAL と SHM のファイルも含めて、コピーしたディレクトリ全体を保管してください。`SOUSVIDE_DATA_DIR` や `SOUSVIDE_BACKUP_DIR` が `/data` の外にある場合は、別途バックアップしてください。

## 復元

1. サーバーとすべての CLI プロセスを停止します。何かを置き換える前に、現在のデータのコピーを保存しておきます。
2. バックアップを作成したときのアプリのバージョンを使います。SQLite の `.backup` や自動作成されたデータベースのコピーの場合は、起動する前に `SOUSVIDE_DATABASE_PATH` を置き換え、置き換え先にある古い `-wal` と `-shm` ファイルを削除します。これらの古いファイルは、置き換えられたデータベースのものです。オフラインでのディレクトリのコピーの場合は、ディレクトリ全体を置き換え、対応するデータベース、WAL、SHM のファイルを一緒に保ちます。
3. 生成された `auth-secret` または設定した `SOUSVIDE_AUTH_SECRETS` と、環境設定を復元します。ファイルは設定されたパスに戻してください。サービスユーザーがデータディレクトリを読み書きできることを確認します。Docker は非 root の
   `sousvide` ユーザーで動作するので、その所有者と、秘密鍵のパーミッションを保ってください。
4. サービスを起動します。`/healthz`、`/readyz`、ログ、サインイン、登録チャンネル、視聴履歴を確認します。

停止した Docker コンテナーでは、`docker cp` で復元するファイルを `/data` にコピーできます。ただし、コピー先の古いファイルは削除されないので、まず古い中身を保存してから、消去するか移動してください。バックアップのデータベースと、以前のインストールの WAL ファイルを混在させないでください。バックアップが使えることを確かめておくため、隔離されたインスタンスで定期的に復元をテストしてください。
