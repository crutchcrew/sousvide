---
title: sousvide 文档
sidebarLabel: 简介
description: sousvide 是什么、现在能做什么，以及从哪里开始安装、配置和运行它。
---

sousvide 是一个自托管、多用户的 YouTube 前端。由你的服务器获取 YouTube 元数据并把视频中继给浏览器，因此浏览器从不连接 Google。账户、订阅、观看历史和播放列表都保存在一个属于你的 SQLite 文件中。

## 它能做什么

- 支持登录、邀请和可选匿名浏览的账户系统。
- 一个首页信息流，汇集订阅中热门且未观看的视频，并混入推荐内容；另有一个最新上传的信息流。
- 频道订阅，以及从 Google Takeout、TubeHaus、Invidious、NewPipe、FreeTube 和 OPML 导入。
- YouTube 搜索，以及包含视频、Shorts、直播、播放列表和帖子的频道页面。
- 自适应播放、带 DVR 回看窗口的直播、章节、字幕和文字稿、评论、SponsorBlock，以及在浏览器支持时可用的 AirPlay 和画中画。
- 观看历史、点赞、Watch Later、播放列表和播放队列。
- 一套有文档的 API，以及一个可选开启的 Invidious 兼容 API，让[现有应用](use/apps.md)可以连接。
- Docker 部署、数据库备份、Prometheus 指标和健康检查。

它尚处于 1.0 之前，以 Web 为先。可能出现不兼容的变更，[API](reference/api.md) 虽有文档，但还没有版本化。应用界面目前只有英文；翻译后的文档会保留屏幕上显示的按钮和菜单名称。请参阅[与其他前端的对比](https://sousvide.crutchcrew.org/zh/compare/)。

## 工作原理

浏览器只与你的 sousvide 服务器通信。服务器向 YouTube 请求视频信息和流，然后把视频分段和缩略图中继给浏览器。YouTube 要求的播放令牌在服务器上生成。由于每个发往 Google 的请求都从你的服务器发出，服务器的 IP 地址很重要：请参阅 [YouTube 连接](troubleshooting/connectivity.md)。

## 从哪里开始

- 初次使用：[快速入门](getting-started/quick-start.md)教你用 Docker Compose 运行一个实例，[系统要求](getting-started/requirements.md)列出了需要提前规划的事项。
- 安装：[Docker 和 Compose](install/docker.md)、[从源代码安装](install/source.md)或[部署在反向代理之后](install/reverse-proxy.md)。
- 配置：[访问与账户](configure/access.md)、[公共实例](configure/public-instance.md)检查清单，以及[环境变量](reference/environment-variables.md)。
- 运行维护：[监控](operate/monitoring.md)、[备份](operate/backups.md)、[升级](operate/upgrades.md)和[限制](operate/limits.md)。
- 日常使用：[观看](use/watching.md)、[订阅](use/subscriptions.md)、[媒体库](use/library.md)、[设置](use/settings.md)和[应用](use/apps.md)。
- 出了问题：[播放](troubleshooting/playback.md)和 [YouTube 连接](troubleshooting/connectivity.md)故障排查。
- 使用 AI 助手：[Agent 技能](ai/skills.md)和 [llms.txt](ai/llms-txt.md)。

## 许可证与源代码

sousvide 以 [AGPL-3.0](https://github.com/crutchcrew/sousvide/blob/main/LICENSE) 许可证发布。实例必须向通过网络使用它的人提供对应的源代码。页脚中的源代码链接为发行版本提供了这一要约。如果你修改了应用，请通过该链接提供你正在运行的版本的源代码。
