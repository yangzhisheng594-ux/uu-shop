# UU优选 · 深度 QA 审计与 HITL 循环

生成时间：2026-12-12

## 0. 口径

本文只列**有代码证据或运行时复现**的问题。扫描器给出的 72 处「placeholder」中大部分是 UI placeholder 和文档说明，不计入 bug；42 处 console 中服务端日志与测试脚本占多数，不直接计入 bug。因此**不能诚实得出“100+ 个必须修复 bug”**。

本轮结论：

- P0：7 个
- P1：18 个
- P2：12 个
- 合计已确认：37 个
- 候选风险：审计代理另报 27 条，需逐条复现后才可定级

P0 定义：可直接造成资损、越权、数据泄露、主流程断裂。  
P1 定义：严重功能错误、假成功、状态不一致、发布链路绕过。  
P2 定义：竞态、错误态缺失、死字段、边界体验问题。

## 1. 已确认 P0（2026-12-12 已全部修复，回归 57 项后端 + 61 项 C 端 + 11 步 e2e 通过）

修复摘要：

| 编号 | 修复方式 | 验证 |
|---|---|---|
| P0-01 | `normalizeItems` 忽略客户端 `isRequest`/`price`，命中商品表一律服务端定价；需求单单项设 5000 元上限 | 后端断言「商品项伪装需求单改价无效」total=6 |
| P0-02 | 幂等 scope 改为 `order:<user.id>`，跨用户同 key 不再串单 | 后端断言「跨用户复用幂等键不串单」 |
| P0-03 | 生产环境未配 `SESSION_SECRET` 时随机生成密钥，仓库默认字符串失效 | 隔离实例实测默认密钥伪造 admin → 401 |
| P0-04 | 生产环境强制 `DEMO_AUTH=false`，固定 token 一并禁用 | 实测 fixed token → 401；演示登录 → 501 DEMO_LOGIN_DISABLED |
| P0-05 | domain 移除顾客 `unpaid→purchasing`；新增 `/api/pay/confirm` 受控支付接口，微信模式必须走回调 | 实测顾客通用接口自付 → 403；受控接口支付成功 |
| P0-06 | `createDirectOrder` / `createRequestOrder` 建单后调用 `syncToRemote(create)` | C 端 61 项 + e2e 11 步 |
| P0-07 | `confirmReceipt` 推送 `done`；`pullOrders` 按状态进度序只前进不回退 | C 端回归通过 |

原始问题记录（保留证据）：

| 编号 | 位置 | 问题 | 复现/证据 |
|---|---|---|---|
| P0-01 | `server/index.js:140-159,398-436` | 商品订单可被客户端改价 | `items:[{productId:'milk',isRequest:true,price:0.01,qty:1}]` 返回 `total=0.01`， milk 服务端定价应为 6 元 |
| P0-02 | `server/index.js:190-204` | 幂等键不隔离用户 | customer 与 operator 用同一 `Idempotency-Key`，第二人拿到第一人的订单与地址 |
| P0-03 | `server/lib/auth.js:17,38-52,109-114` | 默认签名密钥可伪造管理员 | 用默认密钥签发 `{u:'u_fake',r:'admin'}` 后 `/api/auth/me` 返回 200/admin |
| P0-04 | `server/index.js:346-359` | 演示登录默认开启且可按角色提权 | `POST /api/auth/login {role:'admin'}` 返回 admin token |
| P0-05 | `server/index.js:486-525` | 顾客可把订单直接改为已支付 | 顾客对 unpaid 单 POST `status:'purchasing'`，`paymentStatus` 被写成 `demo-paid` |
| P0-06 | `miniprogram/utils/shop.js:611,625` | 立即购买/需求单不推送后端 | 仅 `createOrder` 调 `syncToRemote(create)`；另两类只 buildOrder |
| P0-07 | `miniprogram/utils/shop.js:700-703`、`remote-sync.js:224-228` | 确认收货不同步，重启后状态回退 | `confirmReceipt` 不发请求；`pullOrders` 用远端 delivering 覆盖本地 done |

## 2. 已确认 P1（2026-12-12 第二轮：P1-01/02/03/05/06/07/08/10/11/13 及 P1-14/18/17 已修）

本轮已修：

| 编号 | 修复方式 |
|---|---|
| P1-01 | `normalizeSlot(raw, permitted)` 服务端白名单，date/dayLabel/dateText 不接受客户端值 |
| P1-02 | 需求单单项上限 5000 元 |
| P1-03 | `readBody` 拒绝 null/数组/标量，返回 400 INVALID_BODY |
| P1-05 | 任务池只返回配送最小字段集，剔除 address.phone/name；接单后详情接口按需给出 |
| P1-06 | 同一 runner 重复 claim 幂等返回，不重复写 history |
| P1-07 | 派单受状态机约束：buyer 仅 purchasing、runner 仅 ready |
| P1-08 | 运营/管理员拒单必须实际退回对应指派人，无指派人则拒绝 |
| P1-10 | 默认只信 socket IP，XFF 仅在 `TRUST_PROXY>0` 时按可信层数采纳 |
| P1-11 | CORS 改白名单 `CORS_ORIGINS`，不再 `*` |
| P1-13 | 主备数据都损坏时拒绝启动，不静默重建种子 |
| P1-14 | `canConfirmReceipt` 要求真实进入配送时段，防止提前确认收货 |
| P1-17 | `pullOrders` 远端有本地无的订单直接补入，换设备可拉回 |
| P1-18 | checkout onShow 按 slot id 保留已选时段，选地址返回不丢失 |

未修（已知限制，非资损）：P1-04 演示固定 token 登出仍有效（生产已禁用固定 token）；P1-09 建单/幂等两次 mutate 的崩溃窗口；P1-12 取消态用 cancelled+refunding 表达退款中（C 端已兼容）；P1-15/16 本地先改支付态（离线优先架构权衡）。

原始问题表（保留证据）：

| 编号 | 位置 | 问题 |
|---|---|---|
| P1-01 | `server/index.js:173-184` | 配送时段未校验日期/是否仍可下单，可伪造 `1999-01-01` |
| P1-02 | `server/index.js:148` | 需求单金额无上限，实测可写 `999000000000000000` |
| P1-03 | `server/guard.js:84-95`、`index.js` | JSON body 为 `null` 时 500 |
| P1-04 | `server/lib/auth.js:127-138`、`index.js:378-382` | 固定演示 token 登出后仍有效 |
| P1-05 | `server/index.js:604-609` | 任务池返回完整订单，跑腿员可看到顾客姓名电话 |
| P1-06 | `server/index.js:611-630` | 同一 runner 重复 claim 成功并写多条 history |
| P1-07 | `server/index.js:581-601` | 派单不校验订单状态，unpaid 单也可派单 |
| P1-08 | `server/index.js:554-578` | operator/admin 拒单只写日志，订单不变却返回 200 |
| P1-09 | `server/index.js:190-204` | 建单与幂等记录两次 mutate，进程崩溃可导致重复下单 |
| P1-10 | `server/index.js:770` | XFF 可伪造 IP 绕过限流 |
| P1-11 | `server/lib/guard.js:104-113` | CORS 通配 + 演示 token 可从任意站点调用管理接口 |
| P1-12 | `server/index.js:517-521` | 已付款取消写入终态 cancelled + refunding 支付态，退款流程卡死 |
| P1-13 | `server/lib/store.js:43-65` | 主备数据都损坏时静默重建种子数据 |
| P1-14 | `miniprogram/utils/shop.js:728-739` | 到配送时段自动显示 delivering，用户可提前确认收货 |
| P1-15 | `miniprogram/pages/pay/pay.js:26-41` | 本地先改支付态，远端失败仍提示成功 |
| P1-16 | `miniprogram/pages/pay/pay.js:9-19` | 支付页不校验远端最新状态，已被运营取消仍可本地支付 |
| P1-17 | `utils/remote-sync.js:219-237` | pullOrders 只更新本地已有订单，换设备/清缓存拉不回订单 |
| P1-18 | `pages/checkout/checkout.js:71-85` | onShow 每次重置 slotIndex=0，选地址返回后时段丢失 |

## 3. 已确认 P2（节选 12 条）

| 编号 | 位置 | 问题 |
|---|---|---|
| P2-01 | `pages/product/product.js:14-28` | 配送时段只在 onLoad 计算，跨时段返回旧页面显示过期时段 |
| P2-02 | `pages/pay/pay.js:9-14`、`order-detail.js:43-57` | 无效 orderId 仅 toast，页面留白 |
| P2-03 | `utils/shop.js:494-533` | 删除唯一地址后仍从旧 `ADDRESS_KEY` 回退已删地址 |
| P2-04 | `utils/shop.js:116-137`、`remote-sync.js:237` | 存储失败后内存态与直接写 storage 的 pull 不一致 |
| P2-05 | `utils/shop.js:678-682` | 取消订单远端失败仍本地成功 |
| P2-06 | `pages/orders/orders.js:54`、`profile.js:37` | `wx.getStorageSync` 无 try/catch |
| P2-07 | `admin-web/js/app.js:96-103` | 页面切换异步返回可覆盖当前页 |
| P2-08 | `admin-web/js/orders.js:542-577` | 搜索/分页无请求序号，旧结果覆盖新结果 |
| P2-09 | `runner-preview/index.html:632-643` | 详情异步返回覆盖当前页 |
| P2-10 | `runner-preview/index.html:449-450` | 详情加载失败永久骨架屏 |
| P2-11 | `runner-miniprogram/pages/tasks/tasks.js:39-71` | 刷新无序号，旧列表覆盖新列表 |
| P2-12 | `runner-miniprogram/utils/format.js:43-84` | 今日统计口径与 preview 不一致，跨年 MM-DD 解析错误 |

候选风险另有 27 条，未纳入本报告计数，需按系统化排障流程逐条复现。

## 4. 优化后的提示词

```text
你是资深 QA + 全栈架构师。目标：在 60 分钟内找出 UU优选 三端可验证的高影响缺陷。

约束：
1. 只报告能在代码中定位到文件:行号，或能用命令/API复现的问题。
2. 不要把 UI placeholder、测试脚本 console、设计取舍、扫描器候选当 bug。
3. 按 P0/P1/P2 分级，每条给：位置、证据、触发步骤、预期、实际、修复建议、验证命令。
4. 先跑现有测试建立基线，再做审计；测试全绿不等于无 bug。
5. 每轮最多修一个 P0 或一个 P1；修前写反向断言，修后跑全量回归。
6. 无法在当轮确认的条目放入“候选风险”，不得写成已确认 bug。
7. 修复不得顺手重构无关代码；不得关闭鉴权/安全校验来换通过。

输出：
- 已确认 bug 表
- 候选风险表
- 本轮修复清单
- 回归命令与退出码
- 剩余最高优先级问题
```

## 5. HITL 循环

脚本：`tools/hitl-loop.js`

```bash
node tools/hitl-loop.js scan
node tools/hitl-loop.js apply
node tools/hitl-loop.js watch --max-rounds 20 --interval 30
```

机制：

1. `scan` 跑语法、数据层、后端、静态、主题、安全扫描、死字段扫描，写 `tools/qa-report.json`。
2. `apply` 只读取 `tools/qa-approvals.json` 中人工批准过的补丁；补丁文件必须给出唯一 `from` / `to`。
3. 每次应用补丁前写备份到 `tools/qa-backups/`；应用失败立即回滚。
4. `watch` 按轮次扫描；只有人工批准过的修复才会被应用，避免 AI 自动乱改。

批准文件格式：

```json
[
  {
    "id": "P0-01",
    "approvedBy": "yzs",
    "patch": "tools/patches/P0-01.fix.json"
  }
]
```

补丁格式：

```json
{
  "file": "server/index.js",
  "from": "唯一旧片段",
  "to": "新片段"
}
```

---

## 12. 外部模型审计交叉结论（2026-12-12）

另一模型对 `D:/Migrated/UserWorkBuddy/UU优选/miniprogram` 报出 108 条问题。经核实：

- **靶子不同**：该目录是云开发「预约到店」小程序（`pages/book`、`services/bookings` 表、`workbuddy-data-access.js`、RLS），本项目是「代购配送」系统（本地 storage + Node 后端 `server/`）。两者同名但代码与架构完全不同。
- **CRITICAL 4 条（无角色/无唯一约束/字段透传/客户端权威）在本项目不成立**：本项目有 `ROLES`+`requireRole`、服务端定价 `normalizeItems`、状态机 `domain.js`、幂等与签名鉴权。
- **命中的通用缺口已在本轮修复**：CORS 通配（P1-11）、body 校验（P1-03）、任务池 PII 泄露（P1-05）、客户端权威定价（P0-01）、时段服务端校验（P1-01）、状态机（P1-07/08）。
- **不适用**：RLS、publishableKey 解包、OAuth appid 绑定、图片上传 magic bytes、bookings 唯一约束、预约冲突检测——本项目无云开发/无图片上传/无预约表。

结论：交叉后没有发现本报告之外、且适用于本项目的新的资损或越权问题。
