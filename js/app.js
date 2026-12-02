/* 热厨 PMC 前端应用 */
(function (global) {
  'use strict';
  const store = global.PMC.store;
  const S = global.PMC.scheduler;
  const R = global.PMC.reports;
  let DB = null;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const weekStart = iso => { const d = new Date(iso + 'T12:00:00'); const dow = d.getDay() || 7; d.setDate(d.getDate() - dow + 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const weekday = iso => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(iso + 'T12:00:00').getDay()];
  const fmtDateCN = iso => { if (!iso) return '—'; const d = new Date(iso + 'T12:00:00'); return d.getMonth() + 1 + '月' + d.getDate() + '日 ' + weekday(iso); };
  const fmtDT = iso => iso ? iso.replace('T', ' ').slice(0, 16) : '—';
  const num = v => Number(v || 0);
  const round = (v, n) => Number(Number(v || 0).toFixed(n == null ? 1 : n));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const cls = (cond, c) => cond ? c : '';
  const uid = p => p + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();

  const forms = {};
  const state = {
    route: 'home', date: today(), planTab: 'day', week: weekStart(today()),
    dishId: null, bomTab: 'detail', processDishId: null,
    peopleTab: 'employees', equipmentTab: 'list',
    schedTab: 'overview', schedResult: null,
    woTab: 'employee', woEmployeeId: null, woGroup: '', woShift: '',
    dataTab: 'backup', semesterStart: '', semesterEnd: '',
    semesterSchool: '', semesterMeal: '', semesterLine: '',
    pendingImport: null, pendingJson: null,
    planFilter: { meal: '', school: '', line: '', q: '' },
    insertPreview: null,
    toastTimer: null
  };

  const titles = {
    home: '首页总览', plans: '生产计划', bom: '菜品 BOM 管理', process: '工艺路线管理',
    people: '人员管理', equipment: '设备管理', schedule: '自动排程', workorders: '每日员工工单',
    inserts: '插单管理', exceptions: '异常管理', semester: '学期汇总', data: '数据管理'
  };

  /* ---------- UI helpers ---------- */
  function toast(msg, type, ms) {
    const root = $('#toast-root');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, ms || 2800);
  }
  function err(e) { console.error(e); toast(e && e.message ? e.message : '操作失败，请查看控制台', 'err', 5000); }

  function saveDB(msg) {
    store.save();
    const ev = new CustomEvent('pmc:saved', { detail: { ok: true } });
    document.dispatchEvent(ev);
    if (msg) toast(msg, 'ok');
  }

  function badge(text, kind) { return '<span class="badge badge-' + (kind || 'gray') + '">' + esc(text) + '</span>'; }
  function statusBadge(status) {
    const map = { '草稿': 'gray', '待排程': 'amber', '已排程': 'green', '已完成': 'blue', '已归档': 'gray', '待调整': 'red', '部分排程': 'amber', '待完善': 'red', '可用': 'green', '不纳入排程': 'gray' };
    return badge(status || '—', map[status] || 'gray');
  }
  function taskStatusBadge(status) {
    const map = { '未开始': 'gray', '进行中': 'amber', '已完成': 'green', '异常': 'red', '待排程': 'red', '已取消': 'gray', '已交接': 'blue' };
    return badge(status || '未开始', map[status] || 'gray');
  }
  function emptyState(title, text, actions) {
    return '<div class="card"><div class="empty"><div class="eicon">◌</div><h3>' + esc(title) + '</h3><p>' + (text || '') + '</p>' + (actions || '') + '</div></div>';
  }
  function kpi(label, value, foot, tone, small) {
    return '<div class="kpi ' + (tone || '') + '"><div class="label">' + esc(label) + '</div><div class="value">' + value + (small ? '<small>' + esc(small) + '</small>' : '') + '</div><div class="foot">' + (foot || '') + '</div></div>';
  }
  function sectionHead(title, sub, actions) {
    return '<div class="section-head"><div><h2>' + esc(title) + '</h2>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' + (actions ? '<div class="row">' + actions + '</div>' : '') + '</div>';
  }
  function field(label, control, hint, full) {
    return '<div class="field ' + (full ? 'full' : '') + '"><label>' + label + '</label>' + control + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }
  function options(list, selected, valueKey, labelKey) {
    return (list || []).map(x => '<option value="' + esc(x[valueKey || 'id']) + '"' + (String(x[valueKey || 'id']) === String(selected) ? ' selected' : '') + '>' + esc(x[labelKey || 'name']) + '</option>').join('');
  }
  function mealOptions(selected, all) {
    return (all ? '<option value="">全部餐次</option>' : '') + options((DB.settings.meals || []).filter(m => m.active !== false), selected);
  }
  function schoolOptions(selected, all) {
    return (all ? '<option value="">全部学校</option>' : '') + options(DB.settings.schools || [], selected);
  }
  function lineOptions(selected, all) {
    return (all ? '<option value="">全部线路</option>' : '') + options(DB.settings.lines || [], selected);
  }
  function groupOptions(selected, all) {
    return (all ? '<option value="">全部班组</option>' : '') + options(DB.settings.groups || [], selected);
  }
  function shiftOptions(selected, all) {
    return (all ? '<option value="">全部班次</option>' : '') + options(DB.shifts || [], selected);
  }
  function mealName(id) { if (id === 'dinner' || id === '晚餐' || id === 'afternoon' || id === '下午生产' || id === '下午') return '晚餐'; if (id === 'lunch' || id === '午餐' || id === 'breakfast' || id === '早餐') return '午餐'; const m = (DB.settings.meals || []).find(x => x.id === id || x.name === id); return m ? m.name : (id || ''); }
  function schoolName(id) { const s = (DB.settings.schools || []).find(x => x.id === id || x.name === id); return s ? s.name : (id || ''); }
  function lineName(id) { const l = (DB.settings.lines || []).find(x => x.id === id || x.name === id); return l ? l.name : (id || ''); }
  function groupName(id) { const g = (DB.settings.groups || []).find(x => x.id === id || x.name === id); return g ? g.name : (id || ''); }
  function shiftName(id) { if (id === '中班' || id === '白班') return '白班'; if (id === '早班') return '早班'; const s = (DB.shifts || []).find(x => x.id === id || x.name === id); return s ? s.name : (id || ''); }
  function dish(id) { return (DB.dishes || []).find(x => x.id === id) || null; }
  function employee(id) { return (DB.employees || []).find(x => x.id === id) || null; }
  function equipment(id) { return (DB.equipment || []).find(x => x.id === id) || null; }
  function planTasks(id) { return (DB.tasks || []).filter(t => t.planItemId === id); }
  function dateTasks(date) { return (DB.tasks || []).filter(t => t.date === date).sort((a, b) => (a.startMin || 9999) - (b.startMin || 9999)); }
  function taskDepsText(t) { return (t.depTaskIds || []).map(id => { const d = (DB.tasks || []).find(x => x.id === id); return d ? d.stepName + ' 第' + d.batchNo + '批' : ''; }).filter(Boolean).join('；'); }
  function positionLabel(t) { if (t.equipmentType === 'F') return '机动焯水'; if (t.equipmentType === 'Z') return '蒸制'; if (!t.equipmentCode || t.equipmentCode === '辅助台') return '辅助'; return '锅位操作'; }
  function dishOptions(selected, opts) {
    opts = opts || {};
    const groups = {};
    (DB.dishes || []).filter(d => opts.includeOut || !d.outOfScope).forEach(d => {
      if (!groups[d.group]) groups[d.group] = [];
      groups[d.group].push(d);
    });
    return '<option value="">请选择菜品</option>' + Object.keys(groups).sort().map(g => '<optgroup label="' + esc(g) + '">' + groups[g].map(d => '<option value="' + esc(d.id) + '"' + (String(d.id) === String(selected) ? ' selected' : '') + '>' + esc(d.name) + (d.status === '待完善' ? '（待完善）' : '') + '</option>').join('') + '</optgroup>').join('');
  }
  function taskRows(tasks) {
    return tasks.map(t => {
      const weight = t.unit === '盘/架' ? (t.displayWeight || '') : (t.batchWeight != null ? t.batchWeight + 'kg' : '—');
      return '<tr data-search="' + esc([t.start, t.end, t.equipmentCode, t.employeeName, t.dishName, t.stepName, t.schoolName, t.mealName, t.group, weight, t.status].join(' ')).toLowerCase() + '">' +
        '<td class="mono">' + esc(t.start || '待排') + (t.end ? '—' + esc(t.end) : '') + '</td>' +
        '<td><b>' + esc(t.equipmentCode || '辅助台') + '</b>' + (t.late ? ' <span class="badge badge-red">超时</span>' : '') + '</td>' +
        '<td>' + esc(t.employeeName || '未分配') + '<div class="subline">' + esc(t.group || '') + '</div></td>' +
        '<td class="dish-cell">' + esc(t.dishName) + '<div class="subline">' + esc(t.schoolName) + ' · ' + esc(t.mealName) + '</div></td>' +
        '<td>' + esc(t.stepName) + '<div class="subline">' + esc(t.operation) + '</div></td>' +
        '<td class="num">第' + t.batchNo + '/' + t.totalBatches + '</td>' +
        '<td class="num">' + esc(weight) + '</td>' +
        '<td class="num">' + esc(t.qty) + '</td>' +
        '<td>' + taskStatusBadge(t.status) + '</td>' +
        '<td class="actions"><button class="btn btn-xs btn-ghost" data-act="task-detail" data-id="' + esc(t.id) + '">详情</button></td></tr>';
    }).join('');
  }

  function filterDishList(q) {
    q = (q || '').trim().toLowerCase();
    $$('.dish-list .dish-item').forEach(el => { el.style.display = !q || (el.dataset.search || el.textContent).toLowerCase().includes(q) ? '' : 'none'; });
  }
  /* ---------- modal ---------- */
  let modalResolve = null;
  function openModal(opts) {
    const root = $('#modal-root');
    root.innerHTML = '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><div><h2>' + esc(opts.title || '') + '</h2>' + (opts.subtitle ? '<div class="sub">' + opts.subtitle + '</div>' : '') + '</div><button class="x" data-act="close-modal" aria-label="关闭">×</button></div>' +
      '<div class="modal-body">' + (opts.body || '') + '</div>' +
      (opts.footer === false ? '' : '<div class="modal-foot">' + (opts.footer || '<button class="btn btn-ghost" data-act="close-modal">关闭</button>') + '</div>') +
      '</div>';
    root.classList.add('open');
    document.body.style.overflow = 'hidden';
    if (opts.onMount) setTimeout(() => { try { opts.onMount(root); } catch (e) { err(e); } }, 0);
    const first = root.querySelector('input:not([type=hidden]),select,textarea,button');
    if (first) setTimeout(() => { try { first.focus(); } catch (e) { } }, 40);
  }
  function closeModal() {
    const root = $('#modal-root');
    root.classList.remove('open'); root.innerHTML = '';
    document.body.style.overflow = '';
    if (modalResolve) { const r = modalResolve; modalResolve = null; r(false); }
  }
  function confirmDialog(opts) {
    opts = opts || {};
    return new Promise(resolve => {
      modalResolve = resolve;
      openModal({
        title: opts.title || '请确认', size: 'narrow',
        subtitle: opts.subtitle || '',
        body: '<div class="alert alert-' + (opts.danger ? 'error' : 'warn') + '"><span class="ai">!</span><div>' + (opts.message || '此操作需要确认。') + '</div></div>',
        footer: '<button class="btn btn-ghost" data-act="confirm-no">取消</button><button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-act="confirm-yes">' + esc(opts.confirmText || '确认') + '</button>'
      });
    });
  }

  /* ---------- table filter/sort ---------- */
  function applyTableFilters() {
    $$('table[data-table]').forEach(table => {
      const scope = table.closest('[data-table-scope]') || table.closest('.view') || document;
      const q = (scope.querySelector('[data-table-search]') ? scope.querySelector('[data-table-search]').value : '').trim().toLowerCase();
      const filters = $$('[data-table-filter]', scope).map(sel => ({ key: sel.dataset.tableFilter, val: sel.value })).filter(x => x.val);
      let visible = 0;
      $$('tbody tr', table).forEach(tr => {
        let hit = !q || (tr.dataset.search || tr.textContent).toLowerCase().includes(q);
        filters.forEach(f => { const key = 'filter' + f.key.charAt(0).toUpperCase() + f.key.slice(1); if ((tr.dataset[key] || '') !== f.val) hit = false; });
        tr.classList.toggle('is-hidden', !hit);
        if (hit) visible++;
      });
      const count = table.parentElement.querySelector('[data-row-count]');
      if (count) count.textContent = visible;
    });
  }
  function sortTable(th) {
    const table = th.closest('table'); if (!table) return;
    const ths = $$('th', table); const idx = ths.indexOf(th);
    const asc = th.dataset.order !== 'asc';
    ths.forEach(x => { x.dataset.order = ''; const i = x.querySelector('.sort-ind'); if (i) i.textContent = '↕'; });
    th.dataset.order = asc ? 'asc' : 'desc';
    const ind = th.querySelector('.sort-ind'); if (ind) ind.textContent = asc ? '↑' : '↓';
    const tbody = table.querySelector('tbody'); if (!tbody) return;
    const rows = $$(':scope > tr', tbody);
    rows.sort((a, b) => {
      const av = (a.children[idx]?.dataset.sort || a.children[idx]?.textContent || '').trim();
      const bv = (b.children[idx]?.dataset.sort || b.children[idx]?.textContent || '').trim();
      const an = Number(av.replace(/[^\d.-]/g, '')), bn = Number(bv.replace(/[^\d.-]/g, ''));
      const cmp = (!isNaN(an) && av !== '' && bv !== '' && !isNaN(bn)) ? an - bn : av.localeCompare(bv, 'zh');
      return asc ? cmp : -cmp;
    });
    rows.forEach(r => tbody.appendChild(r));
  }

  /* ---------- shell ---------- */
  function setRoute(route) {
    if (!titles[route]) route = 'home';
    state.route = route;
    $$('#main-nav a').forEach(a => a.classList.toggle('active', a.dataset.route === route));
    $('#page-title').textContent = titles[route];
    document.body.classList.remove('nav-open');
    render();
  }
  function updateTopbar() {
    $('#work-date').innerHTML = '<strong>' + esc(fmtDateCN(state.date)) + '</strong>' + esc(DB.meta.sourceFile ? '数据源：' + DB.meta.sourceFile : '本机数据');
  }
  function render() {
    updateTopbar();
    const view = $('#view');
    try {
      const html = ({
        home: renderHome, plans: renderPlans, bom: renderBom, process: renderProcess,
        people: renderPeople, equipment: renderEquipment, schedule: renderSchedule,
        workorders: renderWorkorders, inserts: renderInserts, exceptions: renderExceptions,
        semester: renderSemester, data: renderData
      })[state.route]();
      view.innerHTML = html || '';
      applyTableFilters();
    } catch (e) {
      console.error(e);
      view.innerHTML = '<div class="alert alert-error"><span class="ai">!</span><div><b>页面渲染失败：</b>' + esc(e.message) + '</div></div>';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function refresh(msg) { DB = store.getDB(); render(); if (msg) toast(msg, 'ok'); }

  /* ---------- navigation / shell actions ---------- */
  const actions = {};
  function act(name, fn) { actions[name] = fn; }
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-act]');
    if (a) {
      e.preventDefault();
      const name = a.dataset.act; const fn = actions[name];
      if (fn) Promise.resolve(fn(a, e)).catch(err);
      return;
    }
    const sort = e.target.closest('th[data-sortable]');
    if (sort) { sortTable(sort); return; }
    const nav = e.target.closest('#main-nav a');
    if (nav) { /* hash handles */ }
    if (e.target.id === 'modal-root') closeModal();
  });
  document.addEventListener('change', e => {
    if (e.target.matches('[data-table-filter]')) { applyTableFilters(); return; }
    const el = e.target.closest('[data-change]');
    if (!el) return;
    const fn = actions[el.dataset.change];
    if (fn) Promise.resolve(fn(el, e)).catch(err);
  });
  document.addEventListener('input', e => {
    if (e.target.matches('[data-table-search]')) applyTableFilters();
    if (e.target.matches('[data-live-filter]')) applyTableFilters();
  });
  document.addEventListener('submit', e => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = forms[f.dataset.form];
    if (fn) Promise.resolve(fn(f, e)).catch(err);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  window.addEventListener('hashchange', () => {
    const route = (location.hash || '#/home').replace(/^#\//, '').split('?')[0] || 'home';
    setRoute(route);
  });
  act('close-modal', closeModal);
  act('confirm-yes', () => { const r = modalResolve; modalResolve = null; closeModal(); if (r) r(true); });
  act('confirm-no', () => { const r = modalResolve; modalResolve = null; closeModal(); if (r) r(false); });
  act('quick-backup', () => { store.downloadJSON(); toast('JSON 完整备份已开始下载', 'ok'); });
  act('quick-print', () => { window.print(); });
  act('menu-toggle', () => document.body.classList.toggle('nav-open'));
  act('goto', el => { if (el.dataset.dish) state.processDishId = el.dataset.dish; const r = el.dataset.route; location.hash = '#/' + r; });
  act('set-date', el => { state.date = el.value; render(); });

  /* ---------- home ---------- */
  function qualityIssues() {
    const q = [];
    const steam = DB.settings.steam || {};
    if (!steam.shelvesPerCabinet && !(DB.equipment || []).some(e => e.type === 'Z' && e.shelvesPerCabinet)) q.push({ level: 'error', title: '大蒸柜每柜蒸架数未配置', detail: '未配置前蒸制任务不会排程。请到设备管理填写现场确认值。' });
    const noBom = (DB.dishes || []).filter(d => !d.outOfScope && (!d.bom || !d.bom.length));
    if (noBom.length) q.push({ level: 'error', title: noBom.length + ' 道菜缺少BOM', detail: noBom.map(d => d.name).join('、') });
    const noTime = (DB.dishes || []).filter(d => !d.outOfScope && (d.steps || []).some(s => s.durationMin == null));
    if (noTime.length) q.push({ level: 'warn', title: noTime.length + ' 道菜存在待完善工时', detail: noTime.map(d => d.name).join('、') + '。系统不会编造工时。' });
    const grams = (DB.dishes || []).filter(d => !d.outOfScope && (d.bom || []).some(b => b.perServingG == null));
    if (grams.length) q.push({ level: 'warn', title: grams.length + ' 道菜存在无克重原料', detail: grams.map(d => d.name).join('、') });
    const placeholders = (DB.employees || []).filter(e => /员工|机动/.test(e.name) && /班\d+/.test(e.name));
    if (placeholders.length) q.push({ level: 'warn', title: '员工姓名为初始占位', detail: '请在人员管理改为真实姓名，否则打印工单无法直接交给员工。' });
    return q;
  }
  function renderHome() {
    const date = state.date;
    const plans = (DB.plans || []).filter(p => p.date === date && p.status !== '已归档');
    const tasks = dateTasks(date);
    const scheduled = tasks.filter(t => t.startMin != null);
    const unscheduled = tasks.filter(t => t.startMin == null);
    const late = scheduled.filter(t => t.late);
    const completed = tasks.filter(t => t.status === '已完成');
    const inserts = (DB.inserts || []).filter(x => x.date === date);
    const exceptions = (DB.exceptions || []).filter(x => x.date === date);
    const totalQty = plans.reduce((a, p) => a + num(p.quantity), 0);
    const dishCount = new Set(plans.map(p => p.dishId)).size;
    const bySchool = {}; plans.forEach(p => bySchool[schoolName(p.school)] = (bySchool[schoolName(p.school)] || 0) + num(p.quantity));
    const byMeal = {}; plans.forEach(p => byMeal[mealName(p.meal)] = (byMeal[mealName(p.meal)] || 0) + num(p.quantity));
    const eqLoads = (DB.equipment || []).filter(e => e.active !== false).map(e => {
      const ts = scheduled.filter(t => t.equipmentId === e.id);
      const used = ts.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
      return { e, tasks: ts.length, used, rate: Math.round(used / 660 * 100) };
    }).filter(x => x.tasks > 0).sort((a, b) => b.rate - a.rate);
    const empLoads = (DB.employees || []).filter(e => e.active !== false).map(e => {
      const ts = scheduled.filter(t => t.employeeId === e.id);
      const used = ts.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
      return { e, tasks: ts.length, used, rate: Math.round(used / 480 * 100) };
    }).filter(x => x.tasks > 0).sort((a, b) => b.rate - a.rate);
    const issues = qualityIssues();
    const setup = !DB.settings.steam.shelvesPerCabinet;
    const top = '<div class="page-head"><div><div class="lead">热厨只负责生产计划、菜品工艺、员工任务、锅位设备与异常；不重复开发包装计数、库存、采购和配送。</div></div><div class="page-actions"><input class="input sm" type="date" value="' + date + '" data-change="set-date" style="width:150px"><button class="btn btn-orange" data-act="goto-plan-add">＋ 录入今日计划</button></div></div>';
    const hero = '<div class="hero"><div class="kick">TODAY · ' + weekday(date) + '</div><h2>' + (plans.length ? '今日热厨计划已就位' : '今天还没有生产计划') + '</h2><p>' + (plans.length ? '已录入 ' + dishCount + ' 道菜、' + totalQty.toLocaleString() + ' 份。排程后可在“每日员工工单”直接打印。' : '从“生产计划”录入菜单、餐次、学校和计划份数，系统再按BOM、工艺、设备、班次生成工单。') + '</p><div class="hstat"><div><b>' + dishCount + '</b><span>计划菜品</span></div><div><b>' + totalQty.toLocaleString() + '</b><span>计划份数</span></div><div><b>' + scheduled.length + '</b><span>已排任务</span></div><div><b class="' + (unscheduled.length ? 'text-red' : '') + '">' + unscheduled.length + '</b><span>待排/未排</span></div></div><div class="hero-actions"><button class="btn btn-ghost btn-sm" data-act="goto" data-route="schedule">自动排程</button><button class="btn btn-ghost btn-sm" data-act="goto" data-route="workorders">员工工单</button></div></div>';
    const setupBanner = setup ? '<div class="alert alert-warn"><span class="ai">!</span><div><b>首次使用还需确认一个参数：</b>每台大蒸柜可放多少个蒸架。原资料没有提供，系统不会擅自假设；未填写前蒸制任务不排程。<button class="link-btn" data-act="open-steam-config" style="margin-left:6px">现在填写 →</button></div></div>' : '';
    const issueBanner = issues.length ? '<div class="card card-pad-sm" style="margin-top:12px"><div class="section-head" style="margin-bottom:8px"><h3>数据体检</h3><button class="link-btn" data-act="goto" data-route="data">查看全部</button></div><div class="quality-list">' + issues.slice(0, 3).map(x => '<div class="q-item ' + (x.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (x.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(x.title) + '</b><span>' + esc(x.detail) + '</span></div></div>').join('') + '</div></div>' : '';
    const kpis = '<div class="grid grid-4 mt16">' +
      kpi('计划总份数', totalQty.toLocaleString(), '计划数量，不是实际产量', 'orange') +
      kpi('已排任务', scheduled.length, scheduled.length + ' 个批次任务 · ' + completed.length + ' 已完成', '') +
      kpi('超截止任务', late.length, late.length ? '最晚 ' + (late.reduce((m, t) => Math.max(m, t.endMin), 0) ? S.minToStr(late.reduce((m, t) => Math.max(m, t.endMin), 0)) : '') : '全部按截止时间', late.length ? 'red' : 'blue') +
      kpi('今日异常', exceptions.length, inserts.length + ' 条插单记录', exceptions.length ? 'red' : '') + '</div>';
    const quick = '<div class="quick-grid">' +
      '<div class="quick" data-act="goto" data-route="plans"><div class="qico">▤</div><div><b>录入 / 调整计划</b><span>按日、周维护菜单和份数</span></div></div>' +
      '<div class="quick" data-act="goto" data-route="schedule"><div class="qico">⚙</div><div><b>生成排程</b><span>按批次分配锅位和员工</span></div></div>' +
      '<div class="quick" data-act="goto" data-route="workorders"><div class="qico">▦</div><div><b>打印员工工单</b><span>一人一页，直接交给员工</span></div></div>' +
      '<div class="quick" data-act="goto" data-route="inserts"><div class="qico">＋</div><div><b>临时插单</b><span>先分析影响，再重新安排</span></div></div></div>';
    const mealCard = '<div class="card card-pad"><div class="section-head"><div><h2>今日生产结构</h2><div class="sub">按餐次与学校拆分，计划份数</div></div></div>' +
      (plans.length ? '<div class="grid grid-2">' +
        '<div><div class="section-head" style="margin-bottom:4px"><h3>餐次</h3></div>' + Object.keys(byMeal).map(k => '<div class="stat-line"><span>' + esc(k) + '</span><b>' + byMeal[k].toLocaleString() + '</b></div>').join('') + '</div>' +
        '<div><div class="section-head" style="margin-bottom:4px"><h3>学校</h3></div>' + Object.keys(bySchool).map(k => '<div class="stat-line"><span>' + esc(k) + '</span><b>' + bySchool[k].toLocaleString() + '</b></div>').join('') + '</div>' +
        '</div>' : '<div class="empty tight"><p>暂无计划数据</p></div>') + '</div>';
    const eqCard = '<div class="card card-pad"><div class="section-head"><div><h2>设备负荷</h2><div class="sub">已排任务占用 / 660 分钟可用</div></div><button class="link-btn" data-act="goto" data-route="equipment">设备档案</button></div>' +
      (eqLoads.length ? eqLoads.slice(0, 7).map(x => '<div class="bar-row"><span class="bname">' + esc(x.e.code) + ' ' + esc(x.e.type) + '</span><div class="bar-track"><i class="' + (x.rate > 90 ? 'bad' : x.rate > 70 ? 'warn' : '') + '" style="width:' + clamp(x.rate, 0, 100) + '%"></i></div><span class="bval">' + x.rate + '%</span></div>').join('') : '<div class="empty tight"><p>尚未排程</p></div>') + '</div>';
    const empCard = '<div class="card card-pad"><div class="section-head"><div><h2>人员负荷</h2><div class="sub">已排任务占用 / 480 分钟可用</div></div><button class="link-btn" data-act="goto" data-route="people">人员档案</button></div>' +
      (empLoads.length ? empLoads.slice(0, 8).map(x => '<div class="bar-row"><span class="bname">' + esc(x.e.name) + '</span><div class="bar-track"><i class="' + (x.rate > 90 ? 'bad' : x.rate > 70 ? 'warn' : '') + '" style="width:' + clamp(x.rate, 0, 100) + '%"></i></div><span class="bval">' + x.rate + '%</span></div>').join('') : '<div class="empty tight"><p>尚未排程</p></div>') + '</div>';
    const recent = (DB.inserts || []).filter(x => x.date === date).concat((DB.exceptions || []).filter(x => x.date === date)).slice(0, 5);
    const recentCard = '<div class="card card-pad"><div class="section-head"><div><h2>插单 / 异常提醒</h2><div class="sub">今日临时变化</div></div></div>' +
      (recent.length ? recent.map(x => '<div class="list-row"><span class="badge ' + (x.type ? 'badge-red' : 'badge-orange') + '">' + (x.type ? '异常' : '插单') + '</span><div class="lr-main"><div class="lr-title">' + esc(x.dishName || x.type || '') + '</div><div class="lr-sub">' + esc(x.reason || x.description || '') + '</div></div><span class="tiny-text muted">' + esc((x.createdAt || '').slice(11, 16)) + '</span></div>').join('') : '<div class="empty tight"><p>今日没有插单或异常记录</p></div>') + '</div>';
    return top + setupBanner + hero + kpis + '<div class="grid-side mt16"><div>' + mealCard + '<div class="mt16">' + quick + '</div></div><div>' + eqCard + '<div class="mt16">' + empCard + '</div></div></div><div class="grid grid-2 mt16">' + recentCard + issueBanner + '</div>';
  }
  act('goto-plan-add', () => { location.hash = '#/plans'; setTimeout(() => openPlanAdd(), 80); });

  /* ---------- plans ---------- */
  function planFilterBar(compact) {
    return '<div class="table-toolbar"><div class="search"><input class="input" placeholder="搜索菜品、学校…" data-table-search></div>' +
      '<select class="filter" data-table-filter="meal" data-live-filter><option value="">全部餐次</option>' + (DB.settings.meals || []).filter(m => m.active !== false).map(m => '<option value="' + esc(m.name) + '">' + esc(m.name) + '</option>').join('') + '</select>' +
      '<select class="filter" data-table-filter="school" data-live-filter><option value="">全部学校</option>' + (DB.settings.schools || []).map(s => '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>').join('') + '</select>' +
      '<button class="btn btn-primary btn-sm" data-act="plan-add">＋ 添加菜品</button><button class="btn btn-ghost btn-sm" data-act="plan-export">导出Excel</button><button class="btn btn-ghost btn-sm" data-act="plan-copy">复制上周</button></div>';
  }
  function renderPlans() {
    const head = '<div class="page-head"><div><div class="lead">按日/周录入菜单、餐次、学校与计划份数；修改已排程计划会被标记“待调整”，不会静默覆盖已执行任务。</div></div><div class="page-actions"><div class="segmented"><button class="' + (state.planTab === 'day' ? 'active' : '') + '" data-act="plan-tab" data-tab="day">日计划</button><button class="' + (state.planTab === 'week' ? 'active' : '') + '" data-act="plan-tab" data-tab="week">周计划</button></div><input class="input sm" type="date" value="' + state.date + '" data-change="plan-date" style="width:150px"><button class="btn btn-primary btn-sm" data-act="plan-add">＋ 添加菜品</button></div></div>';
    if (state.planTab === 'week') return head + renderWeek();
    const plans = (DB.plans || []).filter(p => p.date === state.date && p.status !== '已归档');
    const total = plans.reduce((a, p) => a + num(p.quantity), 0);
    const byMeal = {}; plans.forEach(p => { byMeal[p.meal] = byMeal[p.meal] || []; byMeal[p.meal].push(p); });
    const planCard = plans.length ? Object.keys(byMeal).map(mid => {
      const rows = byMeal[mid].sort((a, b) => String(a.school).localeCompare(String(b.school)) || String(a.dishName).localeCompare(String(b.dishName)));
      return '<div class="meal-block card"><div class="card-pad-sm"><div class="meal-head"><h3>' + esc(mealName(mid)) + ' <span class="badge badge-gray">' + rows.reduce((a, p) => a + num(p.quantity), 0).toLocaleString() + ' 份</span></h3><div class="line"></div><button class="link-btn" data-act="plan-add" data-meal="' + esc(mid) + '">＋ 加菜</button></div>' +
        '<div class="table-wrap"><table class="tbl" data-table><thead><tr><th data-sortable>学校</th><th data-sortable>菜品</th><th data-sortable>班组</th><th class="num" data-sortable>计划份数</th><th class="num" data-sortable>BOM kg</th><th data-sortable>排程状态</th><th>任务</th><th class="actions">操作</th></tr></thead><tbody>' +
        rows.map(p => {
          const d = dish(p.dishId); const kg = d ? R.planKg(d, num(p.quantity)) : null; const ts = planTasks(p.id);
          return '<tr data-filter-meal="' + esc(mealName(p.meal)) + '" data-filter-school="' + esc(schoolName(p.school)) + '" data-search="' + esc([p.dishName, schoolName(p.school), p.note].join(' ')).toLowerCase() + '"><td>' + esc(schoolName(p.school)) + '</td><td class="dish-cell">' + esc(p.dishName) + '<div class="subline">' + esc(d ? d.status : '菜品已删除') + (p.note ? ' · ' + esc(p.note) : '') + '</div></td><td>' + esc(p.group || (d ? d.group : '')) + '</td><td class="num"><b>' + num(p.quantity).toLocaleString() + '</b></td><td class="num">' + (kg == null ? '<span class="text-amber">待完善</span>' : kg) + '</td><td>' + statusBadge(p.status) + '</td><td class="num">' + ts.length + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="plan-edit" data-id="' + esc(p.id) + '">编辑</button><button class="btn btn-xs btn-ghost" data-act="plan-duplicate" data-id="' + esc(p.id) + '">复制</button><button class="btn btn-xs btn-danger-soft" data-act="plan-del" data-id="' + esc(p.id) + '">删除</button></td></tr>';
        }).join('') + '</tbody></table></div></div></div>';
    }).join('') : emptyState('这一天还没有生产计划', '先添加菜品、餐次、学校和计划份数，系统才能计算BOM与批次。', '<button class="btn btn-primary" data-act="plan-add">＋ 添加第一道菜</button>');
    return head + '<div class="plan-summary"><div class="ps"><b>' + plans.length + '</b><span>计划菜品条数</span></div><div class="ps"><b>' + new Set(plans.map(p => p.dishId)).size + '</b><span>不同菜品</span></div><div class="ps"><b>' + total.toLocaleString() + '</b><span>计划总份数</span></div><div class="ps"><b>' + plans.filter(p => p.status === '待调整').length + '</b><span>待重新排程</span></div><div class="ps"><b>' + plans.filter(p => p.status === '已排程').length + '</b><span>已排程菜品</span></div></div>' + (plans.length ? planFilterBar() : '') + planCard + '<div class="alert alert-info mt16"><span class="ai">i</span><div><b>计划数量不是实际产量。</b>修改已开始执行的计划时，系统会保留原任务并提示重新排程，不会静默覆盖已完成工单。</div></div>';
  }
  function renderWeek() {
    const start = state.week; const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const plans = (DB.plans || []).filter(p => p.date >= start && p.date <= addDays(start, 6) && p.status !== '已归档');
    const dayCards = days.map(d => {
      const ps = plans.filter(p => p.date === d); const qty = ps.reduce((a, p) => a + num(p.quantity), 0);
      return '<div class="day-card ' + (d === today() ? 'today ' : '') + (ps.length ? '' : 'empty-day') + '" data-act="plan-week-day" data-date="' + d + '"><div class="dow">' + weekday(d) + '</div><div class="dnum">' + Number(d.slice(8)) + '</div><div class="dmeta">' + (ps.length ? ps.length + ' 道菜 · ' + qty.toLocaleString() + ' 份' : '无计划') + '</div><div class="dbar"><i style="width:' + (ps.length ? 100 : 0) + '%"></i></div></div>';
    }).join('');
    const table = '<div class="card card-pad"><div class="section-head"><div><h2>' + start + ' — ' + addDays(start, 6) + '</h2><div class="sub">周计划总览；点击日期进入当日计划</div></div><div class="row"><button class="btn btn-ghost btn-sm" data-act="week-prev">← 上一周</button><button class="btn btn-ghost btn-sm" data-act="week-next">下一周 →</button><button class="btn btn-primary btn-sm" data-act="week-export">导出本周Excel</button></div></div><div class="day-strip">' + dayCards + '</div></div>' +
      '<div class="card mt16"><div class="table-wrap"><table class="tbl" data-table><thead><tr><th data-sortable>日期</th><th data-sortable>餐次</th><th data-sortable>学校</th><th data-sortable>菜品</th><th class="num" data-sortable>份数</th><th data-sortable>状态</th></tr></thead><tbody>' +
      plans.sort((a, b) => a.date.localeCompare(b.date) || String(a.meal).localeCompare(String(b.meal))).map(p => '<tr data-search="' + esc([p.dishName, schoolName(p.school)].join(' ')).toLowerCase() + '"><td class="nowrap">' + p.date + ' ' + weekday(p.date) + '</td><td>' + esc(mealName(p.meal)) + '</td><td>' + esc(schoolName(p.school)) + '</td><td class="dish-cell">' + esc(p.dishName) + '</td><td class="num">' + num(p.quantity).toLocaleString() + '</td><td>' + statusBadge(p.status) + '</td></tr>').join('') +
      '</tbody></table></div></div>';
    return '<div class="mt16">' + table + '</div>';
  }

  function planRowHTML(index, meal, school, line) {
    return '<tr class="plan-line"><td><select class="input input-sm plan-dish" style="min-width:190px">' + dishOptions('') + '</select></td><td><input class="input sm plan-qty" type="number" min="1" step="1" placeholder="份数" style="width:100px"></td><td><input class="input sm plan-note" placeholder="备注（可选）"></td><td style="text-align:right"><button type="button" class="btn btn-xs btn-danger-soft" data-act="plan-remove-row">删除</button></td></tr>';
  }
  function openPlanAdd(preset) {
    preset = preset || {};
    openModal({
      title: '添加生产计划', subtitle: '可一次录入多道菜；同一日期/餐次/学校/菜品重复时会合并份数。', size: 'wide',
      body: '<form id="plan-add-form" data-form="plan-add">' +
        '<div class="form-grid cols-3">' +
        field('生产日期 <span class="req">*</span>', '<input class="input" name="date" type="date" value="' + esc(preset.date || state.date) + '" required>') +
        field('餐次 <span class="req">*</span>', '<select class="input" name="meal">' + mealOptions(preset.meal || 'lunch') + '</select>') +
        field('学校 <span class="req">*</span>', '<select class="input" name="school">' + schoolOptions(preset.school || 'primary') + '</select>') +
        '</div><div class="hr"></div><div class="section-head"><div><h3>菜品与数量</h3><div class="sub">计划份数由管理人员录入，系统按BOM折算原料和批次</div></div><button type="button" class="btn btn-ghost btn-sm" data-act="plan-add-row">＋ 增加一行</button></div>' +
        '<div class="table-wrap"><table class="tbl"><thead><tr><th style="width:42%">菜品</th><th style="width:18%">计划份数</th><th>备注</th><th></th></tr></thead><tbody id="plan-lines">' + [0, 1, 2].map(i => planRowHTML(i)).join('') + '</tbody></table></div>' +
        '<div class="alert alert-info mt12"><span class="ai">i</span><div>只录计划，不录实际产量。菜品为“待完善”时仍可录计划，但排程会明确提示缺失数据。</div></div>' +
        '<div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button type="submit" class="btn btn-primary">保存计划</button></div></form>'
    });
  }
  forms['plan-add'] = f => {
    const fd = new FormData(f); const date = fd.get('date'); const meal = fd.get('meal'); const school = fd.get('school'); const line = '';
    const rows = $$('.plan-line', f); const added = []; let merged = 0;
    rows.forEach(r => {
      const dishId = r.querySelector('.plan-dish').value; const qty = Number(r.querySelector('.plan-qty').value); const note = r.querySelector('.plan-note').value.trim();
      if (!dishId || !qty || qty <= 0) return;
      const d = dish(dishId); if (!d) return;
      const existing = DB.plans.find(p => p.date === date && p.meal === meal && p.school === school && p.dishId === dishId);
      if (existing) { existing.quantity = Number(existing.quantity || 0) + qty; if (note) existing.note = [existing.note, note].filter(Boolean).join('；'); existing.status = existing.status === '已排程' ? '待调整' : existing.status; merged++; }
      else {
        DB.plans.push({ id: uid('PL'), date, meal, school, line, dishId, dishName: d.name, group: d.group, quantity: qty, note, status: '草稿', createdAt: new Date().toISOString(), source: 'manual' });
        added.push(d.name);
      }
    });
    if (!added.length && !merged) throw new Error('请至少选择一道菜并填写计划份数');
    store.audit('新增/合并计划', date + ' ' + mealName(meal) + ' ' + schoolName(school) + '：新增 ' + added.length + ' 道，合并 ' + merged + ' 道');
    saveDB('计划已保存：新增 ' + added.length + ' 道' + (merged ? '，合并 ' + merged + ' 道' : ''));
    closeModal(); state.date = date; refresh();
  };
  function openDuplicatePlan(id) {
    const p = DB.plans.find(x => x.id === id); if (!p) return;
    openModal({ title: '复制计划 · ' + p.dishName, size: 'narrow', body: '<form id="duplicate-form" data-form="plan-duplicate-save"><input type="hidden" name="id" value="' + esc(p.id) + '"><div class="form-grid">' + field('目标日期', '<input class="input" type="date" name="date" value="' + addDays(p.date, 1) + '" required>') + field('计划份数', '<input class="input" type="number" min="1" name="quantity" value="' + num(p.quantity) + '" required>') + field('学校', '<select class="input" name="school">' + schoolOptions(p.school) + '</select>') + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">复制</button></div></form>' });
  }
  forms['plan-duplicate-save'] = f => {
    const fd = new FormData(f); const p = DB.plans.find(x => x.id === fd.get('id')); if (!p) return;
    const date = fd.get('date'); const qty = Number(fd.get('quantity')); if (!date || !qty) throw new Error('日期和份数不能为空');
    const exists = DB.plans.find(x => x.date === date && x.meal === p.meal && x.school === fd.get('school') && x.dishId === p.dishId);
    if (exists) { exists.quantity = Number(exists.quantity) + qty; exists.status = exists.status === '已排程' ? '待调整' : exists.status; }
    else DB.plans.push(Object.assign({}, p, { id: uid('PL'), date, quantity: qty, school: fd.get('school'), line: '', status: '草稿', createdAt: new Date().toISOString() }));
    saveDB('计划已复制'); closeModal(); refresh();
  };
  function planEdit(id) {
    const p = DB.plans.find(x => x.id === id); if (!p) return;
    const d = dish(p.dishId);
    openModal({
      title: '编辑计划 · ' + p.dishName, subtitle: dateCN(p.date) + ' · ' + mealName(p.meal) + ' · ' + schoolName(p.school),
      body: '<form id="plan-edit-form" data-form="plan-edit"><input type="hidden" name="id" value="' + esc(p.id) + '"><div class="form-grid"><div class="field"><label>菜品</label><div class="input" style="background:#f4f1e9">' + esc(p.dishName) + '（' + esc(d ? d.group : '') + '）</div></div>' +
        field('生产日期', '<input class="input" type="date" name="date" value="' + esc(p.date) + '" ' + (planTasks(p.id).length ? 'disabled' : '') + '>', planTasks(p.id).length ? '已有任务，日期不可修改' : '') +
        field('计划份数 <span class="req">*</span>', '<input class="input" name="quantity" type="number" min="1" value="' + num(p.quantity) + '" required>') +
        field('学校', '<select class="input" name="school">' + schoolOptions(p.school) + '</select>') +
        field('备注', '<input class="input" name="note" value="' + esc(p.note || '') + '">', '', true) +
        '</div><div class="alert alert-warn mt12"><span class="ai">!</span><div>若该计划已有任务，修改份数后旧任务不会被静默覆盖，计划会标记为“待调整”，需要重新排程。已完成/进行中任务会保留。</div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button type="submit" class="btn btn-primary">保存修改</button></div></form>',
      size: 'wide'
    });
  }
  forms['plan-edit'] = async f => {
    const fd = new FormData(f); const p = DB.plans.find(x => x.id === fd.get('id')); if (!p) return;
    const newQty = Number(fd.get('quantity')); if (!newQty || newQty <= 0) throw new Error('计划份数必须大于0');
    const tasks = planTasks(p.id); const locked = tasks.filter(t => ['进行中', '已完成'].includes(t.status));
    if (locked.length) { const ok = await confirmDialog({ title: '已有执行中的任务', message: '该计划有 ' + locked.length + ' 个进行中/已完成任务。修改份数不会覆盖这些任务，但新数量需要重新排程。是否继续？', confirmText: '继续修改' }); if (!ok) return; }
    p.quantity = newQty; p.school = fd.get('school'); p.note = fd.get('note'); if (!planTasks(p.id).length && fd.get('date')) p.date = fd.get('date');
    if (tasks.length) p.status = '待调整';
    store.audit('修改计划', p.date + ' ' + p.dishName + ' → ' + newQty + '份');
    saveDB('计划已修改' + (tasks.length ? '，请重新排程' : ''));
    closeModal(); refresh();
  };
  act('plan-tab', el => { state.planTab = el.dataset.tab; render(); });
  act('plan-date', el => { state.date = el.value; render(); });
  act('plan-add', el => openPlanAdd({ meal: el.dataset.meal || 'lunch' }));
  act('plan-add-row', () => { const tbody = $('#plan-lines'); if (tbody) tbody.insertAdjacentHTML('beforeend', planRowHTML(tbody.children.length)); });
  act('plan-remove-row', el => { const tr = el.closest('tr'); if (tr && $$('#plan-lines tr').length > 1) tr.remove(); });
  act('plan-edit', el => planEdit(el.dataset.id));
  act('plan-del', async el => {
    const p = DB.plans.find(x => x.id === el.dataset.id); if (!p) return;
    const ts = planTasks(p.id);
    const ok = await confirmDialog({ title: '删除计划', message: '删除“' + esc(p.dishName) + '” ' + num(p.quantity) + ' 份的计划' + (ts.length ? '，同时删除其 ' + ts.length + ' 个任务' : '') + '。此操作不可撤销。', danger: true, confirmText: '确认删除' });
    if (!ok) return;
    DB.plans = DB.plans.filter(x => x.id !== p.id); DB.tasks = DB.tasks.filter(t => t.planItemId !== p.id);
    store.audit('删除计划', p.date + ' ' + p.dishName); saveDB('计划已删除'); refresh();
  });
  act('plan-duplicate', el => openDuplicatePlan(el.dataset.id));
  act('plan-week-day', el => { state.date = el.dataset.date; state.planTab = 'day'; render(); });
  act('week-prev', () => { state.week = addDays(state.week, -7); render(); });
  act('week-next', () => { state.week = addDays(state.week, 7); render(); });
  act('week-export', () => { R.run('weekly', DB, { start: state.week }); toast('周计划Excel已生成'); });
  act('plan-export', () => { if (state.planTab === 'week') R.run('weekly', DB, { start: state.week }); else R.run('daily', DB, { date: state.date }); toast('Excel已生成'); });
  act('plan-copy', () => openCopyWeek());
  function openCopyWeek() {
    const prev = addDays(state.week, -7);
    openModal({ title: '复制上一周计划', size: 'narrow', body: '<form id="copy-form" data-form="copy-week"><div class="field"><label>源周起始日</label><input class="input" type="date" name="source" value="' + prev + '"></div><div class="field mt12"><label>目标周起始日</label><input class="input" type="date" name="target" value="' + state.week + '"></div><div class="alert alert-info mt12"><span class="ai">i</span><div>复制后日期按星期对应平移，份数、餐次、学校一并复制；不会删除目标周已有计划。</div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">复制</button></div></form>' });
  }
  forms['copy-week'] = async f => {
    const fd = new FormData(f); const src = fd.get('source'); const tgt = fd.get('target');
    const items = DB.plans.filter(p => p.date >= src && p.date <= addDays(src, 6) && p.status !== '已归档');
    if (!items.length) throw new Error('源周没有计划可复制');
    let count = 0;
    items.forEach(p => {
      const offset = Math.round((new Date(p.date + 'T12:00:00') - new Date(src + 'T12:00:00')) / 86400000);
      const nd = addDays(tgt, offset);
      const exists = DB.plans.find(x => x.date === nd && x.meal === p.meal && x.school === p.school && x.line === p.line && x.dishId === p.dishId);
      if (exists) { exists.quantity = Number(exists.quantity) + num(p.quantity); exists.status = exists.status === '已排程' ? '待调整' : exists.status; }
      else { DB.plans.push(Object.assign({}, p, { id: uid('PL'), date: nd, line: '', status: '草稿', createdAt: new Date().toISOString() })); count++; }
    });
    store.audit('复制周计划', src + ' → ' + tgt + '，新增 ' + count + ' 条'); saveDB('已复制 ' + count + ' 条计划'); closeModal(); state.week = tgt; state.planTab = 'week'; refresh();
  };
  function dateCN(iso) { return fmtDateCN(iso); }

  /* ---------- placeholders (implemented below) ---------- */
  function dishStatus(d) {
    if (!d) return '待完善';
    if (d.outOfScope) return '不纳入排程';
    if (!d.bom.length || !d.steps.length) return '待完善';
    if (d.bom.some(b => b.perServingG == null)) return '待完善';
    if (d.steps.some(s => s.durationMin == null)) return '待完善';
    return '可用';
  }
  function bomRowHTML(b) {
    return '<div class="recipe-bom-row bom-row"><input class="input sm bom-ing" value="' + esc(b.ingredientName || '') + '" placeholder="原料名称" list="ingredient-list"><input class="input sm bom-g" type="number" min="0" step="0.1" value="' + (b.perServingG == null ? '' : b.perServingG) + '" placeholder="待完善"><span class="unit">g / 份</span><input class="input sm bom-note" value="' + esc(b.note || '') + '" placeholder="备注"><button type="button" class="btn btn-xs btn-danger-soft" data-act="bom-del-row">×</button></div>';
  }
  function renderBom() {
    const list = (DB.dishes || []).filter(d => state.bomTab !== 'demand');
    const selected = dish(state.dishId) || list[0] || null;
    if (selected && !state.dishId) state.dishId = selected.id;
    const head = '<div class="page-head"><div><div class="lead">保留原始菜品名称、原料和单份克重；不录入调料。修改BOM会记录版本，历史归档计划保留当时快照。</div></div><div class="page-actions"><div class="segmented"><button class="' + (state.bomTab === 'detail' ? 'active' : '') + '" data-act="bom-tab" data-tab="detail">BOM明细</button><button class="' + (state.bomTab === 'demand' ? 'active' : '') + '" data-act="bom-tab" data-tab="demand">原料需求汇总</button></div><button class="btn btn-primary btn-sm" data-act="bom-new">＋ 新建菜品</button><button class="btn btn-ghost btn-sm" data-act="bom-export">导出</button></div></div>';
    if (state.bomTab === 'demand') return head + renderBomDemand();
    const listHTML = list.map(d => '<div class="dish-item ' + (selected && selected.id === d.id ? 'active' : '') + '" data-act="bom-select" data-id="' + esc(d.id) + '" data-bom-item data-search="' + esc((d.name + ' ' + d.group).toLowerCase()) + '"><div class="di-main"><div class="di-name">' + esc(d.name) + '</div><div class="di-sub">' + esc(d.group) + ' · ' + d.bom.length + ' 种原料 · v' + d.bomVersion + '</div></div><span class="di-badge">' + statusBadge(d.status) + '</span></div>').join('');
    const detail = selected ? renderDishDetail(selected) : emptyState('还没有菜品', '从新建菜品开始，或使用数据管理中的Excel导入。');
    return head + '<div class="master-layout"><div class="card card-pad-sm"><div class="table-toolbar"><div class="search" style="flex:1"><input class="input" id="bom-search" placeholder="搜索菜品…" oninput="PMC.app.filterBomList(this.value)"></div><span class="tiny-text muted">共 ' + list.length + ' 道</span></div><div class="dish-list" id="bom-dish-list">' + listHTML + '</div></div><div>' + detail + '</div></div>';
  }
  function renderDishDetail(d) {
    const issues = [];
    if (!d.bom.length) issues.push('缺少BOM');
    if (d.bom.some(b => b.perServingG == null)) issues.push('存在无克重原料');
    if (!d.steps.length) issues.push('缺少工艺路线');
    if (d.steps.some(s => s.durationMin == null)) issues.push('存在待完善工时');
    const bomRows = d.bom.map(bomRowHTML).join('');
    const meta = '<div class="recipe-head"><div class="recipe-avatar">' + esc(d.name.slice(0, 1)) + '</div><div style="flex:1;min-width:0"><div class="recipe-title">' + esc(d.name) + '</div><div class="recipe-meta">' + statusBadge(d.status) + '<span>' + esc(d.group) + '</span><span>BOM v' + d.bomVersion + '</span><span>工艺 v' + d.processVersion + '</span><span>来源出现 ' + (d.sourceOccurrences || []).length + ' 次</span>' + (issues.length ? '<span class="text-amber">' + esc(issues.join(' / ')) + '</span>' : '') + '</div></div><div class="row"><button class="btn btn-ghost btn-sm" data-act="bom-edit-dish" data-id="' + esc(d.id) + '">编辑菜品资料</button><button class="btn btn-ghost btn-sm" data-act="bom-version" data-id="' + esc(d.id) + '">版本历史</button><button class="btn btn-ghost btn-sm" data-act="goto" data-route="process" data-dish="' + esc(d.id) + '">去工艺路线</button></div></div>';
    const table = '<form id="bom-form" data-form="bom-save" data-id="' + esc(d.id) + '"><div class="section-head"><div><h2>原料明细</h2><div class="sub">原料需求量(kg) = 单份克重(g) × 计划份数 ÷ 1000；调料不录入</div></div><button type="button" class="btn btn-ghost btn-sm" data-act="bom-add-row">＋ 添加原料</button></div><div class="recipe-bom-row" style="font-size:10px;color:var(--muted);font-weight:700;border-bottom:1px solid var(--line-2)"><span>原料名称</span><span>单份克重</span><span>单位</span><span>备注</span><span></span></div><div id="bom-rows">' + (bomRows || '<div class="empty tight"><p>暂无BOM，请添加原料</p></div>') + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消修改</button><button type="submit" class="btn btn-primary">保存BOM（新版本）</button></div></form>';
    const summary = '<div class="grid grid-3 mt16"><div class="card card-pad-sm"><div class="label tiny-text muted">单份原料合计</div><div style="font-size:22px;font-weight:800">' + (d.bom.some(b => b.perServingG == null) ? '待完善' : round(d.bom.reduce((a, b) => a + num(b.perServingG), 0), 1) + ' g') + '</div></div><div class="card card-pad-sm"><div class="label tiny-text muted">按 10,000 份折算</div><div style="font-size:22px;font-weight:800">' + (d.bom.some(b => b.perServingG == null) ? '待完善' : round(d.bom.reduce((a, b) => a + num(b.perServingG), 0) * 10000 / 1000, 1) + ' kg') + '</div></div><div class="card card-pad-sm"><div class="label tiny-text muted">数据质量</div><div style="font-size:14px;font-weight:700;margin-top:5px">' + (issues.length ? '<span class="text-amber">' + esc(issues.join('；')) + '</span>' : '<span class="text-green">BOM与克重完整</span>') + '</div></div></div>';
    return '<div class="card card-pad">' + meta + table + '</div>' + summary;
  }
  function renderBomDemand() {
    const date = state.date;
    const plans = (DB.plans || []).filter(p => p.date === date && p.status !== '已归档');
    const r = S.bomDemandForPlans(DB, plans);
    const rows = r.items.map(x => '<tr data-search="' + esc(x.name.toLowerCase()) + '"><td class="dish-cell">' + esc(x.name) + '</td><td class="num"><b>' + x.kg + '</b> kg</td><td class="num">' + x.count + '</td></tr>').join('');
    return '<div class="card card-pad"><div class="page-actions" style="justify-content:space-between"><div><h2>每日原料需求汇总</h2><div class="sub">按计划份数折算；不是采购量、不是库存、不是实际消耗</div></div><div class="row"><input class="input sm" type="date" value="' + date + '" data-change="bom-demand-date" style="width:150px"><button class="btn btn-primary btn-sm" data-act="bom-demand-export">导出Excel</button></div></div>' +
      (plans.length ? '<div class="plan-summary"><div class="ps"><b>' + plans.length + '</b><span>计划条目</span></div><div class="ps"><b>' + r.totalKg + '</b><span>原料合计 kg</span></div><div class="ps"><b>' + r.items.length + '</b><span>原料品种</span></div></div>' + (r.missingRows ? '<div class="alert alert-warn"><span class="ai">!</span><div>' + r.missingRows + ' 条原料克重缺失，未计入合计；请到菜品BOM完善。</div></div>' : '') + '<div class="table-wrap mt12"><table class="tbl" data-table><thead><tr><th data-sortable>原料</th><th class="num" data-sortable>计划需求(kg)</th><th class="num" data-sortable>出现条数</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : emptyState('当天没有生产计划', '先到生产计划录入菜品和份数，系统再汇总原料。'));
  }
  act('bom-tab', el => { state.bomTab = el.dataset.tab; render(); });
  act('bom-select', el => { state.dishId = el.dataset.id; state.bomTab = 'detail'; render(); });
  act('bom-add-row', () => { const root = $('#bom-rows'); if (!root) return; if (root.querySelector('.empty')) root.innerHTML = ''; root.insertAdjacentHTML('beforeend', bomRowHTML({})); });
  act('bom-del-row', el => { const row = el.closest('.bom-row'); if (row) row.remove(); });
  act('bom-add-row', () => { const root = $('#bom-rows'); if (!root) return; if (root.querySelector('.empty')) root.innerHTML = ''; root.insertAdjacentHTML('beforeend', bomRowHTML({})); });
  act('bom-demand-date', el => { state.date = el.value; render(); });
  act('bom-demand-export', () => { R.run('bom', DB, { start: state.date, end: state.date }); toast('原料需求Excel已生成'); });
  act('bom-export', () => { if (state.bomTab === 'demand') { R.run('bom', DB, { start: state.date, end: state.date }); } else { R.run('bom', DB, { start: state.date, end: state.date }); } toast('Excel已生成'); });
  forms['bom-save'] = f => {
    const d = dish(f.dataset.id); if (!d) return;
    const rows = $$('.bom-row', f); const next = [];
    rows.forEach(r => {
      const name = r.querySelector('.bom-ing').value.trim(); const g = r.querySelector('.bom-g').value; const note = r.querySelector('.bom-note').value.trim();
      if (!name) return;
      const ing = store.ensureIngredient(name);
      const val = g === '' ? null : Number(g);
      next.push({ id: 'B-' + d.id + '-' + String(next.length + 1).padStart(2, '0'), ingredientId: ing.id, ingredientName: name, perServingG: val, perServingCount: null, raw: val == null ? '待完善' : val + 'g', note });
    });
    d.bom = next; store.bumpBom(d, '手工编辑BOM'); d.status = dishStatus(d); store.audit('修改BOM', d.name + '，' + next.length + '条原料');
    saveDB('BOM已保存并生成新版本'); refresh();
  };
  function openDishForm(id) {
    const d = id ? dish(id) : null;
    openModal({ title: d ? '编辑菜品资料' : '新建菜品', size: 'wide', body: '<form id="dish-form" data-form="dish-save"><input type="hidden" name="id" value="' + esc(id || '') + '">' + '<div class="form-grid cols-3">' +
      field('菜品名称 <span class="req">*</span>', '<input class="input" name="name" value="' + esc(d ? d.name : '') + '" required>') +
      field('班组', '<select class="input" name="group">' + groupOptions(d ? d.group : '主荤') + '</select>') +
      field('状态', '<select class="input" name="status">' + ['可用', '待完善', '不纳入排程'].map(x => '<option ' + (d && d.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>') +
      field('菜品分类', '<input class="input" name="category" value="' + esc(d ? d.category : '主荤') + '">') +
      field('是否不纳入排程', '<label class="check"><input type="checkbox" name="outOfScope" ' + (d && d.outOfScope ? 'checked' : '') + '> 汤品/主食等暂不排程</label>', '', true) +
      field('备注', '<textarea class="input" name="note">' + esc(d ? d.note : '') + '</textarea>', '', true) + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存</button></div></form>' });
  }
  act('bom-new', () => openDishForm(null));
  act('bom-edit-dish', el => openDishForm(el.dataset.id));
  forms['dish-save'] = f => {
    const fd = new FormData(f); const id = fd.get('id'); let d = id ? dish(id) : null;
    const name = String(fd.get('name') || '').trim(); if (!name) throw new Error('菜品名称不能为空');
    if (!d) {
      d = { id: 'D' + String((DB.dishes || []).length + 1).padStart(3, '0'), name, displayName: name, group: fd.get('group'), category: fd.get('category'), status: fd.get('status'), outOfScope: fd.get('outOfScope') === 'on', bomVersion: 1, processVersion: 1, bom: [], steps: [], bomSnapshots: [], processSnapshots: [], sourceOccurrences: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), note: fd.get('note') };
      DB.dishes.push(d);
    } else {
      d.name = name; d.displayName = name; d.group = fd.get('group'); d.category = fd.get('category'); d.outOfScope = fd.get('outOfScope') === 'on'; d.status = fd.get('status'); d.note = fd.get('note'); d.updatedAt = new Date().toISOString();
      if (d.outOfScope) d.status = '不纳入排程';
    }
    store.audit(d.id ? '编辑菜品' : '新建菜品', name); saveDB('菜品资料已保存'); closeModal(); state.dishId = d.id; refresh();
  };
  act('bom-version', el => {
    const d = dish(el.dataset.id); if (!d) return;
    const snaps = d.bomSnapshots || [];
    openModal({ title: 'BOM版本历史 · ' + d.name, subtitle: '当前 v' + d.bomVersion + '，保留最近20个版本；历史归档计划仍使用归档时快照', size: 'wide', body: snaps.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>版本</th><th>时间</th><th>原料数</th><th>说明</th><th></th></tr></thead><tbody>' + snaps.map(s => '<tr><td>v' + s.version + '</td><td>' + esc(fmtDT(s.at)) + '</td><td>' + (s.bom || []).length + '</td><td>' + esc(s.note || '') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="bom-restore" data-id="' + esc(d.id) + '" data-version="' + s.version + '">恢复此版本</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty tight"><p>还没有历史版本。保存BOM后会形成版本。</p></div>' });
  });
  act('bom-restore', async el => {
    const d = dish(el.dataset.id); const v = Number(el.dataset.version); const snap = (d.bomSnapshots || []).find(s => s.version === v); if (!snap) return;
    const ok = await confirmDialog({ title: '恢复BOM版本', message: '将 ' + d.name + ' 的BOM恢复为 v' + v + '。当前BOM会先形成新版本记录，不会丢失。', confirmText: '恢复' }); if (!ok) return;
    d.bom = JSON.parse(JSON.stringify(snap.bom)); store.bumpBom(d, '恢复自v' + v); d.status = dishStatus(d); store.audit('恢复BOM版本', d.name + ' ← v' + v); saveDB('BOM已恢复'); closeModal(); refresh();
  });
  act('bom-print', () => window.print());


  const OP_LIST = ['焯水', '滑油', '炒制', '炸制', '蒸制', '煮汁', '煮制', '焖制', '搅拌', '装盘', '上架', '分割', '淋汁', '煲汤', '主食'];
  function stepDepNames(d, s) { return (s.dependsOn || []).map(id => { const x = (d.steps || []).find(y => y.id === id); return x ? x.name : ''; }).filter(Boolean).join('、'); }
  function renderProcess() {
    const d = dish(state.processDishId) || (DB.dishes || [])[0] || null;
    if (d && !state.processDishId) state.processDishId = d.id;
    const head = '<div class="page-head"><div><div class="lead">工序按“实际处理原料重量”分批，支持并行、分批和汇合依赖；原始标准工时优先保留，缺失工时只标记待完善，不编造。</div></div><div class="page-actions"><button class="btn btn-ghost btn-sm" data-act="process-export">导出工艺批次表</button></div></div>';
    const list = (DB.dishes || []).map(x => '<div class="dish-item ' + (d && d.id === x.id ? 'active' : '') + '" data-act="process-select" data-id="' + esc(x.id) + '" data-search="' + esc((x.name + ' ' + x.group).toLowerCase()) + '"><div class="di-main"><div class="di-name">' + esc(x.name) + '</div><div class="di-sub">' + x.steps.length + ' 道工序 · ' + x.group + '</div></div><span class="di-badge">' + statusBadge(x.status) + '</span></div>').join('');
    const detail = d ? renderProcessDetail(d) : emptyState('还没有菜品', '先建立菜品BOM，再配置工艺路线。');
    return head + '<div class="master-layout"><div class="card card-pad-sm"><div class="table-toolbar"><div class="search" style="flex:1"><input class="input" placeholder="搜索菜品…" oninput="PMC.app.filterProcessList(this.value)"></div></div><div class="dish-list">' + list + '</div></div><div>' + detail + '</div></div>';
  }
  function renderProcessDetail(d) {
    const qty = state.processQty || 1000;
    const rows = (d.steps || []).map((s, i) => {
      let bp = { weightKg: null, batches: 0, cap: 25 };
      try { bp = S.batchPlan(DB, d, s, qty); } catch (e) { }
      const steam = d.name === '蒸水蛋' && s.operation === '蒸制';
      const info = steam ? S.steamInfo(DB, d, qty) : null;
      const weight = steam ? (info.trays + '盘 / ' + info.racks + '架') : (bp.weightKg == null ? '待完善' : bp.weightKg + 'kg');
      const batches = steam ? (info.cabinets == null ? '待配置' : info.cabinets + '柜') : (bp.batches || '—');
      return '<div class="step-row ' + (s.durationMin == null ? 'pending' : '') + '" data-search="' + esc((s.name + ' ' + s.operation).toLowerCase()) + '"><span class="idx">' + (i + 1) + '</span><div class="sname">' + esc(s.name) + '<small>' + esc(s.operation) + ' · ' + esc(s.phase === 'prep' ? '预处理' : s.phase === 'vegprep' ? '素菜预处理' : '出餐/熟制') + '</small></div><div>' + (s.durationMin == null ? '<span class="text-amber">待完善</span>' : s.durationMin + ' 分钟/批') + '</div><div>' + esc(weight) + '</div><div>' + esc(batches) + '</div><div class="small">' + ((s.dependsOn || []).length ? '前置：' + esc(stepDepNames(d, s)) : '<span class="muted">无前置</span>') + '<div class="steprow-help">设备：' + esc(s.equipmentType || '辅助台') + ' · ' + (s.peoplePerBatch || 1) + '人/批</div></div><div class="actions"><button class="btn btn-xs btn-ghost" data-act="process-up" data-id="' + esc(s.id) + '">↑</button><button class="btn btn-xs btn-ghost" data-act="process-down" data-id="' + esc(s.id) + '">↓</button><button class="btn btn-xs btn-ghost" data-act="process-edit" data-id="' + esc(s.id) + '">编辑</button><button class="btn btn-xs btn-danger-soft" data-act="process-del" data-id="' + esc(s.id) + '">删</button></div></div>';
    }).join('');
    const meta = '<div class="recipe-head"><div class="recipe-avatar">⇄</div><div style="flex:1"><div class="recipe-title">' + esc(d.name) + ' · 工艺路线</div><div class="recipe-meta">' + statusBadge(d.status) + '<span>' + esc(d.group) + '</span><span>工序 v' + d.processVersion + '</span><span>' + d.steps.length + ' 道工序</span>' + (d.steps.some(s => s.durationMin == null) ? '<span class="text-amber">存在待完善工时</span>' : '') + '</div></div><div class="row"><button class="btn btn-ghost btn-sm" data-act="process-add" data-id="' + esc(d.id) + '">＋ 添加工序</button><button class="btn btn-ghost btn-sm" data-act="process-version" data-id="' + esc(d.id) + '">版本历史</button></div></div>';
    const demo = '<div class="card card-pad-sm mt12"><div class="row between"><div><b class="small">批次试算</b><div class="tiny-text muted">按当前菜品和计划份数试算每道工序实际处理重量</div></div><div class="row"><span class="small muted">计划份数</span><input class="input sm" type="number" min="1" style="width:100px" value="' + qty + '" data-change="process-qty"><span class="small muted">份</span></div></div></div>';
    return '<div class="card card-pad">' + meta + demo + '<div class="step-row" style="font-size:10px;color:var(--muted);font-weight:700;border-bottom:1px solid var(--line-2);grid-template-columns:34px minmax(110px,1.2fr) 86px 76px 74px minmax(120px,1.3fr) 74px"><span>#</span><span>工序</span><span>工时</span><span>处理重量</span><span>批次数</span><span>依赖 / 设备</span><span>操作</span></div>' + (rows || '<div class="empty tight"><p>暂无工序，请添加工序或检查Excel导入。</p></div>') + '</div><div class="alert alert-info mt12"><span class="ai">i</span><div><b>批次规则：</b>普通锅每批25kg；每道工序按投料范围计算，不拿整道菜总重量套所有工序。蒸蛋按36个/盘、36盘/架、每柜蒸架数换算，07:00前不蒸制。</div></div>';
  }
  function openStepForm(d, step) {
    const isNew = !step; step = step || { name: '', operation: '焯水', phase: 'prep', durationMin: null, peoplePerBatch: 1, equipmentType: 'M', inputRule: 'all', dependsOn: [], note: '' };
    const others = (d.steps || []).filter(s => s.id !== step.id);
    const customNames = step.inputRule && step.inputRule.startsWith('ingredient:') ? step.inputRule.slice(11).split('|') : [];
    const ingChecks = (d.bom || []).map(b => '<label class="check"><input type="checkbox" name="ingredients" value="' + esc(b.ingredientName) + '" ' + (customNames.includes(b.ingredientName) ? 'checked' : '') + '> ' + esc(b.ingredientName) + '</label>').join('');
    const depChecks = others.map(s => '<label class="check"><input type="checkbox" name="deps" value="' + esc(s.id) + '" ' + ((step.dependsOn || []).includes(s.id) ? 'checked' : '') + '> ' + esc(s.order + '. ' + s.name) + '</label>').join('');
    openModal({ title: isNew ? '添加工序' : '编辑工序', subtitle: d.name + ' · 拖动顺序可用上下箭头调整', size: 'wide', body: '<form id="step-form" data-form="step-save" data-dish="' + esc(d.id) + '" data-step="' + esc(step.id || '') + '"><div class="form-grid cols-3">' +
      field('工序名称 <span class="req">*</span>', '<input class="input" name="name" value="' + esc(step.name) + '" required>') +
      field('工序类型', '<select class="input" name="operation">' + OP_LIST.map(x => '<option ' + (step.operation === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>') +
      field('阶段', '<select class="input" name="phase"><option value="prep" ' + (step.phase === 'prep' ? 'selected' : '') + '>预处理（可04:00起）</option><option value="vegprep" ' + (step.phase === 'vegprep' ? 'selected' : '') + '>素菜预处理</option><option value="cook" ' + (step.phase === 'cook' ? 'selected' : '') + '>出餐/熟制（07:00后）</option></select>') +
      field('标准工时（分钟/批）', '<input class="input" name="durationMin" type="number" min="0" step="0.1" value="' + (step.durationMin == null ? '' : step.durationMin) + '" placeholder="缺失留空">', '原始资料缺失时留空，系统标记待完善') +
      field('单批需要人数', '<input class="input" name="peoplePerBatch" type="number" min="1" step="1" value="' + (step.peoplePerBatch || 1) + '">') +
      field('设备类型', '<select class="input" name="equipmentType"><option value="" ' + (!step.equipmentType ? 'selected' : '') + '>辅助台（不占锅）</option><option value="M" ' + (step.equipmentType === 'M' ? 'selected' : '') + '>M 主荤锅</option><option value="S" ' + (step.equipmentType === 'S' ? 'selected' : '') + '>S 副荤锅</option><option value="V" ' + (step.equipmentType === 'V' ? 'selected' : '') + '>V 素菜锅</option><option value="F" ' + (step.equipmentType === 'F' ? 'selected' : '') + '>F 灵活锅（仅焯水）</option><option value="Z" ' + (step.equipmentType === 'Z' ? 'selected' : '') + '>Z 大蒸柜</option></select>') +
      field('晚餐酱料', '<label class="check"><input type="checkbox" name="earlySauce" ' + (step.earlySauce ? 'checked' : '') + '> 可提前熬制（仅晚餐酱料，10:00后）</label>', '勾选后，晚餐酱料允许10:00—12:00或13:30—16:30熬制；其他工序仍按13:30后') +
      field('投料范围', '<select class="input" name="inputRule" id="input-rule"><option value="all" ' + (step.inputRule === 'all' ? 'selected' : '') + '>全部BOM原料</option><option value="meat" ' + (step.inputRule === 'meat' ? 'selected' : '') + '>仅肉类</option><option value="veg" ' + (step.inputRule === 'veg' ? 'selected' : '') + '>仅素菜/辅料</option><option value="none" ' + (step.inputRule === 'none' ? 'selected' : '') + '>无投料（汁/辅助）</option><option value="custom" ' + (step.inputRule && step.inputRule.startsWith('ingredient:') ? 'selected' : '') + '>指定原料</option></select>') +
      field('备注', '<input class="input" name="note" value="' + esc(step.note || '') + '">', '', true) +
      '</div><div class="hr"></div><div class="grid grid-2"><div class="field"><label>前置工序（可多选）</label><div class="check-grid two">' + (depChecks || '<span class="muted small">暂无其他工序</span>') + '</div></div><div class="field"><label>指定原料（投料范围为“指定原料”时生效）</label><div class="check-grid two">' + (ingChecks || '<span class="muted small">暂无BOM原料</span>') + '</div></div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存工序</button></div></form>' });
  }
  act('process-select', el => { state.processDishId = el.dataset.id; render(); });
  act('process-add', el => { const d = dish(el.dataset.id); if (d) openStepForm(d); });
  act('process-edit', el => { const d = dish(state.processDishId); const s = d && d.steps.find(x => x.id === el.dataset.id); if (d && s) openStepForm(d, s); });
  act('process-del', async el => {
    const d = dish(state.processDishId); const s = d && d.steps.find(x => x.id === el.dataset.id); if (!d || !s) return;
    const ok = await confirmDialog({ title: '删除工序', message: '删除“' + s.name + '”后，其他工序对它的前置依赖也会移除。', danger: true, confirmText: '删除' }); if (!ok) return;
    d.steps = d.steps.filter(x => x.id !== s.id); d.steps.forEach(x => x.dependsOn = (x.dependsOn || []).filter(id => id !== s.id)); renumber(d); store.bumpProcess(d, '删除工序 ' + s.name); d.status = dishStatus(d); saveDB('工序已删除'); refresh();
  });
  act('process-up', el => { const d = dish(state.processDishId); if (!d) return; const i = d.steps.findIndex(x => x.id === el.dataset.id); if (i > 0) { [d.steps[i - 1], d.steps[i]] = [d.steps[i], d.steps[i - 1]]; renumber(d); store.bumpProcess(d, '调整工序顺序'); saveDB('顺序已调整'); refresh(); } });
  act('process-down', el => { const d = dish(state.processDishId); if (!d) return; const i = d.steps.findIndex(x => x.id === el.dataset.id); if (i >= 0 && i < d.steps.length - 1) { [d.steps[i + 1], d.steps[i]] = [d.steps[i], d.steps[i + 1]]; renumber(d); store.bumpProcess(d, '调整工序顺序'); saveDB('顺序已调整'); refresh(); } });
  act('process-qty', el => { state.processQty = Math.max(1, Number(el.value) || 1000); render(); });
  function renumber(d) { d.steps.forEach((s, i) => s.order = i + 1); }
  forms['step-save'] = f => {
    const fd = new FormData(f); const d = dish(f.dataset.dish); if (!d) return;
    const id = f.dataset.step; const isNew = !id;
    const rule = fd.get('inputRule');
    let inputRule = rule;
    if (rule === 'custom') { const names = fd.getAll('ingredients'); if (!names.length) throw new Error('指定原料模式下至少选择一个原料'); inputRule = 'ingredient:' + names.join('|'); }
    const step = isNew ? { id: 'P-' + d.id + '-' + String(d.steps.length + 1).padStart(2, '0'), dishId: d.id, order: d.steps.length + 1, active: true } : d.steps.find(x => x.id === id);
    if (!step) return;
    step.name = String(fd.get('name') || '').trim(); step.sourceName = step.sourceName || step.name; step.operation = fd.get('operation'); step.phase = fd.get('phase');
    step.durationMin = fd.get('durationMin') === '' ? null : Number(fd.get('durationMin')); step.peoplePerBatch = Math.max(1, Number(fd.get('peoplePerBatch') || 1));
    step.equipmentType = fd.get('equipmentType') || null; step.inputRule = inputRule; step.note = fd.get('note'); step.earlySauce = fd.get('earlySauce') === 'on';
    step.dependsOn = fd.getAll('deps'); step.durationConfigured = step.durationMin != null;
    if (isNew) d.steps.push(step); renumber(d);
    store.bumpProcess(d, isNew ? '新增工序 ' + step.name : '编辑工序 ' + step.name); d.status = dishStatus(d); store.audit(isNew ? '新增工序' : '编辑工序', d.name + ' / ' + step.name);
    saveDB('工艺已保存'); closeModal(); refresh();
  };
  act('process-version', el => {
    const d = dish(el.dataset.id); if (!d) return;
    const snaps = d.processSnapshots || [];
    openModal({ title: '工艺版本历史 · ' + d.name, size: 'wide', body: snaps.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>版本</th><th>时间</th><th>工序数</th><th>说明</th><th></th></tr></thead><tbody>' + snaps.map(s => '<tr><td>v' + s.version + '</td><td>' + esc(fmtDT(s.at)) + '</td><td>' + (s.steps || []).length + '</td><td>' + esc(s.note || '') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="process-restore" data-id="' + esc(d.id) + '" data-version="' + s.version + '">恢复此版本</button></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty tight"><p>暂无历史版本。</p></div>' });
  });
  act('process-restore', async el => {
    const d = dish(el.dataset.id); const v = Number(el.dataset.version); const snap = (d.processSnapshots || []).find(s => s.version === v); if (!snap) return;
    const ok = await confirmDialog({ title: '恢复工艺版本', message: '将 ' + d.name + ' 的工艺恢复为 v' + v + '。当前工艺会先记录为新版本。', confirmText: '恢复' }); if (!ok) return;
    d.steps = JSON.parse(JSON.stringify(snap.steps)); store.bumpProcess(d, '恢复自v' + v); d.status = dishStatus(d); saveDB('工艺已恢复'); closeModal(); refresh();
  });
  act('process-export', () => { R.run('process', DB, { date: state.date }); toast('工序批次Excel已生成'); });


  /* ---------- people ---------- */
  function renderPeople() {
    const head = '<div class="page-head"><div><div class="lead">人员数量与锅位数量独立管理；员工只能在所属班次内排班，机动人员按技能支援，不默认所有锅位都会操作。</div></div><div class="page-actions"><div class="segmented"><button class="' + (state.peopleTab === 'employees' ? 'active' : '') + '" data-act="people-tab" data-tab="employees">员工档案</button><button class="' + (state.peopleTab === 'shifts' ? 'active' : '') + '" data-act="people-tab" data-tab="shifts">班次管理</button><button class="' + (state.peopleTab === 'load' ? 'active' : '') + '" data-act="people-tab" data-tab="load">人员负荷</button></div><button class="btn btn-primary btn-sm" data-act="person-add">＋ 新增员工</button><button class="btn btn-ghost btn-sm" data-act="people-export">导出负荷Excel</button></div></div>';
    if (state.peopleTab === 'shifts') return head + renderShifts();
    if (state.peopleTab === 'load') return head + renderPeopleLoad();
    const emps = (DB.employees || []).slice().sort((a, b) => String(a.group).localeCompare(String(b.group)) || String(a.shiftId).localeCompare(String(b.shiftId)) || String(a.code).localeCompare(String(b.code)));
    return head + '<div class="table-toolbar"><div class="search"><input class="input" placeholder="搜索姓名/工号/班组…" data-table-search></div><select class="filter" data-table-filter="group" data-live-filter><option value="">全部班组</option>' + (DB.settings.groups || []).map(g => '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>').join('') + '</select><select class="filter" data-table-filter="shift" data-live-filter><option value="">全部班次</option>' + (DB.shifts || []).map(s => '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>').join('') + '</select><span class="spacer"></span><span class="tiny-text muted">共 ' + emps.length + ' 人 · 早班 ' + emps.filter(e => e.shiftId === 'SH-EARLY').length + ' · 白班 ' + emps.filter(e => e.shiftId === 'SH-MID').length + '</span></div>' +
      '<div class="table-wrap"><table class="tbl table-people" data-table><thead><tr><th data-sortable>工号</th><th data-sortable>姓名</th><th data-sortable>班组</th><th data-sortable>班次</th><th data-sortable>机动</th><th>设备</th><th>技能工序</th><th>兼岗</th><th data-sortable>状态</th><th class="actions">操作</th></tr></thead><tbody>' + emps.map(e => {
        const sh = (DB.shifts || []).find(x => x.id === e.shiftId);
        return '<tr data-filter-group="' + esc(e.group) + '" data-filter-shift="' + esc(sh ? sh.name : '') + '" data-search="' + esc([e.code, e.name, e.group, sh ? sh.name : '', (e.skills || []).join(' ')].join(' ')).toLowerCase() + '"><td class="mono">' + esc(e.code) + '</td><td><b>' + esc(e.name) + '</b><div class="subline">' + esc(e.note || '') + '</div></td><td>' + esc(e.group) + '</td><td>' + esc(sh ? sh.name : '未设班次') + '</td><td>' + (e.mobile ? badge('机动', 'orange') : '<span class="muted">—</span>') + '</td><td class="small">' + esc((e.equipmentTypes || []).join('、')) + '</td><td class="small truncate" title="' + esc((e.skills || []).join('、')) + '">' + esc((e.skills || []).slice(0, 5).join('、') + ((e.skills || []).length > 5 ? ' 等' : '')) + '</td><td>' + (e.canCrossGroup ? '可' : '—') + '</td><td>' + (e.active === false ? badge('停用', 'gray') : badge('在岗', 'green')) + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="person-edit" data-id="' + esc(e.id) + '">编辑</button><button class="btn btn-xs btn-ghost" data-act="person-toggle" data-id="' + esc(e.id) + '">' + (e.active === false ? '启用' : '停用') + '</button></td></tr>';
      }).join('') + '</tbody></table></div><div class="alert alert-info mt12"><span class="ai">i</span><div>主荤组10人包含机动人员，不等于10口锅；系统按技能和班次分配，不把剩余人员强行填满锅位。</div></div>';
  }
  function renderShifts() {
    return '<div class="table-toolbar"><div class="spacer"></div><button class="btn btn-primary btn-sm" data-act="shift-add">＋ 新增班次</button></div><div class="table-wrap"><table class="tbl"><thead><tr><th>班次</th><th>开始</th><th>结束</th><th>休息</th><th>人数</th><th>说明</th><th class="actions">操作</th></tr></thead><tbody>' + (DB.shifts || []).map(s => {
      const n = (DB.employees || []).filter(e => e.shiftId === s.id && e.active !== false).length;
      return '<tr><td><b>' + esc(s.name) + '</b></td><td class="mono">' + esc(s.start) + '</td><td class="mono">' + esc(s.end) + '</td><td class="mono">' + esc(s.breakStart) + '—' + esc(s.breakEnd) + '</td><td>' + n + '</td><td class="small">' + esc(s.note || '') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="shift-edit" data-id="' + esc(s.id) + '">编辑</button><button class="btn btn-xs btn-danger-soft" data-act="shift-del" data-id="' + esc(s.id) + '">删除</button></td></tr>';
    }).join('') + '</tbody></table></div><div class="alert alert-warn mt12"><span class="ai">!</span><div>早班 04:00—12:00，白班 07:00—16:30。同一员工只能属于一个班次；12:00—13:30 不安排生产。修改班次时间会影响排程可用窗口。</div></div>';
  }
  function renderPeopleLoad() {
    const date = state.date; const tasks = dateTasks(date).filter(t => t.startMin != null);
    const rows = (DB.employees || []).filter(e => e.active !== false).map(e => {
      const ts = tasks.filter(t => t.employeeId === e.id); const used = ts.reduce((a, t) => a + (t.endMin - t.startMin), 0);
      const sr = (DB.shifts || []).find(s => s.id === e.shiftId); const avail = sr ? (S.hhmm(sr.end) - S.hhmm(sr.start) - Math.max(0, S.hhmm(sr.breakEnd) - S.hhmm(sr.breakStart))) : 480;
      return { e, ts, used, avail, rate: avail ? Math.round(used / avail * 100) : 0 };
    }).sort((a, b) => b.rate - a.rate);
    return '<div class="table-toolbar"><div class="row"><input class="input sm" type="date" value="' + date + '" data-change="people-load-date" style="width:150px"><span class="small muted">按已排程任务统计；未排程计划不计入。</span></div><div class="spacer"></div><span class="tiny-text muted">' + tasks.length + ' 个已排任务</span></div><div class="grid grid-3">' + rows.map(x => '<div class="card card-pad-sm"><div class="row between"><div><b>' + esc(x.e.name) + '</b><div class="tiny-text muted">' + esc(x.e.group) + ' · ' + esc((DB.shifts.find(s => s.id === x.e.shiftId) || {}).name || '') + (x.e.mobile ? ' · 机动' : '') + '</div></div><span class="badge ' + (x.rate > 90 ? 'badge-red' : x.rate > 70 ? 'badge-amber' : 'badge-green') + '">' + x.rate + '%</span></div><div class="bar-track mt8"><i class="' + (x.rate > 90 ? 'bad' : x.rate > 70 ? 'warn' : '') + '" style="width:' + clamp(x.rate, 0, 100) + '%"></i></div><div class="row between mt8 tiny-text muted"><span>' + x.ts.length + ' 项任务</span><span>' + x.used + ' / ' + x.avail + ' 分钟</span></div><div class="tiny-text muted mt8">' + esc(Array.from(new Set(x.ts.map(t => t.operation))).join('、') || '无任务') + '</div></div>').join('') + '</div>';
  }
  act('people-tab', el => { state.peopleTab = el.dataset.tab; render(); });
  act('people-load-date', el => { state.date = el.value; render(); });
  act('people-export', () => { R.run('employeeLoad', DB, { date: state.date }); toast('人员负荷Excel已生成'); });
  function openPersonForm(id) {
    const e = id ? employee(id) : null;
    const groups = (DB.settings.groups || []).map(g => g.name);
    openModal({ title: e ? '编辑员工' : '新增员工', size: 'wide', body: '<form id="person-form" data-form="person-save"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="form-grid cols-3">' +
      field('工号 <span class="req">*</span>', '<input class="input" name="code" value="' + esc(e ? e.code : '') + '" required>') +
      field('姓名 <span class="req">*</span>', '<input class="input" name="name" value="' + esc(e ? e.name : '') + '" required>') +
      field('班组', '<select class="input" name="group">' + groups.map(g => '<option ' + (e && e.group === g ? 'selected' : '') + '>' + esc(g) + '</option>').join('') + '</select>') +
      field('班次', '<select class="input" name="shiftId">' + (DB.shifts || []).map(s => '<option value="' + esc(s.id) + '" ' + (e && e.shiftId === s.id ? 'selected' : '') + '>' + esc(s.name + ' ' + s.start + '—' + s.end) + '</option>').join('') + '</select>') +
      field('机动人员', '<label class="check"><input type="checkbox" name="mobile" ' + (e && e.mobile ? 'checked' : '') + '> 可承担拉料、辅助、灵活锅等机动任务</label>') +
      field('可兼岗', '<label class="check"><input type="checkbox" name="canCrossGroup" ' + (e && e.canCrossGroup ? 'checked' : '') + '> 允许跨班组支援</label>') +
      field('在岗状态', '<label class="check"><input type="checkbox" name="active" ' + (!e || e.active !== false ? 'checked' : '') + '> 当前在岗</label>') +
      field('备注', '<input class="input" name="note" value="' + esc(e ? e.note : '') + '">', '', true) +
      '</div><div class="hr"></div><div class="grid grid-2"><div class="field"><label>可执行工序技能</label><div class="check-grid three">' + OP_LIST.map(op => '<label class="check"><input type="checkbox" name="skills" value="' + esc(op) + '" ' + (e && (e.skills || []).includes(op) ? 'checked' : '') + '> ' + esc(op) + '</label>').join('') + '</div></div><div class="field"><label>可操作设备类型</label><div class="check-grid two">' + [{ id: 'M', n: 'M 主荤锅' }, { id: 'S', n: 'S 副荤锅' }, { id: 'V', n: 'V 素菜锅' }, { id: 'F', n: 'F 灵活锅' }, { id: 'Z', n: 'Z 大蒸柜' }].map(x => '<label class="check"><input type="checkbox" name="equipmentTypes" value="' + x.id + '" ' + (e && (e.equipmentTypes || []).includes(x.id) ? 'checked' : '') + '> ' + x.n + '</label>').join('') + '</div></div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存员工</button></div></form>' });
  }
  act('person-add', () => openPersonForm(null));
  act('person-edit', el => openPersonForm(el.dataset.id));
  forms['person-save'] = f => {
    const fd = new FormData(f); const id = fd.get('id'); let e = id ? employee(id) : null;
    const code = String(fd.get('code') || '').trim(); const name = String(fd.get('name') || '').trim(); if (!code || !name) throw new Error('工号和姓名不能为空');
    if (!e) {
      if ((DB.employees || []).some(x => x.code === code)) throw new Error('工号已存在');
      e = { id: uid('E'), code, name, group: fd.get('group'), shiftId: fd.get('shiftId'), active: true, mobile: false, canCrossGroup: false, skills: [], equipmentTypes: [], note: '' };
      DB.employees.push(e);
    }
    e.code = code; e.name = name; e.group = fd.get('group'); e.shiftId = fd.get('shiftId'); e.mobile = fd.get('mobile') === 'on'; e.canCrossGroup = fd.get('canCrossGroup') === 'on'; e.active = fd.get('active') === 'on'; e.note = fd.get('note');
    e.skills = fd.getAll('skills'); e.equipmentTypes = fd.getAll('equipmentTypes');
    store.audit('保存员工', e.code + ' ' + e.name); saveDB('员工资料已保存'); closeModal(); refresh();
  };
  act('person-toggle', async el => {
    const e = employee(el.dataset.id); if (!e) return; const n = e.active === false;
    const ok = await confirmDialog({ title: n ? '启用员工' : '停用员工', message: (n ? '启用 ' : '停用 ') + e.name + '。' + (!n ? '停用后不会参与新排程，已有任务保留。' : ''), confirmText: n ? '启用' : '停用', danger: !n }); if (!ok) return;
    e.active = n; store.audit(n ? '启用员工' : '停用员工', e.name); saveDB('员工状态已更新'); refresh();
  });
  act('shift-add', () => openShiftForm(null));
  act('shift-edit', el => openShiftForm(el.dataset.id));
  function openShiftForm(id) {
    const s = id ? (DB.shifts || []).find(x => x.id === id) : null;
    openModal({ title: s ? '编辑班次' : '新增班次', size: 'narrow', body: '<form id="shift-form" data-form="shift-save"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="form-grid">' +
      field('班次名称', '<input class="input" name="name" value="' + esc(s ? s.name : '') + '" required>') +
      field('开始', '<input class="input" type="time" name="start" value="' + esc(s ? s.start : '04:00') + '" required>') +
      field('结束', '<input class="input" type="time" name="end" value="' + esc(s ? s.end : '12:00') + '" required>') +
      field('休息开始', '<input class="input" type="time" name="breakStart" value="' + esc(s ? s.breakStart : '12:00') + '">') +
      field('休息结束', '<input class="input" type="time" name="breakEnd" value="' + esc(s ? s.breakEnd : '12:00') + '">') +
      field('说明', '<input class="input" name="note" value="' + esc(s ? s.note : '') + '">', '', true) + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存</button></div></form>' });
  }
  forms['shift-save'] = f => {
    const fd = new FormData(f); const id = fd.get('id'); let s = id ? DB.shifts.find(x => x.id === id) : null;
    if (!s) { s = { id: uid('SH'), name: '', start: '', end: '', breakStart: '', breakEnd: '', note: '', active: true }; DB.shifts.push(s); }
    s.name = fd.get('name'); s.start = fd.get('start'); s.end = fd.get('end'); s.breakStart = fd.get('breakStart'); s.breakEnd = fd.get('breakEnd'); s.note = fd.get('note');
    if (S.hhmm(s.end) <= S.hhmm(s.start)) throw new Error('结束时间必须晚于开始时间');
    saveDB('班次已保存'); closeModal(); refresh();
  };
  act('shift-del', async el => {
    const s = DB.shifts.find(x => x.id === el.dataset.id); if (!s) return;
    if ((DB.employees || []).some(e => e.shiftId === s.id)) throw new Error('该班次仍有员工，不能删除');
    if (!await confirmDialog({ title: '删除班次', message: '删除班次 ' + s.name + '？', danger: true, confirmText: '删除' })) return;
    DB.shifts = DB.shifts.filter(x => x.id !== s.id); saveDB('班次已删除'); refresh();
  });

  /* ---------- equipment ---------- */
  function renderEquipment() {
    const typeOrder = { M: 1, S: 2, V: 3, F: 4, Z: 5 };
    const eqs = (DB.equipment || []).slice().sort((a, b) => (typeOrder[a.type] || 9) - (typeOrder[b.type] || 9) || String(a.code).localeCompare(String(b.code)));
    const steam = DB.settings.steam || {};
    const zlist = (DB.equipment || []).filter(e => e.type === 'Z');
    const head = '<div class="page-head"><div><div class="lead">主荤锅6口、副荤锅5口、素菜锅5口、灵活锅4口、大蒸柜4台；每口锅同一时间只能执行一项任务，素菜锅绝不外借。</div></div><div class="page-actions"><button class="btn btn-primary btn-sm" data-act="equipment-add">＋ 新增设备</button><button class="btn btn-ghost btn-sm" data-act="equipment-export">导出设备负荷</button></div></div>';
    const steamCard = '<div class="card card-pad-sm mb16"><div class="section-head"><div><h3>大蒸柜参数（必须现场确认）</h3><div class="sub">原资料未提供每台蒸柜可放蒸架数；未填写前系统不排蒸制，避免擅自假设。</div></div>' + (steam.shelvesPerCabinet ? badge('已配置', 'green') : badge('待配置', 'red')) + '</div><form id="steam-form" data-form="steam-save" class="inline-form">' +
      field('每盘蒸蛋个数', '<input class="input sm" type="number" min="1" name="eggsPerTray" value="' + esc(steam.eggsPerTray || 36) + '" style="width:90px">') +
      field('每架盘数', '<input class="input sm" type="number" min="1" name="traysPerShelf" value="' + esc(steam.traysPerShelf || 36) + '" style="width:90px">') +
      field('每柜蒸架数 <span class="req">*</span>', '<input class="input sm" type="number" min="1" name="shelvesPerCabinet" value="' + esc(steam.shelvesPerCabinet || '') + '" placeholder="现场确认" style="width:110px">') +
      field('蒸制分钟', '<input class="input sm" type="number" min="1" name="steamMinutes" value="' + esc(steam.steamMinutes || 6) + '" style="width:80px">') +
      '<button class="btn btn-primary btn-sm" type="submit">保存参数</button></form><div class="tiny-text muted mt8">蒸制计时从上汽后开始，装架/等待上汽不计入6分钟；蒸蛋07:00前绝不蒸制。</div></div>';
    const rows = eqs.map(e => '<tr data-filter-type="' + esc(e.type) + '" data-search="' + esc([e.code, e.name, e.type, (e.operations || []).join(' '), e.status].join(' ')).toLowerCase() + '"><td class="mono"><b>' + esc(e.code) + '</b></td><td>' + esc(e.name) + '</td><td>' + esc(e.type) + '</td><td>' + esc(e.group) + '</td><td class="num">' + esc(e.capacityKg) + ' kg</td><td class="small">' + esc((e.operations || []).join('、')) + '</td><td>' + (e.type === 'Z' ? esc(e.shelvesPerCabinet ? e.shelvesPerCabinet + ' 架/柜' : '待配置') : '—') + '</td><td>' + (e.active === false || e.status === '停用' ? badge('停用', 'red') : badge('可用', 'green')) + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="equipment-edit" data-id="' + esc(e.id) + '">编辑</button><button class="btn btn-xs btn-ghost" data-act="equipment-toggle" data-id="' + esc(e.id) + '">' + (e.active === false || e.status === '停用' ? '启用' : '停用') + '</button></td></tr>').join('');
    return head + steamCard + '<div class="table-toolbar"><div class="search"><input class="input" placeholder="搜索设备编号/类型/工序…" data-table-search></div><select class="filter" data-table-filter="type" data-live-filter><option value="">全部类型</option><option value="M">主荤锅</option><option value="S">副荤锅</option><option value="V">素菜锅</option><option value="F">灵活锅</option><option value="Z">大蒸柜</option></select><span class="spacer"></span><span class="tiny-text muted">' + eqs.length + ' 台设备 · 素菜锅仅限本组素菜</span></div><div class="table-wrap"><table class="tbl" data-table><thead><tr><th data-sortable>编号</th><th data-sortable>名称</th><th data-sortable>类型</th><th>班组</th><th class="num" data-sortable>容量</th><th>允许工序</th><th>蒸柜参数</th><th>状态</th><th class="actions">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div><div class="alert alert-warn mt12"><span class="ai">!</span><div>主荤/副荤锅可做焯水、滑油、炒制、炸制；素菜锅只能生产本组素菜；灵活锅仅限焯水，由机动人员操作。设备能力、数量、容量、停用状态均可修改。</div></div>';
  }
  act('equipment-add', () => openEquipmentForm(null));
  act('equipment-edit', el => openEquipmentForm(el.dataset.id));
  function openEquipmentForm(id) {
    const e = id ? equipment(id) : null;
    openModal({ title: e ? '编辑设备' : '新增设备', size: 'wide', body: '<form id="equipment-form" data-form="equipment-save"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="form-grid cols-3">' +
      field('设备编号 <span class="req">*</span>', '<input class="input" name="code" value="' + esc(e ? e.code : '') + '" required>') +
      field('设备名称', '<input class="input" name="name" value="' + esc(e ? e.name : '') + '">') +
      field('类型', '<select class="input" name="type">' + [{ id: 'M', n: 'M 主荤锅' }, { id: 'S', n: 'S 副荤锅' }, { id: 'V', n: 'V 素菜锅' }, { id: 'F', n: 'F 灵活锅' }, { id: 'Z', n: 'Z 大蒸柜' }].map(x => '<option value="' + x.id + '" ' + (e && e.type === x.id ? 'selected' : '') + '>' + x.n + '</option>').join('') + '</select>') +
      field('班组', '<input class="input" name="group" value="' + esc(e ? e.group : '主荤') + '">') +
      field('单批容量(kg)', '<input class="input" type="number" min="1" step="0.5" name="capacityKg" value="' + esc(e ? e.capacityKg : 25) + '">') +
      field('状态', '<select class="input" name="status">' + ['可用', '停用', '维修'].map(x => '<option ' + (e && e.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select>') +
      field('每柜蒸架数', '<input class="input" type="number" min="1" name="shelvesPerCabinet" value="' + esc(e && e.shelvesPerCabinet ? e.shelvesPerCabinet : '') + '" placeholder="仅蒸柜">') +
      field('备注', '<input class="input" name="note" value="' + esc(e ? e.note : '') + '">', '', true) + '</div><div class="hr"></div><div class="field"><label>允许执行工序</label><div class="check-grid four">' + ['焯水', '滑油', '炒制', '炸制', '蒸制', '煮汁', '煮制', '焖制', '搅拌', '装盘', '上架', '分割', '淋汁'].map(op => '<label class="check"><input type="checkbox" name="operations" value="' + esc(op) + '" ' + (e && (e.operations || []).includes(op) ? 'checked' : '') + '> ' + esc(op) + '</label>').join('') + '</div></div><div class="alert alert-info mt12"><span class="ai">i</span><div>素菜锅若被配置为可做其他工序，排程仍会强制拒绝非素菜任务；灵活锅只允许焯水。</div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存设备</button></div></form>' });
  }
  forms['equipment-save'] = f => {
    const fd = new FormData(f); const id = fd.get('id'); let e = id ? equipment(id) : null;
    const code = String(fd.get('code') || '').trim(); if (!code) throw new Error('设备编号不能为空'); if (!e && (DB.equipment || []).some(x => x.code === code)) throw new Error('设备编号已存在');
    if (!e) { e = { id: 'EQ-' + code, code, name: '', type: 'M', group: '主荤', capacityKg: 25, operations: [], status: '可用', active: true, note: '', steam: false, shelvesPerCabinet: null, traysPerShelf: 36, eggsPerTray: 36, steamMinutes: 6 }; DB.equipment.push(e); }
    e.code = code; e.name = fd.get('name') || code; e.type = fd.get('type'); e.group = fd.get('group') || ''; e.capacityKg = Number(fd.get('capacityKg') || 25); e.status = fd.get('status'); e.active = e.status === '可用'; e.note = fd.get('note'); e.operations = fd.getAll('operations'); e.shelvesPerCabinet = fd.get('shelvesPerCabinet') ? Number(fd.get('shelvesPerCabinet')) : null;
    if (e.type === 'Z') { e.steam = true; e.traysPerShelf = Number(DB.settings.steam.traysPerShelf || 36); e.eggsPerTray = Number(DB.settings.steam.eggsPerTray || 36); e.steamMinutes = Number(DB.settings.steam.steamMinutes || 6); }
    if (e.type === 'Z' && e.shelvesPerCabinet) { DB.settings.steam.shelvesPerCabinet = e.shelvesPerCabinet; DB.equipment.filter(x => x.type === 'Z').forEach(x => x.shelvesPerCabinet = e.shelvesPerCabinet); }
    store.audit('保存设备', code); saveDB('设备已保存'); closeModal(); refresh();
  };
  act('equipment-toggle', async el => {
    const e = equipment(el.dataset.id); if (!e) return; const n = e.active === false || e.status === '停用';
    const ok = await confirmDialog({ title: n ? '启用设备' : '停用设备', message: (n ? '启用 ' : '停用 ') + e.code + '。' + (!n ? '停用后不再参与新排程，已存在任务保留。' : ''), confirmText: n ? '启用' : '停用', danger: !n }); if (!ok) return;
    e.active = n; e.status = n ? '可用' : '停用'; store.audit(n ? '启用设备' : '停用设备', e.code); saveDB('设备状态已更新'); refresh();
  });
  forms['steam-save'] = f => {
    const fd = new FormData(f); const shelves = Number(fd.get('shelvesPerCabinet') || 0);
    DB.settings.steam.eggsPerTray = Number(fd.get('eggsPerTray') || 36); DB.settings.steam.traysPerShelf = Number(fd.get('traysPerShelf') || 36); DB.settings.steam.steamMinutes = Number(fd.get('steamMinutes') || 6); DB.settings.steam.shelvesPerCabinet = shelves || null;
    DB.equipment.filter(e => e.type === 'Z').forEach(e => { e.shelvesPerCabinet = shelves || null; e.traysPerShelf = DB.settings.steam.traysPerShelf; e.eggsPerTray = DB.settings.steam.eggsPerTray; e.steamMinutes = DB.settings.steam.steamMinutes; });
    store.audit('保存蒸柜参数', '每柜蒸架数=' + (shelves || '未配置')); saveDB(shelves ? '蒸柜参数已保存' : '已清空蒸架数，蒸制任务将不排程'); refresh();
  };
  act('open-steam-config', () => { location.hash = '#/equipment'; setTimeout(() => { const f = $('#steam-form'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120); });
  act('equipment-export', () => { R.run('equipmentLoad', DB, { date: state.date }); toast('设备负荷Excel已生成'); });


  /* ---------- schedule ---------- */
  function currentSchedule(date) {
    const tasks = dateTasks(date);
    const plans = (DB.plans || []).filter(p => p.date === date && p.status !== '已归档');
    const scheduled = tasks.filter(t => t.startMin != null);
    const unscheduled = tasks.filter(t => t.startMin == null);
    const late = scheduled.filter(t => t.late);
    const lastRun = (DB.scheduleRuns || []).find(r => r.date === date);
    let warnings = (state.schedResult && state.schedResult.date === date) ? state.schedResult.warnings : (lastRun ? lastRun.warnings || [] : []);
    if (!(DB.settings.steam.shelvesPerCabinet)) warnings = [{ level: 'error', code: 'STEAM_CONFIG', title: '大蒸柜每架数未配置', detail: '蒸制任务不会排程。请到设备管理填写。' }].concat(warnings);
    const conflicts = S.validateTasks(DB, date, scheduled);
    return { tasks, plans, scheduled, unscheduled, late, warnings, lastRun, conflicts, result: state.schedResult && state.schedResult.date === date ? state.schedResult : null };
  }
  function renderSchedule() {
    const date = state.date;
    const cs = currentSchedule(date);
    const totalQty = cs.plans.reduce((a, p) => a + num(p.quantity), 0);
    const head = '<div class="page-head"><div><div class="lead">按批次级任务排程：先BOM，再工序实际重量/批次数，再依赖、设备能力、员工技能、班次与出餐截止；排不出来会明确说明原因。</div></div><div class="page-actions"><input class="input sm" type="date" value="' + date + '" data-change="schedule-date" style="width:150px"><button class="btn btn-ghost btn-sm" data-act="schedule-clear">清除未开始任务</button><button class="btn btn-orange btn-sm" data-act="schedule-run">⚙ 生成 / 重新排程</button></div></div>';
    const steamWarn = !(DB.settings.steam.shelvesPerCabinet) ? '<div class="alert alert-error"><span class="ai">!</span><div><b>蒸制排程被阻断：</b>大蒸柜每柜蒸架数未配置。系统不会猜测，其他锅位任务仍可排。<button class="link-btn" data-act="open-steam-config">去配置 →</button></div></div>' : '';
    if (!cs.plans.length) return head + steamWarn + emptyState('这一天还没有生产计划', '先到生产计划录入菜品与份数，再生成员工、锅位、时间段任务。', '<button class="btn btn-primary" data-act="goto" data-route="plans">去录入计划</button>');
    const kpis = '<div class="grid grid-4 mb16">' + kpi('计划份数', totalQty.toLocaleString(), cs.plans.length + ' 条计划', 'orange') + kpi('已排任务', cs.scheduled.length, cs.scheduled.length + ' 个批次任务', '') + kpi('未排任务', cs.unscheduled.length, cs.unscheduled.length ? '查看失败原因' : '全部已安排', cs.unscheduled.length ? 'red' : 'blue') + kpi('超截止', cs.late.length, cs.conflicts.filter(c => c.code === 'LATE').length + ' 项延迟冲突', cs.late.length ? 'red' : '') + '</div>';
    const tabs = '<div class="tabs"><button class="' + (state.schedTab === 'overview' ? 'active' : '') + '" data-act="sched-tab" data-tab="overview">排程总览</button><button class="' + (state.schedTab === 'tasks' ? 'active' : '') + '" data-act="sched-tab" data-tab="tasks">任务清单 <span class="count">' + cs.tasks.length + '</span></button><button class="' + (state.schedTab === 'equipment' ? 'active' : '') + '" data-act="sched-tab" data-tab="equipment">锅位甘特</button><button class="' + (state.schedTab === 'employees' ? 'active' : '') + '" data-act="sched-tab" data-tab="employees">人员甘特</button><button class="' + (state.schedTab === 'warnings' ? 'active' : '') + '" data-act="sched-tab" data-tab="warnings">预警与冲突 <span class="count">' + cs.warnings.length + '</span></button></div>';
    let body = '';
    if (state.schedTab === 'tasks') body = renderScheduleTasks(cs);
    else if (state.schedTab === 'equipment') body = renderGantt('equipment', cs.tasks);
    else if (state.schedTab === 'employees') body = renderGantt('employee', cs.tasks);
    else if (state.schedTab === 'warnings') body = renderScheduleWarnings(cs);
    else body = renderScheduleOverview(cs);
    return head + steamWarn + kpis + tabs + body;
  }
  function renderScheduleOverview(cs) {
    const warnings = cs.warnings;
    const warnHTML = warnings.length ? '<div class="card card-pad"><div class="section-head"><div><h2>排程提示</h2><div class="sub">排程失败不会被隐藏；缺少工时/克重不会编造</div></div><span class="badge badge-red">' + warnings.filter(w => w.level === 'error').length + ' 错误</span></div><div class="quality-list">' + warnings.slice(0, 8).map(w => '<div class="q-item ' + (w.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (w.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(w.title) + '</b><span>' + esc(w.detail) + '</span></div></div>').join('') + '</div>' + (warnings.length > 8 ? '<div class="tiny-text muted mt8">还有 ' + (warnings.length - 8) + ' 条，请到“预警与冲突”查看。</div>' : '') + '</div>' : '<div class="alert alert-success"><span class="ai">✓</span><div>本次排程没有预警。任务仍建议复核锅位和员工工单。</div></div>';
    const eq = (DB.equipment || []).filter(e => e.active !== false).map(e => {
      const ts = cs.scheduled.filter(t => t.equipmentId === e.id); const used = ts.reduce((a, t) => a + (t.endMin - t.startMin), 0);
      return { e, ts, used, rate: Math.round(used / 660 * 100) };
    }).filter(x => x.ts.length).sort((a, b) => b.rate - a.rate);
    const emp = (DB.employees || []).filter(e => e.active !== false).map(e => {
      const ts = cs.scheduled.filter(t => t.employeeId === e.id); const used = ts.reduce((a, t) => a + (t.endMin - t.startMin), 0);
      return { e, ts, used, rate: Math.round(used / 480 * 100) };
    }).filter(x => x.ts.length).sort((a, b) => b.rate - a.rate);
    return '<div class="grid-side"><div>' + warnHTML + '<div class="card card-pad mt16"><div class="section-head"><div><h2>生产任务分布</h2><div class="sub">按班组/餐次统计已排任务批次</div></div></div><div class="grid grid-2"><div>' + groupBars(cs.scheduled) + '</div><div>' + mealBars(cs.scheduled) + '</div></div></div></div><div>' +
      '<div class="card card-pad"><div class="section-head"><div><h2>设备负荷</h2><div class="sub">计划占用 / 660 分钟</div></div><button class="link-btn" data-act="goto" data-route="equipment">设备管理</button></div>' + (eq.length ? eq.slice(0, 10).map(x => '<div class="bar-row"><span class="bname">' + esc(x.e.code) + '</span><div class="bar-track"><i class="' + (x.rate > 90 ? 'bad' : x.rate > 70 ? 'warn' : '') + '" style="width:' + clamp(x.rate, 0, 100) + '%"></i></div><span class="bval">' + x.rate + '%</span></div>').join('') : '<div class="empty tight"><p>暂无已排任务</p></div>') + '</div>' +
      '<div class="card card-pad mt16"><div class="section-head"><div><h2>人员负荷</h2><div class="sub">计划占用 / 480 分钟</div></div><button class="link-btn" data-act="goto" data-route="people">人员管理</button></div>' + (emp.length ? emp.slice(0, 10).map(x => '<div class="bar-row"><span class="bname">' + esc(x.e.name) + '</span><div class="bar-track"><i class="' + (x.rate > 90 ? 'bad' : x.rate > 70 ? 'warn' : '') + '" style="width:' + clamp(x.rate, 0, 100) + '%"></i></div><span class="bval">' + x.rate + '%</span></div>').join('') : '<div class="empty tight"><p>暂无已排任务</p></div>') + '</div></div></div>';
  }
  function groupBars(tasks) {
    const map = {}; tasks.forEach(t => { map[t.group || '未分组'] = (map[t.group || '未分组'] || 0) + 1; });
    const max = Math.max(1, ...Object.values(map));
    return '<div class="section-head" style="margin-bottom:4px"><h3>按班组</h3></div>' + (Object.keys(map).length ? Object.keys(map).map(k => '<div class="bar-row"><span class="bname">' + esc(k) + '</span><div class="bar-track"><i style="width:' + (map[k] / max * 100) + '%"></i></div><span class="bval">' + map[k] + '批</span></div>').join('') : '<div class="muted small">暂无</div>');
  }
  function mealBars(tasks) {
    const map = {}; tasks.forEach(t => { map[t.mealName || ''] = (map[t.mealName || ''] || 0) + 1; });
    const max = Math.max(1, ...Object.values(map));
    return '<div class="section-head" style="margin-bottom:4px"><h3>按餐次</h3></div>' + (Object.keys(map).length ? Object.keys(map).map(k => '<div class="bar-row"><span class="bname">' + esc(k) + '</span><div class="bar-track"><i style="width:' + (map[k] / max * 100) + '%"></i></div><span class="bval">' + map[k] + '批</span></div>').join('') : '<div class="muted small">暂无</div>');
  }
  function renderScheduleTasks(cs) {
    return '<div class="table-toolbar"><div class="search"><input class="input" placeholder="搜索菜品/员工/设备/工序…" data-table-search></div><select class="filter" data-table-filter="status" data-live-filter><option value="">全部状态</option><option>未开始</option><option>进行中</option><option>已完成</option><option>待排程</option></select><span class="spacer"></span><span class="tiny-text muted">共 ' + cs.tasks.length + ' 项任务</span></div><div class="table-wrap"><table class="tbl" data-table><thead><tr><th>时间</th><th>设备</th><th>员工</th><th>菜品</th><th>工序</th><th class="num">批次</th><th class="num">重量</th><th class="num">份数</th><th>状态</th><th class="actions">操作</th></tr></thead><tbody>' + taskRows(cs.tasks) + '</tbody></table></div><div class="tiny-text muted mt8">任务按时间排序；超截止任务有红色“超时”标记。任务状态可在此更新，已完成任务在重新排程时保留。</div>';
  }
  function renderScheduleWarnings(cs) {
    const list = cs.warnings.length ? '<div class="quality-list">' + cs.warnings.map(w => '<div class="q-item ' + (w.level === 'error' ? 'err' : w.level === 'info' ? 'ok' : 'warn') + '"><span class="qi">' + (w.level === 'error' ? '!' : w.level === 'info' ? 'i' : '△') + '</span><div><b>' + esc(w.title) + '</b><span>' + esc(w.detail) + '</span></div></div>').join('') + '</div>' : '<div class="alert alert-success"><span class="ai">✓</span><div>没有预警。</div></div>';
    const conflicts = cs.conflicts.length ? '<div class="card mt16"><div class="section-head"><div><h2>任务冲突检查</h2><div class="sub">设备重叠、人员重叠、容量、依赖、07:00/休息时间、素菜锅与灵活锅限制</div></div><span class="badge badge-red">' + cs.conflicts.length + '</span></div><div class="quality-list">' + cs.conflicts.map(x => '<div class="q-item ' + (x.level === 'warn' ? 'warn' : 'err') + '"><span class="qi">' + (x.level === 'warn' ? '△' : '!') + '</span><div><b>' + esc(x.title) + '</b><span>' + esc(x.detail) + '</span></div></div>').join('') + '</div></div>' : '';
    return list + conflicts + '<div class="alert alert-info mt16"><span class="ai">i</span><div>不能为了显示成功而强行安排：没有人员技能、设备能力、工时或克重时，系统会拒绝排程并说明原因。</div></div>';
  }
  function renderGantt(type, tasks) {
    const scheduled = tasks.filter(t => t.startMin != null);
    if (!scheduled.length) return '<div class="card"><div class="empty tight"><p>还没有已排任务，先点击“生成 / 重新排程”。</p></div></div>';
    const start = 240, end = 990, span = end - start;
    const rows = [];
    if (type === 'equipment') {
      (DB.equipment || []).filter(e => e.active !== false).forEach(e => {
        const ts = scheduled.filter(t => t.equipmentId === e.id);
        if (ts.length) rows.push({ key: e.id, label: e.code, sub: e.type, tasks: ts });
      });
    } else {
      (DB.employees || []).filter(e => e.active !== false).forEach(e => {
        const ts = scheduled.filter(t => t.employeeId === e.id);
        if (ts.length) rows.push({ key: e.id, label: e.name, sub: (DB.shifts.find(s => s.id === e.shiftId) || {}).name || '', tasks: ts });
      });
    }
    const axis = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map(h => '<span style="left:' + ((h * 60 - start) / span * 100) + '%">' + h + ':00</span>').join('');
    const body = rows.map(r => '<div class="gantt-row"><div class="gantt-label">' + esc(r.label) + '<span>' + esc(r.sub) + '</span></div><div class="gantt-track"><div class="break" style="left:' + ((720 - start) / span * 100) + '%;width:' + ((810 - 720) / span * 100) + '%"></div>' + r.tasks.map(t => {
      const left = (t.startMin - start) / span * 100, width = Math.max(0.7, (t.endMin - t.startMin) / span * 100);
      return '<div class="gantt-block g-' + esc(t.group || '辅助') + ' ' + (t.late ? 'late' : '') + '" style="left:' + left + '%;width:' + width + '%" title="' + esc(t.start + '-' + t.end + ' ' + t.dishName + ' / ' + t.stepName + ' / ' + (t.employeeName || '')) + '" data-act="task-detail" data-id="' + esc(t.id) + '">' + esc(t.stepName) + '</div>';
    }).join('') + '</div></div>').join('');
    return '<div class="gantt"><div class="gantt-scroll"><div class="gantt-inner"><div class="gantt-head"><div class="gantt-label-head">' + (type === 'equipment' ? '设备' : '员工') + '</div><div class="gantt-axis">' + axis + '</div></div>' + body + '</div></div><div class="gantt-legend"><span><i style="background:#1f6a50"></i>主荤</span><span><i style="background:#b5682d"></i>副荤</span><span><i style="background:#4d7c3a"></i>素菜</span><span><i style="background:#2c5f86"></i>蒸制</span><span><i style="background:#7b5a2b"></i>主食</span><span>斜纹：12:00—13:30休息</span><span>红边：超截止</span></div></div>';
  }
  act('sched-tab', el => { state.schedTab = el.dataset.tab; render(); });
  act('schedule-date', el => { state.date = el.value; state.schedResult = null; render(); });
  act('schedule-run', async () => {
    const date = state.date;
    if (!(DB.plans || []).some(p => p.date === date && p.status !== '已归档')) throw new Error('当天没有生产计划');
    const existing = dateTasks(date);
    if (existing.length) {
      const ok = await confirmDialog({ title: '重新生成排程', message: '当天已有 ' + existing.length + ' 个任务。系统会保留进行中/已完成任务；未开始任务将重新安排。是否继续？', confirmText: '生成排程' }); if (!ok) return;
    }
    const result = S.build(DB, date, {});
    if (!result.newTasks.length) {
      openModal({ title: '没有生成可排任务', size: 'wide', body: '<div class="alert alert-error"><span class="ai">!</span><div><b>所有工序都被阻止或没有任务。</b>请查看下方原因；系统没有编造人员、设备或工时。</div></div><div class="quality-list mt12">' + result.warnings.map(w => '<div class="q-item ' + (w.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (w.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(w.title) + '</b><span>' + esc(w.detail) + '</span></div></div>').join('') + '</div>', footer: '<button class="btn btn-primary" data-act="close-modal">知道了</button>' });
      return;
    }
    const msg = '将生成 ' + result.summary.newTasks + ' 个批次任务，已排 ' + result.summary.scheduled + ' 个，未排 ' + result.summary.unscheduled + ' 个' + (result.summary.late ? '，超截止 ' + result.summary.late + ' 个' : '') + '。写入后可在工单页打印。';
    const ok = await confirmDialog({ title: '确认写入排程', message: msg + (result.warnings.filter(w => w.level === 'error').length ? '<br><br><b>有 ' + result.warnings.filter(w => w.level === 'error').length + ' 个错误级提示，</b>请确认是否仍写入已有可排任务。' : ''), confirmText: '写入排程' });
    if (!ok) return;
    S.apply(DB, result, { note: '自动排程' });
    store.audit('自动排程', date + '：任务 ' + result.summary.newTasks + '，已排 ' + result.summary.scheduled + '，未排 ' + result.summary.unscheduled);
    state.schedResult = result; state.schedTab = 'overview'; store.save();
    toast('排程已生成：' + result.summary.scheduled + ' 个任务已排', result.summary.unscheduled ? 'warn' : 'ok');
    refresh();
  });
  act('schedule-clear', async () => {
    const date = state.date; const tasks = dateTasks(date);
    const removable = tasks.filter(t => !['进行中', '已完成', '异常'].includes(t.status));
    if (!removable.length) throw new Error('没有可清除的未开始任务');
    if (!await confirmDialog({ title: '清除未开始任务', message: '将删除 ' + removable.length + ' 个未开始/待排程任务，进行中、已完成任务保留。计划不会删除。', danger: true, confirmText: '清除' })) return;
    const ids = new Set(removable.map(t => t.id)); DB.tasks = DB.tasks.filter(t => !ids.has(t.id));
    DB.plans.filter(p => p.date === date && p.status === '已排程').forEach(p => { if (!planTasks(p.id).some(t => t.startMin != null)) p.status = '待排程'; });
    store.audit('清除排程', date + '，' + removable.length + ' 个任务'); saveDB('未开始任务已清除'); state.schedResult = null; refresh();
  });
  act('task-detail', el => {
    const t = (DB.tasks || []).find(x => x.id === el.dataset.id); if (!t) return;
    openModal({ title: '任务详情', subtitle: t.date + ' · ' + t.dishName + ' / ' + t.stepName, size: 'wide', body: '<div class="grid grid-3"><div class="card card-pad-sm"><div class="tiny-text muted">时间</div><div style="font-size:18px;font-weight:800">' + esc(t.start || '待排') + (t.end ? '—' + esc(t.end) : '') + '</div><div class="tiny-text ' + (t.late ? 'text-red' : 'muted') + '">截止 ' + esc(t.deadline || '') + (t.late ? ' · 已超时' : '') + '</div></div><div class="card card-pad-sm"><div class="tiny-text muted">设备 / 岗位</div><div style="font-size:18px;font-weight:800">' + esc(t.equipmentCode || '辅助台') + '</div><div class="tiny-text muted">' + esc(t.equipmentName || '') + '</div></div><div class="card card-pad-sm"><div class="tiny-text muted">员工</div><div style="font-size:18px;font-weight:800">' + esc(t.employeeName || '未分配') + '</div><div class="tiny-text muted">' + esc(t.group || '') + ' · ' + esc(shiftName(t.shiftId)) + '</div></div></div>' +
      '<table class="tbl mt16"><tbody><tr><td class="muted">菜品</td><td><b>' + esc(t.dishName) + '</b></td><td class="muted">工序</td><td>' + esc(t.stepName) + '（' + esc(t.operation) + '）</td></tr><tr><td class="muted">批次</td><td>第 ' + t.batchNo + ' / ' + t.totalBatches + ' 批</td><td class="muted">处理重量</td><td>' + esc(t.unit === '盘/架' ? (t.displayWeight || '') : (t.batchWeight + ' kg')) + '</td></tr><tr><td class="muted">计划份数</td><td>' + esc(t.qty) + '</td><td class="muted">餐次/学校</td><td>' + esc(t.mealName) + ' · ' + esc(t.schoolName) + '</td></tr><tr><td class="muted">前置任务</td><td colspan="3">' + esc((t.depTaskIds || []).map(id => { const d = DB.tasks.find(x => x.id === id); return d ? d.stepName + ' 第' + d.batchNo + '批' : ''; }).filter(Boolean).join('；') || '无') + '</td></tr><tr><td class="muted">备注</td><td colspan="3">' + esc(t.note || '') + '</td></tr></tbody></table>' +
      (t.shiftId === 'SH-EARLY' && t.status !== '已完成' ? '<div class="alert alert-warn mt12"><span class="ai">!</span><div>早班未完成任务可交接给白班：生成一条13:30开始的白班延续任务，原任务标记“已交接”。<button class="link-btn" data-act="task-handover" data-id="' + esc(t.id) + '" style="margin-left:6px">交接给白班 →</button></div></div>' : '') + '<form id="task-form" data-form="task-update" class="mt16"><input type="hidden" name="id" value="' + esc(t.id) + '"><div class="form-grid"><div class="field"><label>任务状态</label><select class="input" name="status">' + ['未开始', '进行中', '已完成', '异常', '待排程'].map(x => '<option ' + (t.status === x ? 'selected' : '') + '>' + x + '</option>').join('') + '</select></div><div class="field"><label>现场备注</label><input class="input" name="note" value="' + esc(t.note || '') + '"></div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">关闭</button><button class="btn btn-primary" type="submit">更新任务</button></div></form>', footer: false });
  });
  act('task-handover', el => {
    const t = DB.tasks.find(x => x.id === el.dataset.id); if (!t) return;
    const dup = (DB.tasks || []).some(x => x.planItemId === t.planItemId && x.stepId === t.stepId && x.batchNo === t.batchNo && x.status === '已交接');
    if (dup) { toast('该批次已经交接过', 'warn'); return; }
    const emps = (DB.employees || []).filter(e => e.active !== false && e.shiftId === 'SH-MID' && (e.skills || []).includes(t.operation) && (!t.equipmentType || (e.equipmentTypes || []).includes(t.equipmentType)));
    if (!emps.length) { toast('没有具备该工序技能的白班员工，无法交接', 'err'); return; }
    openModal({ title: '早班交接白班', subtitle: t.dishName + ' / ' + t.stepName + ' / 第' + t.batchNo + '批', size: 'narrow', body: '<form id="handover-form" data-form="handover-save" data-id="' + esc(t.id) + '"><div class="alert alert-info"><span class="ai">i</span><div>生成一条白班延续任务，时间从13:30开始；原早班任务保留并标记“已交接”。</div></div><div class="form-grid">' + field('交接员工', '<select class="input" name="employeeId">' + emps.map(e => '<option value="' + esc(e.id) + '">' + esc(e.name + ' · ' + (DB.shifts.find(s => s.id === e.shiftId) || {}).name) + '</option>').join('') + '</select>') + field('开始时间', '<input class="input" type="time" name="start" value="13:30">') + field('处理时长(分)', '<input class="input" type="number" min="1" name="duration" value="' + t.durationMin + '">') + field('交接说明', '<input class="input" name="note" value="早班未完成，交接白班继续">') + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">确认交接</button></div></form>' });
  });
  forms['handover-save'] = f => {
    const fd = new FormData(f); const t = DB.tasks.find(x => x.id === f.dataset.id); if (!t) return;
    const emp = employee(fd.get('employeeId')); if (!emp) throw new Error('请选择白班员工');
    const st = S.hhmm(fd.get('start') || '13:30'); const dur = Math.max(1, Number(fd.get('duration') || t.durationMin)); const en = st + dur;
    if (en > 990) throw new Error('交接任务必须在16:30前完成');
    const conflict = (DB.tasks || []).some(x => x.id !== t.id && x.date === t.date && x.employeeId === emp.id && x.startMin != null && st < x.endMin && en > x.startMin);
    if (conflict) throw new Error('该白班员工在此时段已有任务，请换人或调整时间');
    const copy = Object.assign({}, t, { id: uid('T'), employeeId: emp.id, employeeName: emp.name, employeeCode: emp.code, shiftId: emp.shiftId, startMin: st, endMin: en, start: S.minToStr(st), end: S.minToStr(en), status: '未开始', late: false, note: (t.note ? t.note + '；' : '') + (fd.get('note') || '早班交接') });
    copy.depTaskIds = [];
    DB.tasks.push(copy); t.status = '已交接'; t.note = (t.note ? t.note + '；' : '') + '已交接给 ' + emp.name;
    store.audit('早班交接', t.dishName + ' / ' + t.stepName + ' → ' + emp.name); saveDB('已生成白班交接任务'); closeModal(); refresh();
  };
  forms['task-update'] = f => {
    const fd = new FormData(f); const t = (DB.tasks || []).find(x => x.id === fd.get('id')); if (!t) return;
    t.status = fd.get('status'); t.note = fd.get('note'); store.audit('更新任务状态', t.dishName + ' / ' + t.stepName + ' → ' + t.status);
    saveDB('任务状态已更新'); closeModal(); refresh();
  };


  /* ---------- work orders ---------- */
  function renderWorkorders() {
    const date = state.date; const all = dateTasks(date);
    let emps = (DB.employees || []).filter(e => e.active !== false);
    if (state.woGroup) emps = emps.filter(e => e.group === state.woGroup);
    if (state.woShift) emps = emps.filter(e => e.shiftId === state.woShift);
    if (!state.woEmployeeId || !emps.some(e => e.id === state.woEmployeeId) || !all.some(t => t.employeeId === state.woEmployeeId)) { const score = e => all.filter(t => t.employeeId === e.id).reduce((a, t) => a + (t.endMin - t.startMin || 0), 0); const ranked = emps.slice().sort((a, b) => score(b) - score(a)); state.woEmployeeId = (ranked[0] || {}).id || null; }
    const head = '<div class="page-head"><div><div class="lead">把排程结果变成员工当天可直接执行的工单：一人一页，含时间、设备、菜品、工序、批次、重量和前置任务。</div></div><div class="page-actions"><input class="input sm" type="date" value="' + date + '" data-change="wo-date" style="width:150px"><button class="btn btn-primary btn-sm" data-act="wo-print">打印当前视图</button><button class="btn btn-ghost btn-sm" data-act="wo-export">导出Excel</button></div></div>';
    const tabs = '<div class="tabs"><button class="' + (state.woTab === 'employee' ? 'active' : '') + '" data-act="wo-tab" data-tab="employee">按员工</button><button class="' + (state.woTab === 'team' ? 'active' : '') + '" data-act="wo-tab" data-tab="team">按班组</button><button class="' + (state.woTab === 'equipment' ? 'active' : '') + '" data-act="wo-tab" data-tab="equipment">按锅位</button><button class="' + (state.woTab === 'all' ? 'active' : '') + '" data-act="wo-tab" data-tab="all">全部工单</button></div>';
    if (!all.length) return head + tabs + emptyState('当天还没有排程任务', '先在“自动排程”生成任务，再打印工单。', '<button class="btn btn-primary" data-act="goto" data-route="schedule">去自动排程</button>');
    const toolbar = '<div class="wo-toolbar"><span class="small muted">筛选</span><select class="filter" data-change="wo-group"><option value="">全部班组</option>' + (DB.settings.groups || []).map(g => '<option value="' + esc(g.id) + '" ' + (state.woGroup === g.id ? 'selected' : '') + '>' + esc(g.name) + '</option>').join('') + '</select><select class="filter" data-change="wo-shift"><option value="">全部班次</option>' + (DB.shifts || []).map(s => '<option value="' + esc(s.id) + '" ' + (state.woShift === s.id ? 'selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>' + (state.woTab === 'employee' ? '<select class="filter" data-change="wo-employee">' + emps.map(e => '<option value="' + esc(e.id) + '" ' + (state.woEmployeeId === e.id ? 'selected' : '') + '>' + esc(e.name) + ' · ' + esc(e.group) + '</option>').join('') + '</select>' : '') + '<span class="spacer"></span><span class="tiny-text muted">' + all.length + ' 个任务 · 只显示已排时间任务</span></div>';
    if (state.woTab === 'employee') {
      const e = employee(state.woEmployeeId); const ts = e ? all.filter(t => t.employeeId === e.id) : [];
      return head + tabs + toolbar + (e ? workorderCard(e, ts) : emptyState('没有可选员工', '请到人员管理添加员工或调整筛选。')) + '<div class="alert alert-info mt12"><span class="ai">i</span><div>打印为一人一页；请让员工在工单上签字，异常时在备注中记录，不把计划份数当实际产量。</div></div>';
    }
    if (state.woTab === 'team') {
      const groups = Array.from(new Set(emps.map(e => e.group))).filter(g => all.some(t => t.group === g));
      return head + tabs + toolbar + groups.map(g => '<div class="section-head mt16"><div><h2>' + esc(g) + '组</h2><div class="sub">' + emps.filter(e => e.group === g).length + ' 人</div></div></div>' + emps.filter(e => e.group === g).map(e => workorderCard(e, all.filter(t => t.employeeId === e.id))).join('')).join('') || emptyState('没有匹配工单', '请调整班组或班次筛选。');
    }
    if (state.woTab === 'equipment') {
      const eqs = (DB.equipment || []).filter(e => e.active !== false && all.some(t => t.equipmentId === e.id));
      return head + tabs + toolbar + eqs.map(e => {
        const raw = all.filter(t => t.equipmentId === e.id);
        const ts = S.mergeTasks(raw);
        return '<div class="wo-card"><div class="wo-head"><div class="wo-avatar">' + esc(e.code.slice(0, 1)) + '</div><div><div class="wo-name">' + esc(e.code) + ' · ' + esc(e.name) + '</div><div class="wo-meta">' + esc(e.type) + ' · 容量 ' + esc(e.capacityKg) + 'kg · 合并后 ' + ts.length + ' 行 / 原始 ' + raw.length + ' 批</div></div><div class="spacer"></div><button class="btn btn-xs btn-ghost no-print" data-act="wo-print-equipment" data-id="' + esc(e.id) + '">打印本设备</button></div>' + tasksTable(ts) + '<div class="wo-foot"><span>设备任务单</span><span>班长签字：________</span></div></div>';
      }).join('') || emptyState('没有设备任务', '当天还没有已排设备任务。');
    }
    const mergedAll = S.mergeTasks(all);
    return head + tabs + toolbar + '<div class="card"><div class="table-wrap"><table class="tbl" data-table><thead><tr><th>日期</th><th>时间</th><th>班次</th><th>员工</th><th>设备</th><th>菜品</th><th>工序</th><th class="num">批次</th><th class="num">总重量</th><th>状态</th></tr></thead><tbody>' + mergedAll.map(t => '<tr data-search="' + esc([t.employeeName, t.dishName, t.equipmentCode, t.stepName].join(' ')).toLowerCase() + '"><td>' + esc(t.date) + '</td><td class="mono">' + esc(t.timeText) + '</td><td>' + esc(shiftName(t.shiftId)) + '</td><td>' + esc(t.employeeName) + '</td><td>' + esc(t.equipmentCode || '辅助台') + '</td><td class="dish-cell">' + esc(t.dishName) + '</td><td>' + esc(t.stepName) + '</td><td class="num">' + esc(t.batchLabel) + '<div class="subline">第' + esc(t.batchNosText) + '批</div></td><td class="num">' + esc(t.weightText) + '</td><td>' + taskStatusBadge(t.status) + '</td></tr>').join('') + '</tbody></table></div></div>';
  }
  function tasksTable(ts) {
    if (!ts.length) return '<div class="wo-zero">本日无已排任务。</div>';
    return '<table class="wo-tasks"><thead><tr><th>时间</th><th>菜品</th><th>工序</th><th>批次</th><th>总重量</th><th class="hide-sm">备注</th></tr></thead><tbody>' + ts.map(t => {
      const time = t.merged ? t.timeText : ((t.start || '待排') + (t.end ? '—' + t.end : ''));
      const batch = t.merged ? (t.batchLabel + '<div class="tiny-text muted">第' + esc(t.batchNosText) + '批</div>') : ('第' + t.batchNo + '/' + t.totalBatches + '批');
      const weight = t.merged ? t.weightText : (t.unit === '盘/架' ? (t.displayWeight || '') : (t.batchWeight != null ? t.batchWeight + 'kg' : '—'));
      return '<tr><td class="wo-time">' + esc(time) + '</td><td>' + esc(t.dishName) + '</td><td>' + esc(t.stepName) + (taskDepsText(t) ? '<div class="tiny-text muted">前置：' + esc(taskDepsText(t)) + '</div>' : '') + '</td><td>' + batch + '</td><td>' + esc(weight) + '<div class="tiny-text muted">' + esc(t.qty) + '份</div></td><td class="hide-sm">' + esc(t.note || (t.late ? '超截止 ' + t.deadline : '')) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function workorderCard(e, ts) {
    const shift = (DB.shifts || []).find(s => s.id === e.shiftId) || {};
    const merged = S.mergeTasks(ts);
    const total = merged.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
    return '<div class="wo-card"><div class="wo-head"><div class="wo-avatar">' + esc(e.name.slice(-2)) + '</div><div><div class="wo-name">' + esc(e.name) + ' <span class="badge badge-gray">' + esc(e.code) + '</span></div><div class="wo-meta">' + esc(e.group) + ' · ' + esc(shift.name || '') + ' ' + esc(shift.start || '') + '—' + esc(shift.end || '') + ' · 合并后 ' + merged.length + ' 行 / 原始 ' + ts.length + ' 批</div></div><div class="spacer"></div><button class="btn btn-xs btn-ghost no-print" data-act="wo-print-one" data-id="' + esc(e.id) + '">打印此页</button></div>' + tasksTable(merged) + '<div class="wo-foot"><span>日期：' + esc(state.date) + ' · 热厨生产工单</span><span>员工签字：________ 班长：________</span></div></div>';
  }
  function printWorkorders(employees) {
    const date = state.date;
    const pages = employees.map(e => {
      const raw = dateTasks(date).filter(t => t.employeeId === e.id && t.startMin != null);
      if (!raw.length) return '';
      const ts = S.mergeTasks(raw);
      const shift = (DB.shifts || []).find(s => s.id === e.shiftId) || {};
      return '<section class="print-page"><div class="p-title">中央厨房热厨 · 每日员工工单</div><div class="p-meta"><span>日期：<b>' + esc(date) + '</b></span><span>姓名：<b>' + esc(e.name) + '</b></span><span>工号：' + esc(e.code) + '</span><span>班组：' + esc(e.group) + '</span><span>班次：' + esc(shift.name || '') + '</span></div><table class="p-table"><thead><tr><th style="width:15%">时间</th><th style="width:10%">设备/岗位</th><th style="width:18%">菜品</th><th style="width:15%">工序</th><th style="width:9%">批次</th><th style="width:10%">总重量</th><th style="width:17%">前置任务</th><th>备注</th></tr></thead><tbody>' + ts.map(t => '<tr><td>' + esc(t.timeText) + '</td><td>' + esc(t.equipmentCode || '辅助台') + '<br><small>' + esc(positionLabel(t)) + '</small></td><td>' + esc(t.dishName) + '</td><td>' + esc(t.stepName) + (t.depText ? '<br><small>前置：' + esc(t.depText) + '</small>' : '') + '</td><td>' + esc(t.batchLabel) + '<br><small>第' + esc(t.batchNosText) + '批</small></td><td>' + esc(t.weightText) + '<br><small>计划' + esc(t.qty) + '份</small></td><td>' + esc(taskDepsText(t) || '—') + '</td><td>' + esc(t.note || (t.late ? '超截止' : '')) + '</td></tr>').join('') + '</tbody></table><div class="p-foot"><span>合并后 ' + ts.length + ' 行 · 原始 ' + raw.length + ' 批 · ' + raw.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0) + ' 分钟</span><span>员工签字：____________　班长：____________</span></div><div class="p-note">本工单为计划任务，不是实际产量记录；批次明细仍保留在后台“自动排程”中。异常请及时向班长报告。</div></section>';
    }).join('');
    if (!pages) return toast('没有可打印的已排任务', 'warn');
    const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>热厨员工工单 ' + date + '</title><style>body{font-family:"Microsoft YaHei",sans-serif;color:#000;margin:0;padding:0;font-size:11pt}.print-page{padding:8mm 7mm;page-break-after:always}.print-page:last-child{page-break-after:auto}.p-title{font-size:19pt;font-weight:800;text-align:center;letter-spacing:.06em;margin-bottom:5mm}.p-meta{display:flex;flex-wrap:wrap;gap:3mm 8mm;font-size:10.5pt;border:1px solid #333;padding:3mm 4mm;margin-bottom:4mm}.p-table{width:100%;border-collapse:collapse;font-size:10pt}.p-table th,.p-table td{border:1px solid #444;padding:2.2mm 1.8mm;vertical-align:top}.p-table th{background:#eee;font-weight:700}.p-foot{display:flex;justify-content:space-between;border:1px solid #333;border-top:0;padding:2.5mm 4mm;font-size:10pt}.p-note{margin-top:2.5mm;font-size:8.5pt;color:#444}@page{size:A4 portrait;margin:10mm 8mm}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>' + pages + '<script>window.onload=function(){setTimeout(function(){window.print()},250)}<\/script></body></html>';
    const w = window.open('', '_blank');
    if (!w) { toast('浏览器拦截了打印窗口，请允许弹出窗口', 'err'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }
  act('wo-tab', el => { state.woTab = el.dataset.tab; render(); });
  act('wo-date', el => { state.date = el.value; render(); });
  act('wo-group', el => { state.woGroup = el.value; render(); });
  act('wo-shift', el => { state.woShift = el.value; render(); });
  act('wo-employee', el => { state.woEmployeeId = el.value; render(); });
  act('wo-print', () => {
    if (state.woTab === 'employee') printWorkorders([employee(state.woEmployeeId)].filter(Boolean));
    else if (state.woTab === 'team') printWorkorders((DB.employees || []).filter(e => e.active !== false && (!state.woGroup || e.group === state.woGroup) && (!state.woShift || e.shiftId === state.woShift)));
    else printWorkorders((DB.employees || []).filter(e => e.active !== false && dateTasks(state.date).some(t => t.employeeId === e.id)));
  });
  act('wo-print-one', el => { const e = employee(el.dataset.id); if (e) printWorkorders([e]); });
  act('wo-print-equipment', () => { window.print(); });
  act('wo-export', () => {
    if (state.woTab === 'employee') R.run('employee', DB, { date: state.date, employeeIds: [state.woEmployeeId] });
    else if (state.woTab === 'team') R.run('team', DB, { date: state.date, group: state.woGroup, shiftId: state.woShift });
    else R.run('employee', DB, { date: state.date, group: state.woGroup, shiftId: state.woShift });
    toast('Excel已生成');
  });


  /* ---------- inserts ---------- */
  function renderInserts() {
    const head = '<div class="page-head"><div><div class="lead">临时增加份数/菜品时，先做影响分析，再只重排可调整的任务；已完成、进行中任务绝不被覆盖。</div></div><div class="page-actions"><button class="btn btn-primary btn-sm" data-act="insert-open">＋ 新增插单</button><button class="btn btn-ghost btn-sm" data-act="insert-export">导出插单对比</button></div></div>';
    const list = (DB.inserts || []).slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const history = list.length ? '<div class="table-toolbar"><div class="search"><input class="input" placeholder="搜索菜品/原因/结果…" data-table-search></div><span class="spacer"></span><span class="tiny-text muted">共 ' + list.length + ' 条插单</span></div><div class="table-wrap"><table class="tbl" data-table><thead><tr><th>插单时间</th><th>日期</th><th>餐次/学校</th><th>菜品</th><th class="num">新增份数</th><th>要求完成</th><th class="num">新增任务</th><th class="num">预计延迟</th><th>原因</th><th class="actions">操作</th></tr></thead><tbody>' + list.map(x => '<tr data-search="' + esc([x.dishName, x.reason, x.result].join(' ')).toLowerCase() + '"><td class="small">' + esc(fmtDT(x.createdAt)) + '</td><td>' + esc(x.date) + '</td><td>' + esc(mealName(x.meal)) + ' · ' + esc(schoolName(x.school)) + '</td><td class="dish-cell">' + esc(x.dishName) + '</td><td class="num"><b>+' + num(x.quantity).toLocaleString() + '</b></td><td>' + esc(x.requiredFinish || '按出餐截止') + '</td><td class="num">' + esc(x.addedTaskCount == null ? '—' : x.addedTaskCount) + '</td><td class="num ' + (x.maxDelay > 0 ? 'text-red' : '') + '">' + (x.maxDelay > 0 ? '+' + x.maxDelay + '分' : '0') + '</td><td class="small">' + esc(x.reason || '') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="insert-view" data-id="' + esc(x.id) + '">对比</button></td></tr>').join('') + '</tbody></table></div>' : emptyState('还没有插单记录', '临时加菜或加份数时，用“新增插单”先分析设备、人员、截止时间影响，再决定是否写入。', '<button class="btn btn-primary" data-act="insert-open">＋ 新增插单</button>');
    return head + '<div class="alert alert-warn"><span class="ai">!</span><div><b>插单不是简单加一行：</b>系统会计算新增BOM、批次、设备占用和人员需求，并明确显示是否影响小学10:30 / 中学11:30出餐。</div></div><div class="mt16">' + history + '</div>';
  }
  function openInsertForm() {
    openModal({ title: '新增插单', subtitle: '先预览影响，确认后才写入正式计划', size: 'wide', body: '<form id="insert-form" data-form="insert-preview"><div class="form-grid cols-3">' +
      field('插单日期 <span class="req">*</span>', '<input class="input" type="date" name="date" value="' + state.date + '" required>') +
      field('餐次', '<select class="input" name="meal">' + mealOptions('lunch') + '</select>') +
      field('学校', '<select class="input" name="school">' + schoolOptions('primary') + '</select>') +
      field('菜品 <span class="req">*</span>', '<select class="input" name="dishId" required>' + dishOptions('') + '</select>') +
      field('新增生产数量 <span class="req">*</span>', '<input class="input" type="number" min="1" name="quantity" placeholder="份" required>') +
      field('要求完成时间', '<input class="input" type="time" name="requiredFinish" value="">', '留空则按该学校/餐次出餐截止') +
      field('插单原因 <span class="req">*</span>', '<input class="input" name="reason" placeholder="如：临时增加学校订单" required>') +
      field('备注', '<input class="input" name="note">', '', true) + '</div><label class="check mt12"><input type="checkbox" name="reoptimize" checked> <span>允许重排当天尚未开始的任务，以给插单腾出设备/人员（进行中、已完成、已交接任务保留）</span></label><div class="alert alert-info mt12"><span class="ai">i</span><div>预览只计算不写入。若产能不足，会明确列出受影响菜品、设备、人员和预计延迟；不会为了显示成功强行排程。</div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-orange" type="submit">分析影响</button></div></form>' });
  }
  act('insert-open', openInsertForm);
  forms['insert-preview'] = f => {
    const fd = new FormData(f);
    const date = fd.get('date'), meal = fd.get('meal'), school = fd.get('school'), line = '', dishId = fd.get('dishId'), quantity = Number(fd.get('quantity')), requiredFinish = fd.get('requiredFinish'), reason = fd.get('reason'), note = fd.get('note');
    const d = dish(dishId); if (!d) throw new Error('请选择菜品'); if (!quantity || quantity <= 0) throw new Error('新增数量必须大于0');
    const clone = JSON.parse(JSON.stringify(DB));
    const item = { id: uid('PL'), date, meal, school, line, dishId, dishName: d.name, group: d.group, quantity, requiredFinish: requiredFinish || '', requiredFinishMin: requiredFinish ? S.hhmm(requiredFinish) : null, reason, note, status: '草稿', source: 'insert', createdAt: new Date().toISOString() };
    clone.plans.push(item);
    const reoptimize = fd.get('reoptimize') === 'on';
    const beforeTasks = (DB.tasks || []).filter(t => t.date === date);
    const result = reoptimize ? S.build(clone, date, {}) : S.build(clone, date, { preserveAll: true, onlyPlanItemIds: [item.id] });
    const allGenerated = result.newTasks || [];
    const added = allGenerated.filter(t => t.planItemId === item.id);
    const affectedCount = reoptimize ? (result.removeIds || []).length : 0;
    const scheduled = added.filter(t => t.startMin != null);
    const late = scheduled.filter(t => t.late);
    const maxDelay = scheduled.reduce((m, t) => Math.max(m, t.endMin - t.deadlineMin), 0);
    const affectedEquipment = Array.from(new Set(scheduled.map(t => t.equipmentCode))).filter(Boolean);
    const warnings = result.warnings || [];
    const beforePlan = (DB.plans || []).filter(p => p.date === date).map(p => ({ dishName: p.dishName, quantity: p.quantity, meal: p.meal, school: p.school, line: p.line, status: p.status }));
    const afterPlan = clone.plans.filter(p => p.date === date).map(p => ({ dishName: p.dishName, quantity: p.quantity, meal: p.meal, school: p.school, line: p.line, status: p.status }));
    state.insertPreview = { item, result, beforeTasks, beforePlan, afterPlan, maxDelay, lateCount: late.length, warnings, affectedEquipment, addedTasks: added, allGenerated, affectedCount, reoptimize, scheduledCount: scheduled.length, quantity, date, reason, note, requiredFinish };
    const impact = '<div class="grid grid-3"><div class="kpi orange"><div class="label">新增计划份数</div><div class="value">' + quantity.toLocaleString() + '</div><div class="foot">' + esc(d.name) + '</div></div><div class="kpi"><div class="label">新增批次任务</div><div class="value">' + added.length + '</div><div class="foot">可排 ' + scheduled.length + ' · 未排 ' + (added.length - scheduled.length) + '</div></div><div class="kpi ' + (maxDelay > 0 ? 'red' : 'blue') + '"><div class="label">预计最大延迟</div><div class="value">' + (maxDelay > 0 ? '+' + maxDelay : '0') + '<small>分钟</small></div><div class="foot">' + (late.length ? late.length + ' 个任务超截止' : '不影响出餐截止') + '</div></div></div>' + (reoptimize ? '<div class="alert alert-info mt12"><span class="ai">i</span><div>已启用“重排未开始任务”：预计替换 ' + affectedCount + ' 个旧任务；进行中、已完成、已交接任务保留。</div></div>' : '<div class="alert alert-warn mt12"><span class="ai">!</span><div>当前只把插单任务安排在现有任务之后，不移动已有未开始任务；如产能不足可返回勾选“允许重排”。</div></div>');
    const warnHTML = warnings.filter(w => w.level === 'error' || w.level === 'warn').length ? '<div class="quality-list mt12">' + warnings.filter(w => w.level === 'error' || w.level === 'warn').slice(0, 8).map(w => '<div class="q-item ' + (w.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (w.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(w.title) + '</b><span>' + esc(w.detail) + '</span></div></div>').join('') + '</div>' : '<div class="alert alert-success mt12"><span class="ai">✓</span><div>未发现新增任务与现有任务的时间冲突。</div></div>';
    const taskRowsHTML = added.length ? '<div class="table-wrap mt12"><table class="tbl compact"><thead><tr><th>时间</th><th>设备</th><th>员工</th><th>工序</th><th class="num">批次</th><th class="num">重量</th><th>状态</th></tr></thead><tbody>' + added.slice(0, 30).map(t => '<tr><td class="mono">' + esc(t.start || '未排') + (t.end ? '—' + esc(t.end) : '') + (t.late ? ' <span class="badge badge-red">超时</span>' : '') + '</td><td>' + esc(t.equipmentCode || '辅助台') + '</td><td>' + esc(t.employeeName || '—') + '</td><td>' + esc(t.stepName) + '</td><td class="num">' + t.batchNo + '/' + t.totalBatches + '</td><td class="num">' + esc(t.unit === '盘/架' ? (t.displayWeight || '') : (t.batchWeight + 'kg')) + '</td><td>' + taskStatusBadge(t.status) + '</td></tr>').join('') + '</tbody></table></div>' + (added.length > 30 ? '<div class="tiny-text muted mt8">仅显示前30项，共 ' + added.length + ' 项。</div>' : '') : '';
    openModal({ title: '插单影响分析', subtitle: '确认前不会写入；可重排当天未开始任务，进行中/已完成任务保持不变', size: 'xwide', body: impact + '<div class="row mt12"><span class="small muted">涉及设备：' + esc(affectedEquipment.join('、') || '无') + '</span><span class="small muted">要求完成：' + esc(requiredFinish || '按出餐截止') + '</span></div>' + warnHTML + taskRowsHTML + '<div class="alert alert-warn mt12"><span class="ai">!</span><div>以上为“新增插单后”的预计影响，不是最终实际结果。确认后会生成计划并写入可排任务；已开始/已完成/已交接任务不会改动。</div></div>', footer: '<button class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-orange" data-act="insert-commit">确认写入插单</button>' });
  };
  act('insert-commit', async () => {
    const pv = state.insertPreview; if (!pv) return;
    if (!await confirmDialog({ title: '确认写入插单', message: '将新增 ' + pv.quantity + ' 份“' + esc(pv.item.dishName) + '”，写入 ' + pv.addedTasks.length + ' 个插单任务' + (pv.reoptimize ? '，并替换 ' + pv.affectedCount + ' 个未开始旧任务' : '') + '。' + (pv.maxDelay > 0 ? '<br><br><b class="text-red">预计延迟 ' + pv.maxDelay + ' 分钟，</b>请在写入后查看受影响的出餐截止。' : ''), confirmText: '确认写入' })) return;
    // 将新计划与实际任务写入正式库
    DB.plans.push(pv.item);
    S.apply(DB, pv.result, { note: '插单' });
    const insert = {
      id: uid('INS'), date: pv.date, meal: pv.item.meal, school: pv.item.school, line: pv.item.line,
      dishId: pv.item.dishId, dishName: pv.item.dishName, quantity: pv.quantity, requiredFinish: pv.requiredFinish,
      reason: pv.reason, note: pv.note, beforeTaskCount: pv.beforeTasks.length,
      afterTaskCount: pv.result.keepTasks.length + pv.result.newTasks.length, addedTaskCount: pv.addedTasks.length, affectedTaskCount: pv.affectedCount, reoptimized: pv.reoptimize,
      maxDelay: pv.maxDelay, affectedEquipment: pv.affectedEquipment, warnings: pv.warnings.filter(w => w.level !== 'info').slice(0, 50),
      beforePlan: pv.beforePlan, afterPlan: pv.afterPlan, status: '已确认', result: pv.maxDelay > 0 ? '产能不足/有延迟' : '已排程', createdAt: new Date().toISOString()
    };
    DB.inserts.unshift(insert);
    DB.exceptions.unshift({ id: uid('EX'), date: pv.date, time: new Date().toTimeString().slice(0, 5), group: pv.item.group, dishName: pv.item.dishName, equipment: '', employeeName: '', type: '临时插单', description: '插单：' + pv.item.dishName + ' 新增 ' + pv.quantity + ' 份；原因：' + pv.reason, impact: '新增任务 ' + pv.addedTasks.length + ' 个' + (pv.maxDelay > 0 ? '，预计最大延迟 ' + pv.maxDelay + ' 分钟' : ''), action: pv.reoptimize ? '系统重排当天未开始任务，保留进行中/已完成/已交接任务' : '系统按现有设备和人员能力预排，只生成新插单任务', result: insert.result, owner: '热厨管理员', recorder: '系统', note: pv.note || '', source: insert.id, createdAt: new Date().toISOString() });
    store.audit('确认插单', pv.date + ' ' + pv.item.dishName + ' +' + pv.quantity + '份');
    saveDB('插单已写入，新增 ' + pv.addedTasks.length + ' 个任务');
    closeModal(); state.insertPreview = null; state.date = pv.date; state.schedResult = null; refresh();
  });
  act('insert-export', () => { R.run('insert', DB, {}); toast('插单对比Excel已生成'); });
  act('insert-view', el => {
    const x = (DB.inserts || []).find(y => y.id === el.dataset.id); if (!x) return;
    openModal({ title: '插单前后对比 · ' + x.dishName, subtitle: fmtDT(x.createdAt) + ' · ' + x.reason, size: 'xwide', body: '<div class="grid grid-3"><div class="kpi orange"><div class="label">新增份数</div><div class="value">+' + num(x.quantity).toLocaleString() + '</div></div><div class="kpi"><div class="label">新增任务</div><div class="value">' + (x.addedTaskCount || 0) + '</div></div><div class="kpi ' + (x.maxDelay > 0 ? 'red' : 'blue') + '"><div class="label">预计最大延迟</div><div class="value">' + (x.maxDelay > 0 ? '+' + x.maxDelay : '0') + '<small>分</small></div><div class="foot">' + esc(x.result || '') + '</div></div></div>' +
      '<div class="grid grid-2 mt16"><div><div class="section-head"><h3>插单前计划</h3></div>' + miniPlanTable(x.beforePlan) + '</div><div><div class="section-head"><h3>插单后计划</h3></div>' + miniPlanTable(x.afterPlan) + '</div></div>' +
      '<div class="alert alert-info mt12"><span class="ai">i</span><div>影响设备：' + esc((x.affectedEquipment || []).join('、') || '无') + '；新增任务 ' + (x.addedTaskCount || 0) + ' 个。已开始/完成的任务未改写。</div></div>' + ((x.warnings || []).length ? '<div class="quality-list mt12">' + x.warnings.slice(0, 10).map(w => '<div class="q-item ' + (w.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (w.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(w.title) + '</b><span>' + esc(w.detail) + '</span></div></div>').join('') + '</div>' : '') });
  });
  function miniPlanTable(plans) {
    if (!plans || !plans.length) return '<div class="muted small">无计划</div>';
    return '<div class="table-wrap"><table class="tbl compact"><thead><tr><th>菜品</th><th>餐次</th><th>学校</th><th class="num">份数</th><th>状态</th></tr></thead><tbody>' + plans.map(p => '<tr><td>' + esc(p.dishName) + '</td><td>' + esc(mealName(p.meal)) + '</td><td>' + esc(schoolName(p.school)) + '</td><td class="num">' + num(p.quantity).toLocaleString() + '</td><td>' + esc(p.status || '') + '</td></tr>').join('') + '</tbody></table></div>';
  }


  /* ---------- exceptions ---------- */
  const EX_TYPES = ['原料未及时到位', '原料数量不足', '原料质量异常', '设备故障', '锅位不足', '人员缺勤', '人员不足', '工序超时', '临时插单', '计划数量变更', '工艺异常', '其他异常'];
  function renderExceptions() {
    const start = state.exStart || today().slice(0, 8) + '01'; const end = state.exEnd || today();
    let list = (DB.exceptions || []).filter(x => x.date >= start && x.date <= end);
    if (state.exType) list = list.filter(x => x.type === state.exType);
    if (state.exGroup) list = list.filter(x => x.group === state.exGroup);
    const typeCount = {}; list.forEach(x => typeCount[x.type] = (typeCount[x.type] || 0) + 1);
    const head = '<div class="page-head"><div><div class="lead">记录原料、设备、人员、工序超时、插单等异常，并关联当天计划和任务，方便追踪“为什么调整”。不做复杂审批流。</div></div><div class="page-actions"><button class="btn btn-primary btn-sm" data-act="exception-add">＋ 新增异常</button><button class="btn btn-ghost btn-sm" data-act="exception-export">导出Excel</button></div></div>';
    const filters = '<div class="table-toolbar"><input class="input sm" type="date" value="' + start + '" data-change="ex-start" style="width:140px"><span class="small muted">至</span><input class="input sm" type="date" value="' + end + '" data-change="ex-end" style="width:140px"><select class="filter" data-change="ex-type"><option value="">全部类型</option>' + EX_TYPES.map(t => '<option ' + (state.exType === t ? 'selected' : '') + '>' + t + '</option>').join('') + '</select><select class="filter" data-change="ex-group"><option value="">全部班组</option>' + (DB.settings.groups || []).map(g => '<option value="' + esc(g.id) + '" ' + (state.exGroup === g.id ? 'selected' : '') + '>' + esc(g.name) + '</option>').join('') + '</select><div class="search"><input class="input" placeholder="搜索描述/菜品/责任人…" data-table-search></div></div>';
    const summary = '<div class="grid grid-4 mb16">' + kpi('异常总数', list.length, start + ' 至 ' + end, '') + kpi('影响生产计划', list.filter(x => x.impact).length, '已填写影响说明', 'orange') + kpi('已处理', list.filter(x => x.result).length, '有处理结果', 'blue') + kpi('待跟进', list.filter(x => !x.result).length, '未填写最终结果', list.filter(x => !x.result).length ? 'red' : '') + '</div>';
    const table = list.length ? '<div class="table-wrap"><table class="tbl" data-table><thead><tr><th>编号</th><th>日期/时间</th><th>类型</th><th>班组</th><th>菜品</th><th>设备/员工</th><th>描述</th><th>影响</th><th>处理结果</th><th class="actions">操作</th></tr></thead><tbody>' + list.sort((a, b) => String(b.date + b.time).localeCompare(String(a.date + a.time))).map(x => '<tr data-search="' + esc([x.type, x.description, x.dishName, x.owner, x.result, x.group].join(' ')).toLowerCase() + '"><td class="mono small">' + esc(x.id.slice(0, 12)) + '</td><td class="nowrap">' + esc(x.date) + '<div class="subline">' + esc(x.time || '') + '</div></td><td>' + badge(x.type, /插单/.test(x.type) ? 'orange' : /设备|人员|原料/.test(x.type) ? 'red' : 'amber') + '</td><td>' + esc(x.group || '—') + '</td><td>' + esc(x.dishName || '—') + '</td><td class="small">' + esc([x.equipment, x.employeeName].filter(Boolean).join(' / ') || '—') + '</td><td class="small" style="max-width:250px">' + esc(x.description || '') + '</td><td class="small" style="max-width:220px">' + esc(x.impact || '') + '</td><td class="small" style="max-width:200px">' + esc(x.result || '<span class="text-amber">待跟进</span>') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="exception-edit" data-id="' + esc(x.id) + '">编辑</button><button class="btn btn-xs btn-danger-soft" data-act="exception-del" data-id="' + esc(x.id) + '">删除</button></td></tr>').join('') + '</tbody></table></div>' : emptyState('当前范围内没有异常记录', '设备故障、人员缺勤、原料未到、插单等都可以记录；不影响原有计划任务。');
    return head + filters + summary + table + '<div class="alert alert-info mt12"><span class="ai">i</span><div>异常记录只用于追溯，不改变计划数量或工单；如需调整计划，请到生产计划/插单功能操作。</div></div>';
  }
  act('exception-add', () => openExceptionForm(null));
  act('exception-edit', el => openExceptionForm(el.dataset.id));
  act('ex-start', el => { state.exStart = el.value; render(); });
  act('ex-end', el => { state.exEnd = el.value; render(); });
  act('ex-type', el => { state.exType = el.value; render(); });
  act('ex-group', el => { state.exGroup = el.value; render(); });
  act('exception-export', () => { R.run('exceptions', DB, { start: state.exStart, end: state.exEnd, group: state.exGroup, type: state.exType }); toast('异常Excel已生成'); });
  function openExceptionForm(id) {
    const x = id ? (DB.exceptions || []).find(y => y.id === id) : null;
    const now = new Date();
    openModal({ title: x ? '编辑异常记录' : '新增异常记录', size: 'wide', body: '<form id="exception-form" data-form="exception-save"><input type="hidden" name="id" value="' + esc(id || '') + '"><div class="form-grid cols-3">' +
      field('发生日期 <span class="req">*</span>', '<input class="input" type="date" name="date" value="' + esc(x ? x.date : state.date) + '" required>') +
      field('发生时间', '<input class="input" type="time" name="time" value="' + esc(x ? x.time : now.toTimeString().slice(0, 5)) + '">') +
      field('所属班组', '<select class="input" name="group">' + groupOptions(x ? x.group : '', true) + '</select>') +
      field('异常类型', '<select class="input" name="type">' + EX_TYPES.map(t => '<option ' + (x && x.type === t ? 'selected' : '') + '>' + t + '</option>').join('') + '</select>') +
      field('涉及菜品', '<select class="input" name="dishId">' + dishOptions(x ? x.dishId : '', true) + '</select>') +
      field('涉及设备', '<select class="input" name="equipmentId"><option value="">无/不涉及</option>' + (DB.equipment || []).map(e => '<option value="' + esc(e.id) + '" ' + (x && x.equipmentId === e.id ? 'selected' : '') + '>' + esc(e.code + ' ' + e.name) + '</option>').join('') + '</select>') +
      field('涉及员工', '<select class="input" name="employeeId"><option value="">无/不涉及</option>' + (DB.employees || []).map(e => '<option value="' + esc(e.id) + '" ' + (x && x.employeeId === e.id ? 'selected' : '') + '>' + esc(e.name + ' · ' + e.group) + '</option>').join('') + '</select>') +
      field('责任人', '<input class="input" name="owner" value="' + esc(x ? x.owner : '') + '">') +
      field('记录人', '<input class="input" name="recorder" value="' + esc(x ? x.recorder : '管理员') + '">') +
      field('异常描述 <span class="req">*</span>', '<textarea class="input" name="description" required>' + esc(x ? x.description : '') + '</textarea>', '', true) +
      field('对生产计划的影响', '<textarea class="input" name="impact">' + esc(x ? x.impact : '') + '</textarea>', '例如：3个炒制批次需后移20分钟', true) +
      field('临时处理措施', '<textarea class="input" name="action">' + esc(x ? x.action : '') + '</textarea>', '', true) +
      field('最终处理结果', '<textarea class="input" name="result">' + esc(x ? x.result : '') + '</textarea>', '未填写则标记待跟进', true) +
      field('备注', '<input class="input" name="note" value="' + esc(x ? x.note : '') + '">', '', true) + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存异常</button></div></form>' });
  }
  forms['exception-save'] = f => {
    const fd = new FormData(f); const id = fd.get('id'); let x = id ? DB.exceptions.find(y => y.id === id) : null;
    const d = dish(fd.get('dishId')); const eq = equipment(fd.get('equipmentId')); const emp = employee(fd.get('employeeId'));
    const payload = { date: fd.get('date'), time: fd.get('time'), group: fd.get('group'), type: fd.get('type'), dishId: d ? d.id : '', dishName: d ? d.name : '', equipmentId: eq ? eq.id : '', equipment: eq ? eq.code : '', employeeId: emp ? emp.id : '', employeeName: emp ? emp.name : '', owner: fd.get('owner'), recorder: fd.get('recorder'), description: fd.get('description'), impact: fd.get('impact'), action: fd.get('action'), result: fd.get('result'), note: fd.get('note') };
    if (!x) { x = Object.assign({ id: 'EX-' + Date.now().toString(36).toUpperCase(), createdAt: new Date().toISOString(), source: 'manual' }, payload); DB.exceptions.unshift(x); }
    else Object.assign(x, payload);
    store.audit(id ? '编辑异常' : '新增异常', payload.date + ' ' + payload.type + '：' + payload.description.slice(0, 40)); saveDB('异常记录已保存'); closeModal(); refresh();
  };
  act('exception-del', async el => {
    const x = DB.exceptions.find(y => y.id === el.dataset.id); if (!x) return;
    if (!await confirmDialog({ title: '删除异常记录', message: '删除 ' + x.date + ' 的“' + esc(x.type) + '”记录？', danger: true, confirmText: '删除' })) return;
    DB.exceptions = DB.exceptions.filter(y => y.id !== x.id); store.audit('删除异常', x.id); saveDB('异常记录已删除'); refresh();
  });


  /* ---------- semester ---------- */
  function renderSemester() {
    const start = state.semesterStart || (today().slice(0, 8) + '01'); const end = state.semesterEnd || today();
    const filters = { school: state.semesterSchool, meal: state.semesterMeal, line: state.semesterLine };
    const d = R.semesterData(DB, start, end, filters);
    const totalMin = d.tasks.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
    const head = '<div class="page-head"><div><div class="lead">基于本系统保存的计划、工单、设备安排和异常记录汇总；<b>不把计划数量当实际完成数量</b>，不虚构实际产量。</div></div><div class="page-actions"><button class="btn btn-primary btn-sm" data-act="semester-export">一键导出学期Excel</button></div></div>';
    const filtersHTML = '<div class="table-toolbar"><span class="small muted">学期</span><input class="input sm" type="date" value="' + start + '" data-change="semester-start" style="width:145px"><span class="small muted">至</span><input class="input sm" type="date" value="' + end + '" data-change="semester-end" style="width:145px"><select class="filter" data-change="semester-school"><option value="">全部学校</option>' + (DB.settings.schools || []).map(s => '<option value="' + esc(s.id) + '" ' + (state.semesterSchool === s.id ? 'selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select><select class="filter" data-change="semester-meal"><option value="">全部餐次</option>' + (DB.settings.meals || []).filter(m => m.active !== false).map(m => '<option value="' + esc(m.id) + '" ' + (state.semesterMeal === m.id ? 'selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select><select class="filter" data-change="semester-line"><option value="">全部线路</option>' + (DB.settings.lines || []).map(l => '<option value="' + esc(l.id) + '" ' + (state.semesterLine === l.id ? 'selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select><span class="spacer"></span><span class="tiny-text muted">' + start + ' 至 ' + end + ' · ' + d.days.length + ' 个生产日</span></div>';
    if (!d.plans.length) return head + filtersHTML + emptyState('所选区间没有生产计划', '调整学期日期范围，或先到生产计划录入数据。');
    const kpis = '<div class="grid grid-4">' + kpi('计划总份数', d.totalQty.toLocaleString(), '计划数据，不是实际产量', 'orange') + kpi('生产天数', d.days.length, d.weeks ? Object.keys(d.weeks).length + ' 个周' : '', '') + kpi('涉及菜品', d.dishRows.length, d.plans.length + ' 条计划', 'blue') + kpi('已排任务', d.tasks.length, round(totalMin / 60, 1) + ' 计划小时', '') + '</div>';
    const tabs = '<div class="tabs mt16"><button class="' + (state.semesterTab === 'overview' ? 'active' : '') + '" data-act="semester-tab" data-tab="overview">总览</button><button class="' + (state.semesterTab === 'dishes' ? 'active' : '') + '" data-act="semester-tab" data-tab="dishes">菜品与BOM</button><button class="' + (state.semesterTab === 'process' ? 'active' : '') + '" data-act="semester-tab" data-tab="process">工序与设备</button><button class="' + (state.semesterTab === 'people' ? 'active' : '') + '" data-act="semester-tab" data-tab="people">人员工时</button><button class="' + (state.semesterTab === 'exceptions' ? 'active' : '') + '" data-act="semester-tab" data-tab="exceptions">异常统计</button></div>';
    let body = '';
    if (state.semesterTab === 'dishes') {
      const rows = d.dishRows.map((x, i) => '<tr><td class="dish-cell">' + esc(x.name) + '</td><td>' + esc(x.group) + '</td><td class="num">' + x.times + '</td><td class="num"><b>' + x.qty.toLocaleString() + '</b></td><td class="num">' + round(x.kg, 1) + '</td><td class="num">' + (i + 1) + '</td></tr>').join('');
      body = '<div class="grid grid-2"><div class="card card-pad"><div class="section-head"><h2>菜品计划统计</h2></div><div class="table-wrap"><table class="tbl" data-table><thead><tr><th>菜品</th><th>班组</th><th class="num">次数</th><th class="num">累计份数</th><th class="num">BOM kg</th><th class="num">排名</th></tr></thead><tbody>' + rows + '</tbody></table></div></div><div class="card card-pad"><div class="section-head"><h2>BOM原料需求</h2><div class="sub">理论需求，不是采购量</div></div><div class="table-wrap"><table class="tbl"><thead><tr><th>原料</th><th class="num">理论 kg</th></tr></thead><tbody>' + d.bomRows.slice(0, 30).map(x => '<tr><td>' + esc(x.name) + '</td><td class="num">' + x.kg + '</td></tr>').join('') + '</tbody></table></div></div></div>';
    } else if (state.semesterTab === 'process') {
      body = '<div class="grid grid-2"><div class="card card-pad"><div class="section-head"><h2>工序计划批次</h2></div><div class="table-wrap"><table class="tbl"><thead><tr><th>菜品</th><th>工序</th><th class="num">批次</th><th class="num">计划工时(分)</th></tr></thead><tbody>' + d.stepRows.slice(0, 50).map(x => '<tr><td>' + esc(x.dish) + '</td><td>' + esc(x.step) + '</td><td class="num">' + x.batches + '</td><td class="num">' + x.minutes + '</td></tr>').join('') + '</tbody></table></div></div><div class="card card-pad"><div class="section-head"><h2>设备计划负荷</h2></div><div class="table-wrap"><table class="tbl"><thead><tr><th>设备</th><th class="num">任务</th><th class="num">分钟</th><th class="num">小时</th></tr></thead><tbody>' + d.eqRows.map(x => '<tr><td>' + esc(x.code + ' ' + x.name) + '</td><td class="num">' + x.count + '</td><td class="num">' + x.minutes + '</td><td class="num">' + round(x.minutes / 60, 1) + '</td></tr>').join('') + '</tbody></table></div></div></div>';
    } else if (state.semesterTab === 'people') {
      body = '<div class="card card-pad"><div class="section-head"><div><h2>人员计划工时</h2><div class="sub">仅统计已排程任务；不是打卡工时，不含卫生打扫</div></div></div><div class="table-wrap"><table class="tbl"><thead><tr><th>员工</th><th>班组</th><th class="num">任务数</th><th class="num">计划分钟</th><th class="num">计划小时</th></tr></thead><tbody>' + d.empRows.map(x => '<tr><td>' + esc(x.name) + '</td><td>' + esc((DB.employees.find(e => e.id === x.id) || {}).group || '') + '</td><td class="num">' + x.count + '</td><td class="num">' + x.minutes + '</td><td class="num">' + round(x.minutes / 60, 1) + '</td></tr>').join('') + '</tbody></table></div><div class="grid grid-3 mt12">' + Object.keys(d.groupMap).map(k => '<div class="card card-pad-sm"><div class="tiny-text muted">' + esc(k) + '</div><div style="font-size:20px;font-weight:800">' + round(d.groupMap[k] / 60, 1) + ' <small style="font-size:11px">小时</small></div></div>').join('') + '</div></div>';
    } else if (state.semesterTab === 'exceptions') {
      body = '<div class="grid grid-2"><div class="card card-pad"><div class="section-head"><h2>异常类型</h2></div>' + (Object.keys(d.excTypes).length ? Object.keys(d.excTypes).sort((a, b) => d.excTypes[b] - d.excTypes[a]).map(k => '<div class="stat-line"><span>' + esc(k) + '</span><b>' + d.excTypes[k] + '</b></div>').join('') : '<div class="empty tight"><p>无异常记录</p></div>') + '</div><div class="card card-pad"><div class="section-head"><h2>异常班组 / 结果</h2></div>' + Object.keys(d.excGroups).map(k => '<div class="stat-line"><span>班组 · ' + esc(k) + '</span><b>' + d.excGroups[k] + '</b></div>').join('') + Object.keys(d.excResults).map(k => '<div class="stat-line"><span>结果 · ' + esc(k) + '</span><b>' + d.excResults[k] + '</b></div>').join('') + '</div></div>';
    } else {
      const byMeal = '<div class="table-wrap"><table class="tbl"><thead><tr><th>餐次</th><th class="num">计划份数</th></tr></thead><tbody>' + Object.keys(d.byMeal).map(k => '<tr><td>' + esc(k) + '</td><td class="num">' + d.byMeal[k].toLocaleString() + '</td></tr>').join('') + '</tbody></table></div>';
      const bySchool = '<div class="table-wrap"><table class="tbl"><thead><tr><th>学校</th><th class="num">计划份数</th></tr></thead><tbody>' + Object.keys(d.bySchool).map(k => '<tr><td>' + esc(k) + '</td><td class="num">' + d.bySchool[k].toLocaleString() + '</td></tr>').join('') + '</tbody></table></div>';
      const byLine = '<div class="table-wrap"><table class="tbl"><thead><tr><th>线路</th><th class="num">计划份数</th></tr></thead><tbody>' + Object.keys(d.byLine).map(k => '<tr><td>' + esc(k) + '</td><td class="num">' + d.byLine[k].toLocaleString() + '</td></tr>').join('') + '</tbody></table></div>';
      const week = '<div class="table-wrap"><table class="tbl"><thead><tr><th>周起始</th><th class="num">计划份数</th></tr></thead><tbody>' + Object.keys(d.weeks).sort().map(k => '<tr><td>' + esc(k) + '</td><td class="num">' + d.weeks[k].toLocaleString() + '</td></tr>').join('') + '</tbody></table></div>';
      body = '<div class="grid grid-4"><div class="card card-pad"><div class="section-head"><h3>按餐次</h3></div>' + byMeal + '</div><div class="card card-pad"><div class="section-head"><h3>按学校</h3></div>' + bySchool + '</div><div class="card card-pad"><div class="section-head"><h3>按线路</h3></div>' + byLine + '</div><div class="card card-pad"><div class="section-head"><h3>按周</h3></div>' + week + '</div></div>';
    }
    return head + filtersHTML + '<div class="alert alert-warn"><span class="ai">!</span><div><b>口径提醒：</b>计划份数、BOM理论需求、计划批次和计划工时均来自计划/排程；系统没有采集实际产量。不得把本页数字当作实际完成量或采购量。</div></div>' + kpis + tabs + body;
  }
  act('semester-start', el => { state.semesterStart = el.value; render(); });
  act('semester-end', el => { state.semesterEnd = el.value; render(); });
  act('semester-school', el => { state.semesterSchool = el.value; render(); });
  act('semester-meal', el => { state.semesterMeal = el.value; render(); });
  act('semester-line', el => { state.semesterLine = el.value; render(); });
  act('semester-tab', el => { state.semesterTab = el.dataset.tab; render(); });
  act('semester-export', () => { R.run('semester', DB, { start: state.semesterStart, end: state.semesterEnd, school: state.semesterSchool, meal: state.semesterMeal, line: state.semesterLine }); toast('学期汇总Excel已生成'); });


  /* ---------- data management ---------- */
  function renderData() {
    const info = store.storageInfo();
    const tabs = '<div class="tabs"><button class="' + (state.dataTab === 'backup' ? 'active' : '') + '" data-act="data-tab" data-tab="backup">JSON备份/恢复</button><button class="' + (state.dataTab === 'excel' ? 'active' : '') + '" data-act="data-tab" data-tab="excel">Excel导入</button><button class="' + (state.dataTab === 'export' ? 'active' : '') + '" data-act="data-tab" data-tab="export">导出中心</button><button class="' + (state.dataTab === 'archive' ? 'active' : '') + '" data-act="data-tab" data-tab="archive">历史归档</button><button class="' + (state.dataTab === 'health' ? 'active' : '') + '" data-act="data-tab" data-tab="health">数据体检</button><button class="' + (state.dataTab === 'settings' ? 'active' : '') + '" data-act="data-tab" data-tab="settings">系统参数</button></div>';
    const head = '<div class="page-head"><div><div class="lead">本地存储、完整JSON备份/恢复、Excel导入预览、12类报表导出和历史计划归档。GitHub Pages的localStorage不会跨设备自动同步。</div></div><div class="page-actions"><button class="btn btn-primary btn-sm" data-act="json-download">下载完整JSON备份</button></div></div>';
    let body = '';
    if (state.dataTab === 'excel') body = renderExcelImport(info);
    else if (state.dataTab === 'export') body = renderExportCenter();
    else if (state.dataTab === 'archive') body = renderArchive();
    else if (state.dataTab === 'health') body = renderHealth();
    else if (state.dataTab === 'settings') body = renderSettings();
    else body = '<div class="grid-side"><div><div class="card card-pad"><div class="section-head"><div><h2>完整数据备份</h2><div class="sub">包含菜品、BOM、工艺、人员、设备、计划、任务、插单、异常、归档和设置</div></div></div><div class="alert alert-info"><span class="ai">i</span><div><b>推荐每周备份一次。</b>JSON文件包含唯一ID和历史快照，恢复后数据关联不会因改名断裂。</div></div><div class="row mt16"><button class="btn btn-primary" data-act="json-download">↓ 下载完整JSON</button><label class="btn btn-ghost" for="json-file" style="margin:0">↑ 选择JSON恢复</label><input id="json-file" type="file" accept=".json,application/json" style="display:none"></div><div class="table-wrap mt16"><table class="tbl"><tbody><tr><td class="muted">数据库键</td><td class="mono small">' + esc(info.key) + '</td></tr><tr><td class="muted">当前占用</td><td><b>' + info.mb + ' MB</b>（' + info.bytes.toLocaleString() + ' 字节）</td></tr><tr><td class="muted">Schema</td><td>v' + DB.schema + '</td></tr><tr><td class="muted">上次保存</td><td>' + esc(fmtDT(DB.meta.lastSaved)) + '</td></tr><tr><td class="muted">计划/任务</td><td>' + (DB.plans || []).length + ' / ' + (DB.tasks || []).length + '</td></tr></tbody></table></div></div><div class="card card-pad mt16"><div class="section-head"><h2>JSON恢复流程</h2></div><ol class="small" style="padding-left:18px;color:var(--muted);line-height:1.9"><li>选择本系统导出的完整JSON备份；</li><li>系统先显示预览（菜品、计划、任务、异常数量）；</li><li>确认后才覆盖当前数据，覆盖前请先下载当前备份。</li></ol></div></div><div><div class="card card-pad"><div class="section-head"><h2>本地存储限制</h2></div><div class="alert alert-warn"><span class="ai">!</span><div>localStorage 只保存在当前浏览器/当前设备。换电脑、换浏览器、清理浏览器数据后不会自动同步。请用JSON备份迁移，或每次换设备前导出。</div></div><div class="hr"></div><div class="stat-line"><span>计划条目</span><b>' + (DB.plans || []).length + '</b></div><div class="stat-line"><span>排程任务</span><b>' + (DB.tasks || []).length + '</b></div><div class="stat-line"><span>历史归档</span><b>' + (DB.archives || []).length + '</b></div><div class="stat-line"><span>异常记录</span><b>' + (DB.exceptions || []).length + '</b></div><div class="stat-line"><span>插单记录</span><b>' + (DB.inserts || []).length + '</b></div></div><div class="card card-pad mt16"><div class="section-head"><h2>安全操作</h2></div><button class="btn btn-ghost" data-act="json-download">下载当前备份</button><button class="btn btn-danger-soft mt8" data-act="reset-all">清空并恢复导入初始数据</button><div class="tiny-text muted mt8">清空操作会二次确认，且会删除本机当前计划/工单/异常。</div></div></div></div>';
    return head + tabs + body;
  }
  act('data-tab', el => { state.dataTab = el.dataset.tab; render(); });
  act('json-download', () => { store.downloadJSON(); toast('完整JSON备份已开始下载', 'ok'); });
  act('reset-all', async () => {
    if (!await confirmDialog({ title: '恢复初始数据', message: '将删除当前所有计划、任务、插单、异常、归档，并恢复为文档导入的初始菜品/人员/设备数据。请先下载备份！', danger: true, confirmText: '确认清空' })) return;
    store.resetAll(); DB = store.getDB(); state.dishId = DB.dishes[0] ? DB.dishes[0].id : null; state.processDishId = state.dishId; saveDB('已恢复初始数据'); location.hash = '#/home'; setRoute('home');
  });
  function renderExcelImport(info) {
    return '<div class="grid-side"><div><div class="card card-pad"><div class="section-head"><div><h2>Excel 导入</h2><div class="sub">支持“菜品 / BOM / 工艺 / 员工 / 设备 / 日计划”工作表；导入前预览，确认后写入</div></div></div><div class="alert alert-info"><span class="ai">i</span><div>同名菜品会更新，不会删除原有数据；缺省数据留空会标记待完善，不会编造。调料不要录入。</div></div><div class="row mt16"><label class="btn btn-primary" for="excel-file" style="margin:0">选择 Excel 文件</label><input id="excel-file" type="file" accept=".xlsx,.xls" style="display:none"><button class="btn btn-ghost" data-act="download-template">下载导入模板</button></div><div class="tiny-text muted mt8">支持 .xlsx / .xls；文件只在浏览器本地解析，不会上传服务器。</div></div><div class="card card-pad mt16"><div class="section-head"><h2>导入规则</h2></div><ul class="small" style="padding-left:18px;color:var(--muted);line-height:1.9"><li>菜品名称是匹配键；原料按名称在“BOM”表归组；</li><li>工艺的“前置工序”可填工序名称或顺序号；缺失工时留空；</li><li>员工按工号、设备按编号匹配；</li><li>日计划按日期、餐次、学校、菜品匹配，重复时合并份数；</li><li>正式写入前必须经过预览确认。</li></ul></div></div><div><div class="card card-pad"><div class="section-head"><h2>当前数据量</h2></div><div class="stat-line"><span>菜品</span><b>' + (DB.dishes || []).length + '</b></div><div class="stat-line"><span>BOM记录</span><b>' + (DB.dishes || []).reduce((a, d) => a + d.bom.length, 0) + '</b></div><div class="stat-line"><span>工序</span><b>' + (DB.dishes || []).reduce((a, d) => a + d.steps.length, 0) + '</b></div><div class="stat-line"><span>员工/设备</span><b>' + (DB.employees || []).length + ' / ' + (DB.equipment || []).length + '</b></div><div class="stat-line"><span>计划/任务</span><b>' + (DB.plans || []).length + ' / ' + (DB.tasks || []).length + '</b></div></div><div class="card card-pad mt16"><div class="section-head"><h2>导入报告</h2></div><div class="small muted">本次初始导入来自 <b>BOM以及工时表.docx</b>。详细数据体检结果见“数据体检”页和项目根目录 <span class="mono">DATA_IMPORT_REPORT.md</span>。</div><div class="alert alert-warn mt12"><span class="ai">!</span><div>原始资料仅标注5月日期，没有年份；系统没有自动生成历史生产计划，避免把参考菜单当真实计划。</div></div></div></div></div>';
  }
  act('download-template', () => { R.run('template', DB, {}); toast('导入模板已生成'); });
  act('json-download', () => { store.downloadJSON(); toast('JSON已开始下载'); });
  function renderExportCenter() {
    const cards = [
      ['daily', '每日生产计划', '按日导出菜品、份数、BOM kg、排程状态', '▤'],
      ['weekly', '每周生产计划', '周一到周日，按日汇总和明细', '▦'],
      ['employee', '员工个人工单', '一人一页，可直接打印交付', '♙'],
      ['team', '班组工单', '按主荤/副荤/素菜等班组导出', '▥'],
      ['equipment', '锅位设备任务单', '按设备导出当天全部任务', '▣'],
      ['bom', 'BOM原料需求汇总', '按日期区间汇总理论原料需求', '◇'],
      ['process', '工序批次计算表', '每道工序实际重量、批次、工时', '⇄'],
      ['employeeLoad', '人员负荷分析', '任务数、计划工时、负荷率', '◔'],
      ['equipmentLoad', '设备产能分析', '占用时间、可用时间、负荷率', '◕'],
      ['insert', '插单前后对比', '新增份数、影响设备、预计延迟', '＋'],
      ['exceptions', '异常处理记录', '按日期区间导出全部异常', '!'],
      ['semester', '学期数据汇总', '9个工作表，适合打印和保存', '∑']
    ];
    return '<div class="alert alert-info"><span class="ai">i</span><div>所有报表都标明“计划数据”。导出文件名自动带日期；员工工单按一人一页分页。</div></div><div class="grid grid-3 mt16">' + cards.map(x => '<div class="card card-pad" style="cursor:pointer" data-act="report-open" data-type="' + x[0] + '"><div class="row between"><div class="qico" style="width:36px;height:36px;border-radius:9px;background:var(--green-3);display:grid;place-items:center;color:var(--green);font-size:16px">' + x[3] + '</div><span class="badge badge-gray">Excel</span></div><div style="font-weight:800;margin-top:11px">' + x[1] + '</div><div class="small muted" style="margin-top:3px">' + x[2] + '</div><div class="link-btn mt8">设置并导出 →</div></div>').join('') + '</div>';
  }
  act('report-open', el => openReportModal(el.dataset.type));
  function openReportModal(type) {
    const types = { daily: '每日生产计划', weekly: '每周生产计划', employee: '员工个人工单', team: '班组工单', equipment: '设备任务单', bom: 'BOM原料需求汇总', process: '工序批次计算表', employeeLoad: '人员负荷分析', equipmentLoad: '设备产能分析', insert: '插单前后对比', exceptions: '异常处理记录', semester: '学期数据汇总' };
    const date = state.date; const start = state.semesterStart || (today().slice(0, 8) + '01'); const end = state.semesterEnd || today();
    let fields = '';
    if (['daily', 'process', 'employeeLoad', 'equipmentLoad', 'equipment', 'employee', 'team'].includes(type)) fields += field('日期', '<input class="input" type="date" name="date" value="' + date + '">');
    if (['bom', 'exceptions', 'semester', 'insert'].includes(type)) fields += field('开始日期', '<input class="input" type="date" name="start" value="' + (type === 'semester' ? start : date) + '">') + field('结束日期', '<input class="input" type="date" name="end" value="' + (type === 'semester' ? end : date) + '">');
    if (type === 'weekly') fields += field('周起始日（周一）', '<input class="input" type="date" name="start" value="' + state.week + '">');
    if (['employee', 'team'].includes(type)) fields += field('班组', '<select class="input" name="group">' + groupOptions('', true) + '</select>') + field('班次', '<select class="input" name="shiftId">' + shiftOptions('', true) + '</select>');
    if (type === 'employee') fields += field('员工（留空=全部）', '<select class="input" name="employeeId"><option value="">全部员工</option>' + (DB.employees || []).map(e => '<option value="' + esc(e.id) + '">' + esc(e.name + ' · ' + e.group) + '</option>').join('') + '</select>');
    if (['daily', 'bom', 'semester', 'process'].includes(type)) fields += field('学校', '<select class="input" name="school">' + schoolOptions(state.semesterSchool, true) + '</select>') + field('餐次', '<select class="input" name="meal">' + mealOptions(state.semesterMeal, true) + '</select>');
    if (type === 'equipment') fields += field('设备（留空=全部）', '<select class="input" name="equipmentId"><option value="">全部设备</option>' + (DB.equipment || []).map(e => '<option value="' + esc(e.id) + '">' + esc(e.code + ' ' + e.name) + '</option>').join('') + '</select>');
    openModal({ title: '导出 · ' + types[type], size: 'narrow', body: '<form id="report-form" data-form="report-export" data-type="' + type + '"><div class="form-grid">' + fields + '</div><div class="alert alert-info mt12"><span class="ai">i</span><div>文件将在浏览器本地生成并下载；不经过服务器。</div></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">生成 Excel</button></div></form>' });
  }
  forms['report-export'] = f => {
    const fd = new FormData(f); const params = Object.fromEntries(fd.entries()); Object.keys(params).forEach(k => { if (!params[k]) delete params[k]; });
    if (params.start && !params.date) params.date = params.start;
    if (params.employeeId) params.employeeIds = [params.employeeId];
    R.run(f.dataset.type, DB, params); toast('Excel 已生成并开始下载'); closeModal();
  };
  function archiveDownload(a) {
    const blob = new Blob([JSON.stringify(a, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const el = document.createElement('a'); el.href = url; el.download = '热厨历史归档_' + a.date + '.json'; el.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function renderArchive() {
    const arcs = (DB.archives || []).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return '<div class="alert alert-warn"><span class="ai">!</span><div><b>归档会冻结当时的BOM、工艺、工时、计划和任务快照。</b>以后修改菜品资料，不会改变已归档历史计划。</div></div><div class="row mt16"><button class="btn btn-primary" data-act="archive-create">归档 ' + state.date + ' 的计划与任务</button><span class="small muted">归档不会删除当前数据，只是保存只读快照。</span></div><div class="table-wrap mt16"><table class="tbl"><thead><tr><th>归档日期</th><th>生产日期</th><th>计划条数</th><th>任务数</th><th>归档时间</th><th>原因</th><th class="actions">操作</th></tr></thead><tbody>' + (arcs.length ? arcs.map(a => '<tr><td class="mono small">' + esc(a.id.slice(0, 12)) + '</td><td><b>' + esc(a.date) + '</b></td><td>' + a.planCount + '</td><td>' + a.taskCount + '</td><td>' + esc(fmtDT(a.createdAt)) + '</td><td>' + esc(a.reason || '') + '</td><td class="actions"><button class="btn btn-xs btn-ghost" data-act="archive-view" data-id="' + esc(a.id) + '">查看</button><button class="btn btn-xs btn-ghost" data-act="archive-download" data-id="' + esc(a.id) + '">下载</button></td></tr>').join('') : '<tr><td colspan="7" class="muted text-center">还没有归档。建议每个学期结束或重要日期归档一次。</td></tr>') + '</tbody></table></div>';
  }
  act('archive-create', async () => {
    const plans = (DB.plans || []).filter(p => p.date === state.date);
    if (!plans.length) throw new Error('当天没有计划可归档');
    if (!await confirmDialog({ title: '归档当天计划', message: '归档 ' + state.date + ' 的 ' + plans.length + ' 条计划和任务快照？归档后历史BOM/工艺不会再被后续修改影响。', confirmText: '归档' })) return;
    const arc = store.archiveDay(state.date, { reason: '手动归档' }); saveDB('已归档 ' + (arc ? arc.planCount : 0) + ' 条计划'); refresh();
  });
  act('archive-view', el => {
    const a = (DB.archives || []).find(x => x.id === el.dataset.id); if (!a) return;
    openModal({ title: '历史归档 · ' + a.date, subtitle: '归档于 ' + fmtDT(a.createdAt) + ' · 只读快照', size: 'xwide', body: '<div class="alert alert-info"><span class="ai">i</span><div>此页展示归档时的计划、任务及菜品BOM/工艺快照；当前菜品资料修改不会改变这里。</div></div><div class="section-head mt16"><h3>计划快照</h3></div><div class="table-wrap"><table class="tbl compact"><thead><tr><th>餐次</th><th>学校</th><th>线路</th><th>菜品</th><th class="num">份数</th><th>状态</th></tr></thead><tbody>' + (a.plans || []).map(p => '<tr><td>' + esc(mealName(p.meal)) + '</td><td>' + esc(schoolName(p.school)) + '</td><td>' + esc(lineName(p.line)) + '</td><td>' + esc(p.dishName) + '</td><td class="num">' + num(p.quantity).toLocaleString() + '</td><td>' + esc(p.status || '') + '</td></tr>').join('') + '</tbody></table></div><div class="section-head mt16"><h3>任务快照</h3><div class="sub">共 ' + (a.tasks || []).length + ' 项</div></div><div class="table-wrap"><table class="tbl compact"><thead><tr><th>时间</th><th>设备</th><th>员工</th><th>菜品</th><th>工序</th><th class="num">批次</th><th>状态</th></tr></thead><tbody>' + (a.tasks || []).slice(0, 200).map(t => '<tr><td>' + esc(t.start || '') + '—' + esc(t.end || '') + '</td><td>' + esc(t.equipmentCode || '') + '</td><td>' + esc(t.employeeName || '') + '</td><td>' + esc(t.dishName) + '</td><td>' + esc(t.stepName) + '</td><td class="num">' + t.batchNo + '/' + t.totalBatches + '</td><td>' + esc(t.status) + '</td></tr>').join('') + '</tbody></table></div>' + ((a.tasks || []).length > 200 ? '<div class="tiny-text muted mt8">仅展示前200项，完整数据请下载归档JSON。</div>' : '') + '<div class="section-head mt16"><h3>菜品BOM/工艺快照</h3></div><div class="table-wrap"><table class="tbl compact"><thead><tr><th>菜品</th><th>BOM版本</th><th>BOM条数</th><th>工序数</th></tr></thead><tbody>' + (a.recipes || []).map(r => '<tr><td>' + esc(r.dishName) + '</td><td>' + (r.bomVersion || '') + '</td><td>' + (r.bom || []).length + '</td><td>' + (r.steps || []).length + '</td></tr>').join('') + '</tbody></table></div>', footer: '<button class="btn btn-ghost" data-act="archive-download" data-id="' + esc(a.id) + '">下载归档JSON</button><button class="btn btn-primary" data-act="close-modal">关闭</button>' });
  });
  act('archive-download', el => { const a = (DB.archives || []).find(x => x.id === el.dataset.id); if (a) { archiveDownload(a); toast('归档JSON已下载'); } });
  function renderHealth() {
    const q = qualityIssues();
    const seedQ = (DB.meta.quality || []);
    const noBom = (DB.dishes || []).filter(d => !d.outOfScope && (!d.bom.length || d.bom.every(b => b.perServingG == null)));
    const noTime = (DB.dishes || []).filter(d => !d.outOfScope && d.steps.some(s => s.durationMin == null));
    const noGrams = (DB.dishes || []).filter(d => !d.outOfScope && d.bom.some(b => b.perServingG == null));
    const out = (DB.dishes || []).filter(d => d.outOfScope);
    return '<div class="alert alert-warn"><span class="ai">!</span><div>数据体检覆盖：缺BOM、缺克重、缺工时、蒸柜参数、员工占位、重复菜名/规格差异。缺失数据不会自动变成“可用”。</div></div><div class="grid grid-4 mt16">' + kpi('菜品', (DB.dishes || []).length, '含不排程', '') + kpi('缺BOM/克重', noBom.length + noGrams.length, '需要人工补充', noBom.length + noGrams.length ? 'red' : 'blue') + kpi('缺工时', noTime.length, '不编造工时', noTime.length ? 'red' : 'blue') + kpi('不排程', out.length, '汤品/主食等', 'orange') + '</div><div class="grid-side mt16"><div class="card card-pad"><div class="section-head"><div><h2>待处理问题</h2><div class="sub">按严重程度排序</div></div></div><div class="quality-list">' + q.concat(seedQ.filter(x => !q.some(y => y.title === x.title))).map(x => '<div class="q-item ' + (x.level === 'error' ? 'err' : 'warn') + '"><span class="qi">' + (x.level === 'error' ? '!' : '△') + '</span><div><b>' + esc(x.title) + '</b><span>' + esc(x.detail) + '</span></div></div>').join('') + '</div></div><div><div class="card card-pad"><div class="section-head"><h2>缺失明细</h2></div><div class="small"><b>缺BOM：</b>' + esc(noBom.map(d => d.name).join('、') || '无') + '</div><div class="small mt8"><b>缺克重：</b>' + esc(noGrams.map(d => d.name).join('、') || '无') + '</div><div class="small mt8"><b>缺工时：</b>' + esc(noTime.map(d => d.name).join('、') || '无') + '</div><div class="small mt8"><b>不排程：</b>' + esc(out.map(d => d.name).join('、') || '无') + '</div></div><div class="card card-pad mt16"><div class="section-head"><h2>导入统计</h2></div><div class="small muted">数据源：' + esc(DB.meta.sourceFile || '—') + '</div><div class="small muted mt8">142条菜单记录 · 249条BOM原始行 · 326条工序原始行 · 321条标准工时 · 45种工序名称</div><div class="small muted mt8">原始资料只标5月日期、无年份；未生成历史生产计划。</div><button class="btn btn-ghost btn-sm mt12" data-act="json-download">先备份再修改</button></div></div></div>';
  }
  function renderSettings() {
    const s = DB.settings;
    return '<div class="card card-pad"><div class="section-head"><div><h2>生产时间与批次参数</h2><div class="sub">修改后影响后续排程；已生成任务不自动改变</div></div></div><form id="settings-form" data-form="settings-save"><div class="form-grid cols-3">' +
      field('普通锅单批容量(kg)', '<input class="input" type="number" min="1" step="0.5" name="batchKg" value="' + esc(s.batchKg) + '">') +
      field('预处理开始', '<input class="input" type="time" name="prepStart" value="' + esc(s.prepStart) + '">') +
      field('出餐生产开始', '<input class="input" type="time" name="serviceStart" value="' + esc(s.serviceStart) + '">') +
      field('休息开始', '<input class="input" type="time" name="breakStart" value="' + esc(s.breakStart) + '">') +
      field('休息结束/下午开始', '<input class="input" type="time" name="breakEnd" value="' + esc(s.breakEnd) + '">') +
      field('下午结束', '<input class="input" type="time" name="afternoonEnd" value="' + esc(s.afternoonEnd) + '">') +
      field('小学午餐截止', '<input class="input" type="time" name="primaryDeadline" value="' + esc(s.primaryDeadline) + '">') +
      field('中学午餐截止', '<input class="input" type="time" name="middleDeadline" value="' + esc(s.middleDeadline) + '">') +
      field('晚餐/下午截止', '<input class="input" type="time" name="dinnerDeadline" value="' + esc(s.dinnerDeadline) + '">') +
      '</div><div class="alert alert-info mt12"><span class="ai">i</span><div>系统按小学/中学分别使用截止时间；07:00前只安排允许预处理的工序，12:00—13:30不排产。蒸柜参数在设备管理填写。</div></div><div class="form-actions"><button class="btn btn-primary" type="submit">保存系统参数</button></div></form></div><div class="card card-pad mt16"><div class="section-head"><div><h2>基础分类</h2><div class="sub">餐次固定为午餐/晚餐；学校类型可维护。生产线路不参与新计划与排程</div></div></div><div class="grid grid-3"><div><div class="row between"><div class="small" style="font-weight:700">餐次</div></div>' + (s.meals || []).slice(0,2).map(m => '<div class="stat-line"><span>' + esc(m.name) + '</span><b>固定</b></div>').join('') + '</div><div><div class="row between"><div class="small" style="font-weight:700">学校类型</div><button class="link-btn" data-act="school-add">＋ 新增</button></div>' + (s.schools || []).map(x => '<div class="stat-line"><span>' + esc(x.name) + '</span><b>' + esc(x.deadline) + '</b></div>').join('') + '</div></div><div class="tiny-text muted mt8">当前只保留午餐/晚餐；学校类型可新增。生产线路字段仅用于历史归档，不参与新计划与排程。</div></div>';
  }
  act('meal-toggle', el => {
    const m = DB.settings.meals.find(x => x.id === el.dataset.id); if (!m) return;
    if (m.active !== false && DB.settings.meals.filter(x => x.active !== false).length <= 1) throw new Error('至少保留一个启用餐次');
    m.active = m.active === false; saveDB(m.name + (m.active ? '已启用' : '已停用')); refresh();
  });
  act('school-add', () => openModal({ title: '新增学校类型', size: 'narrow', body: '<form id="school-form" data-form="school-save"><div class="form-grid">' + field('学校名称', '<input class="input" name="name" placeholder="如：幼儿园" required>') + field('午餐出餐截止', '<input class="input" type="time" name="deadline" value="11:30" required>') + '</div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存</button></div></form>' }));
  forms['school-save'] = f => {
    const fd = new FormData(f); const name = String(fd.get('name') || '').trim(); if (!name) throw new Error('名称不能为空');
    if (DB.settings.schools.some(x => x.name === name)) throw new Error('学校类型已存在');
    DB.settings.schools.push({ id: uid('SCH'), name, deadline: fd.get('deadline') || '11:30' }); saveDB('学校类型已新增'); closeModal(); refresh();
  };
  act('line-add', () => openModal({ title: '新增生产线路', size: 'narrow', body: '<form id="line-form" data-form="line-save"><div class="field"><label>线路名称</label><input class="input" name="name" placeholder="如：6号线 / C餐" required></div><div class="form-actions"><button type="button" class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" type="submit">保存</button></div></form>' }));
  forms['line-save'] = f => {
    const fd = new FormData(f); const name = String(fd.get('name') || '').trim(); if (!name) throw new Error('名称不能为空');
    if (DB.settings.lines.some(x => x.name === name)) throw new Error('线路已存在');
    DB.settings.lines.push({ id: uid('LINE'), name }); saveDB('线路已新增'); closeModal(); refresh();
  };
  forms['settings-save'] = f => {
    const fd = new FormData(f); const s = DB.settings;
    s.batchKg = Number(fd.get('batchKg') || 25); ['prepStart', 'serviceStart', 'breakStart', 'breakEnd', 'afternoonEnd', 'primaryDeadline', 'middleDeadline', 'dinnerDeadline'].forEach(k => s[k] = fd.get(k));
    store.audit('修改系统参数', '批次 ' + s.batchKg + 'kg，截止 ' + s.primaryDeadline + '/' + s.middleDeadline); saveDB('系统参数已保存'); refresh();
  };



  /* ---------- file import handlers ---------- */
  function readFileText(file) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result || '')); r.onerror = () => reject(new Error('文件读取失败')); r.readAsText(file, 'utf-8'); });
  }
  function readFileBuffer(file) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('文件读取失败')); r.readAsArrayBuffer(file); });
  }
  async function handleJSONFile(file) {
    const text = await readFileText(file); const p = store.parseBackup(text);
    state.pendingJson = p;
    openModal({ title: 'JSON恢复预览', size: 'narrow', subtitle: esc(file.name), body: '<div class="alert alert-warn"><span class="ai">!</span><div>确认后将<b>覆盖当前全部数据</b>。请先下载当前备份。</div></div><div class="table-wrap mt12"><table class="tbl"><tbody><tr><td class="muted">导出时间</td><td>' + esc(fmtDT(p.exportedAt)) + '</td></tr><tr><td class="muted">菜品</td><td>' + p.dishCount + '</td></tr><tr><td class="muted">计划</td><td>' + p.planCount + '</td></tr><tr><td class="muted">任务</td><td>' + p.taskCount + '</td></tr><tr><td class="muted">归档</td><td>' + ((p.data.archives || []).length) + '</td></tr></tbody></table></div><div class="form-actions"><button class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-danger" data-act="json-confirm">确认覆盖恢复</button></div>' });
  }
  act('json-confirm', async () => {
    const p = state.pendingJson; if (!p) return;
    if (!await confirmDialog({ title: '再次确认恢复', message: '恢复后当前数据将被替换，且无法撤销。是否继续？', danger: true, confirmText: '恢复' })) return;
    store.replaceDB(p.data); DB = store.getDB(); state.pendingJson = null; state.dishId = DB.dishes[0] ? DB.dishes[0].id : null; state.processDishId = state.dishId; state.woEmployeeId = DB.employees[0] ? DB.employees[0].id : null; saveDB('JSON已恢复'); closeModal(); setRoute('home');
  });
  function cellDate(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'number' && global.XLSX) { const d = global.XLSX.SSF.parse_date_code(v); if (d) return d.y + '-' + pad(d.m) + '-' + pad(d.d); }
    if (v instanceof Date) return v.getFullYear() + '-' + pad(v.getMonth() + 1) + '-' + pad(v.getDate());
    const s = String(v).trim().replace(/[./]/g, '-');
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); return m ? m[1] + '-' + pad(m[2]) + '-' + pad(m[3]) : s;
  }
  function sheetRows(wb, names) {
    for (const n of names) { const key = wb.SheetNames.find(x => x === n || x.replace(/\s/g, '') === n); if (key) { const ws = wb.Sheets[key]; return global.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }); } }
    return null;
  }
  function headerIndex(rows) {
    if (!rows) return null;
    for (let i = 0; i < Math.min(8, rows.length); i++) { const line = rows[i].map(x => String(x).trim()); if (line.some(x => /菜品名称|原料名称|工序名称|工号|设备编号|计划份数/.test(x))) return { idx: i, headers: line }; }
    return { idx: 0, headers: rows[0].map(x => String(x).trim()) };
  }
  function rowMap(headers, row) { const o = {}; headers.forEach((h, i) => { if (h) o[h] = row[i] == null ? '' : row[i]; }); return o; }
  function splitList(v) { return String(v || '').split(/[、,，;；\/]/).map(x => x.trim()).filter(Boolean); }
  function parseExcelWorkbook(wb) {
    const parsed = { dishes: [], bom: {}, process: {}, employees: [], equipment: [], plans: [], errors: [], warnings: [], sheets: [] };
    const dishSheet = sheetRows(wb, ['菜品', '菜品资料']);
    let hm = headerIndex(dishSheet);
    if (dishSheet && hm) {
      parsed.sheets.push('菜品');
      for (let i = hm.idx + 1; i < dishSheet.length; i++) {
        const r = rowMap(hm.headers, dishSheet[i]); if (!r['菜品名称']) continue;
        parsed.dishes.push({ name: String(r['菜品名称']).trim(), group: String(r['班组'] || '').trim(), status: String(r['状态'] || '').trim(), note: String(r['备注'] || '').trim() });
      }
    }
    const bomSheet = sheetRows(wb, ['BOM', 'BOM原料', '原料']);
    hm = headerIndex(bomSheet);
    if (bomSheet && hm) {
      parsed.sheets.push('BOM');
      for (let i = hm.idx + 1; i < bomSheet.length; i++) {
        const r = rowMap(hm.headers, bomSheet[i]); const n = String(r['菜品名称'] || '').trim(); const ing = String(r['原料名称'] || '').trim();
        if (!n || !ing) continue;
        const raw = r['单份克重g'] != null && r['单份克重g'] !== '' ? r['单份克重g'] : r['单份克重(g)'] != null ? r['单份克重(g)'] : r['单份用量'];
        let grams = null; if (raw !== '' && raw != null && !String(raw).includes('未提供')) { const mm = String(raw).match(/([\d.]+)\s*(kg|千克|g|克)/i); if (mm) grams = Number(mm[1]) * (/kg|千克/i.test(mm[2]) ? 1000 : 1); }
        if (!parsed.bom[n]) parsed.bom[n] = [];
        parsed.bom[n].push({ ingredientName: ing, perServingG: isNaN(grams) ? null : grams, note: String(r['备注'] || '').trim() });
      }
    }
    const procSheet = sheetRows(wb, ['工艺', '工艺路线', '工序']);
    hm = headerIndex(procSheet);
    if (procSheet && hm) {
      parsed.sheets.push('工艺');
      for (let i = hm.idx + 1; i < procSheet.length; i++) {
        const r = rowMap(hm.headers, procSheet[i]); const n = String(r['菜品名称'] || '').trim(); const sn = String(r['工序名称'] || '').trim();
        if (!n || !sn) continue;
        if (!parsed.process[n]) parsed.process[n] = [];
        parsed.process[n].push({ name: sn, order: Number(r['工序顺序'] || parsed.process[n].length + 1), operation: String(r['工序类型'] || '').trim() || '焯水', durationMin: r['标准工时分钟'] === '' || r['标准工时分钟'] == null ? null : Number(r['标准工时分钟']), peoplePerBatch: Number(r['单批人数'] || 1), dependsRaw: String(r['前置工序'] || '').trim(), note: String(r['备注'] || '').trim(), equipmentType: String(r['设备类型'] || '').trim() });
      }
    }
    const empSheet = sheetRows(wb, ['员工', '人员']);
    hm = headerIndex(empSheet);
    if (empSheet && hm) {
      parsed.sheets.push('员工');
      for (let i = hm.idx + 1; i < empSheet.length; i++) {
        const r = rowMap(hm.headers, empSheet[i]); const code = String(r['工号'] || '').trim(); const name = String(r['姓名'] || '').trim(); if (!code || !name) continue;
        parsed.employees.push({ code, name, group: String(r['班组'] || '').trim(), shift: String(r['班次'] || '').trim(), mobile: /是|true|1/.test(String(r['机动人员'] || '')), skills: splitList(r['技能工序']), equipmentTypes: splitList(r['设备类型']), note: String(r['备注'] || '') });
      }
    }
    const eqSheet = sheetRows(wb, ['设备']);
    hm = headerIndex(eqSheet);
    if (eqSheet && hm) {
      parsed.sheets.push('设备');
      for (let i = hm.idx + 1; i < eqSheet.length; i++) {
        const r = rowMap(hm.headers, eqSheet[i]); const code = String(r['设备编号'] || '').trim(); if (!code) continue;
        parsed.equipment.push({ code, name: String(r['设备名称'] || '').trim(), type: String(r['类型'] || 'M').trim(), capacityKg: Number(r['容量kg'] || 25), status: String(r['状态'] || '可用').trim(), operations: splitList(r['允许工序']), shelvesPerCabinet: r['每柜蒸架数'] ? Number(r['每柜蒸架数']) : null, note: String(r['备注'] || '') });
      }
    }
    const planSheet = sheetRows(wb, ['日计划', '生产计划']);
    hm = headerIndex(planSheet);
    if (planSheet && hm) {
      parsed.sheets.push('日计划');
      for (let i = hm.idx + 1; i < planSheet.length; i++) {
        const r = rowMap(hm.headers, planSheet[i]); const dishName = String(r['菜品名称'] || r['菜品'] || '').trim(); const date = cellDate(r['日期']); if (!dishName || !date) continue;
        parsed.plans.push({ date, meal: String(r['餐次'] || '').trim(), school: String(r['学校'] || '').trim(), line: String(r['线路'] || '').trim(), dishName, quantity: Number(r['计划份数'] || 0), note: String(r['备注'] || '') });
      }
    }
    if (!parsed.sheets.length) parsed.errors.push('未识别到任何工作表。请使用模板中的“菜品/BOM/工艺/员工/设备/日计划”表名和表头。');
    if (!parsed.dishes.length && !Object.keys(parsed.bom).length && !Object.keys(parsed.process).length) parsed.errors.push('没有可导入的菜品/BOM/工艺数据。');
    return parsed;
  }
  async function handleExcelFile(file) {
    const buf = await readFileBuffer(file); const wb = global.XLSX.read(buf, { type: 'array' });
    const parsed = parseExcelWorkbook(wb); state.pendingImport = parsed;
    const counts = [['识别工作表', parsed.sheets.join('、') || '无'], ['菜品', parsed.dishes.length], ['BOM菜品', Object.keys(parsed.bom).length], ['工艺菜品', Object.keys(parsed.process).length], ['员工', parsed.employees.length], ['设备', parsed.equipment.length], ['日计划', parsed.plans.length]];
    openModal({ title: 'Excel导入预览', subtitle: esc(file.name), size: 'wide', body: '<div class="alert ' + (parsed.errors.length ? 'alert-error' : 'alert-info') + '"><span class="ai">' + (parsed.errors.length ? '!' : 'i') + '</span><div>' + (parsed.errors.length ? parsed.errors.map(esc).join('<br>') : '解析完成；确认后才会写入正式数据。') + '</div></div><div class="table-wrap mt12"><table class="tbl"><tbody>' + counts.map(x => '<tr><td class="muted" style="width:160px">' + esc(x[0]) + '</td><td>' + esc(x[1]) + '</td></tr>').join('') + '</tbody></table></div>' + (parsed.warnings.length ? '<div class="alert alert-warn mt12"><span class="ai">!</span><div>' + parsed.warnings.map(esc).join('<br>') + '</div></div>' : '') + '<div class="form-actions"><button class="btn btn-ghost" data-act="close-modal">取消</button><button class="btn btn-primary" data-act="excel-confirm" ' + (parsed.errors.length ? 'disabled' : '') + '>确认导入</button></div>' });
  }
  act('excel-confirm', async () => {
    const p = state.pendingImport; if (!p) return;
    if (!await confirmDialog({ title: '确认写入导入数据', message: '将写入预览中的菜品/BOM/工艺/员工/设备/日计划。同名菜品更新，不删除原有其他数据。', confirmText: '确认导入' })) return;
    try {
      applyExcelImport(p); store.audit('Excel导入', '菜品 ' + p.dishes.length + '，BOM ' + Object.keys(p.bom).length + '，工艺 ' + Object.keys(p.process).length + '，计划 ' + p.plans.length);
      state.pendingImport = null; saveDB('Excel导入完成'); closeModal(); refresh();
    } catch (e) { throw e; }
  });
  function applyExcelImport(p) {
    const now = new Date().toISOString();
    p.dishes.forEach(x => {
      let d = DB.dishes.find(y => y.name === x.name);
      if (!d) { d = { id: 'D' + String((DB.dishes || []).length + 1).padStart(3, '0'), name: x.name, displayName: x.name, group: x.group || '副荤', category: x.group || '副荤', status: x.status || '待完善', outOfScope: x.status === '不纳入排程', bomVersion: 1, processVersion: 1, bom: [], steps: [], bomSnapshots: [], processSnapshots: [], sourceOccurrences: [], note: x.note || '', createdAt: now, updatedAt: now }; DB.dishes.push(d); }
      else { if (x.group) d.group = x.group; if (x.status) d.status = x.status; d.outOfScope = x.status === '不纳入排程'; if (x.note) d.note = x.note; d.updatedAt = now; }
    });
    Object.keys(p.bom).forEach(name => {
      const d = DB.dishes.find(y => y.name === name); if (!d) { p.warnings.push('BOM引用了不存在的菜品：' + name); return; }
      const next = p.bom[name].map((b, i) => { const ing = store.ensureIngredient(b.ingredientName); return { id: 'B-' + d.id + '-' + String(i + 1).padStart(2, '0'), ingredientId: ing.id, ingredientName: b.ingredientName, perServingG: b.perServingG, perServingCount: null, raw: b.perServingG == null ? '待完善' : b.perServingG + 'g', note: b.note || '' }; });
      d.bom = next; store.bumpBom(d, 'Excel导入'); d.status = dishStatus(d);
    });
    Object.keys(p.process).forEach(name => {
      const d = DB.dishes.find(y => y.name === name); if (!d) { p.warnings.push('工艺引用了不存在的菜品：' + name); return; }
      const list = p.process[name].slice().sort((a, b) => a.order - b.order);
      const steps = list.map((s, i) => ({ id: 'P-' + d.id + '-' + String(i + 1).padStart(2, '0'), dishId: d.id, order: i + 1, name: s.name, sourceName: s.name, operation: s.operation, inputRule: 'all', durationMin: s.durationMin, peoplePerBatch: s.peoplePerBatch || 1, equipmentType: s.equipmentType || null, phase: (s.operation === '焯水' || s.operation === '滑油' || s.operation === '煮汁') ? 'prep' : 'cook', dependsOn: [], note: s.note || '', sourceRaw: 'Excel导入', active: true }));
      // 前置工序：名称或顺序号
      list.forEach((s, i) => { if (!s.dependsRaw) return; const refs = splitList(s.dependsRaw); steps[i].dependsOn = refs.map(ref => { const byOrder = /^\d+$/.test(ref) ? list[Number(ref) - 1] : null; const byName = list.find(x => x.name === ref); const target = byOrder || byName; const idx = target ? list.indexOf(target) : -1; return idx >= 0 ? steps[idx].id : null; }).filter(Boolean); });
      d.steps = steps; store.bumpProcess(d, 'Excel导入'); d.status = dishStatus(d);
    });
    p.employees.forEach(x => {
      let e = DB.employees.find(y => y.code === x.code);
      if (!e) { e = { id: uid('E'), code: x.code, name: x.name, group: x.group || '主荤', shiftId: 'SH-EARLY', active: true, mobile: false, canCrossGroup: false, skills: [], equipmentTypes: [], note: '' }; DB.employees.push(e); }
      e.name = x.name; if (x.group) e.group = x.group; if (x.shift) { const sh = (DB.shifts || []).find(s => s.name === x.shift || s.id === x.shift); if (sh) e.shiftId = sh.id; } e.mobile = !!x.mobile; e.skills = x.skills.length ? x.skills : e.skills; e.equipmentTypes = x.equipmentTypes.length ? x.equipmentTypes : e.equipmentTypes; e.note = x.note || e.note;
    });
    p.equipment.forEach(x => {
      let e = DB.equipment.find(y => y.code === x.code);
      if (!e) { e = { id: 'EQ-' + x.code, code: x.code, name: x.name || x.code, type: x.type, group: x.type === 'M' ? '主荤' : x.type === 'S' ? '副荤' : x.type === 'V' ? '素菜' : x.type === 'F' ? '机动' : '蒸制', capacityKg: 25, operations: [], status: '可用', active: true, note: '', steam: x.type === 'Z', shelvesPerCabinet: null, traysPerShelf: 36, eggsPerTray: 36, steamMinutes: 6 }; DB.equipment.push(e); }
      e.name = x.name || e.name; e.type = x.type || e.type; e.capacityKg = x.capacityKg || e.capacityKg; e.status = x.status || e.status; e.operations = x.operations.length ? x.operations : e.operations; e.shelvesPerCabinet = x.shelvesPerCabinet || e.shelvesPerCabinet; e.active = e.status === '可用';
      if (e.type === 'Z' && e.shelvesPerCabinet) DB.settings.steam.shelvesPerCabinet = e.shelvesPerCabinet;
    });
    p.plans.forEach(x => {
      const d = DB.dishes.find(y => y.name === x.dishName); if (!d) { p.warnings.push('日计划引用了不存在的菜品：' + x.dishName); return; }
      const meal = (DB.settings.meals || []).find(m => m.name === x.meal || m.id === x.meal); const school = (DB.settings.schools || []).find(s => s.name === x.school || s.id === x.school); const line = (DB.settings.lines || []).find(l => l.name === x.line || l.id === x.line);
      const exists = DB.plans.find(y => y.date === x.date && y.meal === (meal ? meal.id : x.meal) && y.school === (school ? school.id : x.school) && y.line === (line ? line.id : x.line) && y.dishId === d.id);
      if (exists) exists.quantity = Number(exists.quantity) + x.quantity;
      else DB.plans.push({ id: uid('PL'), date: x.date, meal: meal ? meal.id : x.meal, school: school ? school.id : x.school, line: '', dishId: d.id, dishName: d.name, group: d.group, quantity: x.quantity, note: x.note || '', status: '草稿', createdAt: now, source: 'excel' });
    });
  }
  document.addEventListener('change', async e => {
    if (e.target.id === 'json-file' && e.target.files[0]) { try { await handleJSONFile(e.target.files[0]); } catch (er) { err(er); } e.target.value = ''; }
    if (e.target.id === 'excel-file' && e.target.files[0]) { try { await handleExcelFile(e.target.files[0]); } catch (er) { err(er); } e.target.value = ''; }
  });

  /* ---------- init ---------- */
  function init() {
    DB = store.load();
    state.dishId = (DB.dishes || [])[0] ? DB.dishes[0].id : null;
    state.processDishId = state.dishId;
    state.woEmployeeId = null;
    state.semesterStart = (DB.plans || []).length ? DB.plans.map(p => p.date).sort()[0] : today().slice(0, 8) + '01';
    state.semesterEnd = today();
    // seed initial archive? no
    const route = (location.hash || '#/home').replace(/^#\//, '').split('?')[0] || 'home';
    setRoute(route);
    if (!location.hash) history.replaceState(null, '', '#/home');
    document.addEventListener('pmc:saved', e => {
      const el = $('#save-state');
      if (!el) return;
      el.innerHTML = e.detail.ok ? '<span class="dot"></span> 已自动保存 · ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '<span class="dot" style="background:#e57373"></span> 保存失败，请备份';
    });
    if (store.getLoadError()) toast(store.getLoadError(), 'err', 7000);
    if (!DB.settings.steam.shelvesPerCabinet) setTimeout(() => toast('提示：大蒸柜每柜蒸架数未配置，蒸制任务暂不排程。可到设备管理填写。', 'warn', 6500), 1200);
  }

  global.PMC.app = { openModal, closeModal, confirmDialog, toast, act, state, refresh, get DB() { return DB; }, render, openPlanAdd, planEdit, qualityIssues, actions, forms, filterBomList: filterDishList, filterProcessList: filterDishList };
  document.addEventListener('DOMContentLoaded', init);
})(window);

