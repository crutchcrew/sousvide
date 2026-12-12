---
title: アプリを接続する
description: オプトインの Invidious 互換 API を通じて、Yattee、FreeTube などの Invidious アプリをインスタンスで使います。
---

sousvide には、まだ独自のモバイルアプリや TV アプリがありません。ネイティブの iOS アプリと tvOS アプリは計画中です。それまでのあいだは、[Invidious](https://invidious.io) 向けに作られたアプリでインスタンスを使えます。インスタンスはそれらのアプリが使う Invidious API に応答でき、アプリは Web アプリとまったく同じように、サーバーを経由して動画をストリーミングします。

## API を有効にする

Invidious 互換 API は、デフォルトではオフです。管理者が `SOUSVIDE_ENABLE_INVIDIOUS_API=on` で有効にします（[設定](../reference/environment-variables.md#invidious-互換-api)を参照）。リポジトリの Compose ファイルを使っている場合は、サービスの `environment` の下に追加します。

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

単純な再起動では古い環境変数がそのまま残るため、コンテナーを作り直し、healthy と報告されるまで待ってから、API が応答するか確認してください。

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

API がオンなら、`curl` は `"branch":"sousvide"` を含む短い JSON ドキュメントを出力します。オフなら 404 で失敗します。`docker run` の場合は `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on` を追加し、同じようにコンテナーを作り直してください。

有効にする前に、次のことを知っておいてください。

- **すべてのバイトがサーバーを通ります。** ブラウザーの場合と同じく、どのアプリについても動画、字幕、サムネイルが中継されるので、帯域幅を見込んでおいてください。
- **アクセスモードに従います。** 非公開のインスタンスでは、アプリは sousvide のアカウントでサインインする必要があります。公開のインスタンスでは、通常の[制限](../operate/limits.md)の範囲内で、サインインせずに閲覧や再生ができます。
- **すべての動画がアプリで再生できるわけではありません。** アプリには、Invidious API が記述する直接の動画フォーマットが必要です。YouTube が SABR 経由でしか提供していない動画は、Web プレーヤーでは再生できますが、アプリでは「No playable direct formats」というエラーで失敗します。その場合はブラウザーで開いてください。ライブ配信も同じように失敗することがあります。API がライブ配信の HLS URL を返した場合は、HLS に対応したアプリで再生できます。

## アプリを設定する

`https://sousvide.example.com` のように、ブラウザーで開くアドレスを使います。

| アプリ       | 設定場所                                                                    | 備考                                                                                       |
| ------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Yattee       | Locations、Add Location、Invidious の順に進み、インスタンスの URL を入力    | 非公開のインスタンスでは、sousvide のユーザー名とパスワードを追加します（Basic 認証）。    |
| FreeTube     | Settings、General、API: Backend Invidious の順に進み、URL を入力            | Basic 認証により、非公開のインスタンスでも使えます。                                       |
| Materialious | 環境変数または設定で Invidious のインスタンスを指定                         | 公開のインスタンスのみ。認証情報を送るのは、アカウント自身のデータを読み取るときだけです。 |
| LibRedirect  | YouTube のサービスで Invidious を選び、URL をカスタムインスタンスとして指定 | YouTube のリンクを sousvide 自身のページに送ります。API が有効でも無効でも使えます。       |

## 接続しているアプリを管理する

API がオンのときは、**Settings → Security → Connected apps** に、トークンでサインインしたアプリが、それぞれの最終使用日時とともに一覧表示されます。そこで取り消すと、そのアプリはサインアウトされます。トークンは 180 日間使われないと期限切れになり、パスワードを変更すると、接続しているすべてのアプリがサインアウトされます。Basic 認証を使うアプリは、代わりにリクエストごとにパスワードを送るため、一覧には表示されません。パスワードを変更すると、これらのアプリもサインアウトされます。

## できること

アプリでは、検索、チャンネル・プレイリスト・コメント・急上昇の表示、動画とライブ配信の再生ができ、サインインしていれば登録チャンネル、プレイリスト、視聴履歴の読み取りと変更もできます。設定の同期やデータのエクスポートなど、一部の
Invidious の機能は意図的に提供していません。[API リファレンス](../reference/api.md#invidious-互換-api)に、すべてのエンドポイントと、Invidious との違いを記載しています。
