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
3. 把服务器迁移到另一个网络或地址，例如从数据中心迁移到家庭宽带，或者[让它的 YouTube 流量经由代理发出](#在云地址上运行)。这些办法都不能保证一定有效。
4. 如果金丝雀检查报告解析器发生了变化，请升级到[最新版本](../operate/upgrades.md)。
5. 带上上述日志行寻求帮助；请参阅[播放问题](playback.md#报告问题)。

## 在云地址上运行

YouTube 会向许多云和数据中心的地址显示机器人检查。如果你的服务器运行在这样的地址上，可以让它的 YouTube 流量经由一个地址不同的 HTTP 代理发出。这是可选的：除非你设置了代理，否则 sousvide 会直接连接。

把 `SOUSVIDE_YOUTUBE_PROXY` 设置为支持 CONNECT 的 HTTP 代理。此后所有发往 Google 和 YouTube 主机的请求都经由它发出：元数据、播放、媒体、字幕、图片和频道订阅源。SponsorBlock、Return YouTube Dislike 和 AiSList 下载仍然直连。

代理必须从同一个地址发出所有这些流量。Google 视频 URL 只能在请求它的地址上使用，因此在多个地址之间或在 IPv4 与 IPv6 之间切换的代理会中断播放。

设置代理后，Google 在这些请求中看到的是代理的地址，而不是你服务器的地址。sousvide 把每个主机名交给代理，由代理负责解析。代理自身会暴露什么（例如它从你的网络发出的 DNS 查询）取决于代理。如果代理不可用，请求会失败：sousvide 不会退回到直接连接。

上文的 IPv4 要求和 `curl -4` 检查针对的是直接连接。要测试经由代理的路径，请在能访问代理的地方运行：

```sh
curl -x http://proxy:3128 -sS -o /dev/null -w '%{http_code}\n' https://www.youtube.com/
```

### 地址轮换

`SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` 用于能够更换地址的代理。当某个视频的元数据请求或播放器请求遇到机器人检查时，sousvide 会向该 URL 发送 POST，并最多等待 45 秒。2xx 响应表示代理已经换上新地址。

随后 sousvide 会重置属于旧地址的一切：它的 YouTube 客户端（使用新的访客身份）以及它保存的流 URL。然后它会把失败的请求再试一次。如果仍然失败，你会看到通常的错误。新地址并不保证 YouTube 会接受它。

- 遇到机器人检查，或 Google 用“Sorry...”页面回应搜索时，会请求新地址。私享视频或有年龄限制的视频不会。
- 同时失败的请求共用一次轮换。
- 两次轮换之间至少间隔 60 秒，任意 30 分钟内最多三次。超出的会被跳过。
- 搜索最多使用这三次中的一次，而且只有在 15 分钟内没有人通过该实例打开或播放视频时才会使用，因为轮换可能会中断正在播放的视频。在此之前，被拒绝的搜索会显示通常的错误。sousvide 重启后，这 15 分钟也会重新计算。如果一直有人在观看，搜索会一直被拒绝，直到播放停止或你自行更换代理的地址。更换之后请重启 sousvide，因为它保存着旧地址的流 URL。
- 因机器人检查而进行的轮换不会等待：正在播放的视频可能会停止，因为它的流 URL 属于旧地址。任何一次轮换之后，暂停超过 15 分钟的视频也可能如此。请重新加载页面。
- 每次轮换都会写入一行带有原因的日志 `[youtube-proxy] rotation result=...`，并按 `result`（`ok`、`failed` 或 `skipped`）计入 `sousvide_youtube_proxy_rotations_total`。在轮换因同一原因被跳过期间，只记录第一次。
