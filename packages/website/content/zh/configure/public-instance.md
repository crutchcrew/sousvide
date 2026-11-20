---
title: 公共实例检查清单
sidebarLabel: 公共实例
description: 在实例可以从互联网访问之前，需要设置和检查的事项。
---

在对外开放实例之前，请逐项完成这份清单。每一项都链接到包含详细说明的页面。

## 对外开放之前

1. **创建第一个管理员。** 空实例上的第一个账户会成为管理员，即使注册已关闭也是如此。请在只有你能访问该服务时注册。请参阅[访问与账户](access.md#注册与第一个管理员)。
2. **选择访问模式。** `SOUSVIDE_ACCESS=private`（默认值）要求登录。只有在你确实打算为匿名访客提供服务时才使用 `public`：公开播放会通过你服务器的 IP 和带宽中继视频。请参阅[访问模式](access.md#访问模式)。
3. **选择注册模式。** 推荐使用 `SOUSVIDE_REGISTRATION=invite`（默认值）。用[管理 CLI](../reference/admin-cli.md#create-invite) 创建邀请。
4. **使用 HTTPS。** 在反向代理中终止 TLS，或使用内置的 TLS 选项。请参阅[反向代理与 HTTPS](../install/reverse-proxy.md)。
5. **设置公开 URL。** 把 `SOUSVIDE_PUBLIC_ORIGIN` 设置为浏览器使用的确切 HTTPS URL，不带路径，也不带末尾斜杠。表单提交会以它为准进行校验。
6. **只信任你的代理。** 把 `SOUSVIDE_TRUST_PROXY` 设置为代理用于连接的 IP 或 CIDR，并转发 `Host`、`X-Forwarded-Proto` 和 `X-Forwarded-For`。速率限制使用以这种方式得到的客户端 IP。请参阅[公开 URL、代理与 HTTPS](../reference/environment-variables.md#公开-url代理与-https)。
7. **检查 HSTS。** 默认情况下，服务器会在 HTTPS 上发送 `Strict-Transport-Security`（`SOUSVIDE_HSTS=on`，有效期一年）。如果你的代理已经发送了该头，请设置 `SOUSVIDE_HSTS=off`；只有当每个子域名都使用 HTTPS 时，才设置 `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS=true`。

## 限制与带宽

速率限制和每日中继额度适用于每个实例。请根据你的带宽检查这些设置：`SOUSVIDE_PROXY_DAILY_BYTES` 设置每位用户（未登录时按每个 IP）每个 UTC 日可中继的视频字节数。请参阅[速率与大小限制](../operate/limits.md)。要封禁恶意的登录尝试，请使用 [fail2ban 过滤器](../operate/monitoring.md#登录失败与-fail2ban)。

## 密钥与数据

- 保持数据卷和备份私密。`SOUSVIDE_DATA_DIR` 中自动生成的 `auth-secret` 可以被用来伪造会话，而数据库备份并不包含它。
- 以镜像默认的非 root 用户运行镜像。
- 要轮换签名密钥，请参阅[在互联网上运行](../install/reverse-proxy.md#在互联网上运行)。
- 如果你需要指标，请设置 `SOUSVIDE_METRICS_TOKEN`（至少 32 个字符），或者在代理处屏蔽 `/metrics`。没有令牌时，`/metrics` 在生产环境中返回 404。请参阅[监控](../operate/monitoring.md)。

## 实例上的文档

每个实例都在 `/docs` 提供自己的文档。默认情况下只有管理员可以访问。设置 `SOUSVIDE_PUBLIC_DOCS=true` 后，所有人（包括未登录的访客）都可以访问，即使是私有实例也一样。这与 `SOUSVIDE_ACCESS` 无关；实例的其余部分仍受访问控制。请参阅[访问与账户](access.md#文档访问)和[端点](../reference/endpoints.md#docs)。

## 上线之后

- 运行[验证部署](../install/reverse-proxy.md#验证部署)中的检查。
- 设置[备份](../operate/backups.md)并测试一次恢复。
- 阅读 [SECURITY.md](https://github.com/crutchcrew/sousvide/blob/main/SECURITY.md)，了解如何报告漏洞。
