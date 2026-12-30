---
title: 设置
description: 个人资料、外观、播放器、安全、数据、推荐和隐藏内容等设置。
---

从页头的用户菜单中打开 **Settings**。它包含七个标签页。外观和推荐设置在你修改后立即保存；其他表单则有一个保存按钮。

## 个人资料

设置你的显示名称和一个可选的电子邮件地址。个人资料中还包含你的头像：

- 上传一张图片（JPEG、PNG、WebP、GIF 或 AVIF）。服务器会把它重新编码为 WebP，上传大小限制为 2 MiB。
- 或者导入你的 Gravatar。如果你注册时填写了电子邮件，服务器会查找一次 Gravatar。没有图片时，会用你的姓名首字母代替。

## 外观

- **Theme**：system、light 或 dark。system 会跟随你的设备。

这一选择会立即生效，并保存到你的账户和一个 cookie 中，因此未登录状态下的页面也会保持一致。

## 播放器

- **Send playback diagnostics**：默认关闭。请参阅[播放问题](../troubleshooting/playback.md#发送播放诊断信息)。
- **Arrow key skip**：左右方向键以及双点视频任一侧时跳转的距离，范围为 5 到 60 秒，步长为 5。默认值为 10。
- **Keyboard shortcuts**：默认开启。控制观看页面上的字母、数字和标点按键是否生效。它不影响空格、Esc、Home、End 和方向键。请参阅[播放器控件](watching.md#播放器控件)。
- **Preferred quality**：Auto、144p 到 2160p 之间的某个分辨率，或 Max。默认值为 Auto。
- **Preferred quality on cellular**：选项相同，在蜂窝网络连接下使用。
- **Minimum offered quality**：播放器提供的最低分辨率，范围为 144p 到 2160p。默认值为 144p。
- **Show dislikes**：默认开启。在点踩按钮旁边显示来自 Return YouTube Dislike 的估算点踩数。请参阅[点踩数](watching.md#点踩数)。
- **SponsorBlock**：一个是否使用片段的开关，一个 **Show segments only on hover** 开关（默认关闭；在触摸屏上，只要播放器控件显示，片段就会显示），以及每个类别的两个复选框：**Segment** 和 **Skip button**。默认情况下，只有赞助、中场休息和开场、片尾卡片和演职员表、非音乐部分以及独家内容这几个类别开启了跳过按钮。不会自动跳过任何内容。请参阅 [SponsorBlock](watching.md#sponsorblock)。

点击 **Save player settings** 保存你的修改。

## 安全

修改你的密码（至少 8 个字符），或删除你的账户。修改密码会让你的其他浏览器和所有已连接的应用退出登录。当实例开启了 Invidious 兼容 API 时，**Connected apps** 会列出你用令牌登录过的应用；撤销其中一个即可让它退出登录（请参阅[连接应用](apps.md)）。

删除账户会永久移除你的订阅、播放列表、播放列表中的视频、历史记录和点赞。最后一位管理员无法删除自己的账户；请先提升另一位用户为管理员。

## 数据

从 Google Takeout、TubeHaus、Invidious、NewPipe、FreeTube 或 OPML 文件导入订阅、播放列表和观看历史。请参阅[导入你的数据](subscriptions.md#导入你的数据)。

**Download backup** 会将除订阅分组外的整个媒体库保存为一个可以重新导入的文件。请参阅[备份你的媒体库](library.md#备份你的媒体库)。

同一部分还可以为其他应用生成文件。请参阅[导出到其他应用](library.md#导出到其他应用)。

## 推荐

选择哪些类型的视频可以出现在你的推荐中：VOD（过往直播）、直播和 station（24/7 全天候直播）。VOD 和 station 默认开启，直播默认关闭。关闭 VOD 后，你订阅频道的 VOD 也不会出现在首页信息流中；**Live** 页面的 **Past streams** 仍会列出它们。

在 **History** 下，**Watch History** 和 **Video watch progress** 决定是否记录你观看的视频以及你在其中的播放进度。两者默认都开启。开启 **Watch History** 时，首页信息流还会记录它向你展示了哪些视频、你打开了哪些，并据此调整你的推荐；这些记录会在 30 天后删除。关闭历史记录会停止这两种记录，已有的内容会保留。推荐照常显示，**Not interested** 和 **Don't recommend channel** 也照常生效，但不会再从信息流展示的内容或你打开的视频中学习新东西。在 History 页面上清除历史记录会删除你的观看历史和首页信息流的记录；已计入实例匿名每日汇总的数字会保留。

当实例使用 [AiSList](../reference/environment-variables.md#aislist-过滤器) 时，**Hide AI-generated channels** 会把这份社区维护的 AI 生成内容列表上的频道排除在你的推荐之外。它默认开启；关闭后即可再次看到这些频道。如果实例关闭了 AiSList，这个复选框不会显示。

**Search suggestions** 会在你在站点的搜索框中输入时给出搜索建议。它默认开启。此时服务器会把尚未输完的查询发送给 YouTube，而你的浏览器只连接服务器；粘贴的 YouTube 链接，或以 `http://` 或 `https://` 开头的地址不会被发送，但其他地址会被发送。关闭后，在你执行搜索之前不会发送任何内容。在公开实例上，未登录的访客可以在每个页面底部找到同样的复选框，其选择保存在他们的浏览器中。

这个标签页还会列出你告诉 sousvide 不要推荐的频道和视频，每一项都有一个 **Allow** 操作。

## 隐藏的内容

隐藏的频道和视频，每一项都有一个恢复操作。请参阅[隐藏的内容](library.md#隐藏的内容)。
