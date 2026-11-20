---
title: 与其他 YouTube 前端的比较
description: sousvide 与 Invidious、Piped、FreeTube、NewPipe、Grayjay 和 Materialious 有何不同。
---

最后更新：2026-11-21，针对 sousvide 一栏及有关 sousvide 的文字。其他项目的条目最后核对于 2026-10-04，依据的是各项目自己的 README 和文档，网址列在“来源”中。对大多数项目都无法核实的行未列入；无法核实的细节标记为 _未核实_。

## 并排对比

|                     | sousvide                                                                                         | Invidious                                                               | Piped                                                         | FreeTube                            | NewPipe                  | Grayjay                                    | Materialious                                   |
| ------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------- | ------------------------ | ------------------------------------------ | ---------------------------------------------- |
| **模式**            | 自托管服务器（Web）                                                                              | 自托管服务器或公共实例（Web）                                           | 自托管服务器或公共实例（Web）                                 | 桌面应用（Win/macOS/Linux）         | 移动应用（Android）      | 桌面 + 移动应用（Win/macOS/Linux/Android） | 自托管服务器（Web、Android、Android TV、桌面） |
| **多用户**          | 是                                                                                               | 是                                                                      | 是                                                            | 本地配置文件                        | 单用户                   | 单用户                                     | 可选（端到端加密同步）                         |
| **导入**            | 从 Google Takeout、Invidious、NewPipe 和 FreeTube 导入订阅、播放列表和历史记录；从 OPML 导入订阅 | 从 YouTube、NewPipe、FreeTube 导入                                      | 从 Takeout、NewPipe、FreeTube 和 Invidious 导入订阅；播放列表 | 从 YouTube、Invidious、NewPipe 导入 | 从 NewPipe 备份导入      | _未核实_                                   | 导入/导出订阅                                  |
| **订阅**            | 是                                                                                               | 是                                                                      | 是                                                            | 是（本地）                          | 是（本地）               | 是（多平台）                               | 是                                             |
| **历史记录**        | 是（服务器端）                                                                                   | 是                                                                      | 在浏览器中（默认关闭）                                        | 是（本地）                          | 是（本地）               | 是（本地）                                 | 是（同步）                                     |
| **稍后观看 / 点赞** | 是                                                                                               | 播放列表                                                                | 播放列表                                                      | 播放列表                            | 本地播放列表             | 播放列表                                   | 播放列表                                       |
| **首页信息流**      | 订阅中热门且未看过的视频，混合推荐内容                                                           | 订阅信息流、热门/趋势                                                   | 订阅信息流、趋势                                              | 订阅信息流、趋势                    | 订阅信息流、趋势         | 多来源信息流                               | 订阅信息流                                     |
| **播放器**          | Shaka 5，自适应 DASH/SABR，服务器端 PO 令牌                                                      | HTML5；由 companion（youtube.js）获取流地址                             | HTML5；后端（NewPipeExtractor）                               | 内置提取器或 Invidious API          | 自定义（基于 ExoPlayer） | 原生（Android 上为 ExoPlayer）             | HTML5，通过 Invidious 或本地回退               |
| **移动 / 电视端**   | Web；通过可选启用的 API 支持 Yattee、Clipious 等 Invidious 客户端（计划中：iOS、tvOS）           | Web；第三方客户端 Yattee（iOS/tvOS/macOS）和 Materialious（Android TV） | Web（PWA）；LibreTube（Android）                              | 仅桌面                              | 仅 Android               | Android、桌面                              | Web、Android、Android TV、桌面                 |
| **公开 API**        | 原生 API，有文档；可选启用的 Invidious 兼容 API                                                  | REST/JSON，有文档                                                       | JSON API                                                      | 无                                  | NewPipe Extractor 库     | 插件系统（JavaScript 源）                  | 无文档                                         |
| **许可证**          | AGPL-3.0                                                                                         | AGPL-3.0                                                                | AGPL-3.0                                                      | AGPL-3.0                            | GPL-3.0                  | Source First 1.1（非自由开源）             | AGPL-3.0                                       |
| **最新版本**        | 1.0 之前                                                                                         | v2.20260804.1（2026 年 8 月）                                           | 持续提交（2026 年 9 月）                                      | v0.25.3-beta（2026 年 8 月）        | v0.29.1（2026 年 8 月）  | Build 391（2026 年 7 月）                  | v1.18.8（2026 年 10 月）                       |

## 主要区别

简而言之：现代的界面、完整的功能，以及每个人都能调整的设置。播放器支持自适应画质、章节、字幕、SponsorBlock 和画中画，每个账号都可以设置自己的首选画质、SponsorBlock 类别、推荐和隐藏的频道。

### 在你的服务器上​排序的​推荐

首页信息流会显示你订阅中还没看过的视频，并混合从 YouTube 相关视频中挑选的推荐。你的服务器会根据你最近的观看、点赞和订阅，为这些推荐排序。Invidious 打开时显示热门或趋势视频，Piped 则显示趋势视频；两者也都提供单纯按时间排序的订阅信息流。sousvide 也保留了一个，放在单独的页面上。

### 一个容器，​一个文件

sousvide 以一个容器运行，账户、订阅、观看历史和播放列表都保存在一个 SQLite 文件中，你可以直接备份或迁移。生产环境中的 Invidious 要运行三个容器：Invidious、PostgreSQL，以及播放所需的 invidious-companion 服务。Piped 的官方部署要运行五到八个容器，包括 PostgreSQL、一个代理和前端，并使用三个主机名。

### 私密且​仅限邀请

新实例需要登录才能使用。第一个账户无需邀请，自动成为管理员；此后的账户来自你创建的邀请。以后你可以将实例设为公开，或开放注册。Invidious 和 Piped 可以关闭注册，但没有仅限邀请或私密模式。

### 媒体库与​屏蔽列表

sousvide 提供可搜索的观看历史、点赞、稍后观看和播放队列，还能隐藏你永远不想看到的频道和视频。Invidious 在服务器上保存历史记录，但无法搜索；Piped 把历史记录保存在浏览器中，并且默认关闭。两者都没有点赞、稍后观看或频道屏蔽列表。

### 取舍

- **sousvide 尚⁠处于 1.0 之⁠前**：可能会有破坏性变更，1.0 之前也没有稳定的 API。
- **没有自己⁠的移动应用**：sousvide 以 Web 为先。原生 iOS 和 tvOS 客户端已在计划中，但尚不可用。目前 NewPipe、Grayjay 和 Yattee（一款面向 Apple 平台的原生客户端）可以满足移动和电视用户的需求。在 sousvide 拥有自己的应用之前，启用了 Invidious 兼容 API 的实例可以配合为 Invidious 编写的应用使用，例如 Yattee 和 Clipious。
- **没有项目托管的实例**：sousvide 只能自托管。Invidious 和 Piped 提供数十个公共实例。
- **生态系统**：Invidious 拥有一个成熟的 API，被第三方应用（Yattee、Materialious、LibRedirect）所使用。
  sousvide 的原生 API（即其 Web 应用所使用的 API）已有[文档](/zh/docs/reference/api)，但尚未版本化，在 1.0 之前可能会变化。它的 Invidious 兼容 API 需要手动启用（`SOUSVIDE_ENABLE_INVIDIOUS_API=on`），覆盖的是这些应用所用的端点，而不是 Invidious 的全部：Yattee、Clipious 和 FreeTube 可以使用实例（Materialious 也可以，但需要是公开实例）。无论是否启用，LibRedirect 都可以把 YouTube 链接转到实例。

### 表格未涵盖的内容

对于我们没有在其他项目中核实过的功能，表格中没有对应的行。在观看页面上，sousvide 还提供章节、字幕和文字稿、可阅读的评论、带跳过按钮的 SponsorBlock 片段，以及来自 Return YouTube Dislike 的估算点踩数；请参阅[观看视频](/zh/docs/use/watching)。直播支持最多 12 小时的回看，Shorts 也有自己的频道标签页和搜索筛选器。

### Yattee 与 Materialious

**Yattee** 是一款原生 iOS/tvOS/macOS 播放器。它在表格中没有单独一列；之所以提到它，是因为它填补了 Invidious 和 Piped
都无法单独覆盖的 Apple 平台空白。这里介绍的是当前的 Yattee 2 测试版（2.0.0-beta.270，2026 年 8 月，通过 TestFlight 发布），而不是最近的稳定版（v1.5.1，2024 年 1 月）。
Yattee 2 仍然支持 Invidious 和 Piped 实例（其测试版发布说明修复了 Invidious 的搜索和字幕以及 Piped 的视频流），并新增了 Yattee Server：一个基于 yt-dlp 构建、支持 1000 多个网站的自托管后端。

**Materialious** 是一个采用 Material Design 的 Invidious 前端，拥有自己的可选账户系统、Android TV 支持，并且仍在活跃发布（v1.18.8，2026 年 10 月）。之所以将它列入，是因为它在 Invidious 后端之上增加了多个平台的原生应用和端到端加密同步。

## 我们为什么要做 sousvide

YouTube 前端已经很多了，其中大部分我们都用过。我们之所以又做了一个，是因为：

1. **没有一个具备​我们想要的​功能组合。** 我们想要一台全家共用的自托管服务器，有个人账户、导入的 YouTube
   历史记录、不只是按时间排列的首页信息流，以及浏览器从不连接 Google 的播放方式。下面的每个选项都只覆盖其中一部分，没有一个能全部覆盖。
2. **即使是​最新的选项​也显得过时。** 它们的界面、播放和部署方式，都落后于当前 Web 标准和如今的 YouTube
   所能做到的水平。sousvide 使用支持直播回看的自适应 DASH 和 SABR，在服务器上处理 PO 令牌，在服务器端渲染页面，并以一个容器加一个 SQLite 文件的形式发布。
3. **做出好软件的​成本降低了。** 现代开发工具让一位经验丰富的工程师就能打造一个完整、经过充分测试的产品，并保持鲜明的取向：一个清晰的方向，而不是为每个人提供所有选项。
4. **我们每天都在用。** sousvide 运行在我们自己的服务器上。让我们不爽的地方会被修好，功能要靠被实际使用才能留下来。
5. **无需​额外运行​任何东西。** 一个进程、一个数据库文件，旁边无需再运行外部数据库、缓存或队列。

sousvide 还很年轻：尚处于 1.0 之前，也还没有移动应用。

## 来源

均于 2026-10-04 访问，但 Invidious 和 Piped 的部署、信息流、导入、历史记录和访问方式等细节除外，这些已于 2026-11-21 对照其源代码核对。关于 sousvide 的陈述来自其自身代码和
[API 参考](/zh/docs/reference/api)，截至 2026-11-21。

- [Invidious README](https://github.com/iv-org/invidious)
- [Invidious API 文档](https://docs.invidious.io/api/)
- [invidious-companion README](https://github.com/iv-org/invidious-companion)
- [Piped README](https://github.com/TeamPiped/Piped)
- [Invidious 安装说明](https://github.com/iv-org/documentation/blob/master/docs/installation.md)
- [Invidious 配置](https://github.com/iv-org/invidious/blob/master/config/config.example.yml)
- [Piped Docker 模板](https://github.com/TeamPiped/Piped-Docker/tree/main/template)
- [Piped 自托管](https://docs.piped.video/docs/self-hosting/)
- [FreeTube README](https://github.com/FreeTubeApp/FreeTube)
- [NewPipe README](https://github.com/TeamNewPipe/NewPipe)
- [Grayjay Android README](https://github.com/futo-org/grayjay-android)（只读镜像）
- [Grayjay Desktop](https://github.com/futo-org/Grayjay.Desktop)（只读镜像）
- [Grayjay 许可证](https://github.com/futo-org/grayjay-android/blob/master/LICENSE.md)（Source First License 1.1）
- [Materialious README](https://github.com/Materialious/Materialious)
- [Yattee README](https://github.com/yattee/yattee)
- [Yattee 发布页](https://github.com/yattee/yattee/releases)（2.0.0-beta.270，2026-08-23）
- [Yattee Server](https://github.com/yattee/yattee-server)
