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
