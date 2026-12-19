// #34 助残机器人咖啡厅远程上岗排班、精确结算与语音口令核心引擎（与 item60-accessible-cafe 同源算法）

export const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const ROLES = ['点单引导', '出品协助', '顾客陪伴']

const NAMES = [
  '安然', '晨曦', '嘉树', '雨禾', '思远',
  '明朗', '书宁', '乐言', '青禾', '予安',
  '知夏', '星河', '若谷', '清扬', '景行',
  '云舟', '心悦', '以宁', '向暖', '同声',
]

const WINDOWS = [
  [{ start: 9 * 60, end: 12 * 60 }],
  [{ start: 12 * 60, end: 17 * 60 }],
  [{ start: 17 * 60, end: 21 * 60 }],
  [{ start: 9 * 60, end: 17 * 60 }],
  [{ start: 12 * 60, end: 21 * 60 }],
  [{ start: 9 * 60, end: 21 * 60 }],
  [
    { start: 9 * 60, end: 12 * 60 },
    { start: 17 * 60, end: 21 * 60 },
  ],
]

export const EMPLOYEES = NAMES.map((name, index) => ({
  id: `E${String(index + 1).padStart(2, '0')}`,
  name,
  rateCents: 2400 + (index % 4) * 150,
  roles: [ROLES[index % 3], ROLES[(index + 1) % 3]].filter((role, i, all) => all.indexOf(role) === i),
  availability: DAYS.map((_, day) => WINDOWS[(index + day * 2) % WINDOWS.length]),
}))

export const SHIFTS = DAYS.flatMap((_, day) => [
  { id: `D${day}-M`, day, start: 9 * 60, end: 12 * 60, role: '点单引导', needed: 2 },
  { id: `D${day}-A`, day, start: 12 * 60, end: 17 * 60, role: '出品协助', needed: 2 },
  { id: `D${day}-E`, day, start: 17 * 60, end: 21 * 60, role: '顾客陪伴', needed: 2 },
])

export function minutesLabel(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

export function canWork(employee, shift) {
  return (
    employee.roles.includes(shift.role) &&
    employee.availability[shift.day].some((w) => w.start <= shift.start && w.end >= shift.end)
  )
}

export function workMinutes(session, now = Date.now()) {
  return Math.max(0, Math.floor(((session.endedAt ?? now) - session.startedAt) / 60000))
}

export function settlementCents(employee, sessions, now = Date.now()) {
  return (sessions || [])
    .filter((s) => s.employeeId === employee.id)
    .reduce((sum, session) => {
      const mins = workMinutes(session, now)
      return sum + Math.round((mins * employee.rateCents) / 60)
    }, 0)
}

export function formatElapsed(startedAt, now = Date.now()) {
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function buildSchedule(employees = EMPLOYEES, shifts = SHIFTS) {
  const assignments = []
  const uncovered = []
  const minutes = new Map(employees.map((e) => [e.id, 0]))
  const workedDays = new Map()
  const orderedShifts = [...shifts].sort((a, b) => {
    const ac = employees.filter((e) => canWork(e, a)).length
    const bc = employees.filter((e) => canWork(e, b)).length
    return ac - bc || a.day - b.day || a.start - b.start
  })

  function assign(employee, shift) {
    assignments.push({ shiftId: shift.id, employeeId: employee.id })
    minutes.set(employee.id, minutes.get(employee.id) + shift.end - shift.start)
    if (!workedDays.has(employee.id)) workedDays.set(employee.id, new Set())
    workedDays.get(employee.id).add(shift.day)
  }
  function unassign(employee, shift) {
    const i = assignments.findIndex((a) => a.shiftId === shift.id && a.employeeId === employee.id)
    if (i >= 0) assignments.splice(i, 1)
    minutes.set(employee.id, minutes.get(employee.id) - (shift.end - shift.start))
    workedDays.get(employee.id)?.delete(shift.day)
  }

  function solve(index) {
    if (index >= orderedShifts.length) return true
    const shift = orderedShifts[index]
    const candidates = employees
      .filter((emp) => canWork(emp, shift) && !workedDays.get(emp.id)?.has(shift.day))
      .sort((a, b) => minutes.get(a.id) - minutes.get(b.id) || a.id.localeCompare(b.id))

    if (candidates.length < shift.needed) {
      uncovered.push({ shiftId: shift.id, missing: shift.needed - candidates.length })
      for (const emp of candidates) assign(emp, shift)
      const ok = solve(index + 1)
      if (!ok) for (const emp of candidates) unassign(emp, shift)
      return ok
    }
    const chosen = []
    function choose(start) {
      if (chosen.length === shift.needed) {
        chosen.forEach((e) => assign(e, shift))
        if (solve(index + 1)) return true
        chosen.forEach((e) => unassign(e, shift))
        return false
      }
      for (let i = start; i <= candidates.length - (shift.needed - chosen.length); i++) {
        chosen.push(candidates[i])
        if (choose(i + 1)) return true
        chosen.pop()
      }
      return false
    }
    if (choose(0)) return true
    uncovered.push({ shiftId: shift.id, missing: shift.needed })
    return solve(index + 1)
  }

  solve(0)
  return { assignments, uncovered }
}

function findEmployeeByText(text) {
  for (const emp of EMPLOYEES) {
    if (text.includes(emp.name) || text.toUpperCase().includes(emp.id)) return emp.id
  }
  const match = text.match(/(?:员工)?([0-9一二三四五六七八九十]{1,3})号/)
  if (!match) return undefined
  const cnMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  let num = NaN
  const raw = match[1]
  if (/^\d+$/.test(raw)) num = Number(raw)
  else if (raw === '十') num = 10
  else if (raw === '二十') num = 20
  else if (raw.startsWith('十') && raw.length === 2) num = 10 + (cnMap[raw[1]] || 0)
  else if (raw.length === 2 && raw.endsWith('十')) num = (cnMap[raw[0]] || 0) * 10
  else if (raw.length === 1 && cnMap[raw]) num = cnMap[raw]
  return num >= 1 && num <= 20 ? `E${String(num).padStart(2, '0')}` : undefined
}

export function parseVoice(raw, currentEmployeeId = 'E01') {
  const text = String(raw || '').replace(/[，,。！？!?\s]/g, '')
  if (/自动排班|开始排班|排一班|排好本周/.test(text)) return { type: 'schedule' }
  if (/大字|放大字|字体放大/.test(text)) return { type: 'font', delta: 1 }
  if (/小字|缩小字|字体缩小/.test(text)) return { type: 'font', delta: -1 }
  if (/标准字|恢复字体/.test(text)) return { type: 'font', delta: 0 }
  if (/呼叫店长|店长接管|紧急接管|请求协助|暂停休息/.test(text))
    return { type: 'handover', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/恢复上岗|继续上岗|恢复远程/.test(text))
    return { type: 'resume', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/90分钟|演示记录|演示工时/.test(text))
    return { type: 'demo90', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/结算|工资|工时汇总/.test(text)) return { type: 'settlement' }
  if (/培训打卡|完成培训/.test(text))
    return { type: 'training', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/结束上岗|下班|停止计时/.test(text))
    return { type: 'stop', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/开始上岗|上班|开始计时/.test(text))
    return { type: 'start', employeeId: findEmployeeByText(text) ?? currentEmployeeId }
  if (/朗读|读屏|读一下/.test(text)) return { type: 'read' }
  return { type: 'unknown', text: raw }
}
