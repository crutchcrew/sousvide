---
title: エージェントスキル
description: sousvide のエージェントスキルをインストールして、AI コーディングアシスタントがインスタンスのデプロイ、設定、運用、トラブルシューティングをできるようにします。
---

リポジトリには、[agentskills.io](https://agentskills.io) 形式のエージェントスキルが同梱されています。スキルに対応した
AI コーディングアシスタントは、リクエストに合うスキルがあるとそれを読み込むので、インスタンスのセットアップや修正を普段の言葉で頼めます。

## スキル一覧

| スキル                  | 用途                                                               |
| ----------------------- | ------------------------------------------------------------------ |
| `sousvide-deploy`       | Docker Compose またはソースから sousvide をインストールする        |
| `sousvide-configure`    | 設定を選ぶ：アクセス、登録、プロキシ、制限                         |
| `sousvide-operate`      | インスタンスを運用する：モニタリング、バックアップ、アップグレード |
| `sousvide-troubleshoot` | 再生、接続、起動の問題を診断する                                   |

## インストール

`skills` コマンドを使う場合：

```sh
npx skills add crutchcrew/sousvide
```

Claude Code のプラグインマーケットプレイスを使う場合：

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## 使い方

やりたいことを自分の言葉で頼んでください。たとえば「Caddy の背後に Docker Compose で sousvide をデプロイして」や「1 分ほどで再生が止まるのはなぜ？」などです。アシスタントが合うスキルを選びます。アシスタントが提案するコマンドは、サーバー上で実行される前に確認してください。特に、データボリュームに触れるものには注意が必要です。

アシスタントが読みやすい形式のドキュメントそのものについては、[llms.txt](llms-txt.md) を参照してください。
