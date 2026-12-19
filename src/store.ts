import {
  DAYS,
  EMPLOYEES,
  INITIAL_CUSTOMER_CALLS,
  ROBOT_ACTIONS,
  SHIFTS,
  SIMULATED_NEW_CALLS,
  VALID_VIEWS,
  WINDOW_PRESETS,
  buildAvailabilityFromPreset,
  canWork,
  minutesLabel,
  type ActivityLog,
  type Assignment,
  type AuthSession,
  type CommPref,
  type CustomerCallItem,
  type Employee,
  type EmployeeProfilePatch,
  type RobotActionId,
  type Role,
  type SwapRequest,
  type ViewId,
  type WorkSession,
} from "./model.ts";
import { buildSchedule } from "./scheduler.ts";

export interface Persisted {
  excludedSamples?: WorkSession[];
  assignments: Assignment[];
  customEmployees: Employee[];
  employeeOverrides: Record<string, EmployeeProfilePatch>;
  trained: string[];
  courseProgress: Record<string, [boolean, boolean]>;
  robotCounts: Record<string, Partial<Record<RobotActionId, number>>>;
  customSpeechCounts: Record<string, number>;
  customerCalls: CustomerCallItem[];
  swapRequests: SwapRequest[];
  sessions: WorkSession[];
  fontScale: number;
  sidebarCollapsed: boolean;
  currentView: ViewId;
  handoverByEmployee: Record<string, { at: number; reason: string }>;
  logs: ActivityLog[];
  lastSnapshotAt?: number;
}

export const STATE_STORAGE_KEY = "tongxin.cafe.v2";
export const AUTH_STORAGE_KEY = "tongxin.cafe.auth.v1";

function buildWarmDemoSessions(assignments: Assignment[], now: number): WorkSession[] {
  const sampleSpecs: {
    empId: string;
    minutes: number;
    hoursAgo: number;
    note: string;
    protectedMinutes?: number;
  }[] = [
    { empId: "E01", minutes: 180, hoursAgo: 140, note: "周一早班远程点单引导" },
    { empId: "E02", minutes: 240, hoursAgo: 116, note: "周二下午出品协助值守" },
    { empId: "E03", minutes: 180, hoursAgo: 92, note: "周三晚间顾客陪伴满勤" },
    { empId: "E04", minutes: 180, hoursAgo: 74, note: "周四早班远程点单引导" },
    { empId: "E05", minutes: 210, hoursAgo: 50, note: "周五下午出品协助值守" },
    {
      empId: "E06",
      minutes: 150,
      hoursAgo: 26,
      note: "周六晚间顾客陪伴（含接管保底60分钟）",
      protectedMinutes: 60,
    },
    { empId: "E07", minutes: 180, hoursAgo: 10, note: "周日早班远程点单引导" },
    { empId: "E08", minutes: 120, hoursAgo: 95, note: "周三下午出品协助值守" },
    { empId: "E01", minutes: 90, hoursAgo: 46, note: "周五远程协同引导" },
  ];
  return sampleSpecs.map((spec, idx) => {
    const end = now - spec.hoursAgo * 3600_000;
    const matchedAssign = assignments.find(a => a.employeeId === spec.empId)?.shiftId ?? "D0-M";
    return {
      id: `demo-s-${idx + 1}`,
      employeeId: spec.empId,
      assignmentId: matchedAssign,
      startedAt: end - spec.minutes * 60_000,
      endedAt: end,
      note: spec.note,
      protectedMinutes: spec.protectedMinutes,
      isHandoverProtected: Boolean(spec.protectedMinutes && spec.protectedMinutes >= spec.minutes),
    };
  });
}

function buildWarmDemoLogs(now: number): ActivityLog[] {
  return [
    {
      id: "log-init-1",
      at: now - 14 * 60_000,
      kind: "schedule",
      tag: "公平排班",
      text: "已完成本周 21 个班次、42 人次满编排班，100% 落在每位残疾人同胞本人可工作时段内。",
    },
    {
      id: "log-init-2",
      at: now - 38 * 60_000,
      kind: "handover",
      tag: "店长接管保底",
      text: "明朗（E06）触发 Alt+H 呼叫店长协同接管，常规 90 分钟 + 接管保底 60 分钟共 150 分钟全额计薪，零扣罚。",
    },
    {
      id: "log-init-3",
      at: now - 65 * 60_000,
      kind: "staff",
      tag: "培训打卡",
      text: "清扬（E14）已完成《机器人远程连接》与《顾客沟通与应急协助》2 项必修培训，状态切换为已就绪。",
    },
    {
      id: "log-init-4",
      at: now - 110 * 60_000,
      kind: "voice",
      tag: "无障碍口令",
      text: "执行语音口令「给安然补录90分钟」，工时与薪资结算单已实时同步更新。",
    },
    {
      id: "log-init-5",
      at: now - 180 * 60_000,
      kind: "payroll",
      tag: "断网保护检查",
      text: "每 15 秒自动保存防断网记录已就绪，网络波动时机器人自动驻留安全位并保留工时。",
    },
  ];
}

function buildInitialCustomerCalls(now: number): CustomerCallItem[] {
  return INITIAL_CUSTOMER_CALLS.map((item, idx) => ({
    ...item,
    createdAt: now - (idx + 1) * 90_000,
  }));
}

export function getEffectiveEmployees(
  state: Pick<Persisted, "customEmployees" | "employeeOverrides">,
  customFirst = false,
): Employee[] {
  const overrides = state.employeeOverrides || {};
  const applyPatch = (emp: Employee): Employee => {
    const patch = overrides[emp.id];
    if (!patch) return emp;
    return {
      ...emp,
      roles: patch.roles && patch.roles.length ? [...patch.roles] : emp.roles,
      availability: patch.availability ? patch.availability.map(ws => ws.map(w => ({ ...w }))) : emp.availability,
      commPref: patch.commPref || emp.commPref,
    };
  };
  const baseList = customFirst
    ? [...[...state.customEmployees].reverse(), ...EMPLOYEES]
    : [...EMPLOYEES, ...state.customEmployees];
  return baseList.map(applyPatch);
}

export function updateEmployeeProfile(
  state: Persisted,
  empId: string,
  input: { roles: Role[]; activeDays: number[]; presetId: string; commPref?: CommPref },
  now = Date.now(),
): Employee {
  const roles: Role[] = input.roles.length ? [...input.roles] : ["点单引导"];
  const activeDays = input.activeDays.length ? [...input.activeDays].sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5, 6];
  const availability = buildAvailabilityFromPreset(activeDays, input.presetId);
  const preset = WINDOW_PRESETS.find(p => p.id === input.presetId) ?? WINDOW_PRESETS[0];

  state.employeeOverrides = state.employeeOverrides || {};
  state.employeeOverrides[empId] = {
    roles,
    availability,
    commPref: input.commPref,
    presetId: preset.id,
    activeDays,
  };

  const customIdx = state.customEmployees.findIndex(e => e.id === empId);
  if (customIdx >= 0) {
    state.customEmployees[customIdx] = {
      ...state.customEmployees[customIdx],
      roles,
      availability,
      commPref: input.commPref || state.customEmployees[customIdx].commPref,
    };
  }

  const updated =
    getEffectiveEmployees(state).find(e => e.id === empId) ??
    EMPLOYEES[0];

  const daysText = activeDays.length === 7 ? "周一至周日" : activeDays.map(d => DAYS[d]).join("、");
  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "staff",
    tag: "档案时段更新",
    text: `已更新${updated.name}（${updated.id}）档案：适配「${roles.join("/")}」，可排期「${daysText} · ${preset.label}」。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;
  return updated;
}

export function getCourseTuple(state: Pick<Persisted, "trained" | "courseProgress">, empId: string): [boolean, boolean] {
  const existing = state.courseProgress?.[empId];
  if (Array.isArray(existing) && existing.length === 2) {
    return [Boolean(existing[0]), Boolean(existing[1])];
  }
  return state.trained.includes(empId) ? [true, true] : [true, false];
}

export function applyCourseToggle(state: Persisted, empId: string, courseIndex: 0 | 1): [boolean, boolean] {
  const cur = getCourseTuple(state, empId);
  const next: [boolean, boolean] = courseIndex === 0 ? [!cur[0], cur[1]] : [cur[0], !cur[1]];
  state.courseProgress = state.courseProgress || {};
  state.courseProgress[empId] = next;
  const bothDone = next[0] && next[1];
  if (bothDone && !state.trained.includes(empId)) {
    state.trained.push(empId);
  } else if (!bothDone && state.trained.includes(empId)) {
    state.trained = state.trained.filter(id => id !== empId);
  }
  return next;
}

export function getEmployeeRobotTotal(
  state: Pick<Persisted, "robotCounts" | "customSpeechCounts">,
  empId: string,
): number {
  const bucket = state.robotCounts?.[empId] || {};
  const quickSum = ROBOT_ACTIONS.reduce((sum, act) => sum + (bucket[act.id] || 0), 0);
  const customSum = state.customSpeechCounts?.[empId] || 0;
  return quickSum + customSum;
}

export function applyRobotQuickAction(
  state: Persisted,
  emp: Pick<Employee, "id" | "name">,
  actionId: RobotActionId,
  now = Date.now(),
  targetCallId?: string,
): {
  actionLabel: string;
  speech: string;
  nextCount: number;
  totalCount: number;
  handledCall?: CustomerCallItem;
} {
  const meta = ROBOT_ACTIONS.find(a => a.id === actionId) ?? ROBOT_ACTIONS[0];
  state.robotCounts = state.robotCounts || {};
  const bucket = state.robotCounts[emp.id] || {};
  const nextCount = (bucket[meta.id] || 0) + 1;
  bucket[meta.id] = nextCount;
  state.robotCounts[emp.id] = bucket;

  state.customerCalls = Array.isArray(state.customerCalls) ? state.customerCalls : buildInitialCustomerCalls(now);
  let targetCall = targetCallId
    ? state.customerCalls.find(c => c.id === targetCallId && c.status === "pending")
    : undefined;
  if (!targetCall) {
    targetCall =
      state.customerCalls.find(c => c.status === "pending" && c.suggestedAction === meta.id);
  }
  if (targetCall) {
    targetCall.status = "handled";
    targetCall.handledAt = now;
    targetCall.handledBy = emp.name;
    targetCall.replyText = meta.label;
  }

  const totalCount = getEmployeeRobotTotal(state, emp.id);
  const callClause = targetCall ? `，已响应「${targetCall.seat}」呼叫` : "";

  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "voice",
    tag: `机器人协同 · ${meta.label}`,
    text: `${emp.name}（${emp.id}）触发吧台机器人「${meta.label}」播报${callClause}（累计协同 ${totalCount} 次）。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;

  return {
    actionLabel: meta.label,
    speech: meta.speech,
    nextCount,
    totalCount,
    handledCall: targetCall,
  };
}

export function applyRobotCustomSpeech(
  state: Persisted,
  emp: Pick<Employee, "id" | "name">,
  rawSpeech: string,
  now = Date.now(),
  targetCallId?: string,
): {
  speech: string;
  customCount: number;
  totalCount: number;
  handledCall?: CustomerCallItem;
} | null {
  const speech = rawSpeech.trim();
  if (!speech) return null;

  state.customSpeechCounts = state.customSpeechCounts || {};
  const customCount = (state.customSpeechCounts[emp.id] || 0) + 1;
  state.customSpeechCounts[emp.id] = customCount;

  state.customerCalls = Array.isArray(state.customerCalls) ? state.customerCalls : buildInitialCustomerCalls(now);
  const targetCall =
    (targetCallId ? state.customerCalls.find(c => c.id === targetCallId && c.status === "pending") : undefined) ??
    state.customerCalls.find(c => c.status === "pending");
  if (targetCall) {
    targetCall.status = "handled";
    targetCall.handledAt = now;
    targetCall.handledBy = emp.name;
    targetCall.replyText = `自定义代说：「${speech}」`;
  }

  const totalCount = getEmployeeRobotTotal(state, emp.id);
  const callClause = targetCall ? `（回应${targetCall.seat}）` : "";

  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "voice",
    tag: "机器人自定义代说",
    text: `${emp.name}（${emp.id}）通过吧台机器人自定义文字代说${callClause}：「${speech}」（累计协同 ${totalCount} 次）。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;

  return {
    speech,
    customCount,
    totalCount,
    handledCall: targetCall,
  };
}

export function pushSimulatedCustomerCall(state: Persisted, now = Date.now()): CustomerCallItem {
  state.customerCalls = Array.isArray(state.customerCalls) ? state.customerCalls : buildInitialCustomerCalls(now);
  const idx = state.customerCalls.length % SIMULATED_NEW_CALLS.length;
  const tpl = SIMULATED_NEW_CALLS[idx];
  const created: CustomerCallItem = {
    id: `call-${now}-${Math.random().toString(36).slice(2, 5)}`,
    seat: tpl.seat,
    prompt: tpl.prompt,
    suggestedAction: tpl.suggestedAction,
    status: "pending",
    createdAt: now,
  };
  state.customerCalls.unshift(created);
  if (state.customerCalls.length > 10) state.customerCalls.length = 10;
  return created;
}

export function findCompliantSwapCandidates(
  employees: readonly Employee[],
  assignments: readonly Assignment[],
  trainedIds: readonly string[],
  targetShiftId: string,
  excludeEmployeeId?: string,
): Employee[] {
  const targetShift = SHIFTS.find(s => s.id === targetShiftId);
  if (!targetShift) return [];
  const trainedSet = new Set(trainedIds);
  const busyOnSameDay = new Set(
    assignments
      .filter(a => {
        const s = SHIFTS.find(sh => sh.id === a.shiftId);
        return s?.day === targetShift.day;
      })
      .map(a => a.employeeId),
  );
  const shiftCountMap = new Map<string, number>(employees.map(e => [e.id, 0]));
  for (const a of assignments) {
    shiftCountMap.set(a.employeeId, (shiftCountMap.get(a.employeeId) || 0) + 1);
  }

  return employees
    .filter(e => {
      if (excludeEmployeeId && e.id === excludeEmployeeId) return false;
      if (busyOnSameDay.has(e.id)) return false;
      return canWork(e, targetShift);
    })
    .sort(
      (a, b) =>
        Number(trainedSet.has(b.id)) - Number(trainedSet.has(a.id)) ||
        (shiftCountMap.get(a.id) || 0) - (shiftCountMap.get(b.id) || 0) ||
        a.id.localeCompare(b.id),
    );
}

export function createSwapRequest(
  state: Persisted,
  fromEmp: Pick<Employee, "id" | "name">,
  shiftId: string,
  rawReason = "临时复诊",
  now = Date.now(),
): SwapRequest {
  state.swapRequests = Array.isArray(state.swapRequests) ? state.swapRequests : [];
  const reason = rawReason.trim() || "临时复诊";
  const existing = state.swapRequests.find(
    r => r.status === "pending" && r.shiftId === shiftId && r.fromEmployeeId === fromEmp.id,
  );
  const targetShift = SHIFTS.find(s => s.id === shiftId) ?? SHIFTS[0];
  const period = targetShift.start === 540 ? "上午" : targetShift.start === 720 ? "下午" : "晚间";

  if (existing) {
    existing.reason = reason;
    existing.createdAt = now;
    return existing;
  }

  const req: SwapRequest = {
    id: `swap-${now}-${Math.random().toString(36).slice(2, 6)}`,
    shiftId,
    fromEmployeeId: fromEmp.id,
    reason,
    status: "pending",
    createdAt: now,
  };
  state.swapRequests.unshift(req);

  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "schedule",
    tag: "代班申请待审批",
    text: `${fromEmp.name}（${fromEmp.id}）提交${DAYS[targetShift.day]}${period}（${targetShift.role}）代班申请，原因：${reason}（零扣罚）。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;
  return req;
}

export function approveSwapRequest(
  state: Persisted,
  requestId: string,
  employees: readonly Employee[],
  chosenCandidateId?: string,
  now = Date.now(),
): { ok: true; request: SwapRequest; replacement: Employee; fromEmployee: Employee } | { ok: false; error: string } {
  state.swapRequests = Array.isArray(state.swapRequests) ? state.swapRequests : [];
  const req = state.swapRequests.find(r => r.id === requestId && r.status === "pending");
  if (!req) {
    return { ok: false, error: "该代班申请已处理或不存在。" };
  }
  const candidates = findCompliantSwapCandidates(
    employees,
    state.assignments,
    state.trained,
    req.shiftId,
    req.fromEmployeeId,
  );
  const replacement = chosenCandidateId
    ? candidates.find(c => c.id === chosenCandidateId) ?? candidates[0]
    : candidates[0];

  if (!replacement) {
    return { ok: false, error: "当前时段暂无同日空闲且技能匹配的候选同胞，请使用店长接管保底。" };
  }

  const slotIdx = state.assignments.findIndex(
    a => a.shiftId === req.shiftId && a.employeeId === req.fromEmployeeId,
  );
  if (slotIdx >= 0) {
    state.assignments[slotIdx] = { shiftId: req.shiftId, employeeId: replacement.id };
  } else {
    state.assignments.push({ shiftId: req.shiftId, employeeId: replacement.id });
  }

  req.status = "approved";
  req.resolvedAt = now;
  req.toEmployeeId = replacement.id;

  const fromEmployee = employees.find(e => e.id === req.fromEmployeeId) ?? EMPLOYEES[0];
  const targetShift = SHIFTS.find(s => s.id === req.shiftId) ?? SHIFTS[0];
  const period = targetShift.start === 540 ? "上午" : targetShift.start === 720 ? "下午" : "晚间";

  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "schedule",
    tag: "智能顶班已完成",
    text: `店长已批准${fromEmployee.name}（${fromEmployee.id}）的代班申请：${DAYS[targetShift.day]}${period}（${minutesLabel(targetShift.start)}–${minutesLabel(targetShift.end)} ${targetShift.role}）由符合排班条件的同胞${replacement.name}（${replacement.id}）顶班。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;

  return { ok: true, request: req, replacement, fromEmployee };
}

export function applyEmergencyHandover(
  state: Persisted,
  emp: Pick<Employee, "id" | "name">,
  now = Date.now(),
): { lockedMinutes: number } {
  const running = state.sessions.find(s => !s.endedAt && s.employeeId === emp.id);
  let lockedMinutes = 0;
  if (running) {
    running.endedAt = now;
    running.isHandoverProtected = true;
    lockedMinutes = Math.max(0, Math.floor((now - running.startedAt) / 60000));
  } else {
    const empSessions = state.sessions.filter(s => s.employeeId === emp.id);
    if (empSessions.length > 0) {
      empSessions[empSessions.length - 1].isHandoverProtected = true;
    }
    lockedMinutes = empSessions.reduce(
      (sum, s) => sum + Math.max(0, Math.floor(((s.endedAt ?? now) - s.startedAt) / 60000)),
      0,
    );
  }
  const totalMinutes = state.sessions
    .filter(s => s.employeeId === emp.id)
    .reduce((sum, s) => sum + Math.max(0, Math.floor(((s.endedAt ?? now) - s.startedAt) / 60000)), 0);
  const displayMinutes = Math.max(lockedMinutes, totalMinutes);
  state.handoverByEmployee = state.handoverByEmployee || {};
  state.handoverByEmployee[emp.id] = {
    at: now,
    reason: "员工触发 Alt+H 呼叫店长现场协同接管（已上岗工时 100% 全额锁定零扣罚）",
  };
  state.logs.unshift({
    id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
    at: now,
    kind: "handover",
    tag: "店长紧急接管 (Alt+H)",
    text: `店长紧急接管 (Alt+H) 已启动：门店店长已平滑接管吧台服务，${emp.name}（${emp.id}）已累计 ${displayMinutes} 分钟工时全额锁定零扣罚。`,
  });
  if (state.logs.length > 80) state.logs.length = 80;
  return { lockedMinutes };
}

export function createInitialState(now = Date.now(), sampleHistory=false): Persisted {
  const initial = buildSchedule(EMPLOYEES, SHIFTS);
  const trained = EMPLOYEES.slice(0, 14).map(e => e.id);
  const courseProgress: Record<string, [boolean, boolean]> = {};
  for (const emp of EMPLOYEES) {
    courseProgress[emp.id] = trained.includes(emp.id) ? [true, true] : [true, false];
  }
  return {
    assignments: initial.assignments,
    customEmployees: [],
    employeeOverrides: {},
    trained,
    courseProgress,
    robotCounts: sampleHistory ? {
      E01: { greet: 3, recommend: 2 },
      E02: { pickup: 4 },
      E03: { wait: 3 },
    } : {},
    customSpeechCounts: {},
    customerCalls: buildInitialCustomerCalls(now),
    swapRequests: [],
    sessions: sampleHistory ? buildWarmDemoSessions(initial.assignments, now) : [],
    fontScale: 100,
    sidebarCollapsed: false,
    currentView: "overview",
    handoverByEmployee: sampleHistory ? {
      E06: { at: now - 38 * 60_000, reason: "员工呼叫店长现场吧台协同（工时已锁定零扣罚）" },
    } : {},
    logs: sampleHistory ? buildWarmDemoLogs(now) : [],
  };
}

export function sampleSession(s:WorkSession){
  return s.id.startsWith('demo-s-') || /补录|模拟工时|演示工时/.test(s.note||'')
}
export function loadState(): Persisted {
  try {
    const value = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "null");
    if (value && Array.isArray(value.assignments) && Array.isArray(value.trained) && Array.isArray(value.sessions)) {
      const view: ViewId = VALID_VIEWS.includes(value.currentView) ? value.currentView : "overview";
      const now = Date.now();
      return {
        assignments: value.assignments,
        customEmployees: Array.isArray(value.customEmployees) ? value.customEmployees : [],
        employeeOverrides:
          value.employeeOverrides && typeof value.employeeOverrides === "object" ? value.employeeOverrides : {},
        trained: value.trained,
        courseProgress: value.courseProgress && typeof value.courseProgress === "object" ? value.courseProgress : {},
        robotCounts: value.robotCounts && typeof value.robotCounts === "object" ? value.robotCounts : {},
        customSpeechCounts:
          value.customSpeechCounts && typeof value.customSpeechCounts === "object" ? value.customSpeechCounts : {},
        customerCalls:
          Array.isArray(value.customerCalls) && value.customerCalls.length > 0
            ? value.customerCalls
            : buildInitialCustomerCalls(now),
        swapRequests: Array.isArray(value.swapRequests) ? value.swapRequests : [],
        sessions: value.sessions.filter((s:WorkSession)=>!sampleSession(s)),
        excludedSamples:[...(value.excludedSamples||[]),...value.sessions.filter(sampleSession)],
        fontScale: typeof value.fontScale === "number" ? Math.max(100, Math.min(150, value.fontScale)) : 100,
        sidebarCollapsed: Boolean(value.sidebarCollapsed),
        currentView: view,
        handoverByEmployee: Object.fromEntries(Object.entries((value.handoverByEmployee || {}) as Persisted['handoverByEmployee']).filter(([k,v])=>!(k==='E06' && (v as {reason:string}).reason?.includes('员工呼叫店长现场吧台协同')))),
        logs: Array.isArray(value.logs) ? value.logs.filter((l:ActivityLog)=>!l.id.startsWith('log-init-')) : [],
        lastSnapshotAt: value.lastSnapshotAt,
      };
    }
  } catch {
    /* fresh local state */
  }
  return createInitialState();
}

export function saveState(state: Persisted): void {
  state.lastSnapshotAt = Date.now();
  localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(state));
}

export function loadAuthSession(): AuthSession | null {
  try {
    const raw = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "null");
    if (raw && (raw.role === "manager" || raw.role === "barista")) {
      return {
        role: raw.role,
        employeeId: typeof raw.employeeId === "string" ? raw.employeeId : undefined,
        account: typeof raw.account === "string" ? raw.account : undefined,
        loggedInAt: typeof raw.loggedInAt === "number" ? raw.loggedInAt : Date.now(),
      };
    }
  } catch {
    /* unauthenticated */
  }
  return null;
}

export function saveAuthSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    return;
  }
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}
