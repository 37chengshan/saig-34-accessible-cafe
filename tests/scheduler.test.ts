import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BARISTA_PASSCODE,
  DEFAULT_MANAGER_PASS,
  DEFAULT_MANAGER_USER,
  EMPLOYEES,
  SHIFTS,
  THEME_STORAGE_KEY,
  ariaSortValue,
  authenticateBarista,
  authenticateManager,
  buildPayrollCsv,
  buildScheduleCsv,
  canWork,
  compareEmployeeId,
  compareZhText,
  computeStationCoopSeries,
  computeWeeklyHoursSeries,
  createCustomEmployee,
  cycleTableSort,
  employeeTotalMinutes,
  normalizeThemeMode,
  paginate,
  resolveEmployeeLookup,
  settlementCents,
  sortArrowSymbol,
  splitEmployeeMinutes,
  stableSortItems,
  workMinutes,
  type Employee,
  type PayrollSortKey,
  type Shift,
  type TableSortState,
} from "../src/model.ts";
import { buildSchedule } from "../src/scheduler.ts";
import {
  applyCourseToggle,
  applyEmergencyHandover,
  applyRobotCustomSpeech,
  applyRobotQuickAction,
  approveSwapRequest,
  createInitialState,
  createSwapRequest,
  findCompliantSwapCandidates,
  getCourseTuple,
  getEffectiveEmployees,
  pushSimulatedCustomerCall,
  updateEmployeeProfile,
} from "../src/store.ts";
import { parseVoice } from "../src/voice.ts";

test("all assignments fit availability, skill and one-shift-per-day", () => {
  const result = buildSchedule(EMPLOYEES, SHIFTS);
  assert.equal(EMPLOYEES.length, 20);
  assert.equal(result.uncovered.length, 0);
  assert.equal(result.assignments.length, 42);
  const days = new Set<string>();
  for (const assignment of result.assignments) {
    const employee = EMPLOYEES.find(e => e.id === assignment.employeeId)!;
    const shift = SHIFTS.find(s => s.id === assignment.shiftId)!;
    assert.ok(canWork(employee, shift), `${employee.id} cannot work ${shift.id}`);
    const key = `${employee.id}-${shift.day}`;
    assert.ok(!days.has(key), `duplicate day ${key}`);
    days.add(key);
  }
  for (const shift of SHIFTS) assert.equal(result.assignments.filter(a => a.shiftId === shift.id).length, 2);
});

test("scheduler is deterministic and fairly rotates scarce staff", () => {
  const a = buildSchedule(EMPLOYEES, SHIFTS);
  const b = buildSchedule(EMPLOYEES, SHIFTS);
  assert.deepEqual(a, b);
  assert.ok(new Set(a.assignments.map(x => x.employeeId)).size >= 15);
});

test("split availability cannot contain a full shift and shortages stay visible", () => {
  const employee: Employee = {
    id: "X",
    name: "测试",
    rateCents: 2400,
    roles: ["点单引导"],
    availability: [[{ start: 540, end: 570 }, { start: 660, end: 720 }], [], [], [], [], [], []],
  };
  const shift: Shift = { id: "T", day: 0, start: 540, end: 720, role: "点单引导", needed: 1 };
  assert.equal(canWork(employee, shift), false);
  const result = buildSchedule([employee], [shift]);
  assert.equal(result.assignments.length, 0);
  assert.deepEqual(result.uncovered, [{ shiftId: "T", missing: 1 }]);
});

test("cross-midnight shifts are supported by minute arithmetic", () => {
  const employee: Employee = {
    ...EMPLOYEES[0],
    roles: ["点单引导"],
    availability: [[{ start: 22 * 60, end: 26 * 60 }], [], [], [], [], [], []],
  };
  const shift: Shift = { id: "N", day: 0, start: 23 * 60, end: 25 * 60, role: "点单引导", needed: 1 };
  assert.ok(canWork(employee, shift));
  assert.equal(buildSchedule([employee], [shift]).assignments.length, 1);
});

test("settlement uses exact minute prorating and excludes negative sessions", () => {
  const employee = { ...EMPLOYEES[0], rateCents: 3000 };
  const now = 1_800_000_000_000;
  const sessions = [
    { id: "a", employeeId: employee.id, assignmentId: "D0-M", startedAt: now - 90 * 60000, endedAt: now },
    { id: "b", employeeId: employee.id, assignmentId: "D0-M", startedAt: now - 60000, endedAt: now },
    { id: "c", employeeId: employee.id, assignmentId: "D0-M", startedAt: now + 60000 },
  ];
  assert.equal(workMinutes(sessions[0]), 90);
  assert.equal(workMinutes(sessions[2], now), 0);
  assert.equal(settlementCents(employee, sessions, now), 4550);
});

test("voice commands cover core flow, emergency supervisor handover and text fallback", () => {
  assert.deepEqual(parseVoice("自动排班"), { type: "schedule" });
  assert.deepEqual(parseVoice("一键公平排班"), { type: "schedule" });
  assert.deepEqual(parseVoice("清空重排"), { type: "reset" });
  assert.deepEqual(parseVoice("一键代班", "E01"), { type: "cover", employeeId: "E01" });
  assert.deepEqual(parseVoice("1号完成培训"), { type: "training", employeeId: "E01" });
  assert.deepEqual(parseVoice("十二号完成培训"), { type: "training", employeeId: "E12" });
  assert.deepEqual(parseVoice("2号开始上岗"), { type: "start", employeeId: "E02" });
  assert.deepEqual(parseVoice("结束上岗", "E03"), { type: "stop", employeeId: "E03" });
  assert.deepEqual(parseVoice("呼叫店长接管", "E02"), { type: "handover", employeeId: "E02" });
  assert.deepEqual(parseVoice("恢复上岗", "E02"), { type: "resume", employeeId: "E02" });
  assert.equal(parseVoice("随便说说").type, "unknown");
});

test("paginate slices 6/10 staff pages and 8 payroll rows with safe boundary clamping", () => {
  const p1 = paginate(EMPLOYEES, 1, 6);
  assert.equal(p1.total, 20);
  assert.equal(p1.totalPages, 4);
  assert.equal(p1.page, 1);
  assert.deepEqual(p1.items.map(e => e.id), ["E01", "E02", "E03", "E04", "E05", "E06"]);

  const p2 = paginate(EMPLOYEES, 2, 6);
  assert.equal(p2.page, 2);
  assert.deepEqual(p2.items.map(e => e.id), ["E07", "E08", "E09", "E10", "E11", "E12"]);

  const p4Clamped = paginate(EMPLOYEES, 99, 6);
  assert.equal(p4Clamped.page, 4);
  assert.deepEqual(p4Clamped.items.map(e => e.id), ["E19", "E20"]);

  const size10 = paginate(EMPLOYEES, 2, 10);
  assert.equal(size10.totalPages, 2);
  assert.equal(size10.items.length, 10);
  assert.equal(size10.items[0].id, "E11");

  const payrollSlice = paginate(EMPLOYEES, 3, 8);
  assert.equal(payrollSlice.totalPages, 3);
  assert.equal(payrollSlice.items.length, 4);

  const emptySlice = paginate([], 3, 6);
  assert.equal(emptySlice.page, 1);
  assert.equal(emptySlice.totalPages, 1);
  assert.equal(emptySlice.items.length, 0);
});

test("custom non-demo employee participates in fair scheduling and respects personal availability", () => {
  const custom = createCustomEmployee(EMPLOYEES, {
    name: "陈向阳",
    roles: ["点单引导", "顾客陪伴"],
    commPref: "读屏语音播报",
    rateCents: 2700,
    activeDays: [0, 2, 4, 6],
    presetId: "split",
  });
  assert.equal(custom.id, "E21");
  assert.equal(custom.isCustom, true);

  const pool = [...EMPLOYEES, custom];
  const result = buildSchedule(pool, SHIFTS);
  assert.equal(result.uncovered.length, 0);
  assert.equal(result.assignments.length, 42);

  const customShifts = result.assignments.filter(a => a.employeeId === "E21");
  assert.ok(customShifts.length >= 1, "expected custom employee E21 陈向阳 to be scheduled into at least 1 shift");
  for (const a of customShifts) {
    const s = SHIFTS.find(sh => sh.id === a.shiftId)!;
    assert.ok(canWork(custom, s), `custom employee E21 scheduled outside availability on ${s.id}`);
  }
});

test("UTF-8 BOM payroll CSV export and extended voice commands include custom staff", () => {
  const custom = createCustomEmployee(EMPLOYEES, {
    name: "陈向阳",
    roles: ["点单引导"],
    commPref: "大字图文提示",
    rateCents: 2400,
    activeDays: [0, 1, 2],
    presetId: "morning",
  });
  const pool = [...EMPLOYEES, custom];
  const now = 1_800_000_000_000;
  const csv = buildPayrollCsv(
    pool,
    [{ shiftId: "D0-M", employeeId: "E21" }],
    [{ id: "s-21", employeeId: "E21", assignmentId: "D0-M", startedAt: now - 90 * 60_000, endedAt: now }],
    { E21: { at: now, reason: "店长协同" } },
    now,
  );
  assert.ok(csv.startsWith("\uFEFF工号,员工姓名"));
  assert.ok(csv.includes("E21,陈向阳,自定义新增"));
  assert.ok(csv.includes("36.00"));

  assert.deepEqual(parseVoice("给陈向阳加时60分钟", "E01", pool), {
    type: "add_minutes",
    employeeId: "E21",
    minutes: 60,
  });
  assert.deepEqual(parseVoice("朗读周一排班", "E01", pool), { type: "read_day", day: 0 });
  assert.deepEqual(parseVoice("切换125%大字模式", "E01", pool), { type: "font_set", scale: 125 });
});

test("dual-role authentication validates built-in & custom baristas and rejects invalid passwords", () => {
  const custom = createCustomEmployee(EMPLOYEES, {
    name: "陈向阳",
    roles: ["点单引导", "出品协助"],
    commPref: "读屏语音播报",
    rateCents: 2550,
    activeDays: [0, 1, 2, 3, 4],
    presetId: "all",
  });
  const pool = [...EMPLOYEES, custom];

  assert.equal(resolveEmployeeLookup("e01", pool)?.id, "E01");
  assert.equal(resolveEmployeeLookup("安然", pool)?.id, "E01");
  assert.equal(resolveEmployeeLookup("E21 陈向阳", pool)?.id, "E21");
  assert.equal(resolveEmployeeLookup("陈向阳", pool)?.id, "E21");

  const okE01 = authenticateBarista("安然", DEFAULT_BARISTA_PASSCODE, pool);
  assert.equal(okE01.ok, true);
  if (okE01.ok) assert.equal(okE01.employee.id, "E01");

  const okCustom = authenticateBarista("E21 陈向阳", "1234", pool);
  assert.equal(okCustom.ok, true);
  if (okCustom.ok) assert.equal(okCustom.employee.name, "陈向阳");

  const badPin = authenticateBarista("E01", "9999", pool);
  assert.equal(badPin.ok, false);
  if (!badPin.ok) assert.equal(badPin.field, "pin");

  const missingEmp = authenticateBarista("不存在的人", "1234", pool);
  assert.equal(missingEmp.ok, false);
  if (!missingEmp.ok) assert.equal(missingEmp.field, "query");

  const okMgr = authenticateManager(DEFAULT_MANAGER_USER, DEFAULT_MANAGER_PASS);
  assert.equal(okMgr.ok, true);

  const badMgrPass = authenticateManager("admin", "wrong-pass");
  assert.equal(badMgrPass.ok, false);
  if (!badMgrPass.ok) assert.equal(badMgrPass.field, "pass");
});

test("barista large-card course checkboxes and robot actions sync directly into shared manager state", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now);

  assert.equal(st.trained.includes("E16"), false);
  assert.deepEqual(getCourseTuple(st, "E16"), [true, false]);

  const afterComplete = applyCourseToggle(st, "E16", 1);
  assert.deepEqual(afterComplete, [true, true]);
  assert.equal(st.trained.includes("E16"), true);

  const afterUncheck = applyCourseToggle(st, "E16", 0);
  assert.deepEqual(afterUncheck, [false, true]);
  assert.equal(st.trained.includes("E16"), false);

  const prevLogs = st.logs.length;
  const act = applyRobotQuickAction(st, EMPLOYEES[0], "greet", now + 5000);
  assert.equal(act.actionLabel, "礼貌迎客");
  assert.ok(act.nextCount >= 1);
  assert.equal(st.logs.length, prevLogs + 1);
  assert.ok(st.logs[0].text.includes("安然（E01）"));
  assert.ok(st.logs[0].tag.includes("礼貌迎客"));
});

test("barista Alt+H emergency handover locks active shift minutes with zero penalty in shared store", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now);
  const emp = EMPLOYEES[0];
  const beforeMins = employeeTotalMinutes(emp.id, st.sessions, now);

  st.sessions.push({
    id: "live-barista-1",
    employeeId: emp.id,
    assignmentId: "D0-M",
    startedAt: now,
    note: "残疾人大卡端远程实时上岗",
  });

  const handoverAt = now + 45 * 60_000;
  const res = applyEmergencyHandover(st, emp, handoverAt);
  assert.equal(res.lockedMinutes, 45);
  assert.ok(Boolean(st.handoverByEmployee[emp.id]));
  assert.equal(employeeTotalMinutes(emp.id, st.sessions, handoverAt), beforeMins + 45);
  assert.equal(st.logs[0].kind, "handover");
  assert.ok(st.logs[0].text.includes("安然（E01）"));
});

test("customer real-time call queue responds via quick tiles, custom text-to-speech and simulated incoming calls", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now);
  assert.equal(st.customerCalls.length, 4);
  assert.ok(st.customerCalls.every(c => c.status === "pending"));

  const quickRes = applyRobotQuickAction(st, EMPLOYEES[0], "recommend", now + 1000);
  assert.equal(quickRes.actionLabel, "回应去冰少糖");
  assert.equal(quickRes.handledCall?.id, "call-1");
  assert.equal(st.customerCalls.find(c => c.id === "call-1")?.status, "handled");

  const customRes = applyRobotCustomSpeech(
    st,
    EMPLOYEES[0],
    "您好，热燕麦拿铁马上为您送来",
    now + 2000,
  );
  assert.ok(customRes);
  assert.equal(customRes.speech, "您好，热燕麦拿铁马上为您送来");
  assert.equal(customRes.handledCall?.status, "handled");
  assert.ok(st.logs[0].text.includes("您好，热燕麦拿铁马上为您送来"));

  const incoming = pushSimulatedCustomerCall(st, now + 3000);
  assert.equal(incoming.status, "pending");
  assert.equal(st.customerCalls[0].id, incoming.id);
});

test("barista swap request and manager 1-click compliant replacement enforce skill, availability and 1-shift-per-day", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now);
  const anran = EMPLOYEES[0];
  const anranMonday = st.assignments.find(a => a.employeeId === anran.id && a.shiftId.startsWith("D0-"));
  const targetShiftId = anranMonday?.shiftId ?? st.assignments.find(a => a.employeeId === anran.id)!.shiftId;
  const targetShift = SHIFTS.find(s => s.id === targetShiftId)!;

  const req = createSwapRequest(st, anran, targetShiftId, "临时复诊", now + 1000);
  assert.equal(req.status, "pending");
  assert.equal(st.swapRequests.length, 1);

  const candidates = findCompliantSwapCandidates(
    EMPLOYEES,
    st.assignments,
    st.trained,
    targetShiftId,
    anran.id,
  );
  assert.ok(candidates.length >= 1, "should match at least 1 compliant replacement peer");
  for (const cand of candidates) {
    assert.ok(canWork(cand, targetShift));
    const alreadyOnSameDay = st.assignments.some(a => {
      const s = SHIFTS.find(sh => sh.id === a.shiftId)!;
      return s.day === targetShift.day && a.employeeId === cand.id;
    });
    assert.equal(alreadyOnSameDay, false, `${cand.id} should not already work on day ${targetShift.day}`);
  }

  const approved = approveSwapRequest(st, req.id, EMPLOYEES, undefined, now + 2000);
  assert.equal(approved.ok, true);
  if (approved.ok) {
    assert.equal(approved.request.status, "approved");
    assert.equal(
      st.assignments.some(a => a.shiftId === targetShiftId && a.employeeId === approved.replacement.id),
      true,
    );
    assert.equal(
      st.assignments.some(a => a.shiftId === targetShiftId && a.employeeId === anran.id),
      false,
    );
  }
});

test("payroll transparent hours split proves zero-penalty emergency handover in UI model and CSV", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now,true);

  // E06 明朗 has 150 total minutes in initial state: 90 regular + 60 handover-protected
  const splitE06 = splitEmployeeMinutes("E06", st.sessions, st.handoverByEmployee, now);
  assert.equal(splitE06.regularMinutes, 90);
  assert.equal(splitE06.protectedMinutes, 60);
  assert.equal(splitE06.totalMinutes, 150);

  // Trigger live handover for E01 after 30 minutes active duty
  st.sessions.push({
    id: "s-live-e01",
    employeeId: "E01",
    assignmentId: "D0-M",
    startedAt: now,
  });
  applyEmergencyHandover(st, EMPLOYEES[0], now + 30 * 60_000);
  const splitE01 = splitEmployeeMinutes("E01", st.sessions, st.handoverByEmployee, now + 30 * 60_000);
  assert.equal(splitE01.regularMinutes, 270);
  assert.equal(splitE01.protectedMinutes, 30);
  assert.equal(splitE01.totalMinutes, 300);

  const csv = buildPayrollCsv(EMPLOYEES, st.assignments, st.sessions, st.handoverByEmployee, now + 30 * 60_000);
  assert.ok(csv.includes("常规在岗工时(小时),紧急接管保底工时(小时),合计计薪工时(小时)"));
  assert.ok(csv.includes("1.50,1.00,2.50"));
  assert.ok(csv.includes("4.50,0.50,5.00"));
});

test("editable staff profile persists updated availability & roles and exports schedule CSV with UTF-8 BOM", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now);

  updateEmployeeProfile(
    st,
    "E02",
    {
      roles: ["顾客陪伴"],
      activeDays: [5, 6],
      presetId: "evening",
    },
    now + 1000,
  );
  const pool = getEffectiveEmployees(st);
  const e02 = pool.find(e => e.id === "E02")!;
  assert.deepEqual(e02.roles, ["顾客陪伴"]);
  assert.equal(e02.availability[0].length, 0);
  assert.equal(canWork(e02, SHIFTS.find(s => s.id === "D5-E")!), true);
  assert.equal(canWork(e02, SHIFTS.find(s => s.id === "D0-A")!), false);

  const schedCsv = buildScheduleCsv(SHIFTS, st.assignments, pool, st.trained);
  assert.ok(schedCsv.startsWith("\uFEFF班次编号,星期,班次时段"));
  assert.ok(schedCsv.includes("D0-M,周一,上午班"));
});

test("extended natural-language voice commands parse swap request, staff assignment, payroll broadcast and CSV exports", () => {
  assert.deepEqual(parseVoice("帮安然申请代班", "E02", EMPLOYEES), {
    type: "request_swap",
    employeeId: "E01",
  });
  assert.deepEqual(parseVoice("给思远排班", "E01", EMPLOYEES), {
    type: "assign_employee",
    employeeId: "E05",
  });
  assert.deepEqual(parseVoice("给嘉树排周三班", "E01", EMPLOYEES), {
    type: "assign_employee",
    employeeId: "E03",
    day: 2,
  });
  assert.deepEqual(parseVoice("播报今日薪资汇总", "E01", EMPLOYEES), {
    type: "payroll_summary",
  });
  assert.deepEqual(parseVoice("导出排班表", "E01", EMPLOYEES), {
    type: "export_schedule_csv",
  });
  assert.deepEqual(parseVoice("导出薪资单", "E01", EMPLOYEES), {
    type: "export_payroll_csv",
  });
});

test("3-state column header sorting cycles asc ↑ -> desc ↓ -> default ↕ stably across full dataset before pagination", () => {
  const now = 1_800_000_000_000;
  const st = createInitialState(now,true);

  let sortState: TableSortState<PayrollSortKey> = { key: null, dir: "none" };
  assert.equal(ariaSortValue(sortState, "total"), "none");
  assert.equal(sortArrowSymbol(sortState, "total"), "↕");

  // 1st click: asc ↑
  sortState = cycleTableSort(sortState, "total");
  assert.deepEqual(sortState, { key: "total", dir: "asc" });
  assert.equal(ariaSortValue(sortState, "total"), "ascending");
  assert.equal(sortArrowSymbol(sortState, "total"), "↑");
  assert.equal(ariaSortValue(sortState, "pay"), "none");

  // 2nd click: desc ↓
  sortState = cycleTableSort(sortState, "total");
  assert.deepEqual(sortState, { key: "total", dir: "desc" });
  assert.equal(ariaSortValue(sortState, "total"), "descending");
  assert.equal(sortArrowSymbol(sortState, "total"), "↓");

  // 3rd click: back to default ↕
  sortState = cycleTableSort(sortState, "total");
  assert.deepEqual(sortState, { key: null, dir: "none" });
  assert.equal(ariaSortValue(sortState, "total"), "none");
  assert.equal(sortArrowSymbol(sortState, "total"), "↕");

  // Switching directly between two columns resets new column to asc ↑
  const colA = cycleTableSort({ key: null, dir: "none" }, "pay");
  const colB = cycleTableSort(colA, "protected");
  assert.deepEqual(colB, { key: "protected", dir: "asc" });

  // Full-dataset stable sort BEFORE pagination verification
  const rows = EMPLOYEES.map(emp => ({
    emp,
    shiftCount: st.assignments.filter(a => a.employeeId === emp.id).length,
    split: splitEmployeeMinutes(emp.id, st.sessions, st.handoverByEmployee, now),
    payCents: settlementCents(emp, st.sessions, now),
    ho: Boolean(st.handoverByEmployee[emp.id]),
    isTrained: st.trained.includes(emp.id),
  }));
  const comparators: Record<PayrollSortKey, (a: typeof rows[number], b: typeof rows[number]) => number> = {
    id: (a, b) => compareEmployeeId(a.emp.id, b.emp.id),
    name: (a, b) => compareZhText(a.emp.name, b.emp.name),
    shifts: (a, b) => a.shiftCount - b.shiftCount,
    regular: (a, b) => a.split.regularMinutes - b.split.regularMinutes,
    protected: (a, b) => a.split.protectedMinutes - b.split.protectedMinutes,
    total: (a, b) => a.split.totalMinutes - b.split.totalMinutes,
    trained: (a, b) => Number(a.isTrained) - Number(b.isTrained),
    policy: (a, b) => Number(a.ho) - Number(b.ho),
    rate: (a, b) => a.emp.rateCents - b.emp.rateCents,
    pay: (a, b) => a.payCents - b.payCents,
  };

  // Asc sort on total hours brings 0-minute employees from pages 2-3 to page 1 in exact stable order E09..E16
  const ascSorted = stableSortItems(rows, { key: "total", dir: "asc" }, comparators);
  const ascPage1 = paginate(ascSorted, 1, 8);
  assert.deepEqual(
    ascPage1.items.map(r => r.emp.id),
    ["E09", "E10", "E11", "E12", "E13", "E14", "E15", "E16"],
  );

  // Desc sort on total hours puts E01(270m), E02(240m), E05(210m) ahead, and preserves E03, E04, E07 tie order (180m each)
  const descSorted = stableSortItems(rows, { key: "total", dir: "desc" }, comparators);
  const descPage1 = paginate(descSorted, 1, 8);
  assert.deepEqual(
    descPage1.items.map(r => r.emp.id),
    ["E01", "E02", "E05", "E03", "E04", "E07", "E06", "E08"],
  );

  // Default none restores exact original order E01..E08 on page 1
  const noneSorted = stableSortItems(rows, { key: null, dir: "none" }, comparators);
  const nonePage1 = paginate(noneSorted, 1, 8);
  assert.deepEqual(
    nonePage1.items.map(r => r.emp.id),
    ["E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08"],
  );
});

test("R9 theme mode normalization and overview dual-SVG chart series accurately aggregate 7-day hours and 3-station robot collaboration", () => {
  assert.equal(THEME_STORAGE_KEY, "cafe-theme");
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode(null), "light");
  assert.equal(normalizeThemeMode("invalid"), "light");

  const now = 1_800_000_000_000;
  const st = createInitialState(now,true);
  const weekly = computeWeeklyHoursSeries(st.assignments, st.sessions, st.handoverByEmployee, now);
  assert.equal(weekly.length, 7);
  assert.ok(weekly.every(d => d.totalMinutes > 0), "all 7 days have active charted minutes");

  const sumReg = weekly.reduce((s, d) => s + d.regularMinutes, 0);
  const sumProt = weekly.reduce((s, d) => s + d.protectedMinutes, 0);
  assert.equal(sumReg, 1470);
  assert.equal(sumProt, 60);
  assert.equal(sumReg + sumProt, 1530);

  const coop = computeStationCoopSeries(st.robotCounts, st.customSpeechCounts);
  assert.equal(coop.stations.length, 3);
  assert.equal(coop.totalCount, 12);
  assert.deepEqual(
    coop.stations.map(s => s.count),
    [5, 4, 3],
  );

  applyRobotCustomSpeech(st, EMPLOYEES[0], "您好，请慢用", now + 1000);
  const coopAfter = computeStationCoopSeries(st.robotCounts, st.customSpeechCounts);
  assert.equal(coopAfter.totalCount, 13);
  assert.equal(coopAfter.stations[2].count, 4);
});
