/* 热厨排程引擎
   设计原则：
   1) 批次级任务，不拿整道菜总工时除锅数；
   2) 每道工序按“实际处理原料重量”计算批次；
   3) 严格区分设备能力、人员技能、班次和出餐截止；
   4) 缺失工时/克重不编造，明确列出无法排程原因；
   5) 蒸蛋按盘/架/柜计算，07:00 前绝不蒸制。 */
(function (global) {
  'use strict';

  const STATUS_LOCKED = ['进行中', '已完成', '异常', '已交接'];
  const AUX_OPS = ['装盘', '上架', '分割', '淋汁'];
  const uid = (p) => p + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
  const pad = (n) => String(n).padStart(2, '0');
  const minToStr = (m) => (m == null ? '' : pad(Math.floor(m / 60)) + ':' + pad(Math.round(m % 60)));
  const hhmm = (s) => {
    if (s == null || s === '') return null;
    if (typeof s === 'number') return s;
    const m = String(s).match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const ceil = Math.ceil;

  function schoolOf(db, item) {
    const schools = (db.settings && db.settings.schools) || [];
    return schools.find(s => s.id === item.school || s.name === item.school) || { id: item.school, name: item.school || '其他', deadline: db.settings.middleDeadline || '11:30' };
  }
  function mealOf(db, item) {
    const meals = (db.settings && db.settings.meals) || [];
    const found = meals.find(m => m.id === item.meal || m.name === item.meal);
    return found || { id: item.meal || 'lunch', name: item.meal || '午餐' };
  }
  function deadlineFor(db, item) {
    const school = schoolOf(db, item);
    const meal = mealOf(db, item);
    let t;
    if (meal.id === 'lunch' || meal.name === '午餐') t = hhmm(school.deadline || db.settings.primaryDeadline || '11:30');
    else if (meal.id === 'breakfast' || meal.name === '早餐') t = hhmm(db.settings.breakfastDeadline || '06:30');
    else t = hhmm(db.settings.afternoonEnd || '16:30');
    if (item.requiredFinish) t = Math.min(t, hhmm(item.requiredFinish));
    if (item.requiredFinishMin != null) t = Math.min(t, Number(item.requiredFinishMin));
    return t;
  }
  function timeWindow(db, item) {
    const meal = mealOf(db, item);
    if (meal.id === 'dinner' || meal.name === '晚餐' || meal.id === 'afternoon' || meal.name === '下午生产' || meal.name === '下午') {
      return { start: hhmm(db.settings.afternoonStart || '13:30'), end: hhmm(db.settings.afternoonEnd || '16:30'), type: 'afternoon' };
    }
    if (meal.id === 'breakfast' || meal.name === '早餐') return { start: hhmm(db.settings.prepStart || '04:00'), end: hhmm(db.settings.breakfastDeadline || '06:30'), type: 'breakfast' };
    return { start: hhmm(db.settings.prepStart || '04:00'), end: hhmm(db.settings.breakStart || '12:00'), type: 'lunch' };
  }
  function shiftFor(db, emp) { return (db.shifts || []).find(s => s.id === emp.shiftId) || (db.shifts || [])[0]; }
  function shiftRange(db, emp) {
    const sh = shiftFor(db, emp);
    if (!sh) return null;
    return { start: hhmm(sh.start), end: hhmm(sh.end), breakStart: hhmm(sh.breakStart), breakEnd: hhmm(sh.breakEnd) };
  }

  function ingredientKind(db, name) {
    const ing = (db.ingredients || []).find(x => x.name === name);
    return ing ? ing.kind : 'other';
  }
  function inputNames(db, dish, step) {
    const rule = step.inputRule || 'all';
    const boms = dish.bom || [];
    if (rule === 'none') return [];
    if (rule === 'all') return boms.map(b => b.ingredientName);
    if (rule === 'meat') return boms.filter(b => ingredientKind(db, b.ingredientName) === 'meat').map(b => b.ingredientName);
    if (rule === 'veg') return boms.filter(b => ['veg', 'staple', 'other'].includes(ingredientKind(db, b.ingredientName))).map(b => b.ingredientName);
    if (rule.indexOf('ingredient:') === 0) {
      const names = rule.slice(11).split('|').map(s => s.trim()).filter(Boolean);
      return boms.filter(b => names.includes(b.ingredientName)).map(b => b.ingredientName);
    }
    return boms.map(b => b.ingredientName);
  }
  function stepWeight(db, dish, step, qty) {
    const rule = step.inputRule || 'all';
    if (rule === 'none') return { weightKg: 0, gramsPerServing: 0, names: [], missing: [], status: 'ok' };
    const names = inputNames(db, dish, step);
    if (!names.length) return { weightKg: null, gramsPerServing: null, names: [], missing: ['未匹配到原料'], status: 'no_input' };
    let total = 0; const missing = [];
    names.forEach(n => {
      const bom = (dish.bom || []).find(b => b.ingredientName === n);
      if (!bom || bom.perServingG == null) missing.push(n);
      else total += Number(bom.perServingG);
    });
    if (missing.length) return { weightKg: null, gramsPerServing: null, names, missing, status: 'missing_gram' };
    return { weightKg: Number(((total * qty) / 1000).toFixed(3)), gramsPerServing: total, names, missing: [], status: 'ok' };
  }

  function steamInfo(db, dish, qty) {
    const steam = (db.settings && db.settings.steam) || {};
    const z = (db.equipment || []).find(e => e.type === 'Z') || {};
    const eggsPerTray = Number(steam.eggsPerTray || z.eggsPerTray || 36);
    const traysPerShelf = Number(steam.traysPerShelf || z.traysPerShelf || 36);
    const shelves = num(steam.shelvesPerCabinet != null ? steam.shelvesPerCabinet : z.shelvesPerCabinet);
    const trays = ceil(qty / eggsPerTray);
    const racks = ceil(trays / traysPerShelf);
    const cabinets = shelves ? ceil(racks / shelves) : null;
    return {
      qty, eggsPerTray, traysPerShelf, shelves, trays, racks, cabinets,
      steamMinutes: Number(steam.steamMinutes || z.steamMinutes || 6),
      configured: !!(shelves && shelves > 0)
    };
  }

  function batchPlan(db, dish, step, qty) {
    const w = stepWeight(db, dish, step, qty);
    let cap = Number(step.batchKg || db.settings.batchKg || 25);
    // 若设备容量被现场改小，批次必须按最小可用容量拆分，不能生成超过锅容量的批次。
    if (step.equipmentType) {
      const caps = (db.equipment || []).filter(e => e.active !== false && e.type === step.equipmentType && (e.operations || []).includes(step.operation)).map(e => Number(e.capacityKg || 25)).filter(x => x > 0);
      if (caps.length) cap = Math.min(cap, Math.min.apply(null, caps));
    }
    if (w.status !== 'ok') return Object.assign({}, w, { batches: 0, cap });
    if (w.weightKg === 0) return Object.assign({}, w, { batches: 1, cap, batchWeight: 0 });
    const batches = Math.max(1, ceil(w.weightKg / cap));
    return Object.assign({}, w, { batches, cap, batchWeight: Math.min(cap, w.weightKg) });
  }

  function pushWarn(list, seen, level, code, title, detail, extra) {
    const key = [level, code, title, detail, extra && extra.planItemId, extra && extra.stepId].join('|');
    if (seen[key]) return;
    seen[key] = 1;
    list.push(Object.assign({ level, code, title, detail: detail || '' }, extra || {}));
  }

  function eqTypeLabel(t) {
    return { M: '主荤锅', S: '副荤锅', V: '素菜锅', F: '灵活锅', Z: '大蒸柜' }[t] || t || '辅助台';
  }

  /* 核心：生成当天排程。返回完整结果，不修改 db。 */
  function build(db, date, opts) {
    opts = opts || {};
    const warnings = []; const warnSeen = {};
    const summary = { planItems: 0, dishes: 0, totalQty: 0, newTasks: 0, scheduled: 0, unscheduled: 0, late: 0, pendingSteps: 0, makespan: null };
    const planItems = (db.plans || []).filter(p => p.date === date && p.status !== '已归档');
    summary.planItems = planItems.length;
    summary.dishes = new Set(planItems.map(p => p.dishId)).size;
    summary.totalQty = planItems.reduce((a, p) => a + Number(p.quantity || 0), 0);
    const existing = (db.tasks || []).filter(t => t.date === date && t.status !== '已取消');
    const onlyIds = opts.onlyPlanItemIds ? new Set(opts.onlyPlanItemIds) : null;
    const lockedPlanIds = new Set();
    existing.forEach(t => { if (STATUS_LOCKED.includes(t.status)) lockedPlanIds.add(t.planItemId); });
    const keepIds = new Set();
    existing.forEach(t => {
      if (STATUS_LOCKED.includes(t.status)) keepIds.add(t.id);
      else if (lockedPlanIds.has(t.planItemId)) keepIds.add(t.id);
      else if (opts.preserveAll) keepIds.add(t.id);
    });
    const keepTasks = existing.filter(t => keepIds.has(t.id));
    const removeIds = existing.filter(t => !keepIds.has(t.id)).map(t => t.id);

    // 蒸汽参数检查
    const steamCfg = steamInfo(db, {}, 1);
    if (!steamCfg.configured) {
      pushWarn(warnings, warnSeen, 'error', 'STEAM_CONFIG', '大蒸柜每柜蒸架数未配置',
        '原资料未提供每台蒸柜可放蒸架数。系统不会擅自假设，因此蒸制任务不会排程。请到“设备管理”填写每柜蒸架数。', {});
    }

    const eqAll = (db.equipment || []).filter(e => e.active !== false && !['停用', '维修', '不可排程'].includes(e.status));
    const employees = (db.employees || []).filter(e => e.active !== false);
    const eqBusy = {}; const empBusy = {};
    const eqLoad = {}; const empLoad = {};
    eqAll.forEach(e => { eqBusy[e.id] = []; eqLoad[e.id] = 0; });
    employees.forEach(e => { empBusy[e.id] = []; empLoad[e.id] = 0; });
    keepTasks.forEach(t => {
      if (t.startMin == null || t.endMin == null) return;
      if (t.equipmentId && eqBusy[t.equipmentId]) { eqBusy[t.equipmentId].push([t.startMin, t.endMin]); eqLoad[t.equipmentId] += (t.endMin - t.startMin); }
      if (t.employeeId && empBusy[t.employeeId]) { empBusy[t.employeeId].push([t.startMin, t.endMin]); empLoad[t.employeeId] += (t.endMin - t.startMin); }
    });

    const drafts = []; const generatedPlanIds = new Set();
    const stepTaskMap = new Map(); // planId|stepId -> tasks
    const itemDeadline = {}; const itemWindow = {};
    planItems.forEach(item => {
      const dish = (db.dishes || []).find(d => d.id === item.dishId);
      const school = schoolOf(db, item); const meal = mealOf(db, item);
      const deadline = deadlineFor(db, item); const win = timeWindow(db, item);
      itemDeadline[item.id] = deadline; itemWindow[item.id] = win;
      if (!(Number(item.quantity) > 0)) {
        pushWarn(warnings, warnSeen, 'error', 'QTY_ZERO', '计划份数为0', (dish ? dish.name : '计划') + ' 的计划份数为0，不能生成任务。', { planItemId: item.id, dishId: dish ? dish.id : null });
        return;
      }
      if (!dish) {
        pushWarn(warnings, warnSeen, 'error', 'DISH_MISSING', '菜品不存在', '计划“' + (item.dishName || item.dishId) + '”关联的菜品已删除，无法生成任务。', { planItemId: item.id });
        return;
      }
      if (dish.outOfScope) {
        pushWarn(warnings, warnSeen, 'warn', 'OUT_OF_SCOPE', '菜品不纳入热厨排程', dish.name + '：' + (dish.note || '汤锅/主食不纳入热厨自动排程。'), { planItemId: item.id, dishId: dish.id });
        return;
      }
      if (lockedPlanIds.has(item.id)) {
        pushWarn(warnings, warnSeen, 'info', 'PLAN_LOCKED', '计划已开始，保留原任务', dish.name + ' 已有进行中/已完成任务，本次不重新生成该计划的任务。', { planItemId: item.id, dishId: dish.id });
        return;
      }
      if (onlyIds && !onlyIds.has(item.id)) return;
      if ((dish.bom || []).some(b => b.perServingG == null)) {
        pushWarn(warnings, warnSeen, 'error', 'BOM_PENDING', 'BOM克重缺失，无法计算批次', dish.name + ' 的原料克重未完善，系统不会编造重量。请到“菜品BOM”补充后再排程。', { planItemId: item.id, dishId: dish.id });
        // 仍允许无重量依赖的工序尝试，但所有重量工序会被拦截
      }
      if (deadline == null) {
        pushWarn(warnings, warnSeen, 'error', 'DEADLINE_CONFIG', '出餐截止时间未配置', dish.name + ' 对应学校/餐次没有截止时间。', { planItemId: item.id, dishId: dish.id });
        return;
      }
      generatedPlanIds.add(item.id);
      const isSteamEgg = dish.name === '蒸水蛋' || dish.specialType === 'steamEgg';
      for (const step of (dish.steps || []).filter(s => s.active !== false)) {
        if (step.durationMin == null) {
          summary.pendingSteps++;
          pushWarn(warnings, warnSeen, 'warn', 'STEP_TIME_MISSING', '工序标准工时待完善', dish.name + ' / ' + step.name + ' 缺少标准工时，本次不生成该工序工单（不会编造工时）。', { planItemId: item.id, dishId: dish.id, stepId: step.id });
          continue;
        }
        if (isSteamEgg && step.operation === '蒸制') {
          // 蒸蛋按盘/架/柜生成任务，不按25kg
          const info = steamInfo(db, dish, item.quantity);
          if (!info.configured) continue; // 已在顶部提示
          const zAvailable = eqAll.filter(e => e.type === 'Z' && e.operations.includes('蒸制'));
          if (!zAvailable.length) {
            pushWarn(warnings, warnSeen, 'error', 'STEAM_EQ_MISSING', '无可用蒸柜', dish.name + ' 需要蒸柜，但当前没有状态可用的蒸柜。', { planItemId: item.id, dishId: dish.id });
            continue;
          }
          const perCabRacks = info.shelves;
          for (let c = 1; c <= info.cabinets; c++) {
            const racksThis = Math.min(perCabRacks, info.racks - (c - 1) * perCabRacks);
            const traysThis = Math.min(racksThis * info.traysPerShelf, info.trays - (c - 1) * perCabRacks * info.traysPerShelf);
            const task = {
              id: uid('T'), temp: true, planItemId: item.id, date: date, meal: meal.id, mealName: meal.name,
              school: school.id || school.name, schoolName: school.name, line: item.line, lineName: item.lineName || item.line,
              dishId: dish.id, dishName: dish.name, group: dish.group, category: dish.category,
              stepId: step.id, stepName: '蒸制', operation: '蒸制', phase: 'cook',
              batchNo: c, totalBatches: info.cabinets, batchWeight: null, weightKg: null, unit: '盘/架',
              displayWeight: racksThis + '架 / ' + traysThis + '盘', qty: item.quantity,
              equipmentType: 'Z', equipmentTypes: ['Z'], people: 1, employeeGroup: dish.group === '蒸制' ? '主荤' : dish.group,
              durationMin: info.steamMinutes, deadlineMin: deadline, deadline: minToStr(deadline),
              earlyMin: 420, notBefore: 420, depStepIds: (step.dependsOn || []).slice(),
              steamEgg: true, steamInfo: info, note: '蒸蛋：' + info.trays + '盘 / ' + info.racks + '架 / ' + info.cabinets + '柜；' + info.steamMinutes + '分钟从上汽后计算',
              status: '未开始'
            };
            drafts.push(task);
            summary.newTasks++;
            const k = item.id + '|' + step.id;
            if (!stepTaskMap.has(k)) stepTaskMap.set(k, []);
            stepTaskMap.get(k).push(task);
          }
          continue;
        }
        if (step.operation === '煲汤') {
          pushWarn(warnings, warnSeen, 'warn', 'SOUP_SCOPE', '汤类工序不纳入排程', dish.name + ' / ' + step.name + '：汤锅、煮汤不纳入本系统。', { planItemId: item.id, dishId: dish.id, stepId: step.id });
          continue;
        }
        if (step.operation === '蒸制' && !steamCfg.configured) {
          continue;
        }
        const bp = batchPlan(db, dish, step, item.quantity);
        if (bp.status !== 'ok') {
          pushWarn(warnings, warnSeen, 'error', 'STEP_WEIGHT_MISSING', '工序实际处理重量无法确定',
            dish.name + ' / ' + step.name + '：' + (bp.status === 'no_input' ? '未匹配到工序原料，请到工艺路线配置投料范围。' : '原料克重缺失：' + bp.missing.join('、') + '。系统不会编造重量。'),
            { planItemId: item.id, dishId: dish.id, stepId: step.id });
          continue;
        }
        const cap = Number(step.batchKg || db.settings.batchKg || 25);
        const batches = bp.batches;
        for (let b = 1; b <= batches; b++) {
          const remaining = bp.weightKg - (b - 1) * cap;
          const bw = Math.max(0, Math.min(cap, remaining));
          const et = step.equipmentType || null;
          const etypes = et ? [et] : [];
          if (et === 'M' || et === 'S') {
            if (['焯水', '滑油', '炒制', '炸制'].includes(step.operation)) etypes.push('F');
          }
          if (et === 'V') etypes.length = 0, etypes.push('V');
          const people = Math.max(1, Number(step.peoplePerBatch || 1));
          const task = {
            id: uid('T'), temp: true, planItemId: item.id, date: date, meal: meal.id, mealName: meal.name,
            school: school.id || school.name, schoolName: school.name, line: item.line, lineName: item.lineName || item.line,
            dishId: dish.id, dishName: dish.name, group: dish.group, category: dish.category,
            stepId: step.id, stepName: step.name, operation: step.operation, phase: step.phase || 'cook',
            batchNo: b, totalBatches: batches, batchWeight: Number(bw.toFixed(3)), weightKg: bp.weightKg,
            unit: 'kg', qty: item.quantity, equipmentType: et, equipmentTypes: etypes,
            people: people, employeeGroup: et === 'Z' ? '主荤' : (et === 'F' ? '机动' : (dish.group === '蒸制' ? '主荤' : dish.group)),
            durationMin: Number(step.durationMin), deadlineMin: deadline, deadline: minToStr(deadline),
            earlyMin: (step.phase === 'vegprep' && dish.group === '素菜') ? 420 : (step.phase === 'vegprep' ? 360 : null),
            notBefore: (dish.name === '蒸水蛋' && step.operation === '蒸制') ? 420 : null,
            depStepIds: (step.dependsOn || []).slice(), note: step.note || '', status: '未开始'
          };
          drafts.push(task); summary.newTasks++;
          const k = item.id + '|' + step.id;
          if (!stepTaskMap.has(k)) stepTaskMap.set(k, []);
          stepTaskMap.get(k).push(task);
        }
      }
    });

    // 映射任务级依赖
    const existingKey = new Map();
    existing.forEach(t => existingKey.set(t.planItemId + '|' + t.stepId + '|' + t.batchNo, t));
    const byId = new Map(); drafts.forEach(t => byId.set(t.id, t));
    drafts.forEach(t => {
      t.depTaskIds = [];
      (t.depStepIds || []).forEach(depStepId => {
        const depKey = t.planItemId + '|' + depStepId;
        const depTasks = stepTaskMap.get(depKey) || [];
        if (!depTasks.length) {
          // 可能该前置工序被保留为已有任务
          for (let b = 1; b <= t.totalBatches; b++) {
            const ex = existingKey.get(t.planItemId + '|' + depStepId + '|' + b);
            if (ex && !t.depTaskIds.includes(ex.id)) t.depTaskIds.push(ex.id);
          }
          return;
        }
        const depBatches = depTasks.length;
        let target = Math.min(depBatches, Math.max(1, ceil(t.batchNo * depBatches / Math.max(1, t.totalBatches))));
        const chosen = depTasks[target - 1];
        if (chosen && !t.depTaskIds.includes(chosen.id)) t.depTaskIds.push(chosen.id);
      });
      t.depTasks = t.depTaskIds.map(id => byId.get(id) || keepTasks.find(x => x.id === id)).filter(Boolean);
    });

    // 拓扑深度 / 环检测
    const depthMap = new Map(); const visiting = new Set();
    function depthOf(t) {
      if (depthMap.has(t.id)) return depthMap.get(t.id);
      if (visiting.has(t.id)) {
        pushWarn(warnings, warnSeen, 'error', 'DEP_CYCLE', '工序依赖存在循环', t.dishName + ' / ' + t.stepName + ' 的前置任务形成循环，本次不排程。', { planItemId: t.planItemId, stepId: t.stepId });
        depthMap.set(t.id, 999);
        return 999;
      }
      visiting.add(t.id);
      let d = 0;
      (t.depTasks || []).forEach(x => { if (byId.has(x.id)) d = Math.max(d, depthOf(x) + 1); });
      visiting.delete(t.id); depthMap.set(t.id, d); return d;
    }
    drafts.forEach(t => { t.depth = depthOf(t); });

    // 按依赖深度 → 截止时间 → 阶段 → 计划 → 批次 排序
    const phaseRank = (p) => p === 'prep' ? 0 : p === 'vegprep' ? 1 : 2;
    drafts.sort((a, b) => (a.depth - b.depth) || (a.deadlineMin - b.deadlineMin) || (phaseRank(a.phase) - phaseRank(b.phase)) || String(a.planItemId).localeCompare(String(b.planItemId)) || (a.batchNo - b.batchNo));

    const breakStart = hhmm(db.settings.breakStart || '12:00');
    const breakEnd = hhmm(db.settings.breakEnd || '13:30');
    function overlaps(a1, a2, b1, b2) { return a1 < b2 && a2 > b1; }
    function free(intervals, s, e) { return !(intervals || []).some(iv => overlaps(s, e, iv[0], iv[1])); }
    function globalAllowed(t, start) {
      const w = itemWindow[t.planItemId]; const end = start + t.durationMin;
      if (!w) return false;
      if (start < w.start || end > w.end) return false;
      if (t.notBefore && start < t.notBefore) return false;
      if (t.earlyMin && start < t.earlyMin) return false;
      if (w.type === 'lunch' && t.phase === 'cook' && start < 420) return false;
      if (overlaps(start, end, breakStart, breakEnd)) return false;
      return true;
    }
    function employeeAllowed(emp, start, dur) {
      const sr = shiftRange(db, emp); if (!sr) return false;
      const end = start + dur;
      if (start < sr.start || end > sr.end) return false;
      if (sr.breakStart != null && sr.breakEnd != null && sr.breakStart < sr.breakEnd && overlaps(start, end, sr.breakStart, sr.breakEnd)) return false;
      return true;
    }
    function hasSkill(emp, op) { return (emp.skills || []).includes(op) || (op === '蒸制' && (emp.skills || []).includes('蒸制')); }
    function hasEq(emp, type) { return !type || (emp.equipmentTypes || []).includes(type); }
    function eqCandidates(t) {
      if (!t.equipmentType) return [null];
      let list = eqAll.filter(e => t.equipmentTypes.includes(e.type) && (e.operations || []).includes(t.operation));
      if (t.equipmentType === 'V') list = list.filter(e => t.group === '素菜');
      if (t.equipmentType !== 'V') list = list.filter(e => e.type !== 'V');
      if (t.equipmentType === 'F') list = list.filter(e => e.type === 'F' && t.operation === '焯水');
      return list;
    }
    function empCandidates(t, eqType) {
      const grp = t.employeeGroup;
      const type = eqType || t.equipmentType || null;
      let list = employees.filter(e => hasSkill(e, t.operation) && hasEq(e, type));
      if (type === 'F') {
        list = list.filter(e => (e.equipmentTypes || []).includes('F'));
        list.sort((a, b) => (b.mobile ? 1 : 0) - (a.mobile ? 1 : 0));
      }
      if (type === 'Z') return list.sort((a, b) => (a.group === grp ? 0 : 1) - (b.group === grp ? 0 : 1) || empLoad[a.id] - empLoad[b.id]);
      let preferred = list.filter(e => e.group === grp || (grp === '机动' && e.mobile));
      if (preferred.length) return preferred.sort((a, b) => empLoad[a.id] - empLoad[b.id]);
      let cross = list.filter(e => e.canCrossGroup || e.mobile);
      if (cross.length) return cross.sort((a, b) => empLoad[a.id] - empLoad[b.id]);
      return list.sort((a, b) => empLoad[a.id] - empLoad[b.id]);
    }
    function startSet(t, earliest, latestEnd) {
      const s = new Set();
      const add = (v) => { if (v != null && v >= earliest && v + t.durationMin <= latestEnd) s.add(Math.round(v)); };
      add(earliest);
      const w = itemWindow[t.planItemId];
      if (w) { add(w.start); add(w.end - t.durationMin); }
      if (t.notBefore) add(t.notBefore);
      if (t.earlyMin) add(t.earlyMin);
      add(420); add(breakEnd); add(720);
      eqCandidates(t).forEach(e => { if (e) (eqBusy[e.id] || []).forEach(iv => add(iv[1])); });
      empCandidates(t, null).forEach(e => { (empBusy[e.id] || []).forEach(iv => add(iv[1])); const sr = shiftRange(db, e); if (sr) { add(sr.start); add(sr.end - t.durationMin); if (sr.breakEnd != null) add(sr.breakEnd); } });
      (t.equipmentTypes || []).forEach(et => empCandidates(t, et).forEach(e => { (empBusy[e.id] || []).forEach(iv => add(iv[1])); const sr = shiftRange(db, e); if (sr) { add(sr.start); add(sr.end - t.durationMin); if (sr.breakEnd != null) add(sr.breakEnd); } }));
      // 5 分钟粒度兜底
      for (let x = earliest; x <= latestEnd - t.durationMin && x < earliest + 900; x += 5) add(x);
      return Array.from(s).sort((a, b) => a - b);
    }

    let scheduleFail = 0;
    const scheduledTasks = [];
    drafts.forEach(t => {
      // 前置任务未排程则阻塞
      const badDep = (t.depTasks || []).find(d => d.startMin == null);
      if (badDep) {
        t.unscheduledReason = '前置任务未排程：' + (badDep.stepName || '');
        t.status = '待排程'; t.startMin = t.endMin = null;
        scheduledTasks.push(t); return;
      }
      const srDep = (t.depTasks || []).reduce((m, d) => Math.max(m, d.endMin || 0), 0);
      const w = itemWindow[t.planItemId];
      let earliest = Math.max(w ? w.start : 240, t.earlyMin || 0, t.notBefore || 0, srDep, t.phase === 'cook' && w && w.type === 'lunch' ? 420 : 0);
      const latestEnd = w ? w.end : 720;
      const eqs = eqCandidates(t);
      if (t.equipmentType && !eqs.length) {
        t.unscheduledReason = '无具备“' + t.operation + '”能力的' + eqTypeLabel(t.equipmentType) + '，或设备已停用';
        t.status = '待排程'; t.startMin = t.endMin = null; scheduledTasks.push(t); return;
      }
      if (t.equipmentType && !t.steamEgg) {
        const tooSmall = eqs.filter(e => Number(e.capacityKg || 25) < (t.batchWeight || 0));
        if (tooSmall.length === eqs.length && eqs.length) {
          t.unscheduledReason = '单批 ' + t.batchWeight + 'kg 超过所有可用设备容量';
          t.status = '待排程'; t.startMin = t.endMin = null; scheduledTasks.push(t); return;
        }
      }
      if (!eqs.length && t.equipmentType) {
        t.unscheduledReason = '无可用设备';
        t.status = '待排程'; t.startMin = t.endMin = null; scheduledTasks.push(t); return;
      }
      const starts = startSet(t, earliest, latestEnd);
      let chosen = null;
      for (const st of starts) {
        if (!globalAllowed(t, st)) continue;
        let eqsAt = eqs.filter(e => !e || (free(eqBusy[e.id], st, st + t.durationMin) && Number(e.capacityKg || 25) >= (t.batchWeight || 0)));
        // 优先使用本组主锅，灵活锅只作为焯水补充；绝不让素菜锅接非素菜
        if (t.equipmentType !== 'F') {
          const primary = eqsAt.filter(e => e && e.type === t.equipmentType);
          if (primary.length) eqsAt = primary.concat(eqsAt.filter(e => !e || e.type === 'F')).filter((e, i, a) => a.indexOf(e) === i);
        }
        eqsAt.sort((a, b) => (!a ? -1 : 0) - (!b ? -1 : 0) || (a ? eqLoad[a.id] - eqLoad[b.id] : 0) || (a && b ? String(a.code).localeCompare(String(b.code)) : 0));
        if (t.equipmentType && !eqsAt.length) continue;
        for (const eq of (eqsAt.length ? eqsAt : [null])) {
          const emps = empCandidates(t, eq ? eq.type : null);
          if (!emps.length) continue;
          for (const emp of emps) {
            if (employeeAllowed(emp, st, t.durationMin) && free(empBusy[emp.id], st, st + t.durationMin)) {
              chosen = { start: st, end: st + t.durationMin, eq: eq || null, emp };
              break;
            }
          }
          if (chosen) break;
        }
        if (chosen) break;
      }
      if (!chosen) {
        t.unscheduledReason = '在 ' + minToStr(w ? w.start : 240) + '—' + minToStr(latestEnd) + ' 内找不到同时满足设备、人员、班次、依赖和休息时间的连续空档';
        t.status = '待排程'; t.startMin = t.endMin = null; scheduledTasks.push(t); scheduleFail++; return;
      }
      t.startMin = chosen.start; t.endMin = chosen.end; t.start = minToStr(chosen.start); t.end = minToStr(chosen.end);
      t.equipmentId = chosen.eq ? chosen.eq.id : null; t.equipmentCode = chosen.eq ? chosen.eq.code : '辅助台';
      t.equipmentName = chosen.eq ? chosen.eq.name : '辅助台';
      t.employeeId = chosen.emp.id; t.employeeName = chosen.emp.name; t.employeeCode = chosen.emp.code; t.shiftId = chosen.emp.shiftId;
      t.late = t.endMin > t.deadlineMin;
      if (t.late) summary.late++;
      t.status = '未开始';
      if (chosen.eq) { eqBusy[chosen.eq.id].push([t.startMin, t.endMin]); eqLoad[chosen.eq.id] += t.durationMin; }
      empBusy[chosen.emp.id].push([t.startMin, t.endMin]); empLoad[chosen.emp.id] += t.durationMin;
      scheduledTasks.push(t);
    });
    summary.scheduled = scheduledTasks.filter(t => t.startMin != null).length;
    summary.unscheduled = scheduledTasks.filter(t => t.startMin == null).length;
    summary.makespan = scheduledTasks.reduce((m, t) => Math.max(m, t.endMin || 0), 0) || null;
    if (summary.late) pushWarn(warnings, warnSeen, 'warn', 'LATE_TASKS', '存在超过出餐截止时间的任务', '共 ' + summary.late + ' 个批次晚于截止时间，请查看任务清单中的“超时”标记；系统没有隐藏延迟。', {});
    // 未排任务按原因归并，避免只给一个红色数字
    const unsGroups = {};
    scheduledTasks.filter(t => t.startMin == null).forEach(t => {
      const key = (t.unscheduledReason || '未知原因') + '|' + t.dishName + '|' + t.stepName;
      if (!unsGroups[key]) unsGroups[key] = { reason: t.unscheduledReason || '未知原因', dish: t.dishName, step: t.stepName, count: 0, planItemId: t.planItemId };
      unsGroups[key].count++;
    });
    Object.keys(unsGroups).slice(0, 60).forEach(k => {
      const g = unsGroups[k];
      pushWarn(warnings, warnSeen, 'error', 'UNSCHEDULED', '任务未能排程：' + g.dish + ' / ' + g.step, g.count + ' 个批次：' + g.reason, { planItemId: g.planItemId });
    });


    // 冲突检查（含保留任务）
    const allTasks = keepTasks.concat(scheduledTasks.filter(t => t.startMin != null));
    const conflicts = validateTasks(db, date, allTasks);
    conflicts.forEach(c => pushWarn(warnings, warnSeen, c.level || 'error', c.code || 'CONFLICT', c.title || '任务冲突', c.detail || '', { taskId: c.taskId }));
    if (conflicts.length) pushWarn(warnings, warnSeen, 'warn', 'CONFLICT_SUMMARY', '任务冲突检查', '发现 ' + conflicts.length + ' 个冲突，请在“自动排程 > 冲突检查”中逐项处理。', {});

    const equipmentLoads = (db.equipment || []).filter(e => e.active !== false).map(e => {
      const used = (eqBusy[e.id] || []).reduce((a, iv) => a + (iv[1] - iv[0]), 0);
      const avail = equipmentAvailable(db, e);
      const tasks = allTasks.filter(t => t.equipmentId === e.id && t.startMin != null);
      return { id: e.id, code: e.code, name: e.name, type: e.type, typeName: eqTypeLabel(e.type), status: e.status, capacityKg: e.capacityKg, taskCount: tasks.length, usedMin: used, availableMin: avail, rate: avail ? Math.round(used / avail * 100) : 0, tasks };
    });
    const employeeLoads = (db.employees || []).filter(e => e.active !== false).map(e => {
      const sr = shiftRange(db, e);
      const avail = sr ? Math.max(0, sr.end - sr.start - Math.max(0, (sr.breakEnd || 0) - (sr.breakStart || 0))) : 0;
      const tasks = allTasks.filter(t => t.employeeId === e.id && t.startMin != null);
      const used = tasks.reduce((a, t) => a + (t.endMin - t.startMin), 0);
      return { id: e.id, code: e.code, name: e.name, group: e.group, shiftId: e.shiftId, shiftName: (shiftFor(db, e) || {}).name || '', mobile: !!e.mobile, taskCount: tasks.length, usedMin: used, availableMin: avail, rate: avail ? Math.round(used / avail * 100) : 0, tasks, ops: Array.from(new Set(tasks.map(t => t.operation))) };
    });
    const byMeal = {}; const bySchool = {}; const byGroup = {};
    planItems.forEach(p => {
      const m = mealOf(db, p); byMeal[m.name] = (byMeal[m.name] || 0) + Number(p.quantity || 0);
      const s = schoolOf(db, p); bySchool[s.name] = (bySchool[s.name] || 0) + Number(p.quantity || 0);
      const d = (db.dishes || []).find(x => x.id === p.dishId); if (d) byGroup[d.group] = (byGroup[d.group] || 0) + Number(p.quantity || 0);
    });
    const bom = bomDemandForPlans(db, planItems);
    return {
      date, at: new Date().toISOString(), opts,
      planItems, summary, warnings: warnings.slice(0, 300), conflicts,
      newTasks: scheduledTasks, keepTasks, removeIds, allTasks: allTasks.sort((a, b) => (a.startMin || 9999) - (b.startMin || 9999) || String(a.equipmentCode).localeCompare(String(b.equipmentCode))),
      equipmentLoads, employeeLoads, bom, byMeal, bySchool, byGroup,
      steam: steamInfo(db, {}, 1)
    };
  }

  function equipmentAvailable(db, eq) {
    // 与班次/生产窗口取并集：04:00—12:00 + 13:30—16:30，共 660 分钟
    return 480 + 180;
  }

  function validateTasks(db, date, tasks) {
    const conflicts = [];
    const byEq = {}; const byEmp = {}; const byId = new Map(tasks.map(t => [t.id, t]));
    tasks.forEach(t => {
      if (t.startMin == null) return;
      const s = t.startMin, e = t.endMin;
      if (e <= s) conflicts.push({ code: 'BAD_TIME', title: '任务时间异常', detail: t.dishName + ' / ' + t.stepName + ' 结束时间不晚于开始时间', taskId: t.id });
      if (t.equipmentId) {
        byEq[t.equipmentId] = byEq[t.equipmentId] || [];
        byEq[t.equipmentId].forEach(o => { if (s < o.endMin && e > o.startMin) conflicts.push({ code: 'EQ_OVERLAP', title: '设备时间冲突', detail: (t.equipmentCode || t.equipmentId) + '：' + t.dishName + ' / ' + t.stepName + ' 与 ' + o.dishName + ' / ' + o.stepName + ' 重叠', taskId: t.id }); });
        byEq[t.equipmentId].push(t);
      }
      if (t.employeeId) {
        byEmp[t.employeeId] = byEmp[t.employeeId] || [];
        byEmp[t.employeeId].forEach(o => { if (s < o.endMin && e > o.startMin) conflicts.push({ code: 'EMP_OVERLAP', title: '人员时间冲突', detail: (t.employeeName || t.employeeId) + '：' + t.dishName + ' / ' + t.stepName + ' 与 ' + o.dishName + ' / ' + o.stepName + ' 重叠', taskId: t.id }); });
        byEmp[t.employeeId].push(t);
      }
      if (t.batchWeight != null && t.equipmentId) {
        const eq = (db.equipment || []).find(x => x.id === t.equipmentId);
        if (eq && Number(eq.capacityKg || 25) < Number(t.batchWeight)) conflicts.push({ code: 'CAPACITY', title: '超过设备单批容量', detail: (eq.code) + ' 容量 ' + eq.capacityKg + 'kg，任务 ' + t.batchWeight + 'kg', taskId: t.id });
      }
      if (t.phase === 'cook' && t.meal === 'lunch' && s < 420) conflicts.push({ code: 'BEFORE_7', title: '07:00 前开始出餐工序', detail: t.dishName + ' / ' + t.stepName + ' 在 ' + minToStr(s) + ' 开始', taskId: t.id });
      if (t.steamEgg && s < 420) conflicts.push({ code: 'STEAM_BEFORE_7', title: '蒸蛋07:00前蒸制', detail: t.dishName + ' 在 ' + minToStr(s) + ' 蒸制', taskId: t.id });
      const eq = t.equipmentId ? (db.equipment || []).find(x => x.id === t.equipmentId) : null;
      if (eq && eq.type === 'V' && t.group !== '素菜') conflicts.push({ code: 'V_MISUSE', title: '素菜锅被安排非素菜', detail: eq.code + '：' + t.dishName, taskId: t.id });
      if (eq && eq.type === 'F' && t.operation !== '焯水') conflicts.push({ code: 'F_MISUSE', title: '灵活锅被安排非焯水工序', detail: eq.code + '：' + t.operation, taskId: t.id });
      (t.depTasks || []).forEach(d => { if (d.startMin != null && d.endMin > s) conflicts.push({ code: 'DEP_ORDER', title: '前置工序未完成', detail: t.dishName + ' / ' + t.stepName + ' 开始于前置 ' + d.stepName + ' 完成前', taskId: t.id }); });
      if (t.deadlineMin && e > t.deadlineMin) conflicts.push({ code: 'LATE', level: 'warn', title: '超过出餐截止', detail: t.dishName + ' / ' + t.stepName + ' 完成 ' + minToStr(e) + '，截止 ' + minToStr(t.deadlineMin) + '（延迟 ' + (e - t.deadlineMin) + ' 分钟）', taskId: t.id });
    });
    return conflicts;
  }

  /* BOM 需求：按计划、日期范围、筛选条件汇总 */
  function bomDemandForPlans(db, plans) {
    const total = {}; const detail = []; let missing = 0;
    (plans || []).forEach(p => {
      const dish = (db.dishes || []).find(d => d.id === p.dishId); if (!dish) return;
      (dish.bom || []).forEach(b => {
        const g = b.perServingG;
        if (g == null) { missing++; return; }
        const kg = Number((g * Number(p.quantity || 0) / 1000).toFixed(3));
        if (!total[b.ingredientName]) total[b.ingredientName] = { name: b.ingredientName, ingredientId: b.ingredientId, kg: 0, count: 0 };
        total[b.ingredientName].kg += kg; total[b.ingredientName].count++;
        detail.push({ date: p.date, meal: p.meal, mealName: p.mealName || p.meal, school: p.school, line: p.line, dishId: dish.id, dishName: dish.name, ingredientName: b.ingredientName, perServingG: g, quantity: p.quantity, kg });
      });
    });
    const items = Object.values(total).map(x => { x.kg = Number(x.kg.toFixed(3)); return x; }).sort((a, b) => b.kg - a.kg);
    return { items, detail, missingRows: missing, totalKg: Number(items.reduce((a, x) => a + x.kg, 0).toFixed(3)) };
  }

  function bomDemand(db, start, end, filters) {
    filters = filters || {};
    let plans = (db.plans || []).filter(p => (!start || p.date >= start) && (!end || p.date <= end) && p.status !== '已归档');
    if (filters.school) plans = plans.filter(p => p.school === filters.school || p.schoolName === filters.school);
    if (filters.meal) plans = plans.filter(p => p.meal === filters.meal || p.mealName === filters.meal);
    if (filters.line) plans = plans.filter(p => p.line === filters.line || p.lineName === filters.line);
    const r = bomDemandForPlans(db, plans);
    return Object.assign({ plans, planCount: plans.length }, r);
  }

  function apply(db, result, meta) {
    meta = meta || {};
    const remove = new Set(result.removeIds || []);
    db.tasks = (db.tasks || []).filter(t => !remove.has(t.id));
    result.newTasks.forEach(t => {
      delete t.temp; delete t.depTasks; delete t.depStepIds; delete t.steamInfo;
      if (!t.start) t.start = t.startMin != null ? minToStr(t.startMin) : '';
      if (!t.end) t.end = t.endMin != null ? minToStr(t.endMin) : '';
      db.tasks.push(t);
    });
    // 更新计划状态，不覆盖已归档
    result.planItems.forEach(p => {
      if (p.status === '已归档') return;
      const ts = db.tasks.filter(t => t.planItemId === p.id);
      if (!ts.length) { if (p.status === '已排程') p.status = '待排程'; return; }
      if (ts.every(t => t.status === '已完成')) p.status = '已完成';
      else if (ts.some(t => t.startMin != null) && ts.some(t => t.startMin == null)) p.status = '部分排程';
      else if (ts.some(t => t.startMin != null)) p.status = '已排程';
      else p.status = '待排程';
    });
    const involved = Array.from(new Set((result.planItems || []).map(p => p.dishId)));
    const recipeSnapshots = involved.map(id => {
      const d = (db.dishes || []).find(x => x.id === id);
      if (!d) return { dishId: id, dishName: '（菜品已删除）', bom: [], steps: [] };
      return { dishId: d.id, dishName: d.name, group: d.group, category: d.category, bomVersion: d.bomVersion, processVersion: d.processVersion, bom: JSON.parse(JSON.stringify(d.bom || [])), steps: JSON.parse(JSON.stringify(d.steps || [])), capturedAt: new Date().toISOString() };
    });
    const run = {
      id: uid('RUN'), date: result.date, at: new Date().toISOString(),
      options: result.opts || {}, summary: result.summary,
      warnings: (result.warnings || []).slice(0, 120),
      conflictCount: result.conflicts.length,
      recipeSnapshots: recipeSnapshots,
      note: meta.note || ''
    };
    db.scheduleRuns = db.scheduleRuns || [];
    db.scheduleRuns.unshift(run);
    if (db.scheduleRuns.length > 80) db.scheduleRuns.length = 80;
    return { run, result };
  }

  function getTasksForDate(db, date) { return (db.tasks || []).filter(t => t.date === date).sort((a, b) => (a.startMin || 9999) - (b.startMin || 9999)); }

  global.PMC = global.PMC || {};
  global.PMC.scheduler = {
    build, apply, validateTasks, bomDemand, bomDemandForPlans, steamInfo, batchPlan, stepWeight,
    inputNames, minToStr, hhmm, deadlineFor, timeWindow, getTasksForDate, schoolOf, mealOf, shiftFor,
    STATUS_LOCKED, AUX_OPS, equipmentAvailable
  };
})(window);
