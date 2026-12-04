const api = require('../../utils/api.js');

Page({
  data: {
    logged: false,
    name: '跑腿员',
    phone: '—',
    role: '跑腿员',
    baseUrl: api.BASE_URL || '',
    baseUrlText: api.BASE_URL || '同源部署',
    pickup: api.PICKUP_ADDRESS
  },

  onShow: function () {
    const user = api.getUser();
    this.setData({
      logged: api.isLogin(),
      name: (user && (user.displayName || user.name)) || '跑腿员',
      phone: (user && user.phone) || '—'
    });
  },

  goLogin: function () {
    wx.navigateTo({ url: '/pages/login/login' });
  },

  onLogout: function () {
    wx.showModal({
      title: '退出登录',
      content: '退出后需要重新进入工作台。',
      confirmText: '退出',
      cancelText: '取消',
      confirmColor: '#4054A8',
      success: function (res) {
        if (res.confirm) {
          api.clearSession();
          wx.reLaunch({ url: '/pages/login/login' });
        }
      }
    });
  }
});
