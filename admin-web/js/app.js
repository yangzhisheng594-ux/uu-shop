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
    orders: '订单管理',
    products: '商品管理',
    staff: '人员管理',
    logs: '运营日志'
  };
  var currentPage = '';
  var renderSeq = 0;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }

  function showToast(message, isError) {
    var box = $('toast');
    box.textContent = message;
    box.className = isError ? 'toast error' : 'toast';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.classList.add('hidden'); }, 3200);
  }

  function showLogin(message) {
    $('app-view').classList.add('hidden');
    $('login-view').classList.remove('hidden');
    closeSidebar();
    var box = $('login-error');
    if (message) {
      box.textContent = message;
      box.classList.remove('hidden');
    } else {
      box.textContent = '';
      box.classList.add('hidden');
    }
  }

  function ensureRole(user) {
    if (!user || (user.role !== 'admin' && user.role !== 'operator')) {
      throw new Error('该账号无权访问运营后台');
    }
  }

  function enterApp(user) {
    $('login-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');
    $('login-error').classList.add('hidden');
    $('topbar-user').textContent = (user.name || '') + (user.phone ? ' · ' + user.phone : '');
    var hash = location.hash.replace(/^#\/?/, '');
    navigate(pages[hash] ? hash : 'overview');
  }

  function setActiveNav(page) {
    var items = document.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-page') === page) items[i].classList.add('active');
      else items[i].classList.remove('active');
    }
  }

  function navigate(page) {
    if (!pages[page]) page = 'overview';
    currentPage = page;
    $('page-title').textContent = TITLES[page] || '';
    setActiveNav(page);
    closeSidebar();

    var content = $('content');
    var seq = ++renderSeq;
    content.innerHTML = '<div class="state">加载中…</div>';
    Promise.resolve(pages[page].render(content)).catch(function (error) {
      if (seq !== renderSeq) return;
      content.innerHTML = '<div class="card"><div class="card-body">' +
        '<div class="state error">加载失败：' + Utils.escapeHtml(error.message) +
        '</div></div></div>';
    });
  }

  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.add('hidden');
  }

  function loginWithToken(token) {
    token = String(token || '').trim();
    if (!token) {
      $('login-error').textContent = '请输入 token';
      $('login-error').classList.remove('hidden');
      return;
    }
    API.setToken(token);
    API.me().then(function (data) {
      ensureRole(data.user);
      enterApp(data.user);
    }).catch(function (error) {
      API.setToken('');
      $('login-error').textContent = '登录失败：' + error.message;
      $('login-error').classList.remove('hidden');
    });
  }

  function loginByRole(role) {
    API.login(role).then(function (data) {
      API.setToken(data.token);
      ensureRole(data.user);
      enterApp(data.user);
    }).catch(function (error) {
      $('login-error').textContent = '登录失败：' + error.message;
      $('login-error').classList.remove('hidden');
    });
  }

  // 事件绑定
  $('login-btn').addEventListener('click', function () {
    loginWithToken($('token-input').value);
  });
  $('token-input').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') loginWithToken(this.value);
  });

  var quickButtons = document.querySelectorAll('.quick-login [data-role]');
  for (var i = 0; i < quickButtons.length; i++) {
    quickButtons[i].addEventListener('click', function () {
      loginByRole(this.getAttribute('data-role'));
    });
  }

  $('logout-btn').addEventListener('click', function () {
    API.setToken('');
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
    navigate(hash || 'overview');
  });

  API.onUnauthorized = function () {
    API.setToken('');
    showLogin('登录已失效，请重新登录');
  };

  global.AdminApp = {
    toast: showToast,
    navigate: navigate,
    refresh: function () { navigate(currentPage); },
    getCurrentPage: function () { return currentPage; }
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
