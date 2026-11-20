---
title: YouTube 连接
description: 为什么 YouTube 可能会屏蔽服务器地址，以及为什么 sousvide 把上游流量固定在 IPv4 上。
---

YouTube 可能会屏蔽服务器的出站 IP，或对其发起验证挑战。即使在家庭宽带上可以正常播放，数据中心的地址也可能遇到这种情况。家庭宽带地址并不能保证可以访问，sousvide 也无法保证某个托管服务商的 IP 能够正常工作。

在当前的播放路径中，IPv6 并不是一个变通办法。sousvide 把它共享的上游传输固定在 IPv4 上，让播放器请求和媒体请求使用同一个地址：Google 视频 URL 与请求它的 IP 绑定。这可以避免因在 IPv4 和 IPv6 之间切换而导致的卡顿，但无法解除 IP 屏蔽。即使在双栈主机上，播放路径也需要可用的出站 IPv4。

## 如何判断 YouTube 是否在屏蔽你的服务器

留意以下迹象：

- **观看页面显示“YouTube is blocking this server”。** 服务器在获取该视频时收到了 YouTube 的机器人检查（“Sign in to confirm you're not a bot”）。播放器 API 会返回 `503` 和 `blocked`。页面会说明，这种情况通常会在几小时内自行消失。
- **横幅显示“YouTube is unreachable right now. Showing saved data.”** 在多次失败之后，信息流或浏览功能的熔断器处于打开状态。熔断器打开时，日志中会出现 `[upstream] <name>: open (<n> failures)`，之后每次状态变化都会记录一行。当浏览或播放器熔断器打开时，`/readyz` 会把 `upstreams` 报告为 false；使用[指标令牌](../operate/monitoring.md)可以查看详细信息。
- **管理员看到“YouTube changed: <check> parser(s) failing”。** 每小时运行一次的金丝雀检查发现了一个它无法再解析的响应，日志中会出现 `[canary] <check>: shape changed`。这说明是 YouTube 那边发生了变化，而不是你的 IP 出了问题。

要检查主机究竟能否通过 IPv4 访问 YouTube，请在服务器上运行：

```sh
curl -4 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

返回 `200` 表示出站 IPv4 HTTPS 正常。但这并不能证明 YouTube 会向该地址提供视频，因为机器人检查是针对播放器请求进行的。

## 怎么办

1. 等几个小时再试；屏蔽通常会自行解除。
2. 确保出站 IPv4 可用，并且主机上没有任何东西让你服务器的流量从不同的地址发出。
3. 把服务器迁移到另一个网络或地址，例如从数据中心迁移到家庭宽带。两者都不能保证一定有效。
4. 如果金丝雀检查报告解析器发生了变化，请升级到[最新版本](../operate/upgrades.md)。
5. 带上上述日志行寻求帮助；请参阅[播放问题](playback.md#报告问题)。
