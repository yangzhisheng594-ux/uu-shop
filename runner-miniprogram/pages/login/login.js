const api = require('../../utils/api.js');

Page({
  data: {
    name: '',
    loading: false,
    hasSession: false,
    greeting: ''
  },

  onLoad: function () {
    const user = api.getUser();
    if (user && (user.displayName || user.name)) {
      this.setData({
        hasSession: true,
        greeting: '上次以「' + (user.displayName || user.name) + '」进入，可直接继续',
        name: user.displayName || ''
      });
    }
  },

  onNameInput: function (e) {
    this.setData({ name: e.detail.value });
  },

  onEnter: function () {
    if (this.data.loading) return;

    const name = (this.data.name || '').trim();
    this.setData({ loading: true });

    const that = this;
    api.login(name).then(function () {
      wx.showToast({ title: '已进入工作台', icon: 'success', duration: 1200 });
      setTimeout(function () {
        wx.switchTab({ url: '/pages/tasks/tasks' });
      }, 600);
    }).catch(function () {
      that.setData({ loading: false });
    });
  }
});
