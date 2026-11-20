---
title: モニタリング
description: ヘルスチェック、Prometheus メトリクス、Grafana ダッシュボード、そしてサインイン失敗に対する fail2ban について説明します。
---

## ヘルスチェックとメトリクス

`GET /healthz` は、コンテナーの死活確認（liveness チェック）です。`GET /readyz` は、データベース、マイグレーション、上流のサーキット、再生トークンの生成器が準備できていれば 200 を、劣化した状態であれば 503 を返します。

`SOUSVIDE_METRICS_TOKEN` に、32 文字以上の非公開のトークンを設定してください。`Authorization: Bearer <token>` を付けてリクエストすると、`GET /metrics` が Prometheus のテキスト形式でメトリクスを返します。トークンが設定されていない場合、本番環境では 404 を返し、本番環境以外では直接接続したループバックのクライアントだけがスクレイプできます。この判定には、転送されたクライアントのヘッダーは使われません。同じ Bearer トークンを使うと、`/readyz` で詳細な JSON のチェック結果が得られます。トークンがなければ、レディネスはステータスだけを返します。

Prometheus のスクレイプジョブの例です（ターゲットは、Prometheus から到達できるアプリのアドレスに置き換えてください）。

```yaml
scrape_configs:
  - job_name: sousvide
    honor_labels: true
    metrics_path: /metrics
    static_configs:
      - targets: ['sousvide:7676']
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/secrets/sousvide-token
```

認証情報ファイルにはトークンだけを書き、パーミッションを制限してください。リモートの HTTPS ターゲットの場合は、
`scheme: https` を設定し、そのホスト名と TLS のポートを使います。`honor_labels: true` で、アプリケーションの
`job` ラベルを保持してください。

[Grafana ダッシュボード](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json)をインポートし、
Prometheus の `rule_files` を使って [Prometheus のアラート](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml)を読み込んでください。リクエスト、プロキシのストリーム、キャッシュ、上流のサーキット、ジョブ、PO トークン、SQLite、カナリアチェックをカバーしています。

## サインインの失敗と fail2ban

誤った認証情報による失敗（サインイン、パスワード変更、アカウント削除での誤ったパスワード）が起きるたびに、`warn` で
1 行のログが出力されます（レート制限やバックオフによる拒否はログに出ません）。ログには、`SOUSVIDE_TRUST_PROXY` の説明どおりに求めたクライアント IP（実際のアドレスなので、プロキシをそこに登録しておいてください）と、パーセントエンコードされたユーザー名が含まれます。パスワードがログに出ることはありません。

```
[auth] signin failed ip=203.0.113.7 user=alice
```

fail2ban フィルターのサンプル、`/etc/fail2ban/filter.d/sousvide.conf` です（jail はコンテナーまたはサービスのログに向けてください）。

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

fail2ban の jail には、ログの取得元も必要です。systemd では、journal バックエンドを使い、サービスに一致する条件を指定します。Docker では、コンテナーのログをファイルに転送し、そのファイルを `logpath` に指定します。`maxretry`、
`findtime`、`bantime` はユーザーに合わせて選んでください。jail を有効にする前に、`fail2ban-regex` で一致を確認します。リバースプロキシの背後では、実際のクライアントの接続が届く場所、通常はプロキシのホストで BAN を適用してください。アプリのホスト上のファイアウォールには、プロキシのアドレスしか見えないことがあります。
