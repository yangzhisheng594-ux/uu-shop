const api = require('../../utils/api.js');
const format = require('../../utils/format.js');

Page({
  data: {
    loading: true,
    loadError: false,
    id: '',
    order: null,
    timeline: [],
    actionLabel: '',
    actionStatus: '',
    hint: '',
    submitting: false
  },

  onLoad: function (options) {
    const id = options && options.id ? decodeURIComponent(options.id) : '';
    if (!id) {
      this.setData({ loading: false, loadError: true });
      return;
    }
    this.setData({ id: id });
    this.loadDetail(true);
  },

  onPullDownRefresh: function () {
    const that = this;
    this.loadDetail(false).then(function () {
      wx.stopPullDownRefresh();
    });
  },

  onRetry: function () {
    this.loadDetail(true);
  },

  loadDetail: function (showLoading) {
    if (showLoading !== false) this.setData({ loading: true });

    const that = this;
    return Promise.all([
      api.meta(true).catch(function () { return null; }),
      api.orderDetail(this.data.id)
    ]).then(function (results) {
      const meta = results[0];
      const store = (meta && meta.store) || {};
      const pickup = store.address || api.PICKUP_ADDRESS;
      const order = results[1];
      if (!order) {
        that.setData({ loading: false, loadError: true });
        return;
      }

      const view = format.formatOrder(order, pickup);
      const user = api.getUser() || {};
      const notMine = !!(order.runnerId && user.id && order.runnerId !== user.id);

      let actionLabel = '';
      let actionStatus = '';
      let hint = '';

      if (notMine) {
        hint = '该任务由其他跑腿员负责，无法在此操作。';
      } else if (view.status === 'ready') {
        actionLabel = '确认取货';
        actionStatus = 'delivering';
        hint = '请到取货点核对货物，再确认取货。';
      } else if (view.status === 'delivering') {
        actionLabel = '确认送达';
        actionStatus = 'done';
        hint = '送达并交给收货人后，再确认送达。';
      } else if (view.status === 'purchasing') {
        hint = '代购员正在采购。订单转为「待取货」后，才可以确认取货。';
      } else if (view.status === 'done') {
        hint = '此单已完成，感谢你的配送。';
      } else if (view.status === 'cancelled') {
        hint = '此单已取消，无需继续配送。';
      } else {
        hint = '当前状态暂不支持跑腿操作。';
      }

      that.setData({
        order: view,
        timeline: format.timeline(order.history),
        actionLabel: actionLabel,
        actionStatus: actionStatus,
        hint: hint,
        loading: false,
        loadError: false
      });
    }).catch(function () {
      that.setData({ loading: false, loadError: true });
    });
  },

  onAction: function () {
    if (!this.data.actionStatus || this.data.submitting) return;

    const that = this;
    const isPickup = this.data.actionStatus === 'delivering';

    wx.showModal({
      title: this.data.actionLabel,
      content: isPickup
        ? '请确认已在取货点拿到货物，并核对订单信息。'
        : '请确认已送达并交给收货人。',
      confirmText: '确认',
      cancelText: '再想想',
      confirmColor: '#003B9E',
      success: function (res) {
        if (res.confirm) that.doUpdate();
      }
    });
  },

  doUpdate: function () {
    const that = this;
    const target = this.data.actionStatus;
    this.setData({ submitting: true });

    api.updateStatus(this.data.id, target).then(function () {
      wx.showToast({
        title: target === 'delivering' ? '已确认取货' : '已确认送达',
        icon: 'success',
        duration: 1000
      });
      setTimeout(function () {
        wx.navigateBack({ delta: 1 });
      }, 800);
    }).catch(function () {
      that.setData({ submitting: false });
      // 状态可能已被他人更新，重新拉取以避免停留在旧状态
      return that.loadDetail(false);
    });
  }
});
