const api = require('../../utils/api.js');
const format = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    loadError: false,
    pickup: api.PICKUP_ADDRESS,
    available: [],
    mine: [],
    availableEmpty: true,
    mineEmpty: true,
    claimingId: ''
  },

  onLoad: function () {
    if (!api.isLogin()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this._loaded = false;
    this.loadAll(true);
  },

  onShow: function () {
    if (this._loaded) this.loadAll(false);
  },

  onPullDownRefresh: function () {
    this.loadAll(false).then(function () {
      wx.stopPullDownRefresh();
    });
  },

  onRetry: function () {
    this.loadAll(true);
  },

  loadAll: function (showLoading) {
    if (showLoading !== false) this.setData({ loading: true });

    const that = this;
    let failed = false;

    return Promise.all([
      api.meta(true).catch(function () { return null; }),
      api.availableTasks().catch(function () { failed = true; return []; }),
      api.myOrders().catch(function () { failed = true; return []; })
    ]).then(function (results) {
      const meta = results[0];
      const store = (meta && meta.store) || {};
      const pickup = store.address || that.data.pickup;
      const available = results[1].map(function (o) {
        return format.formatOrder(o, pickup);
      });
      const mine = results[2].map(function (o) {
        return format.formatOrder(o, pickup);
      });

      that.setData({
        pickup: pickup,
        available: available,
        mine: mine,
        availableEmpty: available.length === 0,
        mineEmpty: mine.length === 0,
        loading: false,
        loadError: failed
      });
      that._loaded = true;
    });
  },

  onClaim: function (e) {
    const id = e.currentTarget.dataset.id;
    if (!id || this.data.claimingId) return;

    const that = this;
    this.setData({ claimingId: id });

    api.claim(id).then(function () {
      wx.showToast({ title: '接单成功', icon: 'success', duration: 1200 });
      return that.loadAll(false);
    }).catch(function () {
      // 错误提示已由 api.js 统一处理，这里保留页面状态
    }).then(function () {
      that.setData({ claimingId: '' });
    });
  },

  goDetail: function (e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({
      url: '/pages/task-detail/task-detail?id=' + encodeURIComponent(id)
    });
  }
});
