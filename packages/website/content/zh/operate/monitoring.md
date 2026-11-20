---
title: 监控
description: 健康检查、Prometheus 指标、Grafana 仪表盘，以及针对登录失败的 fail2ban。
---

## 健康检查与指标

`GET /healthz` 是容器的存活检查。`GET /readyz` 在数据库、迁移、上游熔断器和播放令牌生成器都就绪时返回 200，处于降级状态时返回 503。

把 `SOUSVIDE_METRICS_TOKEN` 设置为一个至少 32 个字符的私密令牌。请求带有 `Authorization: Bearer <token>` 时，`GET /metrics` 会以 Prometheus 文本格式提供指标。如果没有配置令牌，生产环境会返回 404；在非生产环境中，只有直接通过回环地址连接的客户端可以抓取。这一判断不会使用转发的客户端头。同一个 bearer 令牌还会在 `/readyz` 上启用详细的 JSON 检查结果；没有它时，就绪检查只返回状态。

一个 Prometheus 抓取任务（把 target 替换为 Prometheus 可以访问到的应用地址）：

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

凭据文件中只放令牌本身，并限制它的权限。对于远程 HTTPS 目标，请设置 `scheme: https`，并使用它的主机名和 TLS 端口。用 `honor_labels: true` 保留应用自己的 `job` 标签。

导入 [Grafana 仪表盘](https://github.com/crutchcrew/sousvide/blob/main/deploy/grafana-dashboard.json)，并通过 Prometheus 的 `rule_files` 加载 [Prometheus 告警规则](https://github.com/crutchcrew/sousvide/blob/main/deploy/prometheus-alerts.yml)。它们涵盖请求、代理流、缓存、上游熔断器、后台任务、PO 令牌、SQLite 和金丝雀检查。

## 登录失败与 fail2ban

每次凭据错误导致的失败（登录、修改密码或删除账户时输错密码）都会以 `warn` 级别记录一行日志（因速率限制和退避而被拒绝的请求不会记录），其中包含按 `SOUSVIDE_TRUST_PROXY` 所述方式得到的客户端 IP（即真实地址，所以请在那里列出你的代理），以及经过百分号编码的用户名。密码永远不会被记录：

```
[auth] signin failed ip=203.0.113.7 user=alice
```

一个 fail2ban 过滤器示例，`/etc/fail2ban/filter.d/sousvide.conf`（让一个 jail 指向容器或服务的日志）：

```ini
[Definition]
failregex = \[auth\] signin failed ip=<HOST> user=\S*$
```

fail2ban jail 还需要一个日志来源。对于 systemd，请使用 journal 后端并匹配你的服务；对于 Docker，请把容器日志转发到一个文件，并把该文件用作 `logpath`。请根据你的用户情况选择 `maxretry`、`findtime` 和 `bantime`。启用 jail 之前，请先用 `fail2ban-regex` 检查匹配结果。在反向代理之后，请在真实客户端连接到达的地方执行封禁，通常是在代理主机上；应用主机上的防火墙可能只能看到代理的地址。
