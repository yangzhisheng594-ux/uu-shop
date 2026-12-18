/**
 * UU优选运营后台 · 应用入口
 * 负责登录态、页面调度与导航。
 */
(function (global) {
  'use strict';

  var API = global.API;
  var Utils = global.Utils;
  var pages = global.Pages || {};
  var TITLES = {
    overview: '概览',
    ai: 'AI 店长',
    handoff: '人工工单',
    faqs: '常见问题',
    aistats: 'AI 看板',
    orders: '订单管理',
    statistics: '经营统计',
    products: '商品管理',
    staff: '人员管理',
    logs: '运营日志'
  };
  var DUTY_PAGES = ['ai', 'handoff', 'faqs', 'aistats'];
  var currentPage = '';
  var currentUser = null;
  var renderSeq = 0;
  var toastTimer = null;
  // 当前页面加载的前端资源版本；服务端 index.html 更新后自动刷新，避免长期停留在旧 JS
  var LOADED_UI_VERSION = (function () {
    var s = document.currentScript || document.querySelector('script[src*="app.js"]');
    var m = s && /\?v=([^&]+)/.exec(s.getAttribute('src') || '');
    return m ? m[1] : '';
  })();

  function $(id) { return document.getElementById(id); }

  // 页面级骨架：标题条 + 表格占位块
  function pageSkeleton() {
    return '<div class="skeleton-page" aria-hidden="true">' +
      '<div class="skeleton skeleton-title"></div>' +
      '<div class="skeleton skeleton-line" style="width:32%"></div>' +
      '<div class="card" style="margin-top:18px"><div class="table-wrap"><table><tbody>' +
      Utils.skeletonRows(5, 6) +
      '</tbody></table></div></div>' +
      '</div>';
  }

  function showToast(message, isError) {
    var box = $('toast');
    box.innerHTML = '<span class="toast-text">' + Utils.escapeHtml(message) + '</span>' +
      '<button type="button" class="toast-close" aria-label="关闭提示">&times;</button>';
    box.className = 'toast' + (isError ? ' error' : '');
    box.querySelector('.toast-close').addEventListener('click', function () {
      if (toastTimer) clearTimeout(toastTimer);
      box.classList.add('hidden');
    });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.add('hidden'); }, 3200);
  }

  function showLoginError(message) {
    $('login-error').textContent = message;
    $('login-error').classList.remove('hidden');
  }

  function showLogin(message) {
    $('app-view').classList.add('hidden');
    $('login-view').classList.remove('hidden');
    closeSidebar();
    if (message) showLoginError(message);
    else {
      $('login-error').textContent = '';
      $('login-error').classList.add('hidden');
    }
  }

  function ensureRole(user) {
    var role = user && user.role;
    if (role !== 'admin' && role !== 'operator' && role !== 'duty') {
      throw new Error('该账号无权访问运营后台');
    }
  }

  function applyNavRole(user) {
    var isDuty = user && user.role === 'duty';
    var items = document.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      var page = items[i].getAttribute('data-page');
      var show = !isDuty || DUTY_PAGES.indexOf(page) >= 0;
      items[i].style.display = show ? '' : 'none';
    }
  }

  function defaultPage(user) {
    return user && user.role === 'duty' ? 'handoff' : 'aistats';
  }

  var statusTimer = null;
  var badgeTimer = null;
  var statusRetryTimer = null;

  function paintSystemStatus(data) {
    var pill = $('topbar-status');
    var text = $('topbar-status-text');
    if (!pill || !text) return;
    pill.classList.remove('checking', 'online', 'warn', 'offline');
    if (!data || !data.ok) {
      pill.classList.add('offline');
      text.textContent = '服务状态检测失败';
      pill.title = '无法获取系统状态';
      return;
    }
    var gw = data.gateway || {};
    var mode = gw.route === 'local' ? '本地模型' : (gw.cloudConfigured ? '云端优先' : '本地模型');
    if (gw.ok) {
      pill.classList.add('online');
      text.textContent = 'AI 服务正常 · ' + mode;
      pill.title = '模型网关在线 · ' + (gw.localModel || '模型已配置') + ' · 数据库 ' + ((data.service && data.service.storeEngine) || 'sqlite');
    } else {
      pill.classList.add('warn');
      text.textContent = 'AI 网关离线，问答暂不可用';
      pill.title = '模型网关未响应：' + (gw.error || '连接失败');
    }
  }

  function refreshSystemStatus(attempt) {
    if (!currentUser || $('app-view').classList.contains('hidden')) return;
    API.aiSystem().then(paintSystemStatus).catch(function () {
      // 单次网络抖动不立刻报错，1.5 秒后自动重试一次
      if (!attempt) {
        if (statusRetryTimer) clearTimeout(statusRetryTimer);
        statusRetryTimer = setTimeout(function () { refreshSystemStatus(1); }, 1500);
        return;
      }
      paintSystemStatus(null);
    });
  }

  function refreshTicketBadge() {
    if (!currentUser || $('app-view').classList.contains('hidden')) return;
    API.aiTickets('open').then(function (res) {
      var badge = $('handoff-badge');
      if (!badge || !res) return;
      var n = typeof res.unreadCount === 'number' ? res.unreadCount : 0;
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.className = 'nav-badge' + (n > 0 ? '' : ' hidden');
    }).catch(function () { /* 静默失败，不打扰操作 */ });
  }

  function startPolling() {
    if (statusTimer) clearInterval(statusTimer);
    if (badgeTimer) clearInterval(badgeTimer);
    refreshSystemStatus();
    refreshTicketBadge();
    statusTimer = setInterval(refreshSystemStatus, 20000);
    badgeTimer = setInterval(refreshTicketBadge, 10000);
  }

  function stopPolling() {
    if (statusTimer) clearInterval(statusTimer);
    if (badgeTimer) clearInterval(badgeTimer);
    if (statusRetryTimer) clearTimeout(statusRetryTimer);
    statusTimer = null;
    badgeTimer = null;
    statusRetryTimer = null;
  }

  function enterApp(user) {
    currentUser = user;
    $('login-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    $('login-error').classList.add('hidden');
    var displayName = Utils.displayName(user.name || '');
    var phone = user.phone ? Utils.displayName(user.phone) : '';
    $('topbar-user').textContent = displayName + (phone && displayName.indexOf(phone) < 0 ? ' · ' + phone : '');
    applyNavRole(user);
    startPolling();
    var hash = location.hash.replace(/^#\/?/, '');
    var allowed = !!pages[hash] && (user.role !== 'duty' || DUTY_PAGES.indexOf(hash) >= 0);
    navigate(allowed ? hash : defaultPage(user));
  }

  function setActiveNav(page) {
    var items = document.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-page') === page) items[i].classList.add('active');
      else items[i].classList.remove('active');
    }
  }

  function navigate(page) {
    if (!pages[page]) page = defaultPage(currentUser);
    if (currentUser && currentUser.role === 'duty' && DUTY_PAGES.indexOf(page) < 0) page = 'handoff';
    currentPage = page;
    $('page-title').textContent = TITLES[page] || '';
    setActiveNav(page);
    closeSidebar();

    var content = $('content');
    var seq = ++renderSeq;
    content.innerHTML = pageSkeleton();
    Promise.resolve(pages[page].render(content)).catch(function (error) {
      if (seq !== renderSeq) return;
      content.innerHTML = '<div class="card"><div class="card-body">' +
        Utils.errorState('加载失败：' + error.message, 'page') +
        '</div></div>';
    });
  }

  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.add('hidden');
  }

  function loginWithPassword(account, password) {
    account = String(account || '').trim();
    password = String(password || '');
    if (!account || !password) {
      showLoginError('请输入账号和密码');
      return Promise.resolve(false);
    }
    return API.login(account, password).then(function (data) {
      API.setToken(data.token);
      ensureRole(data.user);
      enterApp(data.user);
    }).catch(function (error) {
      API.setToken('');
      showLoginError('登录失败：' + error.message);
    });
  }

  function submitLogin(button) {
    return Utils.busy(button, function () {
      return loginWithPassword($('account-input').value, $('password-input').value);
    });
  }

  // 事件绑定：按钮与回车共用同一 busy 锁，避免重复提交
  $('login-btn').addEventListener('click', function () {
    submitLogin(this);
  });
  ['account-input', 'password-input'].forEach(function (id) {
    $(id).addEventListener('keydown', function (event) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') submitLogin($('login-btn'));
    });
  });

  $('logout-btn').addEventListener('click', function () {
    API.setToken('');
    currentUser = null;
    stopPolling();
    location.hash = '';
    currentPage = '';
    showLogin();
  });

  $('nav-toggle').addEventListener('click', function () {
    $('sidebar').classList.toggle('open');
    $('sidebar-backdrop').classList.toggle('hidden');
  });
  $('sidebar-backdrop').addEventListener('click', closeSidebar);

  window.addEventListener('hashchange', function () {
    if ($('app-view').classList.contains('hidden')) return;
    var hash = location.hash.replace(/^#\/?/, '');
    navigate(hash || defaultPage(currentUser));
    reloadIfStale();
  });

  function reloadIfStale() {
    if (!LOADED_UI_VERSION || !API.clientVersion) return;
    API.clientVersion().then(function (data) {
      if (data && data.version && data.version !== LOADED_UI_VERSION && !document.hidden) location.reload();
    }).catch(function () { /* 版本检查失败不打扰正在使用的页面 */ });
  }

  setInterval(function () {
    if (document.hidden || !currentUser) return;
    var active = document.activeElement;
    var editing = active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable);
    if (editing) return;
    reloadIfStale();
  }, 15000);

  // 统一错误态重试：content 内任意 [data-retry] 均重新渲染当前页
  $('content').addEventListener('click', function (event) {
    var retry = event.target.closest ? event.target.closest('[data-retry]') : null;
    if (retry) navigate(currentPage || 'overview');
  });

  // ---------- 自定义确认弹层 ----------
  var confirmResolver = null;

  function ensureConfirm() {
    if ($('confirm-mask')) return;
    var mask = document.createElement('div');
    mask.id = 'confirm-mask';
    mask.className = 'modal-mask hidden';
    mask.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">' +
        '<div class="modal-head" id="confirm-title"></div>' +
        '<div class="modal-body" id="confirm-message"></div>' +
        '<div class="modal-foot">' +
          '<button type="button" class="btn" id="confirm-cancel">取消</button>' +
          '<button type="button" class="btn btn-primary" id="confirm-ok">确定</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(mask);

    mask.addEventListener('click', function (event) {
      if (event.target === mask) closeConfirm(false);
    });
    $('confirm-cancel').addEventListener('click', function () { closeConfirm(false); });
    $('confirm-ok').addEventListener('click', function () { closeConfirm(true); });
    document.addEventListener('keydown', function (event) {
      if (confirmResolver && event.key === 'Escape') {
        event.preventDefault();
        closeConfirm(false);
      }
    });
  }

  function closeConfirm(result) {
    if (!confirmResolver) return;
    var resolve = confirmResolver;
    confirmResolver = null;
    $('confirm-mask').classList.add('hidden');
    resolve(result);
  }

  function confirm(title, message, confirmText, danger) {
    if (confirmResolver) closeConfirm(false);
    ensureConfirm();
    $('confirm-title').textContent = title || '确认操作';
    $('confirm-message').textContent = message || '';
    var ok = $('confirm-ok');
    ok.textContent = confirmText || '确定';
    ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    $('confirm-mask').classList.remove('hidden');
    ok.focus();
    return new Promise(function (resolve) { confirmResolver = resolve; });
  }

  // ---------- 自定义输入弹层：拒单 / 取消订单等需要填写原因的场景 ----------
  var promptResolver = null;

  function showPromptError(message) {
    $('prompt-error').textContent = message;
    $('prompt-error').classList.remove('hidden');
  }

  function ensurePrompt() {
    if ($('prompt-mask')) return;
    var mask = document.createElement('div');
    mask.id = 'prompt-mask';
    mask.className = 'modal-mask hidden';
    mask.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="prompt-title">' +
        '<div class="modal-head" id="prompt-title"></div>' +
        '<div class="modal-body">' +
          '<div id="prompt-message"></div>' +
          '<div class="field" style="margin-top:12px">' +
            '<label for="prompt-input" id="prompt-label">原因</label>' +
            '<textarea id="prompt-input" rows="3"></textarea>' +
          '</div>' +
          '<div id="prompt-error" class="prompt-error hidden"></div>' +
        '</div>' +
        '<div class="modal-foot">' +
          '<button type="button" class="btn" id="prompt-cancel">取消</button>' +
          '<button type="button" class="btn btn-primary" id="prompt-ok">确定</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(mask);

    mask.addEventListener('click', function (event) {
      if (event.target === mask) closePrompt(null);
    });
    $('prompt-cancel').addEventListener('click', function () { closePrompt(null); });
    $('prompt-ok').addEventListener('click', function () {
      var input = $('prompt-input');
      var value = input.value.trim();
      var max = Number(input.getAttribute('maxlength')) || 0;
      if (!value && input.getAttribute('data-required') === '1') {
        showPromptError('请填写原因');
        input.focus();
        return;
      }
      if (max && value.length > max) {
        showPromptError('原因不能超过 ' + max + ' 个字');
        input.focus();
        return;
      }
      closePrompt(value);
    });
    document.addEventListener('keydown', function (event) {
      if (promptResolver && event.key === 'Escape') {
        event.preventDefault();
        closePrompt(null);
      }
    });
  }

  function closePrompt(value) {
    if (!promptResolver) return;
    var resolve = promptResolver;
    promptResolver = null;
    $('prompt-mask').classList.add('hidden');
    resolve(value);
  }

  function prompt(title, message, options) {
    options = options || {};
    if (confirmResolver) closeConfirm(false);
    if (promptResolver) closePrompt(null);
    ensurePrompt();
    $('prompt-title').textContent = title || '请输入';
    $('prompt-message').textContent = message || '';
    $('prompt-label').textContent = options.label || '原因';
    var input = $('prompt-input');
    input.value = '';
    input.placeholder = options.placeholder || '';
    input.setAttribute('data-required', options.required ? '1' : '0');
    if (options.maxLength) input.setAttribute('maxlength', String(options.maxLength));
    else input.removeAttribute('maxlength');
    $('prompt-error').textContent = '';
    $('prompt-error').classList.add('hidden');
    var ok = $('prompt-ok');
    ok.textContent = options.confirmText || '确定';
    ok.className = 'btn ' + (options.danger ? 'btn-danger' : 'btn-primary');
    $('prompt-mask').classList.remove('hidden');
    input.focus();
    return new Promise(function (resolve) { promptResolver = resolve; });
  }

  API.onUnauthorized = function () {
    API.setToken('');
    stopPolling();
    showLogin('登录已失效，请重新登录');
  };

  global.AdminApp = {
    toast: showToast,
    confirm: confirm,
    prompt: prompt,
    navigate: navigate,
    refresh: function () { navigate(currentPage); },
    refreshChrome: function () { refreshSystemStatus(); refreshTicketBadge(); },
    getCurrentPage: function () { return currentPage; },
    getUser: function () { return currentUser; }
  };

  // 启动：校验本地 token
  var savedToken = API.getToken();
  if (savedToken) {
    API.me().then(function (data) {
      ensureRole(data.user);
      enterApp(data.user);
    }).catch(function (error) {
      API.setToken('');
      showLogin('登录状态校验失败：' + error.message);
    });
  } else {
    showLogin();
  }
})(window);
