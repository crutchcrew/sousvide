---
title: 系统要求
description: 运行一个实例所需的 CPU、内存、磁盘、架构、运行时和网络条件。
---

一个小家庭需要 2 个 CPU 核心、1 GB 内存，以及每位用户约 1 GB 的磁盘空间。请在 Linux 主机（`amd64` 或 `arm64`）上用 Docker 运行它，并确保主机可以通过 IPv4 HTTPS 出站访问 YouTube 及其媒体主机。下面是具体细节和理由。

- **CPU：** 小家庭可以从两个 CPU 核心起步。视频是直接中继的，不做转码；但导入、元数据刷新和图片处理仍会占用 CPU。这是一个规划估算，而不是实测的最低要求。
- **内存：** 小型实例预留 1 GB；从源代码构建或进行大规模导入时，预留 2 GB 或更多。元数据缓存在内存中，因此用量会随活跃程度增长。这些只是起步估算；在增加用户数量之前，请先监控你的实际负载。
- **磁盘：** 作为起步预算，每位用户预留 1 GB 应用数据，另加镜像或源代码检出及其依赖所需的空间。这一估算假设每位用户约有 10,000 个不同的视频：共享的视频/频道元数据和索引每个约 1 KB，每个播放列表条目约 200 字节，另外还有 50 MB 用于描述、观看页 JSON、头像和信息流事件。合计约 60–70 MB 的活动数据。再把活动数据库、WAL、最多 11 份保留的每日/每周备份副本以及临时工作空间计算在内，大约凑整为 1 GB。这一估算来自[数据库 schema](https://github.com/crutchcrew/sousvide/tree/main/packages/app/src/server/db/schema) 和[备份保留策略](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/jobs/backup.ts)，而不是基准测试。用户之间共享的视频会减少总量；较长的描述、大规模导入和大量订阅会增加总量。每个实例还要为数据目录中的缩略图缓存另加最多 512 MiB；它的大小和位置都可以配置（`SOUSVIDE_IMAGE_CACHE_BYTES`、`SOUSVIDE_IMAGE_CACHE_DIR`，见[配置](../reference/environment-variables.md)）。
- **架构：** 发布工作流会为 `amd64` 和 `arm64` 发布 Linux 镜像。请使用能在其中一种架构上运行 Linux 容器的 Docker 主机。从源代码构建还需要 Bun 和项目原生依赖所支持的平台。
- **运行时：** 容器内已包含 Bun。源代码构建使用 **Bun 1.4.5**，版本锁定在 [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json) 中。克隆源代码需要 Git。Docker 安装需要 Docker Engine；使用 Compose 时还需要 Docker Compose 插件。
- **网络：** 必须有可用的 DNS，以及到 YouTube 及其媒体主机的出站 HTTPS（TCP 443）。请放行 `youtube.com` 及其子域名、`*.googlevideo.com`（包括 `manifest.googlevideo.com`），以及 `i.ytimg.com`、`*.ggpht.com` 和 `yt3.googleusercontent.com` 等图片主机。生成播放令牌还会用到 `www.google.com` 和 `jnn-pa.googleapis.com` 等 Google 端点。媒体主机名并不固定；只放行某一个观察到的媒体主机名，会导致其他视频无法播放。请为所有并发流预留足够的带宽：服务器要从 YouTube 接收每一路流，再把它发送给观看者。

视频分段和代理的缩略图是以流的方式传输的，不会保存为视频存档。磁盘预算涵盖元数据、用户数据和备份；它不会随着每个被观看视频的大小而增长。请保持数据目录私密：其中还包含自动生成的 `auth-secret` 签名密钥。
