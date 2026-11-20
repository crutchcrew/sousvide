---
title: 管理 CLI
description: 招待の作成、ユーザーの昇格、パスワードのリセットを行うコマンドを、ソースからと Docker イメージからの両方について説明します。
---

管理 CLI は、コマンドラインからインスタンスを管理するためのツールです。コマンドは 3 つあります。CLI は
`SOUSVIDE_DATABASE_PATH` にあるデータベースを直接操作し、Web サーバーを呼び出すことはありません。

## CLI を実行する

Docker イメージには `sousvide-admin` が含まれています。リポジトリの Compose サービスの場合は次のとおりです。

```sh
docker compose exec sousvide sousvide-admin <command>
```

`docker run` で起動した `sousvide` という名前のコンテナーの場合は次のとおりです。

```sh
docker exec sousvide sousvide-admin <command>
```

ソースから動かしている場合は、`packages/app` で、サーバーと同じ環境とデータベースのパスを使って実行します。

```sh
bun run admin -- <command>
```

コンテナー内のコマンドは、コンテナーの環境と永続ボリュームを引き継ぎます。生成されるファイルの所有者が正しく保たれるよう、CLI はサービスユーザーで実行してください。`SOUSVIDE_DATABASE_PATH` が間違っていると、別の空のデータベースが作られることがあります。ソースから実行する場合、パスワードのリセットには、サーバーと同じ
`SOUSVIDE_DATA_DIR` と `SOUSVIDE_AUTH_SECRETS` も使う必要があります。

コマンドを指定しないか、不明なコマンドを指定すると、CLI は使い方を表示してステータス 1 で終了します。ユーザーが存在しない場合や、ユーザー名が指定されていない場合も、ステータス 1 で終了します。

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

72 時間有効な、1 回限りの 6 文字の招待コードを表示します。コードは一度だけ表示され、保存されるのは鍵付きのハッシュだけです。同時に有効にできる招待は最大 20 件で、未使用かつ期限切れでない招待がその数に達していると、コマンドは失敗します。コードは登録する人に非公開の手段で渡し、その人がサインアップページで入力します。`--link` を付けると、代わりにコード入りのサインアップリンクを表示します（たとえば
`https://sousvide.example/signup?invitation=ABCDEF`）。これには `SOUSVIDE_PUBLIC_ORIGIN` が必要です。コードの期限が切れたり使われたりした場合は、新しいコードを作成してください。招待が意味を持つのは、`SOUSVIDE_REGISTRATION` がデフォルトの `invite` の場合です。

ハッシュの鍵として使うので、このコマンドにはインスタンスの認証シークレット、つまり `SOUSVIDE_AUTH_SECRETS` か
`SOUSVIDE_DATA_DIR` にある `auth-secret` ファイルが必要です。どちらもない場合は、サーバーが知らないシークレットを作る代わりに、ステータス 1 で終了します。[アクセスとアカウント](../configure/access.md#招待と管理用-cli)を参照してください。

## promote

```sh
sousvide-admin promote <username>
```

既存のユーザーを管理者にします。動作中のサーバーは 5 分以内にこれを反映します。

## reset-password

```sh
sousvide-admin reset-password <username>
```

ランダムな一時パスワードを設定して表示し、そのユーザーのすべてのセッションと API トークン（接続しているアプリ）を無効にします。パスワードは非公開の手段で送り、ユーザーにはサインイン後に変更してもらってください。動作中のサーバーは、すでに発行したアクセストークンを最大 10 分間は受け付け続けるため、サインイン中のブラウザーはそのトークンの期限が切れた時点でサインアウトされます。また、ユーザーが直近 10 分以内に承認した TV のサインインは完了し、キャッシュされた API トークンやパスワードも最大 5 分間は受け付けます。これらをすぐに終わらせるには、サーバーを再起動してください。メールによる回復の手順はありません。

## ユーザー名

`promote` と `reset-password` に渡したユーザー名は、前後の空白が取り除かれ、小文字に変換されます。

## 関連ページ

- [アクセスとアカウント](../configure/access.md)：登録モードと最初の管理者。
- [環境変数](environment-variables.md)：`SOUSVIDE_DATABASE_PATH`、`SOUSVIDE_DATA_DIR`、`SOUSVIDE_AUTH_SECRETS`。
