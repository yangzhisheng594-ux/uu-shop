# UU优选 项目长期约定

## 业务定位（2026-11-30 用户明确纠正，最高优先级）
- **UU优选不是咖啡店，也不是只卖咖啡。** 是「超市代购 + 跑腿配送」的卖货项目，商品不限于咖啡，主要是日常小东西。
- 业务模式：用户从常用清单下单，或直接提交代购需求 → 我们到超市代购 → 交给跑腿送到用户指定地点。
- 任何文案、命名、图标语义都不得再出现咖啡店/只卖咖啡的表述。历史错误：曾按瑞幸咖啡店实现，已废弃。

## 视觉与素材
- 用户明确要求：**不要生成咖啡照片或任何真实图片素材**，图片由用户自行上传。页面用统一占位块（`.img-ph`）预留位置，`PRODUCTS[].image` 留空即显示占位，填入 URL 即显示真实图。
- 风格自然克制、真实产品感，避免 AI 模板味：不写空泛文案、不用过度渐变、不堆砌装饰、不写不合理的默认文案。
- 品牌深蓝 #003B9E，白底 + 大圆角 + 1rpx 细分隔线，无渐变无投影。

## 配送规则
- 每天固定三趟：11:00-12:00、18:00-19:00、22:00-22:30。下单时只给今天剩余趟次，全发出则给明天三趟。
- 订单状态：待付款 unpaid → 待代购 purchasing → 待取货 ready → 配送中 delivering（进入时段自动呈现）→ 已完成 done；另有 refunding、cancelled。
- 代购需求单支持预估金额，实际以小票结算，多退少补。

## 安全基线（2026-12-12 修复资损 P0 后固化，不可回退）
- 服务端定价：商品项金额一律按服务端商品表，忽略客户端 price/isRequest/name；需求单仅非商品表条目可自定义预估，单项 ≤5000 元。
- 配送时段：服务端白名单生成 date/dayLabel/dateText，客户端只传 id；过期 id 回退首个可下单时段。
- 支付必须走 `/api/pay/confirm`（顾客本人+本人单+unpaid）；通用状态接口严禁顾客 unpaid→purchasing。微信支付模式下 confirm 拒绝，必须走真实回调。
- 幂等 scope 必须带 user.id，杜绝跨用户串单。
- 生产环境 `NODE_ENV=production` 强制关闭 DEMO_AUTH 和固定 token；SESSION_SECRET 未配置时随机生成（重启即失效），不得用仓库默认串。
- 顾客可 delivering→done 确认收货，但必须真实进入配送时段（canConfirmReceipt），防止提前确认；pullOrders 按状态进度序只前进不回退，且远端有本地无的订单要补入。
- 任务池只返回配送最小字段（无姓名/手机号），接单后走详情接口取完整地址。派单 buyer 仅 purchasing、runner 仅 ready；拒单必须实际退回指派人。
- CORS 默认同源不放行任意 Origin，仅 `CORS_ORIGINS` 白名单放行；XFF 仅在 `TRUST_PROXY>0` 时采纳；body 必须是 JSON 对象（null/数组/标量拒绝 400）；主备数据都损坏时拒绝启动不重建。
- 任何新改动不得重新打开上述口子；改支付/定价/鉴权前先补反向断言。

## 技术形态
- 原生微信小程序，纯本地 `wx.storage` 数据层 `miniprogram/utils/shop.js`，无登录、无云依赖、无 npm 依赖。
- 9 个页面：首页 / 点单 / 商品详情 / 代购需求 / 确认订单 / 收银台 / 订单列表 / 订单详情 / 我的。
- 校验工具：`tools/validate.py`（页面四件套、JSON、资源、require、JS 语法）。

## GitHub 同步
- 仓库：`yangzhisheng594-ux/uu-shop`（公开），默认分支 `main`，本地分支 `workbuddy/main-272cc48e` 已设 upstream 到 `origin/main`。
- 用户明确要求：每次改完直接提交并推送，不要再问；有 remote 就直推，无 remote 时按项目名创建同名仓库后推。
- 推送前排除密钥/环境变量/构建产物；使用 Conventional Commits，正式版本打 annotated tag 并建 Release。
