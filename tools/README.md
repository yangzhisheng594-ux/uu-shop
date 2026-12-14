# UU优选 工具说明

本目录存放小程序配套的开发与校验工具。所有脚本从项目根目录运行。

## `tools/validate.py` — 静态校验

检查页面四件套、JSON 解析、资源引用、`require` 目标与 JS 语法，并额外校验：

- `app.json` 的 `pages` 与 `tabBar` 页面/图标是否齐全、是否存在且一致；
- 页面 JSON 是否声明 `navigationBarTitleText`；
- WXML 中 `bindtap` / `catchtap` / `bindinput` 等事件方法是否在对应 JS 中定义；
- `wx:for` 是否声明 `wx:key`；
- WXSS 中 `url()` 引用的本地资源是否存在。

发现问题会输出中文错误并以非 0 退出码结束。

```bash
python tools/validate.py
```

## `tools/test_shop.js` — 数据层断言测试

在 Node 环境模拟 `wx.getStorageSync` / `setStorageSync` / `removeStorageSync`，直接加载 `miniprogram/utils/shop.js`，对购物车、下单、代购需求、状态流转、配送时段、脏数据容错等关键流程做断言。通过 / 失败逐条输出，汇总失败时以非 0 退出码结束。

```bash
node tools/test_shop.js
```

## `tools/gen_assets.py` — 图标生成

生成 tabBar 与功能图标所用的线性 PNG（依赖 Pillow），改颜色常量后可重复运行。

约束：**只生成线条图标，不生成任何商品图或真实图片素材**；商品图片由用户自行上传，页面用 `.img-ph` 占位块预留，`assets/products` 目录不参与生成。

```bash
python tools/gen_assets.py
```

## `tools/hitl-loop.js` — 人工批准式 QA 循环

运行确定性检测、生成 `tools/qa-report.json`；只有 `tools/qa-approvals.json` 中人工批准的补丁才会被应用，应用前自动备份，检测失败自动回滚。

```bash
node tools/hitl-loop.js scan
node tools/hitl-loop.js apply
node tools/hitl-loop.js watch --max-rounds 20 --interval 30
```

详细说明见 `docs/11-深度QA审计与HITL循环.md`。

## `tools/backup.js` — 数据异地备份

校验 `server/data/db.json` 的完整性后生成带时间戳的快照，写出后再次校验才落盘；超过 `BACKUP_KEEP` 份自动清理旧备份。校验失败非零退出，绝不产出"看起来成功却不能用"的备份。

```bash
node tools/backup.js                                   # 备份到项目内 .backups/
BACKUP_DIR=/path/to/网盘同步目录 node tools/backup.js  # 异地副本（推荐）
node tools/backup.js --verify                          # 校验最近一份备份可用
node tools/backup.js --list                            # 列出已有备份
```

建议把 `BACKUP_DIR` 指向网盘同步目录，并用守护脚本定时运行：

```bash
node tools/backup-watch.js                          # 每 6 小时备份，启动即备一次
BACKUP_INTERVAL_MS=3600000 node tools/backup-watch.js  # 改为每 1 小时
```

守护脚本每 24 小时校验一次备份可解析；SIGINT/SIGTERM 退出前会再备份一次。生产用 pm2 / systemd 拉起。备份目录默认被 `.gitignore` 忽略，不会误提交订单数据。

## 运行告警

后端每分钟滑动窗口统计请求量、4xx/5xx、429 限流命中，超阈值打 `[alert]` 日志；管理员可通过 `GET /api/admin/alerts` 查看。阈值用 `ALERT_REQ_LIMIT` / `ALERT_ERR_LIMIT` / `ALERT_RATELIMIT` 配置（见 `server/.env.example`）。

可选外发到机器人：配置 `ALERT_WEBHOOK_URL` 和 `ALERT_WEBHOOK_TYPE`（generic/wecom/dingtalk/feishu），告警会异步推送，不阻塞业务。未配置只打日志。webhook 地址属敏感信息，只走环境变量、不写进代码或日志。
