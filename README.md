# UU优选

超市代购 + 跑腿配送的微信小程序。用户从常用清单里挑日常小东西，或直接写下想买的东西，我们到超市代购后按固定时段送到指定地点。

原生微信小程序实现。C 端单机演示版数据保存在本机 `wx.storage`；多端协同时使用 `server/` 统一后端。全部零第三方依赖。

## 多端工程

| 端 | 目录 | 形态 | 说明 |
|---|---|---|---|
| C 端用户 | `miniprogram/` | 微信小程序 | 顾客下单与查单；单机演示版用本地存储 |
| 跑腿员端 | `runner-miniprogram/` | 独立微信小程序 | 接单、取货、送达 |
| 运营后台 | `admin-web/` | 静态网站 | 调度、商品、看板、对账 |
| 统一后端 | `server/` | Node 原生 http | 三端共享 API 与数据，零依赖 |

架构决策见 `docs/04-多端架构方案.md`。

## 快速开始

1. 打开微信开发者工具，选择「导入项目」。
2. 目录选择本仓库的 `miniprogram` 目录。
3. AppID 选择游客模式（`project.config.json` 中为 `touristappid`），即可编译预览。
4. 需要真机预览或发布时，把 `project.config.json` 里的 `appid` 换成自己的小程序 AppID。

## 页面结构

| 页面 | 路径 | 作用 |
| --- | --- | --- |
| 首页 | `pages/index` | 配送时段概览、商品搜索、分类入口、推荐商品、购物车角标、去结算 |
| 点单 | `pages/menu` | 按分类浏览常用清单、加购、改数量、清空、去结算 |
| 商品详情 | `pages/product` | 查看规格、选数量、加入清单、立即购买 |
| 代购需求 | `pages/request` | 填写想买的商品、数量、品牌、预估金额、备注 |
| 确认订单 | `pages/checkout` | 汇总清单、填收货信息、选配送时段、提交订单 |
| 收银台 | `pages/pay` | 演示支付，确认后订单进入待代购 |
| 订单列表 | `pages/orders` | 按状态筛选订单，取消、去支付、确认收货 |
| 订单详情 | `pages/order-detail` | 查看状态进度与收货信息，取消、去支付、确认收货 |
| 我的 | `pages/profile` | 订单统计、配送时间说明、常用入口 |

底部 tabBar 四个：首页、点单、订单、我的。

## 开发与校验

从项目根目录运行：

```bash
python tools/validate.py     # 静态校验：页面结构、JSON、资源引用、JS 语法、事件绑定
node tools/test_shop.js      # 数据层断言测试：购物车、下单、状态流转、配送时段、脏数据容错
python tools/gen_assets.py   # 生成 tabBar 与功能线性图标（依赖 Pillow）
node server/test.js          # 后端集成测试：鉴权、角色边界、状态机、派单

node server/index.js         # 启动多端后端，默认 http://localhost:8787
```

`tools/gen_assets.py` 只生成线条图标，不生成商品图或真实图片素材。

## 商品图片

商品图由用户自行上传。`miniprogram/utils/shop.js` 的 `PRODUCTS[].image`：

- 留空（`image: ''`）时，页面显示 `.img-ph` 占位块；
- 填入图片地址或 base64 时，对应位置显示真实图片。

具体做法见 `docs/02-扩展指南.md`。

## 演示支付

收银台是演示实现：点击支付会调用数据层的 `payOrder`，把订单从「待付款」改为「待代购」，不产生真实交易或扣款。点「稍后支付」会回到订单列表的「待付款」标签，方便继续支付。

## 已知限制

- C 端默认本地优先，后端未启动时可独立演示；后端启动时订单自动同步，但顾客身份为演示 token，没有真实账号体系。
- 支付为演示流程，未接入任何支付渠道。
- 配送时段是固定配置（每天 11:00–12:00、18:00–19:00、22:00–22:30），不代表真实运单调度。
- 当前使用游客 AppID，真机预览与发布前需替换为正式 AppID。
- 商品图片为占位展示，真实素材需自行准备并填入。
- 多端后端默认使用 Node 22 内置 SQLite（`server/data/uu.db`，WAL 事务）；首次启动会从旧 `db.json` 一次性迁移，单机生产可用，更大规模可再换独立数据库。

## 生产就绪能力（v1.0）

后端从"演示可跑"升级为"可交付运营"，关键能力：

| 能力 | 实现位置 | 说明 |
|---|---|---|
| 服务端定价 | `server/index.js` | 客户端传入的价格一律忽略，未知商品直接拒绝 |
| 微信登录 | `server/lib/auth.js` | code2session 换 openid，签发 opaque 会话令牌，库中只存 sha256 |
| 会话管理 | `server/lib/auth.js` | 7 天有效，滑动续期上限 30 天，单用户最多 10 个会话 |
| 单一状态机 | `server/lib/domain.js` | 状态文案、合法流转、角色权限集中一处 |
| 原子持久化 | `server/lib/store.js` | 临时文件 → fsync → rename，损坏自动回退 `.bak` |
| 下单幂等 | `server/index.js` | `Idempotency-Key` 24 小时去重，重复请求返回首次结果 |
| 限流 | `server/lib/guard.js` | 登录 20/min、下单 30/min、列表 300/min |
| 可观测 | `server/index.js` | requestId 贯穿、JSON 访问日志、错误分级 |
| 健康检查 | `/healthz` | 返回 uptime、数据目录可写性、登录/支付配置状态 |
| 离线补偿 | `miniprogram/utils/remote-sync.js` | 同步失败入队、指数退避、重启后重放 |
| 合规页面 | `miniprogram/pages/legal/` | 隐私政策与用户协议，审核必备 |

上线所需的外部资质、部署步骤与验收清单见 `docs/07-商用上线清单.md`。

### 环境变量

复制 `server/.env.example`，上线必须设置 `DEMO_AUTH=0`，否则任何角色都能换取 token。

### 容器部署

```bash
docker compose up -d --build              # 镜像内自动构建 server/public，映射 8787:8080
# 或不用 compose：
docker build -t uu-shop-api .
docker run -d -p 8787:8080 -v uu-data:/app/server/data --env-file server/.env uu-shop-api
```

## 统一视觉系统 v2

顾客端、跑腿端、运营后台共用一套 token：靛青品牌色 `#4054A8`、石墨中性灰、语义状态色。完整色板与跨端映射见 `docs/08-视觉系统.md`。

- 迁移脚本：`python tools/recolor.py`（幂等，按映射表替换旧色值）
- 图标重生成：`python tools/gen_assets.py`（只生成线性 UI 图标，不生成商品图）
- 三端交互统一：骨架加载、空态引导、错误重试、二次确认、防重复提交、按压反馈
- 可访问性：辅助文字 `#6B7482` 在白底对比度 4.72:1；状态同时用文字与颜色区分；支持「减弱动态效果」

静态资源同源托管：`node tools/build-public.js` 会把 `admin-web/` 与 `runner-preview/` 复制进 `server/public/`，一次部署即可提供页面与 API。

## 订单能力（对标苍穹外卖）

实际读取 `shuhongfan/sky-take-out`（1588 star）的 `OrderServiceImpl.java`、`sky.sql` 与三端页面源码后补齐：独立订单号、取消原因、退款中状态、再来一单、用户催单（60 秒去重）、代购/跑腿拒单、后台订单搜索、经营统计。逐项对照与刻意保留的差异见 `docs/09-对标苍穹外卖.md`。

```bash
node server/test.js        # 50 项后端集成断言（含上述新能力）
node tools/e2e.js          # 11 步三端全链路
```

## AI 店长接入（10 个业务）

链路：小程序 / 运营后台 → `/api/ai/*`（UU优选后端）→ Dify（10 个应用，提示词 + 会话记忆 + 引用来源）→ 模型网关（`tools/model-gateway.js`，9100）→ 本地 llama-server 或云端 OpenAI 兼容 API。目前默认只用本地 9B（免费）；云端 Key 预留，配置后自动云优先并回落本地。

- 运营后台：`http://localhost:8787/admin/`，账号 + 密码登录（`DEMO_AUTH=0`；值班账号从 `server/.env` 的 `DUTY_*` 注入）：
  - 运营后台（`http://localhost:8787/admin/`，品牌化登录页 + 顶栏实时服务状态）：
  - 「AI 对话」：测试 10 个业务，空会话给出示例问题一键发送；回复带「预设答案 / 已转人工」标记与引用来源
  - 「人工工单」：关键词/不确定答案自动转人工，工单支持认领、回复、备注、解决、重开；新工单可通过 `TICKET_WEBHOOK_URL` 推送企业微信/钉钉/飞书群机器人（可选）
  - 「常见问题」：96 条 FAQ 种子（`server/ai-faq-seed.json`），精确匹配直接返回，不调模型
  - 「AI 看板」：管理员登录默认落地页；总提问、今日提问、转人工率、FAQ 命中、待处理/处理中/已解决、平均处理耗时、分业务与近 7 天趋势
- 系统状态：`GET /api/ai/admin/system` 返回运行时长、SQLite 可写状态与模型网关探测结果；后台顶栏每 20 秒刷新，单次失败自动重试一次
- 小程序页面：`miniprogram/pages/ai/ai`；接口：`GET /api/ai/meta`、`POST /api/ai/chat`（`{business, message, sessionId}`）
- 转人工规则：退款/投诉/报警/诈骗等关键词直接建工单并返回固定提示；AI 回答含不确定话术或 FAQ 答案要求确认时也自动建单
- 评测：`node ai/eval/run_eval.js` 跑 50 条固定评测集（10 业务 × 5），结果写入 `ai/eval/last-result.json`
- 备份：`node tools/backup.js`（SQLite 在线备份 + 校验）；`node tools/backup-watch.js` 定时守护
- 启动：`powershell -ExecutionPolicy Bypass -File tools\start-ai-stack.ps1` 一键重建前端并拉起/检查 9B（61438）、Dify（8080）、网关（9100）、后端（8787）
- 测试：`node server/test.js`（69 项）、`node server/test-ai.js`（38 项，mock Dify，覆盖值班账号、FAQ、关键词转人工、webhook 通知、系统状态、工单动作、看板）
- 上线与值班细节见 `docs/13-AI店长上线与值班手册.md`；容器部署见 `Dockerfile` / `docker-compose.yml`（镜像内自动构建前端静态页）
