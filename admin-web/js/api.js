/**
 * UU优选运营后台 · API 封装与公共工具
 * 所有数据请求均经由此处，统一携带 token 与错误提示。
 */
(function (global) {
  'use strict';

  var TOKEN_KEY = 'uu-admin-token';
  // 与后端同源部署时留空；本地静态服务（8890 等）自动指向本机 8787
  var BASE = (location.protocol === 'file:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ? (location.port === '8787' ? '' : 'http://localhost:8787')
    : '';

  var STATUS_TEXT = {
    unpaid: '待付款',
    purchasing: '待代购',
    ready: '待取货',
    delivering: '配送中',
    done: '已完成',
    cancelled: '已取消'
  };

  var FLOW = {
    unpaid: ['purchasing', 'cancelled'],
    purchasing: ['ready', 'cancelled'],
    ready: ['delivering', 'cancelled'],
    delivering: ['done'],
    done: [],
    cancelled: []
  };

  var CATEGORY_TEXT = {
    drinks: '饮料',
    snacks: '零食',
    fresh: '生鲜',
    daily: '日用品'
  };

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function money(value) {
    var n = Number(value);
    if (!isFinite(n)) n = 0;
    return '¥' + n.toFixed(2);
  }

  function statusBadge(status) {
    var key = Object.prototype.hasOwnProperty.call(STATUS_TEXT, status) ? status : 'cancelled';
    return '<span class="badge badge-' + key + '">' + escapeHtml(STATUS_TEXT[key]) + '</span>';
  }

  function shortTime(text) {
    return escapeHtml(text || '—');
  }

  // 分享链接部署时，接口请求需携带同一个 sharecode
  function shareSuffix(path) {
    var m = /[?&]sharecode=([^&]+)/.exec(location.search);
    if (!m) return '';
    return (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + m[1];
  }

  function request(path, options) {
    options = options || {};
    var method = options.method || 'GET';
    var headers = { 'Accept': 'application/json' };
    var token = getToken();
    // 自定义头：避免与平台网关注入的 Authorization 冲突
    if (token) headers['X-UU-Token'] = token;
    var body;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    return fetch(BASE + path + shareSuffix(path), { method: method, headers: headers, body: body })
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
          if (!res.ok) {
            if (res.status === 401 && typeof global.API.onUnauthorized === 'function') {
              global.API.onUnauthorized();
            }
            var message = (data && data.error) || ('请求失败（HTTP ' + res.status + '）');
            var error = new Error(message);
            error.status = res.status;
            throw error;
          }
          return data;
        });
      })
      .catch(function (error) {
        if (error instanceof TypeError) {
          throw new Error('无法连接后端服务，请先运行 node server/index.js（http://localhost:8787）');
        }
        throw error;
      });
  }

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* 浏览器禁用存储时忽略 */ }
  }

  global.Utils = {
    escapeHtml: escapeHtml,
    money: money,
    statusBadge: statusBadge,
    shortTime: shortTime,
    STATUS_TEXT: STATUS_TEXT,
    FLOW: FLOW,
    CATEGORY_TEXT: CATEGORY_TEXT
  };

  global.API = {
    BASE: BASE,
    getToken: getToken,
    setToken: setToken,
    onUnauthorized: null,
    request: request,
    login: function (role) {
      return request('/api/auth/login', { method: 'POST', body: { role: role } });
    },
    me: function () {
      return request('/api/auth/me');
    },
    meta: function () {
      return request('/api/meta');
    },
    overview: function () {
      return request('/api/admin/overview');
    },
    users: function () {
      return request('/api/admin/users');
    },
    orders: function (status) {
      return request('/api/orders?limit=100' + (status ? '&status=' + encodeURIComponent(status) : ''));
    },
    order: function (id) {
      return request('/api/orders/' + encodeURIComponent(id));
    },
    assign: function (orderId, userId, type) {
      return request('/api/orders/assign', { method: 'POST', body: { orderId: orderId, userId: userId, type: type } });
    },
    transition: function (orderId, status, note) {
      return request('/api/orders/' + encodeURIComponent(orderId), {
        method: 'POST',
        body: { status: status, note: note || '' }
      });
    },
    saveProduct: function (product) {
      return request('/api/admin/products', { method: 'POST', body: product });
    }
  };
})(window);
