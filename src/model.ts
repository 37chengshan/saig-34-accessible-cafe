export const DAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
export const ROLES = ["点单引导", "出品协助", "顾客陪伴"] as const;
export type Role = typeof ROLES[number];

export const COMM_PREFS = ["读屏语音播报", "大字图文提示", "文字口令优先", "双通道语音+图文"] as const;
export type CommPref = typeof COMM_PREFS[number];

export type PortalId = "login" | "manager" | "barista";
export const VALID_PORTALS: readonly PortalId[] = ["login", "manager", "barista"] as const;

export type ViewId = "overview" | "schedule" | "staff" | "payroll" | "voice";
export const VALID_VIEWS: readonly ViewId[] = ["overview", "schedule", "staff", "payroll", "voice"] as const;

export type ThemeMode = "light" | "dark";
export const THEME_STORAGE_KEY = "cafe-theme";

export function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === "dark" ? "dark" : "light";
}

export const DEFAULT_BARISTA_PASSCODE = "1234";
export const DEFAULT_MANAGER_USER = "admin";
export const DEFAULT_MANAGER_PASS = "tongxin123";

export interface AuthSession {
  role: "manager" | "barista";
  employeeId?: string;
  account?: string;
  loggedInAt: number;
}

export type RobotActionId = "greet" | "recommend" | "pickup" | "wait";

export interface RobotQuickAction {
  id: RobotActionId;
  label: string;
  sub: string;
  tone: "green" | "blue" | "amber" | "neutral";
  speech: string;
}

export const ROBOT_ACTIONS: readonly RobotQuickAction[] = [
  {
    id: "greet",
    label: "礼貌迎客",
    sub: "播报进店欢迎语",
    tone: "green",
    speech: "您好，欢迎光临同心咖啡厅，吧台低位点单屏与语音菜单均已就绪，请按适合您的节奏点单。",
  },
  {
    id: "recommend",
    label: "回应去冰少糖",
    sub: "确认客制化饮品",
    tone: "blue",
    speech: "好的，燕麦拿铁可以为您做去冰少糖，现磨浓缩马上为您制作，请放心。",
  },
  {
    id: "pickup",
    label: "播报8号取杯",
    sub: "吧台出杯语音呼叫",
    tone: "amber",
    speech: "您好，8号单桂花美式已出品完成，请前往无障碍低位取杯台取用，小心杯口余温。",
  },
  {
    id: "wait",
    label: "请顾客稍候",
    sub: "路线指引与温和安抚",
    tone: "neutral",
    speech: "正在为您精心萃制饮品，无障碍洗手间位于吧台右侧平坡通道尽头，感谢您的等候。",
  },
] as const;

export interface CustomerCallItem {
  id: string;
  seat: string;
  prompt: string;
  suggestedAction: RobotActionId;
  status: "pending" | "handled";
  createdAt: number;
  handledAt?: number;
  handledBy?: string;
  replyText?: string;
}

export const INITIAL_CUSTOMER_CALLS: readonly Omit<CustomerCallItem, "createdAt">[] = [
  {
    id: "call-1",
    seat: "3号位顾客",
    prompt: "「请问燕麦拿铁可以做去冰少糖吗？」",
    suggestedAction: "recommend",
    status: "pending",
  },
  {
    id: "call-2",
    seat: "取餐台传感器",
    prompt: "8号单「桂花美式」出品完成待叫号",
    suggestedAction: "pickup",
    status: "pending",
  },
  {
    id: "call-3",
    seat: "门口迎宾传感器",
    prompt: "两位新顾客刚推门进店",
    suggestedAction: "greet",
    status: "pending",
  },
  {
    id: "call-4",
    seat: "2号桌顾客",
    prompt: "「请问附近有无障碍洗手间吗？」",
    suggestedAction: "wait",
    status: "pending",
  },
] as const;

export const SIMULATED_NEW_CALLS: readonly { seat: string; prompt: string; suggestedAction: RobotActionId }[] = [
  {
    seat: "1号低位点单台",
    prompt: "轮椅顾客到店：「请问热澳白可以换低因豆吗？」",
    suggestedAction: "recommend",
  },
  {
    seat: "取餐台传感器",
    prompt: "12号单「热燕麦拿铁」出品完成待叫号",
    suggestedAction: "pickup",
  },
  {
    seat: "门口迎宾传感器",
    prompt: "导盲犬陪同顾客进店，等待语音迎客引导",
    suggestedAction: "greet",
  },
  {
    seat: "5号窗边客席",
    prompt: "「请问吧台有提供温水与吸管吗？」",
    suggestedAction: "wait",
  },
] as const;

export interface SwapRequest {
  id: string;
  shiftId: string;
  fromEmployeeId: string;
  reason: string;
  status: "pending" | "approved";
  createdAt: number;
  resolvedAt?: number;
  toEmployeeId?: string;
}

export const SWAP_REASON_PRESETS = ["临时复诊", "体力偏累", "居家设备维护"] as const;

export const MANDATORY_COURSES = [
  { id: "c1", title: "《机器人吧台远程连接规范》", duration: "8 分钟" },
  { id: "c2", title: "《无障碍顾客沟通与应急呼叫》", duration: "12 分钟" },
] as const;

export interface Window {
  start: number;
  end: number;
}

export interface Employee {
  id: string;
  name: string;
  rateCents: number;
  roles: Role[];
  availability: Window[][];
  commPref?: CommPref;
  isCustom?: boolean;
  createdAt?: number;
}

export interface EmployeeProfilePatch {
  roles?: Role[];
  availability?: Window[][];
  commPref?: CommPref;
  presetId?: string;
  activeDays?: number[];
}

export interface Shift {
  id: string;
  day: number;
  start: number;
  end: number;
  role: Role;
  needed: number;
}

export interface Assignment {
  shiftId: string;
  employeeId: string;
}

export interface ScheduleResult {
  assignments: Assignment[];
  uncovered: { shiftId: string; missing: number }[];
}

export interface WorkSession {
  id: string;
  employeeId: string;
  assignmentId: string;
  startedAt: number;
  endedAt?: number;
  note?: string;
  isHandoverProtected?: boolean;
  protectedMinutes?: number;
}

export interface ActivityLog {
  id: string;
  at: number;
  kind: "schedule" | "handover" | "staff" | "payroll" | "voice";
  tag: string;
  text: string;
}

export interface PageSlice<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export type SortDir = "none" | "asc" | "desc";

export interface TableSortState<K extends string = string> {
  key: K | null;
  dir: SortDir;
}

export type StaffSortKey = "name" | "roles" | "commPref" | "shifts" | "status";

export type PayrollSortKey =
  | "id"
  | "name"
  | "shifts"
  | "regular"
  | "protected"
  | "total"
  | "trained"
  | "policy"
  | "rate"
  | "pay";

export type VoiceLogSortKey = "at" | "kind" | "tag" | "text";

export function cycleTableSort<K extends string>(
  current: TableSortState<K>,
  clickedKey: K,
): TableSortState<K> {
  if (current.key !== clickedKey || current.dir === "none") {
    return { key: clickedKey, dir: "asc" };
  }
  if (current.dir === "asc") {
    return { key: clickedKey, dir: "desc" };
  }
  return { key: null, dir: "none" };
}

export function ariaSortValue<K extends string>(
  sort: TableSortState<K>,
  colKey: K,
): "ascending" | "descending" | "none" {
  if (sort.key !== colKey || sort.dir === "none") return "none";
  return sort.dir === "asc" ? "ascending" : "descending";
}

export function sortArrowSymbol<K extends string>(
  sort: TableSortState<K>,
  colKey: K,
): "↑" | "↓" | "↕" {
  if (sort.key !== colKey || sort.dir === "none") return "↕";
  return sort.dir === "asc" ? "↑" : "↓";
}

export function stableSortItems<T, K extends string>(
  items: readonly T[],
  sort: TableSortState<K>,
  comparators: Record<K, (a: T, b: T) => number>,
): T[] {
  if (!sort.key || sort.dir === "none") return [...items];
  const cmpFn = comparators[sort.key];
  if (!cmpFn) return [...items];
  const factor = sort.dir === "asc" ? 1 : -1;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const diff = cmpFn(a.item, b.item);
      if (diff !== 0) return diff * factor;
      return a.index - b.index;
    })
    .map(entry => entry.item);
}

const zhCollator = new Intl.Collator("zh-CN");

export function compareZhText(a: string, b: string): number {
  return zhCollator.compare(a, b);
}

export function compareEmployeeId(aId: string, bId: string): number {
  const na = Number(aId.replace(/\D+/g, ""));
  const nb = Number(bId.replace(/\D+/g, ""));
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return aId.localeCompare(bId);
}

export interface WindowPreset {
  id: string;
  label: string;
  windows: Window[];
}

export const WINDOW_PRESETS: readonly WindowPreset[] = [
  { id: "all", label: "全天可排 (09:00–21:00)", windows: [{ start: 9 * 60, end: 21 * 60 }] },
  { id: "daytime", label: "白班连段 (09:00–17:00)", windows: [{ start: 9 * 60, end: 17 * 60 }] },
  { id: "late", label: "午晚连段 (12:00–21:00)", windows: [{ start: 12 * 60, end: 21 * 60 }] },
  { id: "split", label: "早晚双段 (09:00–12:00 / 17:00–21:00)", windows: [{ start: 9 * 60, end: 12 * 60 }, { start: 17 * 60, end: 21 * 60 }] },
  { id: "morning", label: "仅上午班 (09:00–12:00)", windows: [{ start: 9 * 60, end: 12 * 60 }] },
  { id: "afternoon", label: "仅下午班 (12:00–17:00)", windows: [{ start: 12 * 60, end: 17 * 60 }] },
  { id: "evening", label: "仅晚间班 (17:00–21:00)", windows: [{ start: 17 * 60, end: 21 * 60 }] },
];

const names = ["安然", "晨曦", "嘉树", "雨禾", "思远", "明朗", "书宁", "乐言", "青禾", "予安", "知夏", "星河", "若谷", "清扬", "景行", "云舟", "心悦", "以宁", "向暖", "同声"];
const windows: Window[][] = [
  [{ start: 9 * 60, end: 12 * 60 }],
  [{ start: 12 * 60, end: 17 * 60 }],
  [{ start: 17 * 60, end: 21 * 60 }],
  [{ start: 9 * 60, end: 17 * 60 }],
  [{ start: 12 * 60, end: 21 * 60 }],
  [{ start: 9 * 60, end: 21 * 60 }],
  [{ start: 9 * 60, end: 12 * 60 }, { start: 17 * 60, end: 21 * 60 }],
];

export const EMPLOYEES: Employee[] = names.map((name, index) => ({
  id: `E${String(index + 1).padStart(2, "0")}`,
  name,
  rateCents: 2400 + (index % 4) * 150,
  roles: [ROLES[index % 3], ROLES[(index + 1) % 3]].filter((role, i, all) => all.indexOf(role) === i),
  availability: DAYS.map((_, day) => windows[(index + day * 2) % windows.length]),
  commPref: COMM_PREFS[index % COMM_PREFS.length],
}));

export const SHIFTS: Shift[] = DAYS.flatMap((_, day) => [
  { id: `D${day}-M`, day, start: 9 * 60, end: 12 * 60, role: "点单引导" as Role, needed: 2 },
  { id: `D${day}-A`, day, start: 12 * 60, end: 17 * 60, role: "出品协助" as Role, needed: 2 },
  { id: `D${day}-E`, day, start: 17 * 60, end: 21 * 60, role: "顾客陪伴" as Role, needed: 2 },
]);

export function resolveEmployeeLookup(rawQuery: string, employees: readonly Employee[]): Employee | null {
  const q = rawQuery.trim();
  if (!q) return null;
  const upper = q.toUpperCase();

  const exactById = employees.find(e => e.id.toUpperCase() === upper);
  if (exactById) return exactById;

  if (/^\d{1,3}$/.test(q)) {
    const padded = `E${q.padStart(2, "0")}`;
    const byNum = employees.find(e => e.id.toUpperCase() === padded);
    if (byNum) return byNum;
  }

  const exactByName = employees.find(e => e.name === q);
  if (exactByName) return exactByName;

  const embeddedId = upper.match(/\b(E\d{2,3})\b/);
  if (embeddedId) {
    const byEmbedded = employees.find(e => e.id.toUpperCase() === embeddedId[1]);
    if (byEmbedded) return byEmbedded;
  }

  const partialByName = employees.find(e => q.includes(e.name) || e.name.includes(q));
  return partialByName ?? null;
}

export function authenticateBarista(
  rawQuery: string,
  rawPasscode: string,
  employees: readonly Employee[],
): { ok: true; employee: Employee } | { ok: false; field: "query" | "pin"; error: string } {
  const query = rawQuery.trim();
  if (!query) {
    return { ok: false, field: "query", error: "请输入或选择在册同胞工号或姓名（例如 E01 或 安然）。" };
  }
  const matched = resolveEmployeeLookup(query, employees);
  if (!matched) {
    return { ok: false, field: "query", error: `未找到「${query}」对应的在册同胞档案，请核对工号或姓名。` };
  }
  const pin = rawPasscode.trim();
  if (pin !== DEFAULT_BARISTA_PASSCODE) {
    return { ok: false, field: "pin", error: "4 位上岗口令不正确，请重新核对。" };
  }
  return { ok: true, employee: matched };
}

export function authenticateManager(
  rawUser: string,
  rawPass: string,
): { ok: true; account: string } | { ok: false; field: "user" | "pass"; error: string } {
  const user = rawUser.trim();
  if (!user) {
    return { ok: false, field: "user", error: "请输入店长管理账号。" };
  }
  const validAccounts = new Set([DEFAULT_MANAGER_USER, "manager", "tongxin"]);
  if (!validAccounts.has(user.toLowerCase())) {
    return { ok: false, field: "user", error: "店长账号不存在，请使用授权的管理账号。" };
  }
  if (rawPass !== DEFAULT_MANAGER_PASS) {
    return { ok: false, field: "pass", error: "管理端登录密码不正确，请重试。" };
  }
  return { ok: true, account: user.toLowerCase() };
}

export function minutesLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function canWork(employee: Employee, shift: Shift): boolean {
  return (
    employee.roles.includes(shift.role) &&
    Boolean(employee.availability[shift.day]?.some(w => w.start <= shift.start && w.end >= shift.end))
  );
}

export function workMinutes(session: WorkSession, now = Date.now()): number {
  return Math.max(0, Math.floor(((session.endedAt ?? now) - session.startedAt) / 60000));
}

export interface HoursBreakdown {
  regularMinutes: number;
  protectedMinutes: number;
  totalMinutes: number;
}

export function splitEmployeeMinutes(
  employeeId: string,
  sessions: readonly WorkSession[],
  handoverByEmployee: Record<string, { at: number; reason: string }> = {},
  now = Date.now(),
): HoursBreakdown {
  const empSessions = sessions.filter(s => s.employeeId === employeeId);
  let regularMinutes = 0;
  let protectedMinutes = 0;
  for (const s of empSessions) {
    const mins = workMinutes(s, now);
    if (typeof s.protectedMinutes === "number" && s.protectedMinutes > 0) {
      const p = Math.min(mins, Math.max(0, Math.floor(s.protectedMinutes)));
      protectedMinutes += p;
      regularMinutes += mins - p;
    } else if (s.isHandoverProtected) {
      protectedMinutes += mins;
    } else {
      regularMinutes += mins;
    }
  }
  // If an employee has an active handover record but legacy sessions had no flag, mark latest session as protected
  if (protectedMinutes === 0 && handoverByEmployee[employeeId] && empSessions.length > 0) {
    const lastMins = workMinutes(empSessions[empSessions.length - 1], now);
    protectedMinutes = lastMins;
    regularMinutes = Math.max(0, regularMinutes - lastMins);
  }
  return {
    regularMinutes,
    protectedMinutes,
    totalMinutes: regularMinutes + protectedMinutes,
  };
}

export function employeeTotalMinutes(employeeId: string, sessions: WorkSession[], now = Date.now()): number {
  return sessions
    .filter(s => s.employeeId === employeeId)
    .reduce((sum, s) => sum + workMinutes(s, now), 0);
}

export function settlementCents(employee: Employee, sessions: WorkSession[], now = Date.now()): number {
  return sessions
    .filter(s => s.employeeId === employee.id)
    .reduce((sum, session) => {
      const end = session.endedAt ?? now;
      const minutes = Math.max(0, Math.floor((end - session.startedAt) / 60000));
      return sum + Math.round((minutes * employee.rateCents) / 60);
    }, 0);
}

export function paginate<T>(list: readonly T[], rawPage: number, rawPageSize: number): PageSlice<T> {
  const pageSize = Math.max(1, Math.floor(rawPageSize || 6));
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(rawPage || 1)));
  const startIndex = total === 0 ? 0 : (page - 1) * pageSize;
  const endIndex = Math.min(total, startIndex + pageSize);
  return {
    items: list.slice(startIndex, endIndex),
    page,
    pageSize,
    total,
    totalPages,
    startIndex,
    endIndex,
  };
}

export interface NewEmployeeInput {
  name: string;
  roles: Role[];
  commPref: CommPref;
  rateCents: number;
  activeDays: number[];
  presetId: string;
}

export function buildAvailabilityFromPreset(activeDays: readonly number[], presetId: string): Window[][] {
  const preset = WINDOW_PRESETS.find(p => p.id === presetId) ?? WINDOW_PRESETS[0];
  const daySet = new Set(activeDays.length ? activeDays : [0, 1, 2, 3, 4, 5, 6]);
  return DAYS.map((_, day) => (daySet.has(day) ? preset.windows.map(w => ({ ...w })) : []));
}

export function inferEmployeeScheduleControls(emp: Employee): { activeDays: number[]; presetId: string } {
  const activeDays: number[] = [];
  let sampleWindows: Window[] = [];
  emp.availability.forEach((wins, day) => {
    if (wins && wins.length > 0) {
      activeDays.push(day);
      if (sampleWindows.length === 0) sampleWindows = wins;
    }
  });
  const sig = (ws: readonly Window[]) => ws.map(w => `${w.start}-${w.end}`).join("|");
  const targetSig = sig(sampleWindows);
  const matchedPreset = WINDOW_PRESETS.find(p => sig(p.windows) === targetSig);
  return {
    activeDays: activeDays.length ? activeDays : [0, 1, 2, 3, 4, 5, 6],
    presetId: matchedPreset ? matchedPreset.id : "all",
  };
}

export function createCustomEmployee(existing: readonly Employee[], input: NewEmployeeInput, now = Date.now()): Employee {
  const maxNum = existing.reduce((max, emp) => {
    const num = Number(emp.id.replace(/^E/i, ""));
    return Number.isFinite(num) ? Math.max(max, num) : max;
  }, 20);
  const nextId = `E${String(maxNum + 1).padStart(2, "0")}`;
  const roles = input.roles.length ? input.roles : (["点单引导"] as Role[]);
  return {
    id: nextId,
    name: input.name.trim(),
    rateCents: input.rateCents || 2550,
    roles: [...roles],
    commPref: input.commPref || "读屏语音播报",
    isCustom: true,
    createdAt: now,
    availability: buildAvailabilityFromPreset(input.activeDays, input.presetId),
  };
}

function csvCell(value: string | number): string {
  const raw = String(value);
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

export function buildPayrollCsv(
  employees: readonly Employee[],
  assignments: readonly Assignment[],
  sessions: WorkSession[],
  handoverByEmployee: Record<string, { at: number; reason: string }> = {},
  now = Date.now(),
): string {
  const header = [
    "工号",
    "员工姓名",
    "档案来源",
    "适配岗位",
    "无障碍沟通偏好",
    "本周排班班次",
    "上岗记录笔数",
    "常规在岗工时(小时)",
    "紧急接管保底工时(小时)",
    "合计计薪工时(小时)",
    "累计核定分钟",
    "店长接管保底",
    "计薪时薪(元)",
    "预计实发薪资(元)",
  ];
  let sumShifts = 0;
  let sumSessions = 0;
  let sumRegularMins = 0;
  let sumProtectedMins = 0;
  let sumMinutes = 0;
  let sumCents = 0;
  const rows = employees.map(emp => {
    const shiftCount = assignments.filter(a => a.employeeId === emp.id).length;
    const empSessions = sessions.filter(s => s.employeeId === emp.id);
    const split = splitEmployeeMinutes(emp.id, sessions, handoverByEmployee, now);
    const cents = settlementCents(emp, sessions, now);
    const ho = handoverByEmployee[emp.id] || split.protectedMinutes > 0 ? "接管保底零扣罚" : "正常计薪";
    sumShifts += shiftCount;
    sumSessions += empSessions.length;
    sumRegularMins += split.regularMinutes;
    sumProtectedMins += split.protectedMinutes;
    sumMinutes += split.totalMinutes;
    sumCents += cents;
    return [
      emp.id,
      emp.name,
      emp.isCustom ? "自定义新增" : "门店在册",
      emp.roles.join(" / "),
      emp.commPref || "读屏语音播报",
      shiftCount,
      empSessions.length,
      (split.regularMinutes / 60).toFixed(2),
      (split.protectedMinutes / 60).toFixed(2),
      (split.totalMinutes / 60).toFixed(2),
      split.totalMinutes,
      ho,
      (emp.rateCents / 100).toFixed(2),
      (cents / 100).toFixed(2),
    ].map(csvCell).join(",");
  });
  const summaryRow = [
    "合计",
    `共 ${employees.length} 位同胞`,
    "-",
    "-",
    "-",
    sumShifts,
    sumSessions,
    (sumRegularMins / 60).toFixed(2),
    (sumProtectedMins / 60).toFixed(2),
    (sumMinutes / 60).toFixed(2),
    sumMinutes,
    "紧急接管0扣罚",
    "-",
    (sumCents / 100).toFixed(2),
  ].map(csvCell).join(",");
  return `\uFEFF${[header.join(","), ...rows, summaryRow].join("\r\n")}\r\n`;
}

export function buildScheduleCsv(
  shifts: readonly Shift[],
  assignments: readonly Assignment[],
  employees: readonly Employee[],
  trainedIds: readonly string[] = [],
): string {
  const empMap = new Map(employees.map(e => [e.id, e]));
  const trainedSet = new Set(trainedIds);
  const header = [
    "班次编号",
    "星期",
    "班次时段",
    "起止时间",
    "岗位职责",
    "需配人数",
    "已排人数",
    "在岗同胞1",
    "在岗同胞2",
    "排班条件检查",
  ];
  const periodName = (s: Shift) => (s.start === 540 ? "上午班" : s.start === 720 ? "下午班" : "晚间班");
  const rows = shifts.map(s => {
    const slots = assignments
      .filter(a => a.shiftId === s.id)
      .map(a => empMap.get(a.employeeId))
      .filter((e): e is Employee => Boolean(e));
    const fmtEmp = (e?: Employee) =>
      e ? `${e.name}(${e.id}·${trainedSet.has(e.id) ? "已训" : "待训"})` : "待排入";
    const allCompliant = slots.every(e => canWork(e, s));
    const complianceLabel =
      slots.length === 0
        ? "待排班"
        : allCompliant
          ? "100%匹配本人时段且当日单班"
          : "含人工临时调整";
    return [
      s.id,
      DAYS[s.day],
      periodName(s),
      `${minutesLabel(s.start)}-${minutesLabel(s.end)}`,
      s.role,
      s.needed,
      slots.length,
      fmtEmp(slots[0]),
      fmtEmp(slots[1]),
      complianceLabel,
    ].map(csvCell).join(",");
  });
  return `\uFEFF${[header.join(","), ...rows].join("\r\n")}\r\n`;
}

export interface DailyHoursPoint {
  dayIndex: number;
  dayLabel: string;
  regularMinutes: number;
  protectedMinutes: number;
  totalMinutes: number;
  scheduledMinutes: number;
}

export function inferSessionDayIndex(session: WorkSession): number {
  if (session.note) {
    for (let i = 0; i < DAYS.length; i++) {
      if (session.note.includes(DAYS[i])) return i;
    }
  }
  const m = session.assignmentId?.match(/^D([0-6])-/);
  if (m) return Number(m[1]);
  const d = new Date(session.startedAt).getDay();
  return d === 0 ? 6 : d - 1;
}

export function computeWeeklyHoursSeries(
  assignments: readonly Assignment[],
  sessions: readonly WorkSession[],
  handoverByEmployee: Record<string, { at: number; reason: string }> = {},
  now = Date.now(),
): DailyHoursPoint[] {
  const points: DailyHoursPoint[] = DAYS.map((dayLabel, dayIndex) => ({
    dayIndex,
    dayLabel,
    regularMinutes: 0,
    protectedMinutes: 0,
    totalMinutes: 0,
    scheduledMinutes: 0,
  }));

  const shiftMap = new Map(SHIFTS.map(s => [s.id, s]));
  for (const a of assignments) {
    const s = shiftMap.get(a.shiftId);
    if (s && points[s.day]) {
      points[s.day].scheduledMinutes += Math.max(0, s.end - s.start);
    }
  }

  const byEmployee = new Map<string, WorkSession[]>();
  for (const s of sessions) {
    const list = byEmployee.get(s.employeeId);
    if (list) list.push(s);
    else byEmployee.set(s.employeeId, [s]);
  }

  for (const [empId, empSessions] of byEmployee.entries()) {
    let empExplicitProt = 0;
    const perSession: { day: number; reg: number; prot: number }[] = [];
    for (const s of empSessions) {
      const mins = workMinutes(s, now);
      const day = inferSessionDayIndex(s);
      if (typeof s.protectedMinutes === "number" && s.protectedMinutes > 0) {
        const p = Math.min(mins, Math.max(0, Math.floor(s.protectedMinutes)));
        empExplicitProt += p;
        perSession.push({ day, reg: mins - p, prot: p });
      } else if (s.isHandoverProtected) {
        empExplicitProt += mins;
        perSession.push({ day, reg: 0, prot: mins });
      } else {
        perSession.push({ day, reg: mins, prot: 0 });
      }
    }
    if (empExplicitProt === 0 && handoverByEmployee[empId] && perSession.length > 0) {
      const last = perSession[perSession.length - 1];
      last.prot = last.reg;
      last.reg = 0;
    }
    for (const item of perSession) {
      const pt = points[item.day] ?? points[0];
      pt.regularMinutes += item.reg;
      pt.protectedMinutes += item.prot;
      pt.totalMinutes += item.reg + item.prot;
    }
  }

  return points;
}

export interface StationCoopPoint {
  stationId: "s1" | "s2" | "s3";
  title: string;
  roleLabel: Role;
  tone: "green" | "blue" | "amber";
  count: number;
  sharePercent: number;
}

export function computeStationCoopSeries(
  robotCounts: Record<string, Partial<Record<RobotActionId, number>>> = {},
  customSpeechCounts: Record<string, number> = {},
): { stations: StationCoopPoint[]; totalCount: number } {
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  for (const bucket of Object.values(robotCounts)) {
    if (!bucket) continue;
    s1 += (bucket.greet || 0) + (bucket.recommend || 0);
    s2 += bucket.pickup || 0;
    s3 += bucket.wait || 0;
  }
  for (const cnt of Object.values(customSpeechCounts)) {
    s3 += cnt || 0;
  }
  const totalCount = s1 + s2 + s3;
  const pct = (n: number) => (totalCount > 0 ? Math.round((n / totalCount) * 100) : 0);
  return {
    totalCount,
    stations: [
      { stationId: "s1", title: "1 号点单迎客位", roleLabel: "点单引导", tone: "green", count: s1, sharePercent: pct(s1) },
      { stationId: "s2", title: "2 号出品播报位", roleLabel: "出品协助", tone: "blue", count: s2, sharePercent: pct(s2) },
      { stationId: "s3", title: "3 号客席陪伴位", roleLabel: "顾客陪伴", tone: "amber", count: s3, sharePercent: pct(s3) },
    ],
  };
}
