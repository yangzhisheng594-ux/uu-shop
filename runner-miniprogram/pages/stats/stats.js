const api = require('../../utils/api.js');
const format = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    loadError: false,
    todayCount: 0,
    doneCount: 0,
    activeCount: 0,
    todayOrders: [],
    todayEmpty: true
  },

  onLoad: function () {
    if (!api.isLogin()) {
      wx.reLaunch({ url: '/pages/login/login' });
      return;
    }
    this.loadStats(true);
  },

  onShow: function () {
    if (this._loaded) this.loadStats(false);
  },

  onPullDownRefresh: function () {
    const that = this;
    this.loadStats(false).then(function () {
      wx.stopPullDownRefresh();
    });
  },

  onRetry: function () {
    this.loadStats(true);
  },

  loadStats: function (showLoading) {
    if (showLoading !== false) this.setData({ loading: true });

    const that = this;
    return api.myOrders().then(function (orders) {
      const list = orders || [];
      const todayOrders = list.filter(function (o) {
        return format.isToday(o.createdAt);
      }).map(function (o) {
        return format.formatOrder(o, api.PICKUP_ADDRESS);
      });

      const doneCount = list.filter(function (o) {
        return o.status === 'done';
      }).length;

      const activeCount = list.filter(function (o) {
        return ['purchasing', 'ready', 'delivering'].indexOf(o.status) >= 0;
      }).length;

      that.setData({
        todayCount: todayOrders.length,
        doneCount: doneCount,
        activeCount: activeCount,
        todayOrders: todayOrders,
        todayEmpty: todayOrders.length === 0,
        loading: false,
        loadError: false
      });
      that._loaded = true;
    }).catch(function () {
      that.setData({ loading: false, loadError: true });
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
