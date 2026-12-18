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
    refunding: '退款中',
    done: '已完成',
    cancelled: '已取消'
  };

  var FLOW = {
    unpaid: ['purchasing', 'cancelled'],
    purchasing: ['ready', 'cancelled'],
    ready: ['delivering', 'cancelled'],
    delivering: ['done'],
    refunding: ['cancelled'],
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

  function maskPhoneText(value) {
    return String(value === null || value === undefined ? '' : value).replace(/(1[3-9]\d)\d{4}(\d{4})/g, '$1****$2');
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

  // 表格骨架：按指定行列生成占位块，宽度错落避免机械感
  function skeletonRows(rows, cols) {
    var html = '';
    for (var r = 0; r < rows; r++) {
      html += '<tr class="skeleton-row">';
      for (var c = 0; c < cols; c++) {
        var width = 55 + ((r * 3 + c * 7) % 4) * 10;
        html += '<td><span class="skeleton skeleton-line" style="width:' + width + '%" aria-hidden="true"></span></td>';
      }
      html += '</tr>';
    }
    return html;
  }

  // 错误态：message 为展示文案，retryAction 作为 data-retry 的值供外层委托处理
  function errorState(message, retryAction) {
    return '<div class="error-state">' +
      '<div class="error-state-msg">' + escapeHtml(message || '加载失败') + '</div>' +
      '<button type="button" class="btn btn-sm" data-retry="' + escapeHtml(retryAction || 'retry') + '">重试</button>' +
      '</div>';
  }

  // Promise 包装：执行期间禁用按钮并显示「处理中…」，结束恢复；重复调用直接返回 false
  function busy(button, task) {
    if (!button || button.getAttribute('data-busy') === '1') return Promise.resolve(false);
    button.setAttribute('data-busy', '1');
    var previousDisabled = button.disabled;
    var previousHTML = button.innerHTML;
    button.disabled = true;
    button.classList.add('btn-loading');
    button.innerHTML = '处理中…';

    function restore() {
      button.removeAttribute('data-busy');
      button.classList.remove('btn-loading');
      button.innerHTML = previousHTML;
      button.disabled = previousDisabled;
    }
    return Promise.resolve().then(task).then(function (result) {
      restore();
      return result;
    }, function (error) {
      restore();
      throw error;
    });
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

    var attempt = function () {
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
        });
    };

    return attempt().catch(function (error) {
      // 网络层失败（旧长连接被回收、服务瞬时重启）自动重试一次；HTTP 业务错误不重试
      if (error instanceof TypeError && !options._netRetry) {
        return new Promise(function (resolve) { setTimeout(resolve, 300); }).then(function () {
          return request(path, Object.assign({}, options, { _netRetry: true }));
        });
      }
      if (error instanceof TypeError) {
        throw new Error('服务暂时连接不上，请稍后重试');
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
    displayName: maskPhoneText,
    money: money,
    statusBadge: statusBadge,
    shortTime: shortTime,
    skeletonRows: skeletonRows,
    errorState: errorState,
    busy: busy,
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
    login: function (account, password) {
      return request('/api/auth/login', { method: 'POST', body: { account: account, password: password } });
    },
    me: function () {
      return request('/api/auth/me');
    },
    meta: function () {
      return request('/api/meta');
    },
    clientVersion: function () {
      return request('/api/client-version');
    },
    aiMeta: function () {
      return request('/api/ai/meta');
    },
    aiChat: function (payload) {
      return request('/api/ai/chat', { method: 'POST', body: payload });
    },
    aiReplies: function (business, sessionId) {
      return request('/api/ai/replies?business=' + encodeURIComponent(business) +
        '&sessionId=' + encodeURIComponent(sessionId));
    },
    aiStats: function () {
      return request('/api/ai/admin/stats');
    },
    aiSystem: function () {
      return request('/api/ai/admin/system');
    },
    aiTickets: function (status, business) {
      var query = [];
      if (status) query.push('status=' + encodeURIComponent(status));
      if (business) query.push('business=' + encodeURIComponent(business));
      return request('/api/ai/admin/tickets' + (query.length ? '?' + query.join('&') : ''));
    },
    aiTicket: function (id) {
      return request('/api/ai/admin/tickets/' + encodeURIComponent(id));
    },
    aiTicketAction: function (id, action, payload) {
      return request('/api/ai/admin/tickets/' + encodeURIComponent(id), {
        method: 'POST',
        body: Object.assign({ action: action }, payload || {})
      });
    },
    aiFaqs: function (business) {
      return request('/api/ai/admin/faqs' + (business ? '?business=' + encodeURIComponent(business) : ''));
    },
    aiFaqSave: function (faq) {
      return request('/api/ai/admin/faqs', { method: 'POST', body: faq });
    },
    aiFaqDelete: function (id) {
      return request('/api/ai/admin/faqs/delete', { method: 'POST', body: { id: id } });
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
    // 运营搜索：后端按关键词 / 状态 / 日期过滤并分页，不在前端内存过滤
    searchOrders: function (params) {
      params = params || {};
      var query = [];
      ['keyword', 'status', 'date', 'limit', 'offset'].forEach(function (key) {
        var value = params[key];
        if (value !== undefined && value !== null && value !== '') {
          query.push(key + '=' + encodeURIComponent(value));
        }
      });
      return request('/api/admin/search' + (query.length ? '?' + query.join('&') : ''));
    },
    // 经营统计：近 N 天按日聚合，N 由后端限制在 1~30
    statistics: function (days) {
      return request('/api/admin/statistics?days=' + encodeURIComponent(days || 7));
    },
    // 拒单：订单退回任务池，reason 为必填原因
    reject: function (orderId, reason) {
      return request('/api/tasks/reject', {
        method: 'POST',
        body: { orderId: orderId, reason: reason || '' }
      });
    },
    order: function (id) {
      return request('/api/orders/' + encodeURIComponent(id));
    },
    assign: function (orderId, userId, type) {
      return request('/api/orders/assign', { method: 'POST', body: { orderId: orderId, userId: userId, type: type } });
    },
    transition: function (orderId, status, note, reason) {
      return request('/api/orders/' + encodeURIComponent(orderId), {
        method: 'POST',
        body: { status: status, note: note || '', reason: reason || '' }
      });
    },
    saveProduct: function (product) {
      return request('/api/admin/products', { method: 'POST', body: product });
    }
  };
})(window);
