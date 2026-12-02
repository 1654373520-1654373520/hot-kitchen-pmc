/* 无需浏览器即可运行的排程回归测试：node tests/scheduler.test.js */
global.window = global;
require('../js/seed.js');
require('../js/scheduler.js');
const S = global.PMC.scheduler;
const seed = global.PMC_SEED;
let passed = 0, failed = 0;
function assert(cond, msg) { if (cond) { passed++; } else { failed++; console.error('FAIL:', msg); } }
function fresh() {
  const db = JSON.parse(JSON.stringify(seed));
  db.plans = []; db.tasks = []; db.archives = []; db.scheduleRuns = []; db.inserts = []; db.exceptions = [];
  db.settings.steam.shelvesPerCabinet = 4;
  db.equipment.filter(e => e.type === 'Z').forEach(e => e.shelvesPerCabinet = 4);
  return db;
}
function add(db, name, qty, opts) {
  const d = db.dishes.find(x => x.name === name);
  const id = 'PL-' + (db.plans.length + 1);
  db.plans.push(Object.assign({ id, date: '2026-12-05', meal: 'lunch', school: 'primary', line: 'A', dishId: d.id, dishName: d.name, quantity: qty, status: '草稿' }, opts || {}));
  return id;
}
function run(db) { return S.build(db, '2026-12-05', {}); }

// 1 正常日计划
{
  const db = fresh(); add(db, '酸菜炒肉', 1000); const r = run(db);
  assert(r.summary.scheduled > 0, '正常计划应生成任务');
  assert(r.summary.unscheduled === 0, '正常计划不应有未排任务');
  assert(r.newTasks.every(t => t.startMin >= 240 && t.endMin <= 720), '午餐任务必须在04:00—12:00内');
}
// 2 同菜品多批次
{
  const db = fresh(); add(db, '酸菜炒肉', 1200); const d = db.dishes.find(x => x.name === '酸菜炒肉');
  const r = run(db);
  const meat = r.newTasks.filter(t => t.stepName === '肉类焯水');
  const mix = r.newTasks.filter(t => t.stepName === '混合炒制、加酱料');
  assert(meat.length === 5, '85g×1200=102kg 肉类焯水应5批');
  assert(mix.length === 7, '130g×1200=156kg 混合炒制应7批');
  assert(meat.every(t => t.batchWeight <= 25), '批次不能超过25kg');
}
// 3 多菜共享锅位
{
  const db = fresh(); add(db, '酸菜炒肉', 800); add(db, '咖喱鸡', 800); add(db, '盐水菜心', 800);
  const r = run(db);
  assert(r.summary.scheduled > 0, '多菜应生成任务');
  assert(r.conflicts.filter(c => c.code === 'EQ_OVERLAP').length === 0, '设备不能重叠');
  assert(r.conflicts.filter(c => c.code === 'EMP_OVERLAP').length === 0, '员工不能重叠');
}
// 4 肉预处理和素菜并行依赖
{
  const db = fresh(); add(db, '酸菜炒肉', 500); const d = db.dishes.find(x => x.name === '酸菜炒肉');
  const r = run(db);
  const veg = d.steps.find(s => s.name === '素菜焯水'); const meat = d.steps.find(s => s.name === '肉类焯水'); const oil = d.steps.find(s => s.name === '肉类滑油'); const mix = d.steps.find(s => s.name === '混合炒制、加酱料');
  assert((d.steps.find(s => s.id === oil.id).dependsOn || []).includes(meat.id), '滑油依赖肉类焯水');
  assert(mix.dependsOn.length >= 3, '混合炒制依赖多个前置工序');
  const tasks = r.newTasks.filter(t => t.startMin != null);
  assert(tasks.some(t => t.operation === '翻炒' || t.operation === '炒制'), '应有炒制任务');
}
// 5 蒸水蛋07:00后蒸制
{
  const db = fresh(); add(db, '蒸水蛋', 300); const r = run(db);
  const steam = r.newTasks.filter(t => t.dishName === '蒸水蛋' && t.stepName === '蒸制');
  assert(steam.length === 1, '300份蒸蛋=9盘/1架，1柜任务');
  assert(steam[0].startMin >= 420, '蒸蛋不得在07:00前蒸制');
  const info = S.steamInfo(db, db.dishes.find(x => x.name === '蒸水蛋'), 300);
  assert(info.trays === 9 && info.racks === 1, '蒸蛋盘/架计算错误');
}
// 6 小学/中学不同截止
{
  const db = fresh(); add(db, '酸菜炒肉', 100, { school: 'primary' }); add(db, '盐水菜心', 100, { school: 'middle' });
  const r = run(db);
  assert(r.newTasks.every(t => !t.late || t.deadlineMin === 630 || t.deadlineMin === 690), '截止时间必须按学校读取');
  assert(r.newTasks.some(t => t.deadlineMin === 630) && r.newTasks.some(t => t.deadlineMin === 690), '应同时出现小学/中学截止');
}
// 7 下午生产
{
  const db = fresh(); add(db, '盐水菜心', 100, { meal: 'dinner' }); const r = run(db);
  assert(r.newTasks.every(t => t.startMin >= 810 && t.endMin <= 990), '下午任务必须在13:30—16:30');
  assert(r.newTasks.every(t => t.employeeName && t.shiftId === 'SH-MID'), '早班不得做下午任务');
}
// 8 人员不足
{
  const db = fresh(); add(db, '酸菜炒肉', 8000); add(db, '咖喱鸡', 8000);
  db.employees.forEach(e => { if (e.id !== db.employees[0].id) e.active = false; });
  const r = run(db);
  assert(r.summary.unscheduled > 0, '人员不足应出现未排任务');
  assert(r.warnings.some(w => /无具备|连续空档/.test(w.detail) || /未能排程/.test(w.title)), '应明确提示人员/时间不足');
}
// 9 设备不足
{
  const db = fresh(); add(db, '酸菜炒肉', 1000);
  db.equipment.filter(e => e.type === 'M').forEach(e => { e.active = false; e.status = '停用'; });
  const r = run(db);
  assert(r.summary.unscheduled > 0, '主荤锅停用后应留下未排任务');
  assert(r.warnings.some(w => /设备|未能排程/.test(w.title + w.detail)), '应提示设备不足');
}
// 10 缺工时不能编造
{
  const db = fresh(); add(db, '酸菜炒肉', 500); const d = db.dishes.find(x => x.name === '酸菜炒肉'); d.steps[0].durationMin = null;
  const r = run(db);
  assert(r.warnings.some(w => w.code === 'STEP_TIME_MISSING'), '缺工时应有警告');
  assert(!r.newTasks.some(t => t.stepId === d.steps[0].id), '缺工时工序不得生成任务');
}
// 11 缺BOM不能排程
{
  const db = fresh(); add(db, '叉烧火腿焗饭', 100); const r = run(db);
  assert(r.newTasks.length === 0, '缺BOM菜品不应生成任务');
  assert(r.warnings.some(w => w.level === 'error'), '缺BOM应有错误提示');
}
// 12 素菜锅不接非素菜
{
  const db = fresh(); add(db, '酸菜炒肉', 500); const r = run(db);
  assert(!r.newTasks.some(t => t.equipmentType === 'V' || /\bV\d/.test(t.equipmentCode || '')), '素菜锅不得接主荤菜');
}
// 13 灵活锅仅焯水
{
  const db = fresh(); add(db, '酸菜炒肉', 500); const r = run(db);
  assert(r.newTasks.filter(t => /^F/.test(t.equipmentCode || '')).every(t => t.operation === '焯水'), '灵活锅只能焯水');
}
// 14 休息时间不排产
{
  const db = fresh(); add(db, '酸菜炒肉', 3000); const r = run(db);
  assert(r.newTasks.every(t => !(t.startMin < 810 && t.endMin > 720)), '12:00—13:30不得排产');
}

// 15 班次统一：早班/白班，无夜班
{
  const db = fresh();
  assert(db.shifts.some(s => s.name === '早班'), '应有早班');
  assert(db.shifts.some(s => s.name === '白班'), '应有白班');
  assert(!db.shifts.some(s => /夜班|中班/.test(s.name)), '不应出现夜班/中班');
  assert(!db.employees.some(e => /夜班|中班/.test(e.name) || /夜班|中班/.test(e.name)), '员工不应有夜班/中班称呼');
}
// 16 晚餐主荤可分配白班员工，且不早于13:30
{
  const db = fresh(); add(db, '红烧肉', 300, { meal: 'dinner' }); const r = run(db);
  const normal = r.newTasks.filter(t => t.mealType === 'dinner' && !t.earlySauce);
  assert(normal.length > 0, '晚餐主荤应生成任务');
  assert(normal.every(t => t.startMin >= 810), '晚餐正常工序必须13:30以后');
  assert(normal.every(t => t.employeeName && t.shiftId === 'SH-MID'), '晚餐正常工序应由白班员工执行');
  assert(normal.every(t => t.endMin <= 990), '不得安排到16:30以后');
}
// 16b 历史员工班次字段为“白班/中班”名称时也能正确分配
{
  const db = fresh(); add(db, '红烧肉', 300, { meal: 'dinner' });
  db.employees.forEach(e => { if (e.shiftId === 'SH-MID') e.shiftId = '白班'; });
  const r = run(db);
  assert(r.newTasks.filter(t => !t.earlySauce).length > 0, '班次名称字段也应能匹配晚餐主荤员工');
  assert(r.newTasks.filter(t => t.employeeName && !t.earlySauce).every(t => t.shiftId === 'SH-MID' || t.shiftId === '白班'), '白班名称应映射到白班');
}
// 17 晚餐酱料允许10:00以后提前，其他仍13:30
{
  const db = fresh(); add(db, '红烧肉', 300, { meal: 'dinner' }); const r = run(db);
  const sauce = r.newTasks.filter(t => t.stepName === '煮汁');
  assert(sauce.length > 0, '晚餐酱料应有任务');
  assert(sauce.some(t => t.startMin >= 600 && t.startMin < 720), '晚餐酱料应可在10:00—12:00提前熬制');
  assert(sauce.every(t => t.startMin >= 600), '晚餐酱料不得早于10:00');
  assert(r.newTasks.filter(t => t.mealType === 'dinner' && !t.earlySauce).every(t => t.startMin >= 810), '非酱料晚餐工序不得提前');
}
// 18 04:00—07:00硬约束
{
  const db = fresh(); add(db, '酸菜炒肉', 500); const r = run(db);
  assert(r.newTasks.filter(t => t.stepName === '素菜焯水').every(t => t.startMin >= 420), '副荤/素菜焯水不得早于07:00');
  assert(r.newTasks.filter(t => t.stepName === '肉类焯水').every(t => t.startMin >= 240), '肉类焯水可04:00起');
  assert(r.newTasks.filter(t => t.startMin < 420).every(t => t.earlyEligible), '04:00—07:00只能安排允许的预处理');
}
// 19 炸制：第一遍可04:00，复炸07:00
{
  const db = fresh(); add(db, '小酥肉', 500); const r = run(db);
  assert(r.newTasks.filter(t => t.stepName === '第一次炸制').every(t => t.startMin >= 240 && t.startMin < 420), '第一次炸制可在04:00—07:00');
  assert(r.newTasks.filter(t => t.stepName === '第二次复炸').every(t => t.startMin >= 420), '复炸必须07:00以后');
}
// 20 工单合并：同员工/设备/菜品/工序，4批；空档保留时间段
{
  const base = { date: '2026-12-05', employeeId: 'e1', employeeName: '张三', shiftId: 'SH-MID', group: '主荤', equipmentId: 'M01', equipmentCode: 'M01', dishId: 'd1', dishName: '红烧肉', stepId: 's1', stepName: '焯水', operation: '焯水', durationMin: 20, totalBatches: 4, batchWeight: 25, unit: 'kg', qty: 100, status: '未开始' };
  const raw = [
    Object.assign({}, base, { id: 't1', startMin: 240, endMin: 260, batchNo: 1 }),
    Object.assign({}, base, { id: 't2', startMin: 260, endMin: 280, batchNo: 2 }),
    Object.assign({}, base, { id: 't3', startMin: 300, endMin: 320, batchNo: 3 }),
    Object.assign({}, base, { id: 't4', startMin: 320, endMin: 340, batchNo: 4 })
  ];
  const merged = S.mergeTasks(raw);
  assert(merged.length === 1, '同员工/锅位/菜品/工序的批次应合并为1行');
  assert(merged[0].batchLabel === '4批', '合并后批次应为4批');
  assert(merged[0].weightText === '100kg', '合并后总重量应为100kg');
  assert(merged[0].timeText.includes('04:00—04:40') && merged[0].timeText.includes('05:00—05:40'), '中间空档必须保留实际时间段');
  assert(raw[0].startMin === 240 && raw[0].endMin === 260, '合并不得修改后台原始任务');
}

console.log('\nPASS', passed, 'FAIL', failed);
process.exit(failed ? 1 : 0);

