---
title: 媒体库
description: 观看历史、点赞的视频、Watch Later、播放列表和隐藏的内容。
---

侧边栏中链接了你的媒体库：**Playlists**、**Watch later** 和 **History**。**Liked** 位于 Playlists 页面的最前面，紧挨着 Watch later。这些都需要账户。

## 历史记录

**History** 按天分组列出你看过的视频。列表上方的搜索框可以按标题或频道名称查找视频。视频菜单中的 **Mark as watched** 可以添加你在别处看过的视频。点击某个视频的移除按钮可以删除它，或者使用 **Clear all history**。播放器会记住你的播放进度，视频会从你上次离开的地方继续播放。要从其他应用导入历史记录，请参阅[导入你的数据](subscriptions.md#导入你的数据)。每个实例为每位用户最多保留 50,000 条历史记录，保留最新的那些；请参阅[速率与大小限制](../operate/limits.md)。

## 私密会话

要观看视频而不留下记录，请打开账户菜单并选择 **Start private session**。它只对当前标签页生效，切换页面或重新加载后仍然有效，直到你打开页眉中的 **Private**（在窄屏幕上显示为面具图标） 并选择 **End private session**。你的设置不会改变，其他标签页会继续记录。

会话期间，你观看的视频不会加入历史记录，已保存的播放进度保持不变，你在首页信息流中看到或打开的内容也不会影响推荐。不过，会话开始时已在进行的操作（例如正在保存播放进度或正在加载首页信息流）仍会被记录。在会话中观看的视频，结束会话后仍不会被记录，直到你再次打开它。在新标签页中打开的链接不是私密的，会照常记录。复制的标签页也可能以私密状态开始：请查看页眉中是否有 **Private**。

如果浏览器阻止标签页使用存储，应用就无法判断该标签页是否私密。此时页眉会显示 **Not recording**（在窄屏幕上显示为问号图标），该标签页不会记录任何内容，直到你打开它并选择 **Record in this tab**。浏览器允许使用存储后，此操作才会生效。

私密会话不会让你匿名。它不涵盖：

- 浏览器的历史记录。
- 服务器及其前置代理的日志，以及服务器为所有人缓存的视频详情。
- 服务器向 YouTube 和其他服务发出的请求。
- 你主动进行的操作：保存、点赞、隐藏、订阅、**Mark as watched** 以及更改设置。

## 点赞与 Watch Later

用播放器下方的点赞按钮给视频点赞。点赞的视频列在 **Liked** 下。在观看页或视频菜单中使用 **Save to Watch later** 可以把视频留待以后观看；它会列在 **Watch later** 下。两者都在播放列表页面中打开，你可以在那里移除视频。

## 播放列表

在观看页或视频菜单中使用 **Save to playlist** 把视频保存到播放列表。同一个对话框也可以新建播放列表。在 **Playlists** 页面上，每个播放列表都会显示其视频数量、隐私设置和最后更新时间。

在播放列表页面上，你可以：

- **Play** 播放它，或 **Shuffle** 随机播放。
- 编辑它的名称和描述。
- 把它的隐私设置为 **private**、**unlisted** 或 **public**。新建的播放列表是私有的。
- 通过拖动，或使用上下方向键，调整视频顺序。
- 移除视频，或删除播放列表。

私有播放列表在任何访问模式下都保持私有。只有当实例处于公开访问模式时，公开和不公开列出（unlisted）的播放列表才对匿名观看者可见。

你还可以用 **Copy to my playlists** 把 YouTube 播放列表复制到你自己的播放列表中。不支持 YouTube 的合辑电台（radio mix）。

## 隐藏的内容

在视频菜单中隐藏一个视频或频道。在 **Settings → Hidden content** 中会列出隐藏的频道和视频，每一项都有一个恢复操作。

- 隐藏的频道会从你的订阅信息流和推荐中消失。你仍保持订阅，它的最新视频会出现在[订阅信息流](subscriptions.md#订阅信息流)的 **Hidden** 标签页上。
- 隐藏的视频会从你的信息流和列表中消失。隐藏视频不会改变你的推荐。

**Not interested** 和 **Don't recommend channel** 是另一回事：它们只影响推荐。请参阅[推荐设置](settings.md#推荐)。

## 备份你的媒体库

打开 **Settings → Data**，选择 **Download backup**，即可将整个媒体库保存为一个 `.json` 文件：订阅、播放列表（包括隐私设置、说明和顺序）、Watch later、赞过和踩过的视频、带有每个视频播放进度的观看历史，以及隐藏的频道和视频。文件包含私有播放列表，请妥善保管，不要外传。其中不包含你的账号、设置、订阅分组以及对推荐的选择（**Not interested**、**Don't recommend channel**）。

默认全部勾选。备份只包含已勾选的内容，因此要得到完整备份，请保持全部勾选。

要恢复，请在这台或另一台服务器的同一页面[导入该文件](subscriptions.md#导入你的数据)。导入只会补上缺少的内容：你现有的评价和较新的播放进度会保留，缺少的视频会放到同名播放列表的顶部。如果该播放列表的公开范围比备份中的更大，备份中的播放列表会单独添加，标题带有“(imported)”。

来自其他应用的文件绝不会向你已分享的播放列表添加视频。如果你的同名播放列表是公开或不公开列出（unlisted）的，这些视频会放入一个单独的私有播放列表，标题带有“(imported)”。

## 导出到其他应用

要把媒体库带到其他应用，请在 **Settings → Data** 的同一部分选择该应用的格式，取消勾选不需要的内容，然后下载文件。某种格式无法保存的内容会在那里连同原因一起列出。

| 格式            | 适用于                                                     | 保留的内容                                                                                                            |
| --------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| sousvide backup | sousvide（本服务器或其他服务器）                           | 除订阅分组外的全部内容：订阅、播放列表、赞过和踩过的视频、Watch later、带有时间和播放进度的历史记录、隐藏的频道和视频 |
| Google Takeout  | 可以导入 Google Takeout 的应用，例如 LibreTube 和 TubeHaus | 订阅、带有说明和隐私设置的播放列表、赞过的视频、Watch later、带有时间但不含播放进度的历史记录                         |
| FreeTube        | FreeTube                                                   | 订阅、带有说明的播放列表、作为 Favorites 的赞过的视频、Watch later、带有时间和播放进度的历史记录                      |
| Invidious       | Invidious                                                  | 订阅、带有说明和隐私设置的播放列表、作为私有播放列表的赞过的视频和 Watch later、不含时间和播放进度的历史记录          |
| TubeHaus        | TubeHaus                                                   | 订阅、播放列表、作为播放列表的赞过的视频和 Watch later、不含时间和播放进度的历史记录                                  |
| OPML            | 订阅源阅读器，以及任何可以导入 OPML 的应用                 | 仅订阅                                                                                                                |

适用于 NewPipe 和 Piped 的格式：

| 格式                  | 适用于                  | 保留的内容                                                                           |
| --------------------- | ----------------------- | ------------------------------------------------------------------------------------ |
| NewPipe               | NewPipe 0.27 或更高版本 | 订阅、播放列表、作为播放列表的赞过的视频和 Watch later、带有时间和播放进度的历史记录 |
| NewPipe subscriptions | NewPipe                 | 仅订阅                                                                               |
| Piped                 | Piped                   | 订阅、播放列表、作为播放列表的赞过的视频和 Watch later                               |

导入 NewPipe 文件会替换 NewPipe 中的所有订阅、历史记录和播放列表，即使是你没有包含在文件中的数据类型。在 NewPipe 中打开 **Settings → Backup and restore**，先选择 **Export database** 保留一份副本，再选择 **Import database**。NewPipe subscriptions 文件不会替换任何内容：同一位置的 **Import subscriptions** 会将其中的频道添加到现有订阅中。

要保留 NewPipe 中已有的内容，请先将其合并到你的媒体库：

1. 在 NewPipe 中打开 **Settings → Backup and restore**，选择 **Export database**。
2. 将该 ZIP [导入](subscriptions.md#导入你的数据) sousvide，其中的内容会添加到你的媒体库。
3. 保持所有数据类型都已勾选，导出为 NewPipe 格式，然后在 NewPipe 中导入该文件。

这样仍会丢失频道分组、收藏的在线播放列表、搜索历史、每个视频的观看次数，以及 YouTube 以外服务的所有内容。名为“Watch later”或“Liked videos”的播放列表导回后，名称会带有“(imported)”。

Piped 文件是 ZIP，而 Piped 无法打开 ZIP，因此请先解压。然后在 Piped 的 Subscriptions 页面导入 `subscriptions.json`，在 Playlists 页面导入 `playlists.json`。空的播放列表不会包含在内；将 `playlists.json` 导入两次，其中的播放列表也会创建两次。

在 Invidious 中打开 **Settings → Import/export data**，选择 **Import Invidious JSON data**。Invidious 的每个播放列表默认最多 500 个视频，因此导出时会将更长的分成几部分，例如“Mix”和“Mix (part 2)”；TubeHaus 的上限是 5,000 个。如果你的 Invidious 服务器上限更低，导入会在第一个超出上限的播放列表处停止。将同一文件导入 Invidious 两次，其中的播放列表也会创建两次。

Google Takeout 和 FreeTube 的文件是 ZIP 压缩包。请先解压：大多数应用只能逐个导入其中的文件。在 FreeTube 中打开 **Settings → Data**，在 **Import Subscriptions** 中选择 `freetube-profiles.db`，在 **Import Playlists** 中选择 `freetube-playlists.db`，在 **Import History** 中选择 `freetube-history.db`。导入的视频会替换 FreeTube 历史记录中同一视频的条目，即使原有条目更新，因此请先用 **Export History** 保存一份副本。

要在 sousvide 服务器之间迁移媒体库，请使用 sousvide 备份。将 Google Takeout 或 FreeTube 文件重新导入 sousvide 时，会丢失播放进度以及播放列表的说明和隐私设置：Takeout 不含播放进度，其余内容 sousvide 不会读取。它也不接受播放列表文件超过 200 个的 Takeout，其中 Watch later、赞过的视频和 `playlists.csv` 也计算在内。
