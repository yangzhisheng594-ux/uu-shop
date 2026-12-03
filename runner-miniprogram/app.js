/**
 * UU优选 · 跑腿端小程序
 * 独立工程，仅负责取货与送达；代购、订单创建由顾客端完成。
 */
App({
  globalData: {
    storeName: 'UU优选',
    service: '超市代购 · 跑腿送达'
  },

  onLaunch: function () {
    // 演示环境不做额外初始化；登录态由 utils/api.js 统一管理
  }
});
