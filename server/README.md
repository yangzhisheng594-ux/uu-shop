# UU优选 统一后端

三端共享的数据服务：C 端用户小程序、跑腿员小程序、平台运营网站。零第三方依赖，Node 原生 http + JSON 文件持久化。

## 启动

```bash
node server/index.js
```

默认端口 8787，可用 `PORT` 环境变量覆盖。数据落在 `server/data/db.json`，删除该文件可重置演示数据。

## 演示账号

| 角色 | token | 说明 |
|---|---|---|
| 顾客 | `token-customer` | 下单、支付、查看自己的订单 |
| 代购员 | `token-buyer` | 采购完成后标记待取货 |
| 跑腿员 | `token-runner` | 接单、取货、送达 |
| 运营 | `token-ops` | 派单、商品维护、看板 |
| 超管 | `token-admin` | 全部权限 |

请求头：`Authorization: Bearer <token>`

## 核心接口

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/meta` | 公开 | 商品、配送时段、状态枚举 |
| POST | `/api/auth/login` | 公开 | 登录，返回 token |
| GET | `/api/auth/me` | 登录 | 当前用户 |
| POST | `/api/orders` | 顾客/运营/超管 | 创建订单 |
| GET | `/api/orders` | 登录 | 按角色过滤的订单列表 |
| GET | `/api/orders/:id` | 登录 | 订单详情（顾客只能看自己的） |
| POST | `/api/orders/:id` | 角色校验 | 状态流转，服务端校验状态机 |
| POST | `/api/orders/assign` | 运营/超管 | 派单给代购员或跑腿员 |
| GET | `/api/tasks/available` | 跑腿员 | 可接任务池 |
| POST | `/api/tasks/claim` | 跑腿员 | 接单 |
| GET | `/api/admin/overview` | 运营/超管 | 看板数据 |
| GET | `/api/admin/users` | 运营/超管 | 人员列表 |
| POST | `/api/admin/products` | 运营/超管 | 新增/更新商品 |

## 状态机

`unpaid → purchasing → ready → delivering → done`，任意进行中状态可 `cancelled`。非法流转返回 409，角色无权返回 403。

每笔订单维护 `history` 数组记录状态变更时间、操作人和备注；运营日志保存在 `db.logs`，最多 200 条。

## 测试

```bash
node server/test.js
```

覆盖鉴权、角色边界、状态机、派单、接单、看板等断言。
