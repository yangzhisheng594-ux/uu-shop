/**
 * 常见问题库：AI 店长优先命中启用中的预设问答（零延迟、不编造），后台可增删改。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;
  var state = {
    business: '',
    meta: null,
    allFaqs: [],
    faqs: [],
    editing: null,
  };

  function render(container) {
    return Promise.all([API.aiMeta(), API.aiFaqs('')]).then(function (res) {
      state.meta = res[0];
      state.allFaqs = (res[1] && res[1].faqs) || [];
      state.faqs = state.business ? state.allFaqs.filter(function (f) { return f.business === state.business; }) : state.allFaqs;
      var businesses = (state.meta && state.meta.businesses) || [];
      var bizOptions = businesses.map(function (b) {
        return '<option value="' + esc(b.id) + '"' + (b.id === state.business ? ' selected' : '') + '>' + esc(b.name) + '</option>';
      }).join('');
      var filterOptions = '<option value="">全部业务（' + esc(state.allFaqs.length) + '）</option>' + businesses.map(function (b) {
        var n = state.allFaqs.filter(function (f) { return f.business === b.id; }).length;
        return '<option value="' + esc(b.id) + '"' + (b.id === state.business ? ' selected' : '') + '>' + esc(b.name) + '（' + n + '）</option>';
      }).join('');

      var e = state.editing || {};
      var formBizOptions = businesses.map(function (b) {
        return '<option value="' + esc(b.id) + '"' + ((e.business || state.business || (businesses[0] || {}).id) === b.id ? ' selected' : '') + '>' + esc(b.name) + '</option>';
      }).join('');

      container.innerHTML =
        '<div class="page-head"><h2>常见问题</h2><span class="page-desc">用户问题与预设问题完全匹配时直接返回预设答案，不调用模型</span></div>' +
        '<div class="faq-layout">' +
          '<div class="card"><div class="card-head"><span class="card-title">' + (e.id ? '编辑问题' : '新增问题') + '</span></div>' +
            '<div class="card-body faq-form">' +
              '<input type="hidden" id="faq-id" value="' + esc(e.id || '') + '">' +
              '<div class="field"><label>所属业务</label><select id="faq-business"' + (e.id ? ' disabled title="编辑时不能修改所属业务"' : '') + '>' + formBizOptions + '</select></div>' +
              '<div class="field"><label>用户问法</label><input id="faq-question" type="text" maxlength="200" value="' + esc(e.question || '') + '" placeholder="例：宿舍保洁怎么预约？"></div>' +
              '<div class="field"><label>预设答案</label><textarea id="faq-answer" rows="6" maxlength="2000" placeholder="只写已确认的业务事实，不编价格和承诺">' + esc(e.answer || '') + '</textarea></div>' +
              '<div class="field"><label class="checkbox-label"><input id="faq-enabled" type="checkbox"' + (e.enabled === false ? '' : ' checked') + '> 启用（关闭后不参与自动匹配）</label></div>' +
              '<div class="faq-form-actions">' +
                '<button type="button" class="btn btn-primary" id="faq-save">' + (e.id ? '保存修改' : '新增问题') + '</button>' +
                '<button type="button" class="btn" id="faq-reset">' + (e.id ? '取消编辑' : '清空') + '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="card"><div class="card-head faq-list-head"><span class="card-title">问题列表</span>' +
            '<select id="faq-filter">' + filterOptions + '</select></div>' +
            '<div class="table-wrap"><table class="data-table"><thead><tr><th>业务</th><th>问题</th><th>答案</th><th>状态</th><th>操作</th></tr></thead>' +
            '<tbody id="faq-tbody"></tbody></table></div>' +
          '</div>' +
        '</div>';

      paintList(container);
      container.querySelector('#faq-filter').addEventListener('change', function () {
        state.business = this.value;
        state.editing = null;
        render(container);
      });
      container.querySelector('#faq-save').addEventListener('click', function () {
        var payload = {
          id: container.querySelector('#faq-id').value || undefined,
          business: container.querySelector('#faq-business').value,
          question: container.querySelector('#faq-question').value.trim(),
          answer: container.querySelector('#faq-answer').value.trim(),
          enabled: container.querySelector('#faq-enabled').checked,
        };
        if (!payload.question || !payload.answer) {
          global.AdminApp.toast('请填写问题和答案', true);
          return;
        }
        UtilsBusy(this, API.aiFaqSave(payload).then(function () {
          global.AdminApp.toast(payload.id ? '已保存修改' : '已新增常见问题');
          state.editing = null;
          render(container);
        }).catch(function (error) {
          global.AdminApp.toast(error.message || '保存失败', true);
        }));
      });
      container.querySelector('#faq-reset').addEventListener('click', function () {
        state.editing = null;
        render(container);
      });
    });
  }

  function UtilsBusy(button, promise) {
    button.disabled = true;
    promise.then(function () { button.disabled = false; }, function () { button.disabled = false; });
  }

  function bizName(id) {
    var list = (state.meta && state.meta.businesses) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i].name;
    return id;
  }

  function paintList(container) {
    var tbody = container.querySelector('#faq-tbody');
    if (!state.faqs.length) {
      tbody.innerHTML = '<tr><td colspan="5"><div class="empty-tip">暂无常见问题</div></td></tr>';
      return;
    }
    tbody.innerHTML = state.faqs.map(function (f) {
      return '<tr>' +
        '<td>' + esc(f.businessName || bizName(f.business)) + '</td>' +
        '<td class="faq-q">' + esc(f.question) + '</td>' +
        '<td class="faq-a">' + esc(f.answer) + '</td>' +
        '<td>' + (f.enabled ? '<span class="badge badge-ai-resolved">启用</span>' : '<span class="badge badge-ai-pending">停用</span>') + '</td>' +
        '<td class="faq-actions"><button type="button" class="btn btn-sm" data-edit="' + esc(f.id) + '">编辑</button>' +
          '<button type="button" class="btn btn-sm btn-danger" data-del="' + esc(f.id) + '">删除</button></td>' +
        '</tr>';
    }).join('');
    tbody.querySelectorAll('[data-edit]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-edit');
        state.editing = state.faqs.filter(function (f) { return f.id === id; })[0] || null;
        render(container);
      });
    });
    tbody.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-del');
        global.AdminApp.confirm('删除常见问题', '确认删除这条预设问答？删除后用户问相同问题将改走 AI 回答。', '删除', true).then(function (ok) {
          if (!ok) return;
          API.aiFaqDelete(id).then(function () {
            global.AdminApp.toast('已删除');
            if (state.editing && state.editing.id === id) state.editing = null;
            render(container);
          }).catch(function (error) { global.AdminApp.toast(error.message || '删除失败', true); });
        });
      });
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.faqs = { render: render };
})(window);