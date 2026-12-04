/**
 * UU优选 · 跑腿端请求封装
 *
 * 修改 BASE_URL 即可切换后端地址：
 * - 开发者工具模拟器：http://localhost:8787
 * - 手机真机调试：改成电脑的局域网 IP，例如 http://192.168.1.8:8787
 *   （手机与电脑需在同一 Wi-Fi，且后端已用 node server/index.js 启动）
 */

const BASE_URL = 'http://localhost:8787';

const TOKEN_KEY = 'uu_runner_token';
const USER_KEY = 'uu_runner_user';
const DEFAULT_TIMEOUT = 10000;

const STATUS_TEXT = {
  unpaid: '待付款',
  purchasing: '待代购',
  ready: '待取货',
  delivering: '配送中',
  done: '已完成',
  refunding: '退款中',
  cancelled: '已取消'
};

// 取货点兜底地址；后端 /api/meta 返回 store.address 时以后端为准
const PICKUP_ADDRESS = '华中农业大学校内 · 代购点';

function readStore(key) {
  try {
    return wx.getStorageSync(key);
  } catch (e) {
    return '';
  }
}

function writeStore(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (e) {
    // 存储不可用时静默降级，不影响本次会话
  }
}

function removeStore(key) {
  try {
    wx.removeStorageSync(key);
  } catch (e) {
    // 同上
  }
}

function getToken() {
  return readStore(TOKEN_KEY) || '';
}

function setToken(token) {
  writeStore(TOKEN_KEY, token || '');
}

function getUser() {
  return readStore(USER_KEY) || null;
}

function setUser(user) {
  writeStore(USER_KEY, user || null);
}

function clearSession() {
  removeStore(TOKEN_KEY);
  removeStore(USER_KEY);
}

function isLogin() {
  return !!getToken();
}

function makeError(message, statusCode, data) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.data = data;
  return err;
}

function showError(message, silent) {
  if (!silent && typeof wx.showToast === 'function') {
    wx.showToast({ title: message, icon: 'none', duration: 2200 });
  }
}

/**
 * 统一请求：BASE_URL 前缀、token 注入、错误提示、超时中断
 * @param {Object} options { url, method, data, auth=false 是否免 token, silent 是否静默, timeout }
 */
function request(options) {
  const opt = options || {};
  const method = opt.method || 'GET';
  const silent = !!opt.silent;
  const timeout = opt.timeout || DEFAULT_TIMEOUT;
  const header = { 'Content-Type': 'application/json' };

  if (opt.auth !== false) {
    const token = getToken();
    // 自定义头：避免与平台网关注入的 Authorization 冲突
    if (token) header['X-UU-Token'] = token;
  }

  return new Promise(function (resolve, reject) {
    let settled = false;
    let timer = null;

    function finish(ok, value) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (ok) resolve(value);
      else reject(value);
    }

    const task = wx.request({
      url: BASE_URL + (opt.url || ''),
      method: method,
      data: opt.data || {},
      header: header,
      timeout: timeout,
      success: function (res) {
        const status = res.statusCode;
        const body = res.data;

        if (status >= 200 && status < 300) {
          finish(true, body);
          return;
        }

        let message = '服务暂时不可用，请稍后重试';
        if (body && typeof body.error === 'string' && body.error) {
          message = body.error;
        } else if (status === 401) {
          message = '登录状态已失效，请重新进入';
        } else if (status === 403) {
          message = '当前账号没有操作权限';
        } else if (status === 404) {
          message = '请求的内容不存在';
        }

        showError(message, silent);
        finish(false, makeError(message, status, body));
      },
      fail: function (err) {
        const text = (err && err.errMsg) || '';
        const message = text.indexOf('timeout') >= 0
          ? '请求超时，请稍后重试'
          : '网络连接失败，请确认后端已启动';
        showError(message, silent);
        finish(false, makeError(message, 0, err));
      }
    });

    timer = setTimeout(function () {
      if (settled) return;
      if (task && typeof task.abort === 'function') {
        try {
          task.abort();
        } catch (e) {
          // 忽略中断异常
        }
      }
      const message = '请求超时，请稍后重试';
      showError(message, silent);
      finish(false, makeError(message, 0, null));
    }, timeout + 500);
  });
}

/** 演示登录：固定 runner 角色；姓名可选，仅用于本地展示 */
function login(name) {
  return request({
    url: '/api/auth/login',
    method: 'POST',
    data: { role: 'runner' },
    auth: false
  }).then(function (res) {
    setToken(res.token);
    const user = Object.assign({}, res.user || {});
    if (name) user.displayName = name;
    setUser(user);
    return res;
  });
}

function meta(silent) {
  return request({ url: '/api/meta', auth: false, silent: !!silent });
}

function availableTasks() {
  return request({ url: '/api/tasks/available' }).then(function (res) {
    return res && Array.isArray(res.orders) ? res.orders : [];
  });
}

function claim(orderId) {
  return request({
    url: '/api/tasks/claim',
    method: 'POST',
    data: { orderId: orderId }
  });
}

function myOrders() {
  return request({ url: '/api/orders?limit=50' }).then(function (res) {
    return res && Array.isArray(res.orders) ? res.orders : [];
  });
}

function orderDetail(id) {
  return request({ url: '/api/orders/' + encodeURIComponent(id) }).then(function (res) {
    return res && res.order ? res.order : null;
  });
}

function updateStatus(id, status) {
  return request({
    url: '/api/orders/' + encodeURIComponent(id),
    method: 'POST',
    data: { status: status }
  });
}

/** 拒单：退回任务池，必须填写原因（后端缺 reason 返回 400） */
function rejectTask(orderId, reason) {
  return request({
    url: '/api/tasks/reject',
    method: 'POST',
    data: { orderId: orderId, reason: reason }
  });
}

module.exports = {
  BASE_URL: BASE_URL,
  STATUS_TEXT: STATUS_TEXT,
  PICKUP_ADDRESS: PICKUP_ADDRESS,
  TOKEN_KEY: TOKEN_KEY,
  USER_KEY: USER_KEY,
  getToken: getToken,
  setToken: setToken,
  getUser: getUser,
  setUser: setUser,
  clearSession: clearSession,
  isLogin: isLogin,
  request: request,
  login: login,
  meta: meta,
  availableTasks: availableTasks,
  claim: claim,
  myOrders: myOrders,
  orderDetail: orderDetail,
  updateStatus: updateStatus,
  rejectTask: rejectTask
};
