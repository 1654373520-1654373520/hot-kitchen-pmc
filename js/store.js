/* 本地数据仓库：localStorage 持久化、迁移、备份、归档 */
(function (global) {
  'use strict';
  const KEY = 'pmc_hotkitchen_db_v1';
  const SCHEMA = 4;
  const seed = global.PMC_SEED;
  if (!seed) throw new Error('缺少 js/seed.js 种子数据');

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function newId(prefix) {
    return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  }
  function nowISO() { return new Date().toISOString(); }

  function freshDB() {
    const d = clone(seed);
    return {
      schema: SCHEMA,
      meta: Object.assign({}, d.meta, {
        createdAt: nowISO(), updatedAt: nowISO(), lastSaved: null,
        appVersion: d.settings.version, seeded: true, demo: false,
        storageKey: KEY, archivedCount: 0
      }),
      settings: d.settings,
      dishes: d.dishes,
      ingredients: d.ingredients,
      equipment: d.equipment,
      shifts: d.shifts,
      employees: d.employees,
      plans: [],
      tasks: [],
      inserts: [],
      exceptions: [],
      archives: [],
      scheduleRuns: [],
      audit: [],
      importBatches: []
    };
  }

  function migrate(db) {
    if (!db || typeof db !== 'object') throw new Error('数据文件格式不正确');
    db.schema = Number(db.schema || 1);
    ['plans', 'tasks', 'inserts', 'exceptions', 'archives', 'scheduleRuns', 'audit', 'importBatches', 'equipment', 'employees', 'shifts', 'dishes', 'ingredients'].forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
    if (!db.meta || typeof db.meta !== 'object') db.meta = {};
    if (!db.settings || typeof db.settings !== 'object') db.settings = clone(seed.settings);
    db.settings.batchKg = Number(db.settings.batchKg || 25);
    if (!db.settings.steam) db.settings.steam = clone(seed.settings.steam);
    if (!Array.isArray(db.settings.meals)) db.settings.meals = clone(seed.settings.meals);
    // 第三轮：只保留午餐/晚餐；历史“下午生产/早餐”映射为晚餐/午餐，保障旧数据可读。
    const mealLegacy = { afternoon: 'dinner', '下午生产': 'dinner', '下午': 'dinner', breakfast: 'lunch', '早餐': 'lunch' };
    db.plans.forEach(p => {
      if (mealLegacy[p.meal]) { if (!p.legacyMeal) p.legacyMeal = p.meal; p.meal = mealLegacy[p.meal]; }
    });
    db.tasks.forEach(t => {
      if (mealLegacy[t.meal]) { if (!t.legacyMeal) t.legacyMeal = t.meal; t.meal = mealLegacy[t.meal]; }
    });
    db.settings.meals = [{ id: 'lunch', name: '午餐', active: true }, { id: 'dinner', name: '晚餐', active: true }];
    if (!Array.isArray(db.settings.schools)) db.settings.schools = clone(seed.settings.schools);
    if (!Array.isArray(db.settings.lines)) db.settings.lines = clone(seed.settings.lines);
    if (!Array.isArray(db.settings.groups)) db.settings.groups = clone(seed.settings.groups);
    db.dishes.forEach(d => {
      if (!Array.isArray(d.bom)) d.bom = [];
      if (!Array.isArray(d.steps)) d.steps = [];
      if (!Array.isArray(d.bomSnapshots)) d.bomSnapshots = [];
      if (!Array.isArray(d.processSnapshots)) d.processSnapshots = [];
      d.bomVersion = Number(d.bomVersion || 1);
      d.processVersion = Number(d.processVersion || 1);
      if (!d.status) d.status = d.outOfScope ? '不纳入排程' : '可用';
      d.bom.forEach((b, i) => { if (!b.id) b.id = 'B-' + d.id + '-' + pad(i + 1); if (!b.ingredientId) { const ing = db.ingredients.find(x => x.name === b.ingredientName); if (ing) b.ingredientId = ing.id; } });
      d.steps.forEach((s, i) => { if (!s.id) s.id = 'P-' + d.id + '-' + pad(i + 1); if (s.durationMin === undefined) s.durationMin = null; if (!Array.isArray(s.dependsOn)) s.dependsOn = []; if (s.earlySauce === undefined) s.earlySauce = !!(s.operation === '煮汁' && /汁/.test(s.name || '')); });
    });
    db.equipment.forEach(e => {
      if (e.active === undefined) e.active = e.status !== '停用';
      if (!Array.isArray(e.operations)) e.operations = [];
      if (e.type === 'Z') { e.steam = true; if (e.traysPerShelf == null) e.traysPerShelf = 36; if (e.eggsPerTray == null) e.eggsPerTray = 36; if (e.steamMinutes == null) e.steamMinutes = 6; }
    });
    const z = db.equipment.find(e => e.type === 'Z');
    if (z && db.settings.steam) {
      if (db.settings.steam.shelvesPerCabinet == null && z.shelvesPerCabinet != null) db.settings.steam.shelvesPerCabinet = z.shelvesPerCabinet;
      if (db.settings.steam.shelvesPerCabinet != null && z.shelvesPerCabinet == null) z.shelvesPerCabinet = db.settings.steam.shelvesPerCabinet;
    }
    // 第三轮：统一早班/白班，清除“中班/夜班”旧称呼；不产生夜班员工。
    db.shifts.forEach(s => {
      if (s.id === 'SH-MID' || s.name === '中班') { s.name = '白班'; s.start = '07:00'; s.end = '16:30'; s.breakStart = '12:00'; s.breakEnd = '13:30'; s.note = '白班 07:00—16:30；12:00—13:30午休'; }
      if (s.id === 'SH-EARLY' || s.name === '早班') { s.name = '早班'; s.note = '早班 04:00—12:00，12:00以后不再排班'; }
    });
    // 不保留夜班；若旧数据存在夜班，员工归入白班，避免把晚餐误判为夜班。
    const nightIds = db.shifts.filter(s => /夜班|晚班/.test(s.name || '')).map(s => s.id);
    if (nightIds.length) {
      db.shifts = db.shifts.filter(s => !nightIds.includes(s.id));
      db.employees.forEach(e => { if (nightIds.includes(e.shiftId)) e.shiftId = db.shifts.some(s => s.id === 'SH-MID') ? 'SH-MID' : (db.shifts[0] && db.shifts[0].id); });
    }
    const shiftByName = {};
    db.shifts.forEach(s => { shiftByName[s.name] = s.id; shiftByName[s.id] = s.id; });
    db.employees.forEach(e => {
      if (!Array.isArray(e.skills)) e.skills = [];
      if (!Array.isArray(e.equipmentTypes)) e.equipmentTypes = [];
      if (e.active === undefined) e.active = true;
      if (!db.shifts.some(s => s.id === e.shiftId)) {
        const mapped = shiftByName[e.shiftId];
        if (mapped) e.shiftId = mapped;
        else if (/中班|白班/.test(String(e.shiftId || ''))) e.shiftId = db.shifts.some(s => s.id === 'SH-MID') ? 'SH-MID' : (db.shifts[0] && db.shifts[0].id);
        else if (/早班/.test(String(e.shiftId || ''))) e.shiftId = db.shifts.some(s => s.id === 'SH-EARLY') ? 'SH-EARLY' : (db.shifts[0] && db.shifts[0].id);
        else e.shiftId = undefined;
      }
      if (!e.shiftId && db.shifts.length) e.shiftId = db.shifts[Math.min(1, db.shifts.length - 1)].id;
      if (/中班/.test(e.name || '')) { e.name = e.name.replace(/中班/g, '白班'); if (/中/.test(e.code || '')) e.code = e.code.replace(/中/g, '白'); }
    });
    db.plans.forEach(p => { if (!p.status) p.status = '草稿'; if (p.quantity == null) p.quantity = 0; });
    db.tasks.forEach(t => { if (!t.status) t.status = '未开始'; });
    if (db.schema < 4) {
      db.schema = 4;
      db.meta.migratedAt = nowISO();
      db.meta.migrationNote = '第三轮：午餐/晚餐、早班/白班、提前酱料标记';
    }
    db.meta.updatedAt = db.meta.updatedAt || nowISO();
    return db;
  }

  let DB = null;
  let loadError = null;
  let saveTimer = null;

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { loadError = '浏览器禁止了本地存储：' + e.message; }
    if (!raw) {
      DB = freshDB();
      persist(true);
      return DB;
    }
    try {
      const parsed = JSON.parse(raw);
      DB = migrate(parsed);
      persist(false);
    } catch (e) {
      loadError = '本地数据读取失败：' + e.message + '。可到“数据管理”用备份恢复。';
      DB = freshDB();
    }
    return DB;
  }

  function persist(force) {
    if (!DB) return false;
    DB.meta.updatedAt = nowISO();
    DB.meta.lastSaved = nowISO();
    try {
      localStorage.setItem(KEY, JSON.stringify(DB));
      document.dispatchEvent(new CustomEvent('pmc:saved', { detail: { ok: true, at: DB.meta.lastSaved } }));
      return true;
    } catch (e) {
      document.dispatchEvent(new CustomEvent('pmc:saved', { detail: { ok: false, error: e.message } }));
      console.error('保存失败', e);
      return false;
    }
  }

  function save() {
    if (!DB) return;
    persist(true);
  }

  function getDB() { return DB; }
  function getLoadError() { return loadError; }

  function resetToSeed() {
    DB = freshDB();
    persist(true);
    return DB;
  }

  function replaceDB(next) {
    const migrated = migrate(clone(next));
    DB = migrated;
    persist(true);
    return DB;
  }

  function audit(action, detail, extra) {
    if (!DB) return;
    DB.audit.unshift(Object.assign({
      id: newId('LOG'), at: nowISO(), action: action, detail: detail || '', user: '管理员'
    }, extra || {}));
    if (DB.audit.length > 800) DB.audit.length = 800;
    save();
  }

  function ensureIngredient(name) {
    const n = String(name || '').trim();
    if (!n) return null;
    let ing = DB.ingredients.find(x => x.name === n);
    if (ing) return ing;
    ing = { id: 'ING' + String(DB.ingredients.length + 1).padStart(3, '0'), name: n, kind: 'other' };
    DB.ingredients.push(ing);
    return ing;
  }

  function recipeSnapshot(dish) {
    return {
      dishId: dish.id, dishName: dish.name, group: dish.group, category: dish.category,
      bomVersion: dish.bomVersion, processVersion: dish.processVersion,
      bom: clone(dish.bom || []), steps: clone(dish.steps || []),
      capturedAt: nowISO()
    };
  }

  function bumpBom(dish, note) {
    if (!dish) return;
    dish.bomVersion = Number(dish.bomVersion || 1) + 1;
    dish.updatedAt = nowISO();
    dish.bomSnapshots = dish.bomSnapshots || [];
    dish.bomSnapshots.unshift({ version: dish.bomVersion, at: nowISO(), note: note || '', bom: clone(dish.bom) });
    if (dish.bomSnapshots.length > 20) dish.bomSnapshots.length = 20;
  }

  function bumpProcess(dish, note) {
    if (!dish) return;
    dish.processVersion = Number(dish.processVersion || 1) + 1;
    dish.updatedAt = nowISO();
    dish.processSnapshots = dish.processSnapshots || [];
    dish.processSnapshots.unshift({ version: dish.processVersion, at: nowISO(), note: note || '', steps: clone(dish.steps) });
    if (dish.processSnapshots.length > 20) dish.processSnapshots.length = 20;
  }

  function archiveDay(date, opts) {
    opts = opts || {};
    const plans = DB.plans.filter(p => p.date === date);
    const tasks = DB.tasks.filter(t => t.date === date);
    if (!plans.length && !tasks.length) return null;
    const dishIds = Array.from(new Set(plans.map(p => p.dishId).concat(tasks.map(t => t.dishId))));
    const run = (DB.scheduleRuns || []).find(r => r.date === date && Array.isArray(r.recipeSnapshots) && r.recipeSnapshots.length);
    const runSnap = {};
    if (run) run.recipeSnapshots.forEach(x => { runSnap[x.dishId] = x; });
    const recipes = dishIds.map(id => {
      if (runSnap[id]) return clone(runSnap[id]);
      const d = DB.dishes.find(x => x.id === id);
      return d ? recipeSnapshot(d) : { dishId: id, dishName: '（菜品已删除）', bom: [], steps: [] };
    });
    const arc = {
      id: newId('ARC'), date: date, createdAt: nowISO(), reason: opts.reason || '手动归档',
      planCount: plans.length, taskCount: tasks.length,
      plans: clone(plans), tasks: clone(tasks), recipes: recipes,
      summary: {
        qty: plans.reduce((a, p) => a + Number(p.quantity || 0), 0),
        dishes: new Set(plans.map(p => p.dishId)).size
      }
    };
    DB.archives.unshift(arc);
    DB.meta.archivedCount = DB.archives.length;
    audit('归档计划', '归档 ' + date + '，计划 ' + plans.length + ' 条，任务 ' + tasks.length + ' 条');
    save();
    return arc;
  }

  function storageInfo() {
    try {
      const s = localStorage.getItem(KEY) || '';
      const bytes = new Blob([s]).size;
      return { bytes: bytes, kb: Math.round(bytes / 1024), mb: (bytes / 1024 / 1024).toFixed(2), key: KEY };
    } catch (e) { return { bytes: 0, kb: 0, mb: '0', key: KEY }; }
  }

  function downloadJSON(filename) {
    const payload = {
      app: '中央厨房热厨生产计划与排程管理系统', schema: SCHEMA,
      exportedAt: nowISO(), data: DB
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename || ('热厨PMC完整备份_' + new Date().toISOString().slice(0, 10) + '.json');
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function parseBackup(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { throw new Error('不是有效的 JSON 文件'); }
    const data = obj && obj.data ? obj.data : obj;
    if (!data || !Array.isArray(data.dishes) || !Array.isArray(data.equipment)) throw new Error('备份中缺少 dishes 或 equipment，可能不是本系统备份');
    return { exportedAt: obj.exportedAt || data.meta?.updatedAt || '', app: obj.app || '', data: data, planCount: (data.plans || []).length, taskCount: (data.tasks || []).length, dishCount: data.dishes.length };
  }

  function resetAll() {
    DB = freshDB();
    persist(true);
  }

  global.PMC = global.PMC || {};
  global.PMC.store = {
    KEY, SCHEMA, load, save, getDB, resetToSeed, replaceDB, audit,
    newId, nowISO, clone, ensureIngredient, recipeSnapshot, bumpBom, bumpProcess,
    archiveDay, storageInfo, downloadJSON, parseBackup, resetAll,
    getLoadError: () => loadError
  };
})(window);
