---
title: 端点
description: 实例公开的健康检查、指标、文档和 llms.txt 端点，以及谁可以访问它们。
---

这些端点面向运营者、监控和工具。它们不是稳定的公共 API。

| 路径                          | 用途                               | 访问权限                                                      |
| ----------------------------- | ---------------------------------- | ------------------------------------------------------------- |
| `/healthz`                    | 容器健康检查所用的存活检查         | 始终开放，即使在私有模式下也是如此                            |
| `/readyz`                     | 就绪检查                           | 始终开放；提供指标令牌时返回详细信息                          |
| `/metrics`                    | Prometheus 指标                    | Bearer `SOUSVIDE_METRICS_TOKEN`；生产环境中没有令牌时返回 404 |
| `/docs`                       | 实例所运行版本的文档               | 管理员；设置 `SOUSVIDE_PUBLIC_DOCS=true` 时所有人             |
| `/docs/<page>.md`             | 以 Markdown 格式提供的单个文档页面 | 与 `/docs` 相同                                               |
| `/llms.txt`, `/llms-full.txt` | 面向语言模型的文档索引和全文       | 与 `/docs` 相同                                               |

## /healthz

数据库可以访问时，`GET /healthz` 返回 `200` 和 `ok v<version>`，否则返回 `503` 和 `error v<version>`。Docker 镜像每 30 秒检查一次它。

## /readyz

当数据库、迁移、上游熔断器和播放令牌生成器都就绪时，`GET /readyz` 返回 `200`；任何一项降级时返回 `503`。没有令牌时，响应体只有 `ok` 或 `degraded`。带上 `Authorization: Bearer <SOUSVIDE_METRICS_TOKEN>` 时，它会返回包含 `status` 和一个 `checks` 对象（`database`、`migrations`、`upstreams`、`minter`）的 JSON。响应永远不会被缓存。

## /metrics

`GET /metrics` 以 Prometheus 文本格式提供指标。设置了 `SOUSVIDE_METRICS_TOKEN` 时，请发送 `Authorization: Bearer <token>`。没有令牌时，生产环境返回 `404`；在非生产环境中，只有不带转发头、直接通过回环地址发出的请求可以抓取。抓取任务、Grafana 仪表盘和告警请参阅[监控](../operate/monitoring.md)。

## /docs

每个实例都会在 `/docs` 提供它所运行版本的文档。这些页面在构建时打包，因此始终与正在运行的版本一致。

- 管理员始终可以打开 `/docs`。
- 设置 `SOUSVIDE_PUBLIC_DOCS=true` 后，所有人都可以打开，包括未登录的访客，以及处于私有访问模式的实例。
- 否则，未登录的访客会被重定向到登录页（Markdown、搜索和 `llms` 文件则返回 401），已登录但不是管理员的用户会得到 404。在公开访问模式下也是如此。

在页面路径后加上 `.md` 即可获取它的 Markdown 源文件，例如 `/docs/install/docker.md`。实例会以界面语言显示文档，没有译文的页面显示英文。

## /llms.txt 与 /llms-full.txt

`/llms.txt` 列出所有文档页面，每个页面附一行描述。`/llms-full.txt` 把所有页面放在一个文件中。两者都遵循 [llms.txt](https://llmstxt.org/) 约定，访问规则与 `/docs` 相同。请参阅 [llms.txt](../ai/llms-txt.md)。
