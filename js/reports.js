/* Excel 报表中心：所有导出均为“计划数据”，不冒充实际产量 */
(function (global) {
  'use strict';
  const S = global.PMC.scheduler;
  const U = {
    pad: n => String(n).padStart(2, '0'),
    today: () => { const d = new Date(); return d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()); },
    addDays: (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()); },
    weekStart: iso => { const d = new Date(iso + 'T12:00:00'); const dow = d.getDay() || 7; d.setDate(d.getDate() - dow + 1); return d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()); },
    weekday: iso => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(iso + 'T12:00:00').getDay()],
    fmtDate: iso => iso ? iso.replace(/-/g, '/') : '',
    safe: s => String(s || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80),
    num: v => (v == null || isNaN(Number(v)) ? 0 : Number(v)),
    round: (v, n) => Number(Number(v || 0).toFixed(n == null ? 2 : n))
  };
  const mealName = (db, id) => { if (id === 'dinner' || id === '晚餐' || id === 'afternoon' || id === '下午生产' || id === '下午') return '晚餐'; if (id === 'lunch' || id === '午餐' || id === 'breakfast' || id === '早餐') return '午餐'; const m = (db.settings.meals || []).find(x => x.id === id || x.name === id); return m ? m.name : (id || ''); };
  const schoolName = (db, id) => { const s = (db.settings.schools || []).find(x => x.id === id || x.name === id); return s ? s.name : (id || ''); };
  const lineName = (db, id) => { const l = (db.settings.lines || []).find(x => x.id === id || x.name === id); return l ? l.name : (id || ''); };
  const groupName = (db, id) => { const g = (db.settings.groups || []).find(x => x.id === id || x.name === id); return g ? g.name : (id || ''); };
  function dishOf(db, id) { return (db.dishes || []).find(d => d.id === id) || { name: '（菜品已删除）', bom: [], steps: [] }; }
  function plansOf(db, start, end, filters) {
    filters = filters || {};
    let list = (db.plans || []).filter(p => p.status !== '已归档' && (!start || p.date >= start) && (!end || p.date <= end));
    if (filters.date) list = list.filter(p => p.date === filters.date);
    if (filters.school) list = list.filter(p => p.school === filters.school || p.schoolName === filters.school);
    if (filters.meal) list = list.filter(p => p.meal === filters.meal || p.mealName === filters.meal);
    if (filters.line) list = list.filter(p => p.line === filters.line || p.lineName === filters.line);
    return list.sort((a, b) => a.date.localeCompare(b.date) || String(a.meal).localeCompare(String(b.meal)) || String(a.school).localeCompare(String(b.school)) || String(a.dishName).localeCompare(String(b.dishName)));
  }
  function tasksOf(db, start, end, filters) {
    filters = filters || {};
    let list = (db.tasks || []).filter(t => (!start || t.date >= start) && (!end || t.date <= end));
    if (filters.date) list = list.filter(t => t.date === filters.date);
    if (filters.employeeId) list = list.filter(t => t.employeeId === filters.employeeId);
    if (filters.group) list = list.filter(t => t.group === filters.group);
    if (filters.shiftId) list = list.filter(t => t.shiftId === filters.shiftId);
    if (filters.equipmentId) list = list.filter(t => t.equipmentId === filters.equipmentId);
    return list;
  }
  function planKg(dish, qty) {
    if ((dish.bom || []).some(b => b.perServingG == null)) return null;
    return U.round((dish.bom || []).reduce((a, b) => a + Number(b.perServingG) * qty / 1000, 0), 3);
  }
  function bomKgDetail(dish, qty) {
    const map = {};
    (dish.bom || []).forEach(b => { if (b.perServingG != null) map[b.ingredientName] = (map[b.ingredientName] || 0) + b.perServingG * qty / 1000; });
    return Object.keys(map).map(k => [k, U.round(map[k], 3)]);
  }
  function statusText(p) { return p.status || '草稿'; }
  function depsText(db, t) { return (t.depTaskIds || []).map(id => { const d = (db.tasks || []).find(x => x.id === id); return d ? (d.stepName + ' 第' + d.batchNo + '批') : ''; }).filter(Boolean).join('；'); }

  function sheet(wb, name, aoa, opts) {
    opts = opts || {};
    const ws = global.XLSX.utils.aoa_to_sheet(aoa);
    if (opts.cols) ws['!cols'] = opts.cols.map(w => ({ wch: w }));
    if (opts.merges) ws['!merges'] = opts.merges;
    if (opts.rows) ws['!rows'] = opts.rows;
    if (opts.breaks) ws['!rowBreaks'] = opts.breaks;
    ws['!margins'] = { left: 0.35, right: 0.35, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };
    ws['!pageSetup'] = { paperSize: 9, orientation: opts.landscape ? 'landscape' : 'portrait', fitToWidth: 1, fitToHeight: 0 };
    global.XLSX.utils.book_append_sheet(wb, ws, U.safe(name).slice(0, 31) || 'Sheet');
    return ws;
  }
  function titleBlock(title, subtitle) {
    return [[title], [subtitle || ''], []];
  }
  function exportBook(wb, name, prefix) {
    const date = new Date();
    const stamp = date.getFullYear() + U.pad(date.getMonth() + 1) + U.pad(date.getDate());
    global.XLSX.writeFile(wb, U.safe((prefix || name) + '_' + stamp + '.xlsx'), { compression: true });
  }

  /* ---------- 每日计划 ---------- */
  function dailyPlan(db, params) {
    params = params || {}; const date = params.date || U.today();
    const plans = plansOf(db, date, date, params);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨每日生产计划', '日期：' + date + '　星期：' + U.weekday(date) + '　餐次：' + (params.meal ? mealName(db, params.meal) : '全部') + '　学校：' + (params.school ? schoolName(db, params.school) : '全部') + '　（计划数据，不是实际产量）');
    aoa.push(['序号', '餐次', '学校', '线路', '菜品', '班组', '计划份数', 'BOM原料总重(kg)', '已排任务数', '计划状态', '备注']);
    plans.forEach((p, i) => {
      const dish = dishOf(db, p.dishId);
      const tasks = (db.tasks || []).filter(t => t.planItemId === p.id);
      aoa.push([i + 1, mealName(db, p.meal), schoolName(db, p.school), lineName(db, p.line), p.dishName || dish.name, groupName(db, p.group || dish.group), Number(p.quantity || 0), planKg(dish, Number(p.quantity || 0)) == null ? '待完善' : planKg(dish, Number(p.quantity || 0)), tasks.length, statusText(p), p.note || '']);
    });
    aoa.push(['合计', '', '', '', plans.length + ' 道菜', '', plans.reduce((a, p) => a + Number(p.quantity || 0), 0), '', (db.tasks || []).filter(t => t.date === date).length, '', '']);
    sheet(wb, '每日生产计划', aoa, { cols: [5, 9, 9, 9, 20, 9, 10, 14, 10, 10, 26], merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 10 } }], rows: [{ hpt: 26 }, { hpt: 18 }], landscape: true, breaks: [] });
    // BOM 明细
    const bd = ['原料名称', '合计需求(kg)'];
    const bomMap = {};
    plans.forEach(p => bomKgDetail(dishOf(db, p.dishId), Number(p.quantity || 0)).forEach(([n, kg]) => { bomMap[n] = (bomMap[n] || 0) + kg; }));
    Object.keys(bomMap).sort().forEach(n => bd.push([n, U.round(bomMap[n], 3)]));
    bd.push(['合计', U.round(Object.values(bomMap).reduce((a, b) => a + b, 0), 3)]);
    sheet(wb, 'BOM原料需求', [['日期：' + date + '　原料需求汇总（kg）'], [], bd], { cols: [24, 16] });
    exportBook(wb, '每日生产计划', '每日生产计划_' + date);
    return wb;
  }

  /* ---------- 周计划 ---------- */
  function weeklyPlan(db, params) {
    params = params || {}; const start = params.start || U.weekStart(params.date || U.today()); const end = U.addDays(start, 6);
    const plans = plansOf(db, start, end, params);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨周生产计划', '周期：' + start + ' 至 ' + end + '　（计划数据，不是实际产量）');
    aoa.push(['日期', '星期', '餐次', '学校', '线路', '菜品', '班组', '计划份数', '已排任务', '状态', '备注']);
    plans.forEach(p => {
      const dish = dishOf(db, p.dishId);
      aoa.push([p.date, U.weekday(p.date), mealName(db, p.meal), schoolName(db, p.school), lineName(db, p.line), p.dishName || dish.name, groupName(db, p.group || dish.group), Number(p.quantity || 0), (db.tasks || []).filter(t => t.planItemId === p.id).length, statusText(p), p.note || '']);
    });
    aoa.push(['合计', '', '', '', '', plans.length + ' 道菜', '', plans.reduce((a, p) => a + Number(p.quantity || 0), 0), '', '', '']);
    sheet(wb, '周生产计划', aoa, { cols: [11, 7, 9, 9, 9, 20, 9, 10, 9, 9, 24], merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 10 } }], landscape: true });
    // 按日汇总
    const byDay = {};
    plans.forEach(p => { byDay[p.date] = (byDay[p.date] || 0) + Number(p.quantity || 0); });
    const ds = [['日期', '星期', '计划份数', '菜品条数']];
    for (let i = 0; i < 7; i++) { const d = U.addDays(start, i); ds.push([d, U.weekday(d), byDay[d] || 0, plans.filter(p => p.date === d).length]); }
    sheet(wb, '每日汇总', ds, { cols: [12, 8, 12, 10] });
    exportBook(wb, '周生产计划', '周生产计划_' + start);
    return wb;
  }

  /* ---------- 员工工单 ---------- */
  function workorderBlocks(db, date, employeeList) {
    const blocks = [];
    employeeList.forEach(emp => {
      const rawTasks = (db.tasks || []).filter(t => t.date === date && t.employeeId === emp.id).sort((a, b) => (a.startMin || 9999) - (b.startMin || 9999));
      const shift = (db.shifts || []).find(s => s.id === emp.shiftId || s.name === emp.shiftId) || (db.shifts || []).find(s => /中班|白班/.test(String(emp.shiftId)) && s.id === 'SH-MID') || {};
      blocks.push({ emp, tasks: S.mergeTasks(rawTasks), rawTasks, shift });
    });
    return blocks;
  }
  function employeeWorkorder(db, params) {
    params = params || {}; const date = params.date || U.today();
    let emps = (db.employees || []).filter(e => e.active !== false);
    if (params.employeeIds && params.employeeIds.length) emps = emps.filter(e => params.employeeIds.includes(e.id));
    if (params.group) emps = emps.filter(e => e.group === params.group);
    if (params.shiftId) emps = emps.filter(e => e.shiftId === params.shiftId);
    emps.sort((a, b) => String(a.group).localeCompare(String(b.group)) || String(a.shiftId).localeCompare(String(b.shiftId)) || String(a.code).localeCompare(String(b.code)));
    const wb = global.XLSX.utils.book_new();
    const blocks = workorderBlocks(db, date, emps).filter(b => b.tasks.length || params.includeEmpty);
    const aoa = []; const breaks = []; const merges = []; let r = 0;
    if (!blocks.length) { sheet(wb, '员工工单', [['所选条件下没有可打印的已排任务'], ['日期：' + date]], { cols: [80] }); exportBook(wb, '员工工单', '员工工单_' + date); return wb; }
    blocks.forEach((b, bi) => {
      const startRow = r;
      aoa.push(['中央厨房热厨 · 每日员工工单']);
      merges.push({ s: { r, c: 0 }, e: { r, c: 8 } }); r++;
      aoa.push(['日期：' + date + '　姓名：' + b.emp.name + '　工号：' + b.emp.code + '　班组：' + b.emp.group + '　班次：' + (b.shift.name || b.emp.shiftId)]);
      merges.push({ s: { r, c: 0 }, e: { r, c: 8 } }); r++;
      aoa.push(['时间', '设备/岗位', '菜品', '工序', '批次', '处理重量', '计划份数', '前置任务', '备注']); r++;
      if (!b.tasks.length) { aoa.push(['—', '—', '本日无已排任务', '—', '—', '—', '—', '—', '请向班长确认']); r++; }
      b.tasks.forEach(t => {
        aoa.push([t.timeText, t.equipmentCode || '辅助台', t.dishName, t.stepName, t.batchLabel + '（第' + t.batchNosText + '批）', t.weightText, t.qty || '', depsText(db, t), t.note || (t.late ? '超截止' : '')]);
        r++;
      });
      aoa.push(['合计', b.tasks.length + ' 行 / 原始 ' + b.rawTasks.length + ' 批', '', '', '', b.rawTasks.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0) + ' 分钟', '', '', '员工签字：________']); r++;
      aoa.push([]); r++;
      if (bi < blocks.length - 1) breaks.push(r - 1);
      r++;
    });
    sheet(wb, '员工工单', aoa, { cols: [16, 13, 20, 17, 10, 13, 9, 24, 22], merges, breaks, rows: [{ hpt: 28 }], landscape: false });
    // 后台批次明细保留在第二张表，便于追溯；打印页只使用上面的合并工单。
    const detail = [['日期', '员工', '工号', '班组', '班次', '设备', '菜品', '工序', '批次', '开始', '结束', '处理重量', '计划份数', '状态']];
    blocks.forEach(b => b.rawTasks.forEach(t => detail.push([date, b.emp.name, b.emp.code, b.emp.group, b.shift.name || '', t.equipmentCode || '辅助台', t.dishName, t.stepName, t.batchNo + '/' + t.totalBatches, t.start, t.end, t.batchWeight == null ? (t.displayWeight || '') : t.batchWeight, t.qty, t.status])));
    sheet(wb, '批次明细', detail, { cols: [11, 12, 9, 8, 8, 10, 18, 16, 9, 8, 8, 12, 9, 9], landscape: true });
    exportBook(wb, '员工工单', '员工工单_' + date);
    return wb;
  }
  function teamWorkorder(db, params) {
    params = params || {}; const date = params.date || U.today();
    const groups = params.group ? [params.group] : ['主荤', '副荤', '素菜', '蒸制', '主食'];
    const wb = global.XLSX.utils.book_new();
    groups.forEach(g => {
      let emps = (db.employees || []).filter(e => e.active !== false && e.group === g);
      if (params.shiftId) emps = emps.filter(e => e.shiftId === params.shiftId);
      if (!emps.length) return;
      const blocks = workorderBlocks(db, date, emps).filter(b => b.tasks.length || params.includeEmpty);
      if (!blocks.length) return;
      const aoa = []; const breaks = []; let r = 0;
      blocks.forEach((b, bi) => {
        aoa.push(['班组员工工单 · ' + g + '　' + date + '　' + (b.emp.name) + '（' + (b.shift.name || '') + '）']); r++;
        aoa.push(['时间', '设备', '菜品', '工序', '批次', '重量', '份数', '备注']); r++;
        b.tasks.forEach(t => { aoa.push([t.timeText, t.equipmentCode || '辅助台', t.dishName, t.stepName, t.batchLabel, t.weightText, t.qty || '', t.note || '']); r++; });
        if (!b.tasks.length) { aoa.push(['—', '—', '无已排任务', '—', '—', '—', '—', '—']); r++; }
        aoa.push(['合计', b.tasks.length + '行 / 原始 ' + b.rawTasks.length + '批', b.rawTasks.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0) + '分钟', '', '', '', '', '']); r++;
        aoa.push([]); r++;
        if (bi < blocks.length - 1) breaks.push(r - 1);
        r++;
      });
      sheet(wb, g + '组工单', aoa, { cols: [16, 12, 20, 17, 10, 12, 9, 22], breaks });
    });
    if (!wb.SheetNames.length) sheet(wb, '无数据', [['所选条件下没有可导出的员工工单']]);
    exportBook(wb, '班组员工工单', '班组工单_' + date);
    return wb;
  }

  /* ---------- 设备任务单 ---------- */
  function equipmentTasks(db, params) {
    params = params || {}; const date = params.date || U.today();
    let eqs = (db.equipment || []).filter(e => e.active !== false);
    if (params.equipmentId) eqs = eqs.filter(e => e.id === params.equipmentId);
    if (params.type) eqs = eqs.filter(e => e.type === params.type);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨设备任务单', '日期：' + date + '　（计划任务；单位：分钟/公斤）');
    aoa.push(['设备编号', '设备名称', '类型', '时间段', '时长(分)', '员工', '菜品', '工序', '批次', '总重量', '状态']);
    eqs.forEach(e => {
      const raw = (db.tasks || []).filter(t => t.date === date && t.equipmentId === e.id).sort((a, b) => (a.startMin || 9999) - (b.startMin || 9999));
      if (!raw.length) { aoa.push([e.code, e.name, e.type, '', 0, '', '无任务', '', '', '', e.status]); return; }
      S.mergeTasks(raw).forEach(t => aoa.push([e.code, e.name, e.type, t.timeText, t.rawTasks.reduce((a, x) => a + (x.endMin - x.startMin || 0), 0), t.employeeName || '', t.dishName, t.stepName, t.batchLabel, t.weightText, t.status]));
    });
    sheet(wb, '设备任务单', aoa, { cols: [10, 12, 8, 18, 9, 12, 18, 14, 9, 12, 9], landscape: true });
    exportBook(wb, '设备任务单', '设备任务单_' + date);
    return wb;
  }

  /* ---------- BOM 汇总 ---------- */
  function bomSummary(db, params) {
    params = params || {}; const start = params.start || params.date || U.today(); const end = params.end || start;
    const plans = plansOf(db, start, end, params);
    const wb = global.XLSX.utils.book_new();
    const map = {}; const detail = [];
    plans.forEach(p => {
      const dish = dishOf(db, p.dishId);
      (dish.bom || []).forEach(b => {
        if (b.perServingG == null) return;
        const kg = b.perServingG * Number(p.quantity || 0) / 1000;
        if (!map[b.ingredientName]) map[b.ingredientName] = { kg: 0, dishes: new Set() };
        map[b.ingredientName].kg += kg; map[b.ingredientName].dishes.add(dish.name);
        detail.push([p.date, mealName(db, p.meal), schoolName(db, p.school), lineName(db, p.line), dish.name, b.ingredientName, b.perServingG, p.quantity, U.round(kg, 3)]);
      });
    });
    const aoa = titleBlock('中央厨房热厨 BOM 原料需求汇总', '统计区间：' + start + ' 至 ' + end + '　（计划用量，不是采购/库存/实际消耗）');
    aoa.push(['原料名称', '计划需求(kg)', '涉及菜品数']);
    Object.keys(map).sort((a, b) => map[b].kg - map[a].kg).forEach(k => aoa.push([k, U.round(map[k].kg, 3), map[k].dishes.size]));
    aoa.push(['合计', U.round(Object.values(map).reduce((a, x) => a + x.kg, 0), 3), '']);
    sheet(wb, '原料汇总', aoa, { cols: [22, 16, 12], merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } }] });
    const d = [['日期', '餐次', '学校', '线路', '菜品', '原料', '单份(g)', '份数', '需求(kg)']].concat(detail);
    sheet(wb, '需求明细', d, { cols: [11, 9, 9, 9, 20, 18, 9, 9, 11], landscape: true });
    exportBook(wb, 'BOM原料需求', 'BOM原料需求_' + start + '_' + end);
    return wb;
  }

  /* ---------- 工序批次计算表 ---------- */
  function processBatches(db, params) {
    params = params || {}; const date = params.date || U.today();
    const plans = plansOf(db, date, date, params);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨工序批次计算表', '日期：' + date + '　批次基准：' + db.settings.batchKg + 'kg/批；蒸蛋按盘/架/柜另算；缺失数据不编造');
    aoa.push(['菜品', '班组', '工序', '投料范围', '实际处理重量(kg)', '单批容量(kg)', '批次数', '标准工时(分/批)', '总设备/人工工时(分)', '每批人数', '设备类型', '状态']);
    plans.forEach(p => {
      const dish = dishOf(db, p.dishId);
      (dish.steps || []).filter(s => s.active !== false).forEach(s => {
        if (dish.name === '蒸水蛋' && s.operation === '蒸制') {
          const info = S.steamInfo(db, dish, p.quantity);
          aoa.push([dish.name, dish.group, s.name, '鸡蛋/猪肉沫（按盘架）', info.racks + '架', '每柜' + (info.shelves || '?') + '架', info.cabinets == null ? '待配置' : info.cabinets, info.steamMinutes, info.cabinets == null ? '—' : info.cabinets * info.steamMinutes, 1, 'Z 大蒸柜', info.configured ? '可算' : '蒸柜参数待配置']);
          return;
        }
        const bp = S.batchPlan(db, dish, s, p.quantity);
        aoa.push([dish.name, dish.group, s.name, S.inputNames(db, dish, s).join('、') || '—', bp.weightKg == null ? '待完善' : bp.weightKg, bp.cap, bp.batches || '—', s.durationMin == null ? '待完善' : s.durationMin, (bp.batches && s.durationMin != null) ? bp.batches * s.durationMin : '—', s.peoplePerBatch || 1, s.equipmentType || '辅助台', s.durationMin == null ? '工时待完善' : '可算']);
      });
    });
    sheet(wb, '工序批次计算', aoa, { cols: [18, 8, 17, 24, 16, 12, 9, 12, 16, 9, 10, 13], landscape: true });
    exportBook(wb, '工序批次计算表', '工序批次计算_' + date);
    return wb;
  }

  /* ---------- 人员 / 设备负荷 ---------- */
  function employeeLoad(db, params) {
    params = params || {}; const date = params.date || U.today();
    let rows = (db.employees || []).filter(e => e.active !== false);
    if (params.group) rows = rows.filter(e => e.group === params.group);
    if (params.shiftId) rows = rows.filter(e => e.shiftId === params.shiftId);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨人员负荷分析', '日期：' + date + '　（计划工时；不含卫生打扫；休息时间不计入可用工时）');
    aoa.push(['员工编号', '姓名', '班组', '班次', '机动', '任务数', '计划工时(分)', '可用工时(分)', '负荷率(%)', '工序分布', '时间冲突', '是否需要支援']);
    rows.forEach(e => {
      const tasks = (db.tasks || []).filter(t => t.date === date && t.employeeId === e.id);
      const used = tasks.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
      const sh = (db.shifts || []).find(s => s.id === e.shiftId) || {};
      const hh = x => { const m = String(x || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
      const avail = Math.max(0, hh(sh.end) - hh(sh.start) - Math.max(0, hh(sh.breakEnd) - hh(sh.breakStart)));
      const conflict = tasks.some((a, i) => tasks.slice(i + 1).some(b => a.startMin < b.endMin && a.endMin > b.startMin));
      aoa.push([e.code, e.name, e.group, sh.name || '', e.mobile ? '是' : '', tasks.length, used, avail, Math.round(used / avail * 100), Array.from(new Set(tasks.map(t => t.operation))).join('、'), conflict ? '有' : '无', used / avail > 0.95 ? '需要' : '']);
    });
    aoa.push(['合计', '', '', '', '', '', rows.reduce((a, e) => a + (db.tasks || []).filter(t => t.date === date && t.employeeId === e.id).reduce((x, t) => x + (t.endMin - t.startMin || 0), 0), 0), rows.length * 480, '', '', '', '']);
    sheet(wb, '人员负荷', aoa, { cols: [10, 12, 8, 8, 6, 8, 12, 12, 10, 20, 9, 10], landscape: true });
    exportBook(wb, '人员负荷分析', '人员负荷_' + date);
    return wb;
  }
  function equipmentLoad(db, params) {
    params = params || {}; const date = params.date || U.today();
    const eqs = (db.equipment || []).filter(e => e.active !== false);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨设备产能分析', '日期：' + date + '　设备可用时间按 04:00—12:00 与 13:30—16:30 计；12:00—13:30 不排产');
    aoa.push(['设备编号', '设备名称', '类型', '容量(kg)', '状态', '任务数', '计划占用(分)', '可用时间(分)', '负荷率(%)', '空闲(分)', '是否冲突']);
    eqs.forEach(e => {
      const tasks = (db.tasks || []).filter(t => t.date === date && t.equipmentId === e.id);
      const used = tasks.reduce((a, t) => a + (t.endMin - t.startMin || 0), 0);
      const hh = x => { const m = String(x || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
      const avail = Math.max(0, hh(db.settings.breakStart || '12:00') - hh(db.settings.prepStart || '04:00')) + Math.max(0, hh(db.settings.afternoonEnd || '16:30') - hh(db.settings.breakEnd || '13:30'));
      aoa.push([e.code, e.name, e.type, e.capacityKg, e.status, tasks.length, used, avail, Math.round(used / avail * 100), avail - used, '否']);
    });
    sheet(wb, '设备负荷', aoa, { cols: [10, 12, 8, 9, 9, 8, 12, 12, 10, 10, 9] });
    exportBook(wb, '设备产能分析', '设备负荷_' + date);
    return wb;
  }

  /* ---------- 插单前后对比 ---------- */
  function insertCompare(db, params) {
    params = params || {};
    let list = db.inserts || [];
    if (params.date) list = list.filter(x => x.date === params.date);
    if (params.start) list = list.filter(x => x.date >= params.start);
    if (params.end) list = list.filter(x => x.date <= params.end);
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨插单前后计划对比', '统计区间：' + (params.start || '全部') + ' 至 ' + (params.end || '全部') + '　（只对比计划，不代表实际）');
    aoa.push(['插单日期', '餐次', '学校', '菜品', '新增份数', '要求完成', '原因', '插单前任务数', '插单后任务数', '新增任务数', '影响设备', '预计延迟(分)', '处理结果', '操作时间']);
    list.forEach(x => {
      aoa.push([x.date, mealName(db, x.meal), schoolName(db, x.school), x.dishName, x.quantity, x.requiredFinish || '—', x.reason || '', x.beforeTaskCount == null ? '—' : x.beforeTaskCount, x.afterTaskCount == null ? '—' : x.afterTaskCount, x.addedTaskCount == null ? '—' : x.addedTaskCount, (x.affectedEquipment || []).join('、'), x.maxDelay == null ? '—' : x.maxDelay, x.result || '已生成', x.createdAt ? x.createdAt.slice(0, 16).replace('T', ' ') : '']);
    });
    sheet(wb, '插单对比', aoa, { cols: [11, 8, 9, 18, 9, 9, 22, 11, 11, 9, 20, 10, 10, 16], landscape: true });
    exportBook(wb, '插单前后对比', '插单对比_' + (params.date || '全部'));
    return wb;
  }

  /* ---------- 异常 ---------- */
  function exceptions(db, params) {
    params = params || {};
    let list = (db.exceptions || []).slice();
    if (params.start) list = list.filter(x => x.date >= params.start);
    if (params.end) list = list.filter(x => x.date <= params.end);
    if (params.group) list = list.filter(x => x.group === params.group);
    if (params.type) list = list.filter(x => x.type === params.type);
    list.sort((a, b) => String(b.date + b.time).localeCompare(String(a.date + a.time)));
    const wb = global.XLSX.utils.book_new();
    const aoa = titleBlock('中央厨房热厨生产异常处理记录', '统计区间：' + (params.start || '全部') + ' 至 ' + (params.end || '全部') + '　共 ' + list.length + ' 条');
    aoa.push(['异常编号', '日期', '时间', '班组', '菜品', '设备', '员工', '类型', '描述', '影响', '处理措施', '结果', '责任人', '记录人', '备注']);
    list.forEach(x => aoa.push([x.id, x.date, x.time, x.group, x.dishName, x.equipment, x.employeeName, x.type, x.description, x.impact, x.action, x.result, x.owner, x.recorder, x.note]));
    sheet(wb, '异常记录', aoa, { cols: [14, 10, 8, 8, 16, 10, 10, 12, 28, 22, 26, 20, 10, 10, 18], landscape: true });
    exportBook(wb, '异常处理记录', '异常记录_' + (params.start || '') + '_' + (params.end || ''));
    return wb;
  }

  /* ---------- 学期汇总 ---------- */
  function semesterData(db, start, end, filters) {
    filters = filters || {};
    const plans = plansOf(db, start, end, filters);
    const tasks = (db.tasks || []).filter(t => t.date >= start && t.date <= end);
    const exc = (db.exceptions || []).filter(x => x.date >= start && x.date <= end);
    const totalQty = plans.reduce((a, p) => a + Number(p.quantity || 0), 0);
    const days = Array.from(new Set(plans.map(p => p.date))).sort();
    const weeks = {};
    days.forEach(d => { const w = U.weekStart(d); weeks[w] = (weeks[w] || 0) + plans.filter(p => p.date === d).reduce((a, p) => a + Number(p.quantity || 0), 0); });
    const byMeal = {}, bySchool = {}, byLine = {};
    plans.forEach(p => {
      byMeal[mealName(db, p.meal)] = (byMeal[mealName(db, p.meal)] || 0) + Number(p.quantity || 0);
      bySchool[schoolName(db, p.school)] = (bySchool[schoolName(db, p.school)] || 0) + Number(p.quantity || 0);
      byLine[lineName(db, p.line)] = (byLine[lineName(db, p.line)] || 0) + Number(p.quantity || 0);
    });
    const dishMap = {};
    plans.forEach(p => {
      const key = p.dishId; const dish = dishOf(db, p.dishId);
      if (!dishMap[key]) dishMap[key] = { dishId: key, name: dish.name, group: dish.group, times: 0, qty: 0, kg: 0 };
      dishMap[key].times++; dishMap[key].qty += Number(p.quantity || 0);
      if (!(dish.bom || []).some(b => b.perServingG == null)) dishMap[key].kg += planKg(dish, Number(p.quantity || 0));
    });
    const dishRows = Object.values(dishMap).sort((a, b) => b.qty - a.qty);
    const bomMap = {};
    plans.forEach(p => {
      const dish = dishOf(db, p.dishId);
      (dish.bom || []).forEach(b => { if (b.perServingG != null) bomMap[b.ingredientName] = (bomMap[b.ingredientName] || 0) + b.perServingG * Number(p.quantity || 0) / 1000; });
    });
    const bomRows = Object.keys(bomMap).map(k => ({ name: k, kg: U.round(bomMap[k], 3) })).sort((a, b) => b.kg - a.kg);
    const stepMap = {};
    plans.forEach(p => {
      const dish = dishOf(db, p.dishId);
      (dish.steps || []).filter(s => s.active !== false).forEach(s => {
        if (s.durationMin == null && !(dish.name === '蒸水蛋' && s.operation === '蒸制')) return;
        if (dish.name === '蒸水蛋' && s.operation === '蒸制') {
          const info = S.steamInfo(db, dish, p.quantity);
          if (!info.cabinets) return;
          const key = dish.name + '|' + s.name;
          if (!stepMap[key]) stepMap[key] = { dish: dish.name, step: s.name, batches: 0, minutes: 0, group: dish.group };
          stepMap[key].batches += info.cabinets; stepMap[key].minutes += info.cabinets * info.steamMinutes;
          return;
        }
        const bp = S.batchPlan(db, dish, s, p.quantity);
        if (!bp.batches) return;
        const key = dish.name + '|' + s.name;
        if (!stepMap[key]) stepMap[key] = { dish: dish.name, step: s.name, batches: 0, minutes: 0, group: dish.group };
        stepMap[key].batches += bp.batches; stepMap[key].minutes += bp.batches * Number(s.durationMin || 0);
      });
    });
    const stepRows = Object.values(stepMap).sort((a, b) => b.minutes - a.minutes);
    const eqMap = {}; tasks.forEach(t => { if (!t.equipmentId) return; if (!eqMap[t.equipmentId]) eqMap[t.equipmentId] = { id: t.equipmentId, code: t.equipmentCode || '', name: t.equipmentName || '', count: 0, minutes: 0 }; eqMap[t.equipmentId].count++; eqMap[t.equipmentId].minutes += (t.endMin - t.startMin || 0); });
    const eqRows = Object.values(eqMap).sort((a, b) => b.minutes - a.minutes);
    const empMap = {}; tasks.forEach(t => { if (!t.employeeId) return; if (!empMap[t.employeeId]) empMap[t.employeeId] = { id: t.employeeId, name: t.employeeName || '', group: t.group || '', shift: (db.employees.find(e => e.id === t.employeeId) || {}).shiftId || '', count: 0, minutes: 0 }; empMap[t.employeeId].count++; empMap[t.employeeId].minutes += (t.endMin - t.startMin || 0); });
    const empRows = Object.values(empMap).sort((a, b) => b.minutes - a.minutes);
    const groupMap = {}; empRows.forEach(e => { const grp = (db.employees.find(x => x.id === e.id) || {}).group || e.group || '未分组'; groupMap[grp] = (groupMap[grp] || 0) + e.minutes; });
    const excTypes = {}; const excGroups = {}; const excResults = {};
    exc.forEach(x => { excTypes[x.type] = (excTypes[x.type] || 0) + 1; excGroups[x.group || '未分组'] = (excGroups[x.group || '未分组'] || 0) + 1; const r = x.result || '未填写'; excResults[r] = (excResults[r] || 0) + 1; });
    return { plans, tasks, exc, totalQty, days, weeks, byMeal, bySchool, byLine, dishRows, bomRows, stepRows, eqRows, empRows, groupMap, excTypes, excGroups, excResults };
  }
  function semester(db, params) {
    params = params || {}; const start = params.start || U.today(); const end = params.end || start;
    const d = semesterData(db, start, end, params);
    const wb = global.XLSX.utils.book_new();
    const ov = titleBlock('中央厨房热厨学期数据汇总（计划数据）', '统计区间：' + start + ' 至 ' + end + '　重要：本表全部为计划数据，系统未采集实际产量，不得当作实际完成量。');
    ov.push(['指标', '数值', '单位/说明']);
    ov.push(['计划总份数', d.totalQty, '份（计划）']);
    ov.push(['有生产计划的天数', d.days.length, '天']);
    ov.push(['计划菜品条目', d.plans.length, '条']);
    ov.push(['涉及菜品', d.dishRows.length, '道']);
    ov.push(['计划任务数', d.tasks.length, '项（已排程）']);
    ov.push(['异常记录', d.exc.length, '条']);
    ov.push(['统计口径', '计划数量/BOM理论需求/排程任务', '不是实际产量、不是采购量、不是库存']);
    d.days.forEach(day => ov.push(['每日计划 · ' + day, d.plans.filter(p => p.date === day).reduce((a, p) => a + Number(p.quantity || 0), 0), '份']));
    Object.keys(d.weeks).sort().forEach(w => ov.push(['每周计划 · ' + w + '起', d.weeks[w], '份']));
    Object.keys(d.byMeal).forEach(k => ov.push(['餐次计划 · ' + k, d.byMeal[k], '份']));
    Object.keys(d.bySchool).forEach(k => ov.push(['学校计划 · ' + k, d.bySchool[k], '份']));
    Object.keys(d.byLine).forEach(k => ov.push(['线路计划 · ' + k, d.byLine[k], '份']));
    sheet(wb, '学期总览', ov, { cols: [28, 18, 46], merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } }] });
    const dp = [['日期', '星期', '餐次', '学校', '线路', '菜品', '班组', '计划份数', '状态']];
    d.plans.forEach(p => dp.push([p.date, U.weekday(p.date), mealName(db, p.meal), schoolName(db, p.school), lineName(db, p.line), p.dishName, p.group || '', Number(p.quantity || 0), statusText(p)]));
    sheet(wb, '每日生产计划', dp, { cols: [11, 7, 9, 9, 9, 20, 9, 10, 9], landscape: true });
    const wp = [['周起始日', '计划份数', '计划条目数']];
    Object.keys(d.weeks).sort().forEach(w => wp.push([w, d.weeks[w], d.plans.filter(p => U.weekStart(p.date) === w).length]));
    sheet(wb, '每周生产计划', wp, { cols: [13, 12, 12] });
    const dr = [['菜品', '班组', '计划次数', '累计计划份数', 'BOM理论重量(kg)', '频次排名']];
    d.dishRows.forEach((x, i) => dr.push([x.name, x.group, x.times, x.qty, U.round(x.kg, 2), i + 1]));
    sheet(wb, '菜品计划统计', dr, { cols: [20, 9, 10, 13, 16, 10] });
    const br = [['原料', '理论需求(kg)']].concat(d.bomRows.map(x => [x.name, x.kg]));
    br.push(['合计', U.round(d.bomRows.reduce((a, x) => a + x.kg, 0), 2)]);
    sheet(wb, 'BOM原料需求', br, { cols: [22, 16] });
    const sr = [['菜品', '工序', '计划批次', '计划工时(分)', '班组']].concat(d.stepRows.map(x => [x.dish, x.step, x.batches, x.minutes, x.group]));
    sheet(wb, '工序批次统计', sr, { cols: [20, 18, 10, 13, 9] });
    const er = [['设备编号', '设备名称', '任务数', '计划占用(分)', '折合小时']].concat(d.eqRows.map(x => [x.code, x.name, x.count, x.minutes, U.round(x.minutes / 60, 1)]));
    sheet(wb, '设备负荷统计', er, { cols: [11, 12, 9, 13, 10] });
    const pr = [['员工', '班组', '班次', '任务数', '计划工时(分)', '计划工时(小时)']].concat(d.empRows.map(x => [x.name, (db.employees.find(e => e.id === x.id) || {}).group || '', x.shift, x.count, x.minutes, U.round(x.minutes / 60, 1)]));
    sheet(wb, '人员工时统计', pr, { cols: [14, 9, 12, 9, 13, 13] });
    const xr = [['异常编号', '日期', '时间', '班组', '类型', '菜品', '设备', '员工', '描述', '影响', '措施', '结果', '责任人']];
    d.exc.forEach(x => xr.push([x.id, x.date, x.time, x.group, x.type, x.dishName, x.equipment, x.employeeName, x.description, x.impact, x.action, x.result, x.owner]));
    sheet(wb, '异常处理记录', xr, { cols: [14, 10, 8, 8, 12, 16, 10, 10, 28, 22, 26, 18, 10], landscape: true });
    // 异常统计页
    const xs = [['统计维度', '分类', '数量']];
    Object.keys(d.excTypes).forEach(k => xs.push(['异常类型', k, d.excTypes[k]]));
    Object.keys(d.excGroups).forEach(k => xs.push(['班组', k, d.excGroups[k]]));
    Object.keys(d.excResults).forEach(k => xs.push(['处理结果', k, d.excResults[k]]));
    sheet(wb, '异常统计', xs, { cols: [12, 28, 10] });
    exportBook(wb, '学期数据汇总', '学期数据汇总_' + start + '_' + end);
    return wb;
  }

  /* ---------- Excel 导入模板 ---------- */
  function importTemplate(db) {
    const wb = global.XLSX.utils.book_new();
    sheet(wb, '说明', [['中央厨房热厨 PMC 导入模板'], ['1. 只修改本模板中的“菜品/BOM/工艺/员工/设备/日计划”工作表；不要改表头。'], ['2. 导入时先预览，确认后才会写入；同名菜品会更新，不删除原有数据。'], ['3. BOM单份克重单位g；工时单位分钟/批；设备类型M/S/V/F/Z。'], ['4. 缺失数据留空，系统会标记待完善，不会编造。'], ['5. 调料不要录入。']], { cols: [100] });
    sheet(wb, '菜品', [['菜品名称', '班组', '状态', '备注'], ['示例菜名', '主荤', '可用', '']], { cols: [24, 9, 10, 24] });
    sheet(wb, 'BOM', [['菜品名称', '原料名称', '单份克重g', '备注'], ['示例菜名', '猪肉', 85, '']], { cols: [22, 20, 12, 20] });
    sheet(wb, '工艺', [['菜品名称', '工序顺序', '工序名称', '工序类型', '标准工时分钟', '单批人数', '前置工序', '备注'], ['示例菜名', '1', '肉类焯水', '焯水', 8, 1, '', '']], { cols: [20, 8, 18, 10, 12, 9, 18, 22] });
    sheet(wb, '员工', [['工号', '姓名', '班组', '班次', '机动人员', '技能工序', '设备类型', '备注'], ['E001', '张三', '主荤', '早班', '是', '焯水、滑油、炒制、炸制', 'M、F', '']], { cols: [9, 10, 9, 9, 9, 30, 12, 20] });
    sheet(wb, '设备', [['设备编号', '设备名称', '类型', '容量kg', '状态', '允许工序', '每柜蒸架数', '备注'], ['M01', '主荤锅01', 'M', 25, '可用', '焯水、滑油、炒制、炸制', '', '']], { cols: [10, 14, 7, 8, 8, 30, 11, 20] });
    sheet(wb, '日计划', [['日期', '餐次', '学校', '菜品名称', '计划份数', '备注'], [U.today(), '午餐', '小学', '示例菜名', 1000, '']], { cols: [12, 9, 9, 20, 10, 20] });
    exportBook(wb, '导入模板', '热厨PMC导入模板');
    return wb;
  }

  function run(type, db, params) {
    params = params || {};
    switch (type) {
      case 'daily': return dailyPlan(db, params);
      case 'weekly': return weeklyPlan(db, params);
      case 'employee': return employeeWorkorder(db, params);
      case 'team': return teamWorkorder(db, params);
      case 'equipment': return equipmentTasks(db, params);
      case 'bom': return bomSummary(db, params);
      case 'process': return processBatches(db, params);
      case 'employeeLoad': return employeeLoad(db, params);
      case 'equipmentLoad': return equipmentLoad(db, params);
      case 'insert': return insertCompare(db, params);
      case 'exceptions': return exceptions(db, params);
      case 'semester': return semester(db, params);
      case 'template': return importTemplate(db);
      default: throw new Error('未知报表类型：' + type);
    }
  }

  global.PMC = global.PMC || {};
  global.PMC.reports = {
    run, dailyPlan, weeklyPlan, employeeWorkorder, teamWorkorder, equipmentTasks, bomSummary,
    processBatches, employeeLoad, equipmentLoad, insertCompare, exceptions, semester, semesterData,
    importTemplate, plansOf, tasksOf, dishOf, planKg, titleBlock, sheet, exportBook,
    mealName, schoolName, lineName, groupName, U
  };
})(window);
