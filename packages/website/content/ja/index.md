---
title: sousvide ドキュメント
sidebarLabel: はじめに
description: sousvide とは何か、今何ができるのか、そしてインストール・設定・運用をどこから始めればよいかを説明します。
---

sousvide は、セルフホスト型でマルチユーザー対応の YouTube フロントエンドです。YouTube のメタデータを取得し、動画をブラウザーに中継するのはサーバーなので、ブラウザーが Google に接続することはありません。アカウント、登録チャンネル、視聴履歴、プレイリストは、あなたが所有する 1 つの SQLite ファイルに保存されます。

## できること

- サインイン、招待、任意の匿名閲覧に対応したアカウント。
- 登録チャンネルの人気の未視聴動画におすすめを混ぜたホームフィードと、最近のアップロードのフィード。
- チャンネル登録と、Google Takeout、TubeHaus、Invidious、NewPipe、FreeTube、OPML からのインポート。
- YouTube 検索と、動画・ショート・ライブ配信・プレイリスト・投稿を表示するチャンネルページ。
- アダプティブ再生、DVR ウィンドウ付きのライブ配信、チャプター、字幕と文字起こし、コメント、
  SponsorBlock、そしてブラウザーが対応していれば AirPlay とピクチャーインピクチャー。
- 視聴履歴、高評価、後で見る、プレイリスト、再生キュー。
- ドキュメント化された API と、[既存のアプリ](use/apps.md)を接続できるオプトインの
  Invidious 互換 API。
- Docker でのホスティング、データベースのバックアップ、Prometheus メトリクス、ヘルスチェック。

まだ 1.0 未満で、Web ファーストです。互換性のない変更が入ることがあり、[API](reference/api.md) はドキュメント化されていますが、まだバージョン管理されていません。アプリのインターフェースは今のところ英語のみで、翻訳されたドキュメントでもボタンやメニューの名前は画面に表示されるとおりに記載しています。[ほかのフロントエンドとの比較](https://sousvide.crutchcrew.org/ja/compare/)も参照してください。

## 仕組み

ブラウザーが通信する相手は sousvide サーバーだけです。サーバーが YouTube に動画情報とストリームを問い合わせ、動画のセグメントとサムネイルをブラウザーに中継します。YouTube が要求する再生トークンはサーバー上で生成されます。Google へのリクエストはすべてサーバーから送られるため、サーバーの IP アドレスが重要になります。[YouTube との接続](troubleshooting/connectivity.md)を参照してください。

## どこから始めるか

- 初めての方：[クイックスタート](getting-started/quick-start.md)で Docker Compose を使ってインスタンスを起動できます。計画しておくべきことは[要件](getting-started/requirements.md)にまとめています。
- インストール：[Docker と Compose](install/docker.md)、[ソースから](install/source.md)、[リバースプロキシの背後に](install/reverse-proxy.md)。
- 設定：[アクセスとアカウント](configure/access.md)、[公開インスタンス](configure/public-instance.md)のチェックリスト、[環境変数](reference/environment-variables.md)。
- 運用：[モニタリング](operate/monitoring.md)、[バックアップ](operate/backups.md)、[アップグレード](operate/upgrades.md)、[制限](operate/limits.md)。
- 使い方：[視聴](use/watching.md)、[登録チャンネル](use/subscriptions.md)、[ライブラリ](use/library.md)、[設定](use/settings.md)、[アプリ](use/apps.md)。
- 何かが壊れたとき：[再生](troubleshooting/playback.md)と
  [YouTube との接続](troubleshooting/connectivity.md)のトラブルシューティング。
- AI アシスタントを使う場合：[エージェントスキル](ai/skills.md)と [llms.txt](ai/llms-txt.md)。

## ライセンスとソースコード

sousvide のライセンスは [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE) です。インスタンスは、ネットワーク越しに利用する人に対応するソースコードを提供しなければなりません。配布版では、フッターのソースコードへのリンクがその提供にあたります。アプリケーションを改変した場合は、実際に動かしているバージョンのソースコードをそのリンクから入手できるようにしてください。
