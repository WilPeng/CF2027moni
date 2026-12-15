# Vue 3 + TypeScript + Vite

This template should help get you started developing with Vue 3 and TypeScript in Vite. The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about the recommended Project Setup and IDE Support in the [Vue Docs TypeScript Guide](https://vuejs.org/guide/typescript/overview.html#project-setup).

# 消息提醒

- 管理员通过右上角铃铛的「发布提醒」向选手发送标题和正文，并选择点击后的页面。赛程保存了新的轮次或阶段时会自动发布提醒。
- 「设备设置」可以测试或关闭本设备通知，以及单独调整各类提醒。系统通知可以在关闭网页后送达，设备订阅随现有登录会话生效。会话过期后，重新登录即可恢复此前已开启的设备通知。
- 正式部署使用 HTTPS。iOS 或 iPadOS 16.4 及以上版本需要把网页添加到主屏幕，再从桌面图标进入并开启通知。点「测试后台通知」后切到其他应用，约 10 秒后查看系统通知中心和横幅。后台通知使用设备的系统提示音。
- 网页提示音来自 [Kenney UI Audio](https://kenney.nl/assets/ui-audio)，源文件为 `confirmation_001.ogg`，以 CC0 1.0 发布。项目内的 WAV 由此音效转换。
