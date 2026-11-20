---
title: アップグレード
description: バックアップを取り、イメージまたはチェックアウトを更新して、アップグレードに失敗したらロールバックします。
---

## アップグレードの前に

[GitHub の Releases ページ](https://github.com/crutchcrew/sousvide/releases)で対象リリースのリリースノートを読み、先にデータ、鍵、設定の整合性のあるバックアップを取ってください。今動かしているバージョンを記録しておきます（下記を参照）。v1 より前は、リリースによってスキーマが変わり、新しいデータベースと
Takeout の再インポートが必要になることがあります。すべてのリリースがその場でのアップグレードに対応しているとは考えないでください。

### 動作中のバージョンを確認する

- `GET /healthz` は `ok v<version>` を返します。
- ページのフッターにあるソースコードへのリンクには「Release v<version> and source code」と表示されます。サインインしているユーザーは、サイドバーの一番下にあります。
- イメージタグを確認するには、`docker compose images sousvide` または `docker inspect --format '{{.Config.Image}}' sousvide` を実行します。

## アップグレードする

Compose の場合は、ルートの `.env` にある `SOUSVIDE_VERSION` を、選んだリリースタグ（`v` を除いたもの）に更新してから、次を実行します。

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

マイグレーションは起動時に実行されます。`docker run` の場合は、`ghcr.io/crutchcrew/sousvide:<version>` をプルし、古いコンテナーを停止して削除してから、[Docker のガイド](../install/docker.md)に従って同じボリュームと環境で作り直します。データボリュームは削除しないでください。ソースから動かしている場合は、リリースをチェックアウトし、固定されたバージョンの
Bun でインストールして、リビルドし、[ソースのガイド](../install/source.md)に従って再起動します。

## 確認する

1. コンテナーが `healthy` になるまで待ちます。Compose では `docker compose ps sousvide`、`docker run` では
   `docker inspect --format '{{.State.Health.Status}}' sousvide` で確認します。
2. `curl --fail http://localhost:7676/healthz` が新しいバージョンを示し、`curl --fail http://localhost:7676/readyz` が 200 を返すことを確認します。
3. 起動時のログにエラーがないか確認してから、サインインして登録チャンネルと履歴を開きます。

## ロールバックする

アップグレードがデータベースを変更したあとで失敗した場合は、アップグレード前のバックアップを復元し（[復元](backups.md#復元)を参照）、起動する前に `SOUSVIDE_VERSION`
を以前のタグに戻してください。マイグレーション済みのデータベースに対して古いイメージを動かすのは、確実なロールバックではありません。
