/**
 * 商品管理页：商品列表 + 新增/编辑（图片字段留空）
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;
  var containerRef = null;

  function categoryOptions(selected) {
    return Object.keys(Utils.CATEGORY_TEXT).map(function (key) {
      return '<option value="' + esc(key) + '"' + (key === selected ? ' selected' : '') + '>' +
        esc(Utils.CATEGORY_TEXT[key]) + '</option>';
    }).join('');
  }

  function formHtml() {
    return '<div class="card mb-16">' +
      '<div class="card-head"><span class="card-title" id="form-title">新增商品</span></div>' +
      '<div class="card-body">' +
      '<form id="product-form">' +
      '<input type="hidden" id="p-id">' +
      '<div class="form-grid">' +
      '<div class="field"><label for="p-name">商品名称</label>' +
      '<input id="p-name" type="text" maxlength="30" required></div>' +
      '<div class="field"><label for="p-spec">规格</label>' +
      '<input id="p-spec" type="text" maxlength="40"></div>' +
      '<div class="field"><label for="p-price">价格（元）</label>' +
      '<input id="p-price" type="number" step="0.01" min="0" required></div>' +
      '<div class="field"><label for="p-category">分类</label>' +
      '<select id="p-category">' + categoryOptions('drinks') + '</select></div>' +
      '<div class="field"><label for="p-image">图片</label>' +
      '<input id="p-image" type="text" value="" disabled placeholder="暂不设置"></div>' +
      '</div>' +
      '<div class="form-actions">' +
      '<button type="submit" class="btn btn-primary">保存商品</button>' +
      '<button type="button" class="btn" id="p-reset">重置表单</button>' +
      '</div>' +
      '</form></div></div>';
  }

  function tableHtml(products) {
    var rows = products.map(function (p) {
      return '<tr>' +
        '<td>' + esc(Utils.CATEGORY_TEXT[p.categoryId] || p.categoryId) + '</td>' +
        '<td>' + esc(p.name) + '</td>' +
        '<td>' + esc(p.spec || '—') + '</td>' +
        '<td>' + esc(Utils.money(p.price)) + '</td>' +
        '<td class="muted">未设置</td>' +
        '<td class="nowrap"><button type="button" class="btn-link" data-edit="' + esc(p.id) + '">编辑</button></td>' +
        '</tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="6"><div class="empty-state">暂无商品</div></td></tr>';
    return '<div class="card"><div class="card-head"><span class="card-title">商品列表</span>' +
      '<span class="muted">共 ' + products.length + ' 件</span></div>' +
      '<div class="table-wrap"><table><thead><tr>' +
      '<th>分类</th><th>名称</th><th>规格</th><th>价格</th><th>图片</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function resetForm() {
    document.getElementById('p-id').value = '';
    document.getElementById('p-name').value = '';
    document.getElementById('p-spec').value = '';
    document.getElementById('p-price').value = '';
    document.getElementById('p-category').value = 'drinks';
    document.getElementById('form-title').textContent = '新增商品';
  }

  function bindEvents(container, products) {
    var form = document.getElementById('product-form');

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var name = document.getElementById('p-name').value.trim();
      var price = Number(document.getElementById('p-price').value);
      if (!name) {
        global.AdminApp.toast('请填写商品名称', true);
        return;
      }
      if (!isFinite(price) || price < 0) {
        global.AdminApp.toast('请填写有效价格', true);
        return;
      }
      var product = {
        categoryId: document.getElementById('p-category').value,
        name: name,
        spec: document.getElementById('p-spec').value.trim(),
        price: price,
        image: ''
      };
      var id = document.getElementById('p-id').value;
      if (id) product.id = id;

      var submit = form.querySelector('[type="submit"]');
      var save = function () {
        return Utils.busy(submit, function () { return API.saveProduct(product); })
          .then(function () {
            global.AdminApp.toast('商品已保存');
            return render(containerRef);
          }).catch(function (error) {
            global.AdminApp.toast('保存失败：' + error.message, true);
          });
      };
      // 修改已有商品属于敏感操作，需二次确认；新增商品直接提交
      if (id) {
        global.AdminApp.confirm('修改商品', '确认保存对商品「' + name + '」的修改？', '确认保存')
          .then(function (ok) { if (ok) return save(); });
      } else {
        save();
      }
    });

    document.getElementById('p-reset').addEventListener('click', resetForm);

    var editButtons = container.querySelectorAll('[data-edit]');
    for (var i = 0; i < editButtons.length; i++) {
      editButtons[i].addEventListener('click', function () {
        var id = this.getAttribute('data-edit');
        var product = null;
        for (var j = 0; j < products.length; j++) {
          if (products[j].id === id) { product = products[j]; break; }
        }
        if (!product) return;
        document.getElementById('p-id').value = product.id;
        document.getElementById('p-name').value = product.name || '';
        document.getElementById('p-spec').value = product.spec || '';
        document.getElementById('p-price').value = product.price;
        document.getElementById('p-category').value = product.categoryId || 'daily';
        document.getElementById('form-title').textContent = '编辑商品';
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }

  function render(container) {
    containerRef = container;
    return API.meta().then(function (data) {
      var products = data.products || [];
      container.innerHTML = '<div class="page-head"><h2>商品管理</h2>' +
        '<span class="page-desc">维护代购商品与规格价格</span></div>' +
        formHtml() + tableHtml(products);
      bindEvents(container, products);
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.products = { render: render };
})(window);
