---
title: 他の YouTube フロントエンドとの比較
description: sousvide が Invidious、Piped、FreeTube、NewPipe、Grayjay、Materialious とどう違うかを説明します。
---

最終更新：2026-11-21（sousvide の列と sousvide に関する記述）。ほかのプロジェクトの項目は 2026-10-04 に最終確認したものです。各項目は、「出典」に記載した URL にある各プロジェクト自身の README とドキュメントに基づいています。大半のプロジェクトについて確認できなかった行は省いています。検証できなかった項目には _未検証_ と記しています。

## 並べて比較

|                                | sousvide                                                                                                     | Invidious                                                                                     | Piped                                                                  | FreeTube                                   | NewPipe                              | Grayjay                                                  | Materialious                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------- |
| **形態**                       | セルフホストのサーバー（Web）                                                                                | セルフホストのサーバーまたは公開インスタンス（Web）                                           | セルフホストのサーバーまたは公開インスタンス（Web）                    | デスクトップアプリ（Win/macOS/Linux）      | モバイルアプリ（Android）            | デスクトップ + モバイルアプリ（Win/macOS/Linux/Android） | セルフホストのサーバー（Web、Android、Android TV、デスクトップ） |
| **マルチユーザー**             | はい                                                                                                         | はい                                                                                          | はい                                                                   | ローカルプロファイル                       | シングルユーザー                     | シングルユーザー                                         | 任意（E2E 暗号化された同期）                                     |
| **インポート**                 | Google Takeout、Invidious、NewPipe、FreeTube から登録チャンネル、プレイリスト、履歴。OPML から登録チャンネル | YouTube、NewPipe、FreeTube からインポート                                                     | Takeout、NewPipe、FreeTube、Invidious から登録チャンネル。プレイリスト | YouTube、Invidious、NewPipe からインポート | NewPipe のバックアップからインポート | _未検証_                                                 | 登録チャンネルのインポート/エクスポート                          |
| **登録チャンネル**             | あり                                                                                                         | あり                                                                                          | あり                                                                   | あり（ローカル）                           | あり（ローカル）                     | あり（マルチプラットフォーム）                           | あり                                                             |
| **履歴**                       | あり（サーバー側）                                                                                           | あり                                                                                          | ブラウザー内（デフォルトはオフ）                                       | あり（ローカル）                           | あり（ローカル）                     | あり（ローカル）                                         | あり（同期）                                                     |
| **後で⁠見る / 高評価**          | あり                                                                                                         | プレイリスト                                                                                  | プレイリスト                                                           | プレイリスト                               | ローカルのプレイリスト               | プレイリスト                                             | プレイリスト                                                     |
| **ホームフィード**             | 登録チャンネルの未視聴の人気動画に、おすすめを織り交ぜたもの                                                 | 登録チャンネルのフィード、人気/急上昇                                                         | 登録チャンネルのフィード、急上昇                                       | 登録チャンネルのフィード、急上昇           | 登録チャンネルのフィード、急上昇     | 複数ソースのフィード                                     | 登録チャンネルのフィード                                         |
| **プレーヤー**                 | Shaka 5、アダプティブ DASH/SABR、サーバー側の PO トークン                                                    | HTML5。ストリーム URL には companion（youtube.js）                                            | HTML5。バックエンド（NewPipeExtractor）                                | 組み込みの抽出機能または Invidious API     | 独自（ExoPlayer ベース）             | ネイティブ（Android では ExoPlayer）                     | Invidious 経由の HTML5、またはローカルのフォールバック           |
| **モバイル / TV クライアント** | Web。オプトインの API を通じて Yattee や Clipious などの Invidious クライアント（予定：iOS、tvOS）           | Web。サードパーティのクライアントとして Yattee（iOS/tvOS/macOS）と Materialious（Android TV） | Web（PWA）、LibreTube（Android）                                       | デスクトップのみ                           | Android のみ                         | Android、デスクトップ                                    | Web、Android、Android TV、デスクトップ                           |
| **公開 API**                   | ネイティブ API（ドキュメントあり）。オプトインの Invidious 互換 API                                          | REST/JSON、ドキュメントあり                                                                   | JSON API                                                               | なし                                       | NewPipe Extractor ライブラリ         | プラグインシステム（JavaScript のソース）                | ドキュメント化されたものはなし                                   |
| **ライセンス**                 | AGPL-3.0                                                                                                     | AGPL-3.0                                                                                      | AGPL-3.0                                                               | AGPL-3.0                                   | GPL-3.0                              | Source First 1.1（非 FOSS）                              | AGPL-3.0                                                         |
| **最新リリース**               | 1.0 未満                                                                                                     | v2.20260804.1（2026 年 8 月）                                                                 | 活発にコミットあり（2026 年 9 月）                                     | v0.25.3-beta（2026 年 8 月）               | v0.29.1（2026 年 8 月）              | Build 391（2026 年 7 月）                                | v1.18.8（2026 年 10 月）                                         |

## 主な違い

ひと言でいえば、モダンな UI、充実した機能、そして一人ひとりが調整できる設定です。プレーヤーはアダプティブ画質、チャプター、字幕、SponsorBlock、ピクチャー・イン・ピクチャーに対応し、アカウントごとに優先画質、SponsorBlock のカテゴリー、おすすめ、非表示のチャンネルを設定できます。

### 自分のサーバーで順位付けするおすすめ

ホームフィードには、登録チャンネルのまだ見ていない動画が、YouTube の関連動画から選んだおすすめと織り交ぜて表示されます。おすすめは、最近の視聴、高評価、登録チャンネルにもとづいて自分のサーバーが順位付けします。Invidious は人気または急上昇の動画を、Piped は急上昇の動画を最初に表示します。どちらも、シンプルな時系列の登録チャンネルフィードも提供しています。sousvide にも、専用のページに同様のフィードがあります。

### 1 つのコンテナー、1 つのファイル

sousvide は 1 つのコンテナーで動作し、アカウント、登録チャンネル、視聴履歴、プレイリストを、バックアップや移動ができる 1 つの SQLite ファイルに保存します。本番環境の Invidious は、Invidious、PostgreSQL、そして再生に必要な invidious-companion サービスの 3 つのコンテナーで動作します。Piped の公式のセットアップでは、PostgreSQL、プロキシ、フロントエンドを含む 5～8 個のコンテナーを、3 つのホスト名で運用します。

### 非公開・招待制

新しいインスタンスではサインインが必須です。最初のアカウントは招待なしで管理者になり、それ以降のアカウントは自分で発行した招待から作成されます。後からインスタンスを公開したり、登録を開放したりすることもできます。Invidious と Piped は登録を無効にできますが、招待制や非公開のモードはありません。

### ライブラリーとブロックリスト

検索できる視聴履歴、高評価、後で⁠見る、再生キューに加えて、見たくないチャンネルや動画を非表示にする機能があります。Invidious は履歴をサーバーに保存しますが、検索はできません。Piped は履歴をブラウザーに保存し、デフォルトではオフになっています。どちらにも、高評価、後で⁠見る、チャンネルのブロックリストはありません。

### トレードオフ

- **sousvide は 1.0 未満です**：互換性のない変更が入る可能性があり、1.0 までは安定した API はありません。
- **専用のモバイルアプリはありません**：sousvide は Web ファーストです。ネイティブの iOS と tvOS のクライアントは予定されていますが、まだ提供されていません。現時点でモバイルや TV のユーザーに応えているのは、NewPipe、Grayjay、Yattee（Apple プラットフォーム向けのネイティブクライアント）です。sousvide 独自のアプリができるまでは、Invidious 互換 API を有効にしたインスタンスで、Yattee や Clipious など Invidious 向けに作られたアプリを使えます。
- **プロジェクトが運営する​インスタンス⁠はありません**：sousvide はセルフホスト専用です。Invidious と Piped には数十の公開インスタンスがあります。
- **エコシステム**：Invidious には、サードパーティのアプリ（Yattee、Materialious、LibRedirect）に使われている成熟した API があります。sousvide のネイティブ API（Web アプリが使っているもの）は[ドキュメント化](/ja/docs/reference/api)されていますが、まだバージョン管理されておらず、1.0 までに変更される可能性があります。Invidious 互換 API はオプトイン（`SOUSVIDE_ENABLE_INVIDIOUS_API=on`）で、Invidious のすべてではなく、それらのアプリが使うエンドポイントをカバーしています。Yattee、Clipious、FreeTube はインスタンスを利用でき、Materialious も公開インスタンスであれば利用できます。LibRedirect は、この API の有無にかかわらず、YouTube のリンクをインスタンスに転送できます。

### 表に載っていないこと

ほかのプロジェクトで確認していない機能については、表に行を設けていません。sousvide の視聴ページには、ほかにもチャプター、字幕と文字起こし、コメントの閲覧、スキップボタン付きの SponsorBlock セグメント、Return YouTube Dislike による推定の低評価数があります。[動画の視聴](/ja/docs/use/watching)を参照してください。ライブ配信は最大 12 時間まで巻き戻して再生でき、ショート動画にはチャンネルの専用タブと検索フィルターがあります。

### Yattee と Materialious

**Yattee** は iOS/tvOS/macOS 向けのネイティブプレーヤーです。表に専用の列はありませんが、Invidious も Piped も単独ではカバーしていない Apple プラットフォームの穴を埋めるため、ここで取り上げています。この説明は、最後の安定版リリース（v1.5.1、2024 年 1 月）ではなく、現行の Yattee 2 ベータ（2.0.0-beta.270、2026 年 8 月、TestFlight で配布）に基づいています。Yattee 2 は引き続き Invidious と Piped のインスタンスで動作し（ベータのリリースノートには、Invidious の検索と字幕、Piped のストリームの修正が含まれています）、さらに Yattee Server を追加しています。これは yt-dlp をベースにしたセルフホスト型のバックエンドで、1000 以上のサイトに対応しています。

**Materialious** は Invidious 向けの Material Design のフロントエンドで、独自の任意のアカウントシステムと Android TV への対応を備え、活発にリリースされています（v1.18.8、2026 年 10 月）。Invidious のバックエンドの上に、複数のプラットフォーム向けのネイティブアプリと E2E 暗号化された同期を追加するため、比較に含めています。

## sousvide を作った理由

YouTube のフロントエンドはたくさんあり、私たちはそのほとんどを使ってきました。それでも新たに作ったのは、次の理由からです。

1. **どれも私たちが求める機能を備えていませんでした。** 私たちが求めていたのは、家族みんなで共有できる 1 台のセルフホストのサーバーで、個人のアカウント、インポートした YouTube の履歴、時系列の一覧にとどまらないホームフィード、そしてブラウザーが Google に一切接続しない再生を備えたものです。下記の選択肢はそれぞれその一部をカバーしていますが、すべてをカバーするものはありません。
2. **最新の選択肢でさえ古く感じます。** インターフェース、再生、デプロイのいずれも、現在の Web 標準と今の YouTube が可能にしていることに追いついていません。sousvide は、ライブ DVR に対応したアダプティブ DASH と SABR を使い、PO トークンをサーバーで処理し、ページをサーバーでレンダリングし、1 つのコンテナーと 1 つの SQLite ファイルとして提供されます。
3. **良いソフトウェアを作るコストが下がりました。** 最新の開発ツールを使えば、経験のあるエンジニア 1 人で、十分にテストされた完成度の高いプロダクトを作れます。しかも、あらゆる人にあらゆる選択肢を用意するのではなく、明確な 1 つの方向性を持った、こだわりのあるプロダクトにしておけます。
4. **私たちは毎日使っています。** sousvide は私たち自身のサーバーで動いています。不満な点は修正され、機能は実際に使われることで存在意義を得ます。
5. **ほかに動かすものはありません。** 1 つのプロセスと 1 つのデータベースファイルだけで動き、外部のデータベース、キャッシュ、キューを並べて動かす必要はありません。

sousvide はまだ若いプロジェクトです。1.0 未満で、モバイルアプリもまだありません。

## 出典

すべて 2026-10-04 にアクセスしました。ただし、Invidious と Piped のデプロイ、フィード、インポート、履歴、アクセスに関する詳細は、2026-11-21 にそれぞれのソースコードで確認しました。sousvide に関する記述は、2026-11-21 時点の sousvide 自身のコードと[API リファレンス](/ja/docs/reference/api)に基づいています。

- [Invidious の README](https://github.com/iv-org/invidious)
- [Invidious の API ドキュメント](https://docs.invidious.io/api/)
- [invidious-companion の README](https://github.com/iv-org/invidious-companion)
- [Piped の README](https://github.com/TeamPiped/Piped)
- [Invidious のインストール](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Invidious の設定](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Piped の Docker テンプレート](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Piped のセルフホスト](https://docs.piped.video/docs/self-hosting/)
- [FreeTube の README](https://github.com/FreeTubeApp/FreeTube)
- [NewPipe の README](https://github.com/TeamNewPipe/NewPipe)
- [Grayjay Android の README](https://github.com/futo-org/grayjay-android)（読み取り専用のミラー）
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop)（読み取り専用のミラー）
- [Grayjay のライセンス](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md)（Source First License 1.1）
- [Materialious の README](https://github.com/Materialious/Materialious)
- [Yattee の README](https://github.com/yattee/yattee)
- [Yattee のリリース](https://github.com/yattee/yattee/releases)（2.0.0-beta.270、2026-08-23）
- [Yattee Server](https://github.com/yattee/yattee-server)
