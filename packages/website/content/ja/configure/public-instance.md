---
title: 公開インスタンスのチェックリスト
sidebarLabel: 公開インスタンス
description: インスタンスをインターネットからアクセスできるようにする前に、設定・確認しておくべきことをまとめます。
---

インスタンスを公開する前に、このリストを順に確認してください。各項目から、詳細を説明したページにリンクしています。

## アクセスできるようにする前に

1. **最初の管理者を作成する。** 空のインスタンスで最初に作られたアカウントは、登録が閉じられていても管理者になります。サービスにアクセスできるのが自分だけの状態で登録してください。[アクセスとアカウント](access.md#登録と最初の管理者)を参照してください。
2. **アクセスモードを選ぶ。** `SOUSVIDE_ACCESS=private`（デフォルト）ではサインインが必須です。`public` は、匿名の訪問者にサービスを提供するつもりがある場合にだけ使ってください。公開での再生では、動画がサーバーの
   IP と帯域幅を使って中継されます。[アクセスモード](access.md#アクセスモード)を参照してください。
3. **登録モードを選ぶ。** `SOUSVIDE_REGISTRATION=invite`（デフォルト）をおすすめします。招待は[管理 CLI](../reference/admin-cli.md#create-invite) で作成します。
4. **HTTPS を使う。** TLS はリバースプロキシで終端するか、組み込みの TLS オプションを使います。[リバースプロキシと HTTPS](../install/reverse-proxy.md)を参照してください。
5. **公開 URL を設定する。** `SOUSVIDE_PUBLIC_ORIGIN` を、ブラウザーが使う HTTPS の URL と正確に同じ値に、パスや末尾のスラッシュなしで設定します。フォームの送信はこの値と照合されます。
6. **信頼するのは自分のプロキシだけにする。** `SOUSVIDE_TRUST_PROXY` にプロキシの接続元 IP または CIDR を設定し、
   `Host`、`X-Forwarded-Proto`、`X-Forwarded-For` を転送します。レート制限には、こうして得られたクライアント IP が使われます。[公開 URL、プロキシ、HTTPS](../reference/environment-variables.md#公開-urlプロキシhttps)を参照してください。
7. **HSTS を確認する。** サーバーはデフォルトで、HTTPS では `Strict-Transport-Security` を送信します（`SOUSVIDE_HSTS=on`、1 年間）。プロキシがすでに送信している場合は `SOUSVIDE_HSTS=off` を設定し、
   `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true` はすべてのサブドメインが HTTPS を使っている場合にだけ設定してください。

## 制限と帯域幅

レート制限と 1 日あたりの中継量の上限は、すべてのインスタンスに適用されます。自分の帯域幅と照らし合わせて見直してください。`SOUSVIDE_PROXY_DAILY_BYTES` は、UTC の 1 日あたりに中継する動画のバイト数を、ユーザーごと（サインアウト時は IP ごと）に設定します。[レート制限とサイズ制限](../operate/limits.md)を参照してください。悪質なサインインの試行を締め出すには、[fail2ban フィルター](../operate/monitoring.md#サインインの失敗と-fail2ban)を使います。

## シークレットとデータ

- データボリュームとバックアップは非公開にしておいてください。`SOUSVIDE_DATA_DIR` にある生成された `auth-secret` を使えばセッションを偽造できます。また、データベースのバックアップにはこれが含まれません。
- イメージは、デフォルトの非 root ユーザーで実行してください。
- 署名鍵をローテーションするには、[インターネットで運用する](../install/reverse-proxy.md#インターネット上での運用)を参照してください。
- メトリクスが必要なら `SOUSVIDE_METRICS_TOKEN`（32 文字以上）を設定し、不要ならプロキシで `/metrics` をブロックします。トークンがない場合、本番環境では `/metrics` は 404 を返します。[モニタリング](../operate/monitoring.md)を参照してください。

## インスタンス上のドキュメント

各インスタンスは、自身のドキュメントを `/docs` で提供します。デフォルトでは管理者だけが閲覧できます。
`SOUSVIDE_PUBLIC_DOCS=true` を設定すると、非公開のインスタンスであっても、サインアウトした訪問者を含む全員が閲覧できるようになります。これは `SOUSVIDE_ACCESS` とは独立した設定で、インスタンスのほかの部分は制限されたままです。[アクセスとアカウント](access.md#ドキュメントへのアクセス)と[エンドポイント](../reference/endpoints.md#docs)を参照してください。

## 稼働を始めたら

- [デプロイを検証する](../install/reverse-proxy.md#デプロイの確認)のチェックを実行してください。
- [バックアップ](../operate/backups.md)を設定し、復元をテストしてください。
- 脆弱性の報告方法を知るために、[SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md) を読んでおいてください。
