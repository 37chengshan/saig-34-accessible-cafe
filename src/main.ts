import {
  COMM_PREFS,
  DAYS,
  DEFAULT_BARISTA_PASSCODE,
  DEFAULT_MANAGER_PASS,
  DEFAULT_MANAGER_USER,
  EMPLOYEES,
  MANDATORY_COURSES,
  ROBOT_ACTIONS,
  ROLES,
  SHIFTS,
  SWAP_REASON_PRESETS,
  THEME_STORAGE_KEY,
  VALID_PORTALS,
  VALID_VIEWS,
  WINDOW_PRESETS,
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
  inferEmployeeScheduleControls,
  minutesLabel,
  normalizeThemeMode,
  paginate,
  resolveEmployeeLookup,
  settlementCents,
  sortArrowSymbol,
  splitEmployeeMinutes,
  stableSortItems,
  workMinutes,
  type ActivityLog,
  type CommPref,
  type Employee,
  type PayrollSortKey,
  type PortalId,
  type RobotActionId,
  type Role,
  type Shift,
  type SortDir,
  type StaffSortKey,
  type TableSortState,
  type ThemeMode,
  type ViewId,
  type VoiceLogSortKey,
  type WorkSession,
} from "./model.ts";
import { buildSchedule } from "./scheduler.ts";
import {
  AUTH_STORAGE_KEY,
  STATE_STORAGE_KEY,
  applyCourseToggle,
  applyEmergencyHandover,
  applyRobotCustomSpeech,
  applyRobotQuickAction,
  approveSwapRequest,
  createSwapRequest,
  findCompliantSwapCandidates,
  getCourseTuple,
  getEffectiveEmployees,
  getEmployeeRobotTotal,
  loadAuthSession,
  loadState,
  pushSimulatedCustomerCall,
  saveAuthSession,
  saveState,
  updateEmployeeProfile,
} from "./store.ts";
import { parseVoice } from "./voice.ts";
import {readAloud,silence,shortcut,keyName,notifyHost} from './reader.ts';
import {setupAccess} from './access.ts';
import { createConversation } from './conversation.ts';

const app = document.querySelector<HTMLDivElement>("#app")!;
let state = loadState();
let authSession = loadAuthSession();

function loadThemePreference(): ThemeMode {
  try {
    return normalizeThemeMode(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

let currentTheme: ThemeMode = loadThemePreference();

function applyThemeToDom(theme: ThemeMode, persistStorage = true) {
  currentTheme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#0B1017" : "#ffffff");
  if (persistStorage) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      /* storage unavailable */
    }
  }
}

applyThemeToDom(currentTheme, false);

function initialPortal(): PortalId {
  return "login";
}
let currentPortal: PortalId = initialPortal();
let baristaEmployeeId = authSession?.employeeId || "E01";

// Login form state
let loginRoleTab: "barista" | "manager" = "barista";
let loginBaristaQuery = "E01 安然";
let loginBaristaPin = DEFAULT_BARISTA_PASSCODE;
let loginManagerUser = DEFAULT_MANAGER_USER;
let loginManagerPass = DEFAULT_MANAGER_PASS;
let loginError = "";

// Barista interactive UI state
let baristaMenuOpen = false;
let selectedCustomerCallId = "";
let customTtsDraft = "";
let robotSpeakingLabel = "";
let robotSpeakingTimer: number | undefined;
let swapDraftShiftId = "";
let swapDraftReason = "临时复诊";

function getAllEmployees(): Employee[] {
  return getEffectiveEmployees(state, true);
}

function getSchedulePool(): Employee[] {
  return getEffectiveEmployees(state, false);
}

function employee(id: string): Employee {
  return getSchedulePool().find(e => e.id === id) ?? EMPLOYEES[0];
}

function shift(id: string): Shift {
  return SHIFTS.find(s => s.id === id) ?? SHIFTS[0];
}

function readUrlParams(): { portal: PortalId | null; view: ViewId | null; emp: string | null } {
  const sp = new URLSearchParams(window.location.search);
  const rawPortal = sp.get("portal");
  const rawView = sp.get("view");
  const rawEmp = sp.get("emp");
  const portal = rawPortal && VALID_PORTALS.includes(rawPortal as PortalId) ? (rawPortal as PortalId) : null;
  const view = rawView && VALID_VIEWS.includes(rawView as ViewId) ? (rawView as ViewId) : null;
  return { portal, view, emp: rawEmp };
}

function writeRouteUrl(portal: PortalId, opts?: { view?: ViewId; emp?: string; replace?: boolean }) {
  const url = new URL(window.location.href);
  url.searchParams.set("portal", portal);
  if (portal === "manager") {
    url.searchParams.set("view", opts?.view ?? state.currentView);
    url.searchParams.delete("emp");
  } else if (portal === "barista") {
    url.searchParams.set("emp", opts?.emp ?? baristaEmployeeId);
    url.searchParams.delete("view");
  } else {
    url.searchParams.delete("view");
    url.searchParams.delete("emp");
  }
  const nextHref = `${url.pathname}${url.search}${url.hash}`;
  const stateObj = { portal, view: state.currentView, emp: baristaEmployeeId };
  if (opts?.replace) {
    window.history.replaceState(stateObj, "", nextHref);
  } else {
    window.history.pushState(stateObj, "", nextHref);
  }
}

function syncRouteFromLocation(isInitial = false) {
  const { portal, view, emp } = readUrlParams();
  const pool = getSchedulePool();

  if (portal === "login") {
    currentPortal = "login";
    if (isInitial) writeRouteUrl("login", { replace: true });
    return;
  }

  if (portal === "barista") {
    const matched = emp ? resolveEmployeeLookup(emp, pool) : null;
    const targetId =
      matched?.id ??
      (authSession?.employeeId && pool.some(e => e.id === authSession?.employeeId) ? authSession.employeeId : "E01");
    currentPortal = "barista";
    baristaEmployeeId = targetId;
    authSession = { role: "barista", employeeId: targetId, loggedInAt: Date.now() };
    saveAuthSession(authSession);
    if (isInitial) writeRouteUrl("barista", { emp: targetId, replace: true });
    return;
  }

  if (portal === "manager" || (!portal && view !== null)) {
    currentPortal = "manager";
    if (view) {
      state.currentView = view;
      saveState(state);
    }
    authSession = { role: "manager", account: authSession?.account || DEFAULT_MANAGER_USER, loggedInAt: Date.now() };
    saveAuthSession(authSession);
    if (isInitial) {
      if (portal === "manager") {
        writeRouteUrl("manager", { view: state.currentView, replace: true });
      } else {
        const url = new URL(window.location.href);
        url.searchParams.set("view", state.currentView);
        window.history.replaceState(
          { portal: "manager", view: state.currentView },
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    }
    return;
  }

  authSession = loadAuthSession();
  if (authSession?.role === "barista") {
    const validEmp =
      authSession.employeeId && pool.some(e => e.id === authSession?.employeeId) ? authSession.employeeId : "E01";
    currentPortal = "barista";
    baristaEmployeeId = validEmp;
    writeRouteUrl("barista", { emp: validEmp, replace: true });
  } else if (authSession?.role === "manager") {
    currentPortal = "manager";
    writeRouteUrl("manager", { view: state.currentView, replace: true });
  } else {
    currentPortal = "login";
    writeRouteUrl("login", { replace: true });
  }
}

// Local UI ephemeral state
let selectedEmployee = state.trained[0] || "E01";
let selectedDay = 0;
let selectedShiftId = "";
let scheduleDrawerOpen = false;
let scheduleRoleFilter: "ALL" | Role = "ALL";
const swapSelectedCandidates: Record<string, string> = {};

let staffSearch = "";
let staffRoleFilter: "ALL" | Role = "ALL";
let staffStatusFilter: "ALL" | "READY" | "UNTRAINED" | "HANDOVER" | "CUSTOM" = "ALL";
let staffPage = 1;
let staffPageSize = 6;
let addStaffOpen = false;
let addStaffError = "";
let draftStaffName = "";
let draftStaffComm: CommPref = "读屏语音播报";
let draftStaffRate = 2550;
let draftStaffPreset = "all";
let draftStaffRoles = new Set<Role>(["点单引导", "顾客陪伴"]);
let draftStaffDays = new Set<number>([0, 1, 2, 3, 4, 5, 6]);
let draftStaffTrained = true;
let draftStaffAutoSchedule = true;

// Editable profile state for currently selected employee in ?view=staff
let profileEditEmpId = "";
let editEmpRoles = new Set<Role>();
let editEmpDays = new Set<number>();
let editEmpPreset = "all";

function syncProfileEditorToEmployee(empId: string) {
  if (profileEditEmpId === empId) return;
  profileEditEmpId = empId;
  const emp = employee(empId);
  const override = state.employeeOverrides?.[empId];
  const inferred = inferEmployeeScheduleControls(emp);
  editEmpRoles = new Set<Role>(emp.roles);
  editEmpDays = new Set<number>(override?.activeDays ?? inferred.activeDays);
  editEmpPreset = override?.presetId ?? inferred.presetId;
}

let staffTableSort: TableSortState<StaffSortKey> = { key: null, dir: "none" };

let payrollSearch = "";
let payrollTableSort: TableSortState<PayrollSortKey> = { key: null, dir: "none" };
let payrollPage = 1;
const PAYROLL_PAGE_SIZE = 8;

let voiceTableSort: TableSortState<VoiceLogSortKey> = { key: null, dir: "none" };
let voiceLogPage = 1;
const VOICE_LOG_PAGE_SIZE = 6;
let voiceFallbackQuery = "";

let swappedPulseKey = "";
let swappedPulseTimer: number | undefined;
let notice = "本周 21 个班次、42 人次按每位残疾人同胞可工作时段公平排班，支持 Alt+H 店长紧急接管零扣罚。";
let offlineGuardMessage = "";

interface StampToast {
  id: number;
  tag: string;
  text: string;
  tone: "green" | "amber" | "blue";
}
let activeToast: StampToast | null = null;
let toastSeq = 0;
let toastTimer: number | undefined;

interface MetricSnap {
  assignedCount: number;
  coveredCount: number;
  totalHours: number;
  totalCents: number;
}
let prevMetrics: MetricSnap | null = null;
const metricRafs = new Map<string, number>();

syncRouteFromLocation(true);
if (currentPortal === "barista") {
  selectedEmployee = baristaEmployeeId;
}

// Recover active unfinished work session on reload (shown only as inline compact status inside timer panel)
const unfinished = state.sessions.find(s => !s.endedAt);
let activeSessionId = unfinished ? unfinished.id : "";
if (unfinished) {
  if (currentPortal === "manager") {
    selectedEmployee = unfinished.employeeId;
  }
  offlineGuardMessage = "已从断网保护继续计时 · 刷新不丢工时";
}

// SpeechRecognition state
let recognition: {
  start(): void;
  stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  lang: string;
  interimResults: boolean;
} | null = null;
let listening = false;
let voiceDraft='';

const VIEW_META: Record<ViewId, { label: string; shortLabel: string; title: string; shortcut: string }> = {
  overview: {
    label: "运营总览",
    shortLabel: "总览",
    title: "运营总览",
    shortcut: "Alt+1",
  },
  schedule: {
    label: "一周排班表",
    shortLabel: "排班",
    title: "一周排班表",
    shortcut: "Alt+2",
  },
  staff: {
    label: "员工名册与上岗台",
    shortLabel: "名册",
    title: "员工名册与上岗台",
    shortcut: "Alt+3",
  },
  payroll: {
    label: "工时与薪资结算",
    shortLabel: "结算",
    title: "工时与薪资结算",
    shortcut: "Alt+4",
  },
  voice: {
    label: "语音与口令中心",
    shortLabel: "语音",
    title: "语音与口令中心",
    shortcut: "Alt+5",
  },
};

const THEME_ICONS = {
  sun: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="3.3" stroke="currentColor" stroke-width="1.6"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7 6 6M14 14l1.3 1.3M15.3 4.7 14 6M6 14l-1.3 1.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  moon: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><path d="M16.2 12.1A6.5 6.5 0 0 1 7.9 3.8a6.5 6.5 0 1 0 8.3 8.3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
};

const NAV_ICONS: Record<ViewId | "brand" | "collapse" | "barista" | "logout" | "menu" | "robot", string> = {
  brand: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 9.5h11.5v4.5a5.5 5.5 0 0 1-5.5 5.5h-.5A5.5 5.5 0 0 1 5 14V9.5Z" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.7" stroke-linejoin="round"/><path d="M16.5 11H18a2.5 2.5 0 0 1 0 5h-1.8" stroke="var(--blue-accent)" stroke-width="1.7" stroke-linecap="round"/><path d="M8.5 6.8c0-1.4 1.4-1.6 1.4-3M12.8 6.8c0-1.4 1.4-1.6 1.4-3" stroke="var(--amber-bar)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  overview: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="3.5" width="7.2" height="7.2" rx="2" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.6"/><rect x="13.3" y="3.5" width="7.2" height="4.8" rx="1.8" stroke="var(--muted)" stroke-width="1.6"/><rect x="13.3" y="10.8" width="7.2" height="9.7" rx="2" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.6"/><rect x="3.5" y="13.3" width="7.2" height="7.2" rx="2" stroke="var(--amber-bar)" stroke-width="1.6"/></svg>`,
  schedule: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="16" rx="2.4" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.6"/><path d="M3.5 9.2h17M8 3v3M16 3v3" stroke="var(--blue-accent)" stroke-width="1.6" stroke-linecap="round"/><path d="m9.2 14.6 2 2 3.8-3.8" stroke="var(--green)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  staff: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="9.5" cy="8.2" r="3.2" fill="var(--surface-subtle)" stroke="currentColor" stroke-width="1.6"/><path d="M4 19c0-2.9 2.5-4.8 5.5-4.8S15 16.1 15 19" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="17.2" cy="9.2" r="2.3" stroke="var(--blue-accent)" stroke-width="1.5"/><path d="M15.5 14.8c2.2.2 4.2 1.6 4.5 4" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  payroll: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="2.4" fill="var(--amber-soft)" stroke="var(--amber-bar)" stroke-width="1.6"/><path d="M8 8.2h8M8 12h5.2M8 15.8h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="16.2" cy="15.5" r="2.2" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.5"/></svg>`,
  voice: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="3.5" width="6" height="10.5" rx="3" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.6"/><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3M9 20.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3.5 9.5v3M20.5 9.5v3" stroke="var(--amber-bar)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  barista: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="3" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.6"/><circle cx="12" cy="9.5" r="2.3" stroke="currentColor" stroke-width="1.6"/><path d="M7.5 16.5c1-2 2.5-3 4.5-3s3.5 1 4.5 3" stroke="var(--green)" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 4.5H6.5A2.5 2.5 0 0 0 4 7v10a2.5 2.5 0 0 0 2.5 2.5H10" stroke="var(--muted)" stroke-width="1.6" stroke-linecap="round"/><path d="M14.5 8.5 19 12l-4.5 3.5M9.5 12h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  collapse: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.4" stroke="var(--muted)" stroke-width="1.6"/><path d="M9 4.5v15" stroke="var(--line-strong)" stroke-width="1.6"/><path d="m14.8 9.5-2.5 2.5 2.5 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  menu: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="6.5" r="2.4" stroke="currentColor" stroke-width="1.5"/><path d="M5.2 14.5c1-1.9 2.6-2.8 4.8-2.8s3.8.9 4.8 2.8" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  robot: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><rect x="3.5" y="5.5" width="13" height="10" rx="2.8" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.5"/><circle cx="7.6" cy="10.2" r="1.1" fill="var(--blue-accent)"/><circle cx="12.4" cy="10.2" r="1.1" fill="var(--blue-accent)"/><path d="M10 2.8v2.7M7.8 13.2h4.4" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
};

const ACTION_ICONS = {
  alert: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="var(--amber-soft)" stroke="var(--amber-bar)" stroke-width="1.5"/><path d="M10 6.2v4.4M10 13.5h.01" stroke="var(--amber-ink)" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  play: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.5"/><path d="m8.2 6.8 5.4 3.2-5.4 3.2V6.8Z" fill="var(--green)"/></svg>`,
  pause: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="var(--muted)" stroke-width="1.5"/><path d="M8.2 7v6M11.8 7v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  stop: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="var(--muted)" stroke-width="1.5"/><rect x="7.2" y="7.2" width="5.6" height="5.6" rx="1" fill="currentColor"/></svg>`,
  shield: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><path d="M10 2.5 16 5v4.6c0 4.1-2.6 6.8-6 8-3.4-1.2-6-3.9-6-8V5l6-2.5Z" fill="var(--amber-soft)" stroke="var(--amber-bar)" stroke-width="1.5"/><path d="M10 6.5v4M10 13.3h.01" stroke="var(--amber-ink)" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  speaker: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><path d="M3.5 8h3l4-3.2v10.4L6.5 12h-3V8Z" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linejoin="round"/><path d="M13.5 7.2a4 4 0 0 1 0 5.6M15.8 5.2a7 7 0 0 1 0 9.6" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  checkOn: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="15" rx="4" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.6"/><path d="m6.2 10.2 2.5 2.5 5.2-5.2" stroke="var(--green)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  checkOff: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="15" height="15" rx="4" fill="var(--surface-subtle)" stroke="var(--line-strong)" stroke-width="1.5"/></svg>`,
  greet: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="var(--green-soft)" stroke="var(--green)" stroke-width="1.5"/><circle cx="7.6" cy="8.5" r="1" fill="var(--green)"/><circle cx="12.4" cy="8.5" r="1" fill="var(--green)"/><path d="M7.2 12.2c.8 1.2 1.8 1.8 2.8 1.8s2-.6 2.8-1.8" stroke="var(--green)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  recommend: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><path d="M4.5 8h9v3.8a4.5 4.5 0 0 1-9 0V8Z" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.5"/><path d="M13.5 9.2h1.2a2 2 0 0 1 0 4h-1.4" stroke="var(--blue-accent)" stroke-width="1.5" stroke-linecap="round"/><path d="M7.5 5.6c0-1 .9-1.2.9-2.2M10.8 5.6c0-1 .9-1.2.9-2.2" stroke="var(--blue-accent)" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  pickup: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><path d="M6 6.5h8l-.9 9.5H6.9L6 6.5Z" fill="var(--amber-soft)" stroke="var(--amber-bar)" stroke-width="1.5" stroke-linejoin="round"/><path d="M4.8 6.5h10.4M8.2 4.2h3.6" stroke="var(--amber-ink)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  wait: `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="var(--surface-subtle)" stroke="var(--muted)" stroke-width="1.5"/><path d="M10 6v4.2l2.8 1.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

function renderThemeToggleBtn(id = "theme-toggle-btn"): string {
  const isDark = currentTheme === "dark";
  const label = isDark ? "切换至浅色主题" : "切换至暗色主题";
  return `
    <button type="button"
      id="${id}"
      data-focus-key="theme-toggle-btn"
      data-theme-toggle="1"
      class="btn-quiet theme-toggle-btn"
      aria-label="${label}"
      aria-pressed="${isDark}"
      title="${label}">
      ${isDark ? THEME_ICONS.sun : THEME_ICONS.moon}
    </button>
  `;
}

function toggleTheme() {
  const next: ThemeMode = currentTheme === "dark" ? "light" : "dark";
  applyThemeToDom(next, true);
  render("theme-toggle-btn");
  announce(next === "dark" ? "已切换至深曜石暗色主题。" : "已切换至明亮浅色主题。");
}

interface FocusSnapshot {
  id: string;
  focusKey: string;
  selStart: number | null;
  selEnd: number | null;
  fallbackId?: string;
}

function captureFocus(fallbackId?: string): FocusSnapshot | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body || !app.contains(el)) {
    return fallbackId ? { id: "", focusKey: "", selStart: null, selEnd: null, fallbackId } : null;
  }
  const input = el as HTMLInputElement;
  const isText = el.tagName === "INPUT" && (input.type === "text" || input.type === "search" || input.type === "password");
  return {
    id: el.id || "",
    focusKey: el.dataset.focusKey || "",
    selStart: isText ? input.selectionStart : null,
    selEnd: isText ? input.selectionEnd : null,
    fallbackId,
  };
}

function restoreFocus(snap: FocusSnapshot | null) {
  if (!snap) return;
  let target: HTMLElement | null = null;
  if (snap.focusKey) {
    target = app.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(snap.focusKey)}"]`);
  }
  if (!target && snap.id) {
    target = app.querySelector<HTMLElement>(`#${CSS.escape(snap.id)}`);
  }
  if ((!target || (target as HTMLButtonElement).disabled) && snap.fallbackId) {
    target = app.querySelector<HTMLElement>(`#${CSS.escape(snap.fallbackId)}`);
  }
  if (target && !(target as HTMLButtonElement).disabled) {
    target.focus({ preventScroll: true });
    if (target.tagName === "INPUT" && snap.selStart !== null && snap.selEnd !== null) {
      try {
        (target as HTMLInputElement).setSelectionRange(snap.selStart, snap.selEnd);
      } catch {
        /* non-selectable input */
      }
    }
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

function hoursLabel(totalMinutes: number): string {
  if (totalMinutes === 0) return "0";
  return (totalMinutes / 60).toFixed(1);
}

export function formatElapsed(startedAt: number, now = Date.now()): string {
  const totalSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hrs > 0
    ? `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function shiftPeriodName(s: Shift): string {
  return s.start === 540 ? "上午" : s.start === 720 ? "下午" : "晚间";
}

function persist() {
  saveState(state);
}

function pushLog(kind: ActivityLog["kind"], tag: string, text: string) {
  state.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    kind,
    tag,
    text,
  });
  if (state.logs.length > 80) {
    state.logs.length = 80;
  }
}

const liveRegion = document.createElement('p');
liveRegion.id='live'; liveRegion.className='sr-only'; liveRegion.setAttribute('role','status');liveRegion.setAttribute('aria-live','polite');liveRegion.setAttribute('aria-atomic','true');document.body.append(liveRegion);
let announceParity = false;
function announce(
  text: string,
  speak = false,
  toastOpt?: { tag: string; tone?: "green" | "amber" | "blue"; logKind?: ActivityLog["kind"] },
) {
  announceParity = !announceParity;
  notice = text;
  if (toastOpt?.logKind) {
    pushLog(toastOpt.logKind, toastOpt.tag, text);
    persist();
  }
  const live = document.querySelector("#live");
  if (live) {
    live.textContent = announceParity ? `${text}\u200B` : text;
  }
  if (toastOpt) {
    showStampToast(toastOpt.tag, text, toastOpt.tone ?? "green");
  }
  if(speak)void readAloud(text);
}

function showStampToast(tag: string, text: string, tone: "green" | "amber" | "blue" = "green") {
  activeToast = { id: ++toastSeq, tag, text, tone };
  renderToastDom();
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    activeToast = null;
    renderToastDom();
  }, 3200);
}

function renderToastDom() {
  const host = document.querySelector<HTMLElement>("#stamp-toast-host");
  if (!host) return;
  if (!activeToast) {
    host.innerHTML = "";
    return;
  }
  const toneCls =
    activeToast.tone === "amber" ? "is-amber" : activeToast.tone === "blue" ? "is-blue" : "";
  host.innerHTML = `<div class="stamp-toast ${toneCls}" data-toast-id="${activeToast.id}"><span class="stamp-tag">${escapeHtml(activeToast.tag)}</span><p class="stamp-msg">${escapeHtml(activeToast.text)}</p></div>`;
}

function triggerRobotWaveFeedback(label: string) {
  robotSpeakingLabel = label;
  if (robotSpeakingTimer) window.clearTimeout(robotSpeakingTimer);
  robotSpeakingTimer = window.setTimeout(() => {
    robotSpeakingLabel = "";
    const el = document.querySelector("#robot-wave-indicator");
    if (el) el.remove();
  }, 2200);
}

function animateNumber(elId: string, fromVal: number, toVal: number, formatter: (v: number) => string) {
  const el = document.querySelector<HTMLElement>(`#${elId}`);
  if (!el || fromVal === toVal) return;
  const prevRaf = metricRafs.get(elId);
  if (prevRaf) cancelAnimationFrame(prevRaf);

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = formatter(toVal);
    return;
  }
  el.classList.add("is-tweening");
  const start = performance.now();
  const duration = 240;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = fromVal + (toVal - fromVal) * eased;
    el.textContent = formatter(t >= 1 ? toVal : cur);
    if (t < 1) {
      metricRafs.set(elId, requestAnimationFrame(step));
    } else {
      metricRafs.delete(elId);
      window.setTimeout(() => el.classList.remove("is-tweening"), 140);
    }
  };
  metricRafs.set(elId, requestAnimationFrame(step));
}

function trained(id: string): boolean {
  return state.trained.includes(id);
}

function anyAssignmentFor(id: string) {
  if (selectedShiftId) {
    const exact = state.assignments.find(a => a.employeeId === id && a.shiftId === selectedShiftId);
    if (exact) return exact;
  }
  return state.assignments.find(a => a.employeeId === id);
}

function activeSession(): WorkSession | undefined {
  const byId = activeSessionId ? state.sessions.find(s => s.id === activeSessionId && !s.endedAt) : undefined;
  if (byId) return byId;
  const fallback = state.sessions.find(s => !s.endedAt);
  if (fallback) activeSessionId = fallback.id;
  return fallback;
}

function isHandover(id: string): boolean {
  return Boolean(state.handoverByEmployee && state.handoverByEmployee[id]);
}

function activeContextEmployeeId(): string {
  return currentPortal === "barista" ? baristaEmployeeId : selectedEmployee;
}

function pendingSwapRequests() {
  return (state.swapRequests || []).filter(r => r.status === "pending");
}

// =========================================================
// Auth & Portal Switching Actions
// =========================================================

function enterBaristaPortal(empId: string, viaQuickDemo = false) {
  const emp = employee(empId);
  currentPortal = "barista";
  baristaEmployeeId = emp.id;
  selectedEmployee = emp.id;
  baristaMenuOpen = false;
  swapDraftShiftId = "";
  loginError = "";
  authSession = { role: "barista", employeeId: emp.id, loggedInAt: Date.now() };
  saveAuthSession(authSession);
  writeRouteUrl("barista", { emp: emp.id });
  render("barista-clock-in");
  announce(
    `你好，${emp.name}（${emp.id}）！已进入员工远程上岗专页${viaQuickDemo ? "（快速进入）" : ""}。`,
    true,
    { tag: "大卡端已就绪", tone: "green", logKind: "staff" },
  );
}

function enterManagerPortal(account = DEFAULT_MANAGER_USER, targetView: ViewId = state.currentView) {
  currentPortal = "manager";
  state.currentView = targetView;
  baristaMenuOpen = false;
  loginError = "";
  authSession = { role: "manager", account, loggedInAt: Date.now() };
  saveAuthSession(authSession);
  persist();
  writeRouteUrl("manager", { view: targetView });
  render(`nav-${targetView}`);
  announce(`已登录店长管理工作台，当前展示「${VIEW_META[targetView].title}」。`, false, {
    tag: "店长端已登录",
    tone: "green",
  });
}

function logoutToLogin(preferRole?: "barista" | "manager") {
  silence();conversation.stop();access.close();
  if (preferRole) {
    loginRoleTab = preferRole;
  } else {
    loginRoleTab = currentPortal === "barista" ? "manager" : "barista";
  }
  baristaMenuOpen = false;
  loginError = "";
  authSession = null;
  saveAuthSession(null);
  currentPortal = "login";
  writeRouteUrl("login");
  render(loginRoleTab === "barista" ? "barista-login-query" : "manager-login-user");
  announce("已安全退出当前会话，可重新选择角色登录。");
}

function handleBaristaLoginSubmit() {
  const res = authenticateBarista(loginBaristaQuery, loginBaristaPin, getSchedulePool());
  if (!res.ok) {
    loginError = res.error;
    announce(res.error, true);
    render(res.field === "query" ? "barista-login-query" : "barista-login-pin");
    return;
  }
  enterBaristaPortal(res.employee.id, false);
}

function handleManagerLoginSubmit() {
  const res = authenticateManager(loginManagerUser, loginManagerPass);
  if (!res.ok) {
    loginError = res.error;
    announce(res.error, true);
    render(res.field === "user" ? "manager-login-user" : "manager-login-pass");
    return;
  }
  enterManagerPortal(res.account, "overview");
}

function navigateTo(view: ViewId, opts?: { replaceUrl?: boolean; focusId?: string; openAddStaff?: boolean }) {
  if (!VALID_VIEWS.includes(view)) return;
  currentPortal = "manager";
  state.currentView = view;
  if (opts?.openAddStaff) {
    addStaffOpen = true;
  }
  persist();
  writeRouteUrl("manager", { view, replace: opts?.replaceUrl ?? false });
  render(opts?.focusId ?? `nav-${view}`);
  announce(`已切换至「${VIEW_META[view].title}」视图。`);
}

function toggleSidebar() {
  if (currentPortal !== "manager") return;
  state.sidebarCollapsed = !state.sidebarCollapsed;
  persist();
  const sb = document.querySelector<HTMLElement>("#app-sidebar");
  const toggleBtn = document.querySelector<HTMLButtonElement>("#sb-toggle-btn");
  if (sb && toggleBtn) {
    sb.classList.toggle("is-collapsed", state.sidebarCollapsed);
    sb.setAttribute("data-collapsed", String(state.sidebarCollapsed));
    const labelText = state.sidebarCollapsed ? "展开侧边栏 (⌘B / Ctrl+B)" : "收起侧边栏 (⌘B / Ctrl+B)";
    toggleBtn.title = labelText;
    toggleBtn.setAttribute("aria-label", labelText);
    toggleBtn.setAttribute("aria-expanded", String(!state.sidebarCollapsed));
    announce(state.sidebarCollapsed ? "侧边导航栏已收起为图标轨。" : "侧边导航栏已展开。");
    return;
  }
  render("sb-toggle-btn");
}

function triggerSwapPulse(shiftId: string, empId: string) {
  swappedPulseKey = `${shiftId}:${empId}`;
  if (swappedPulseTimer) window.clearTimeout(swappedPulseTimer);
  swappedPulseTimer = window.setTimeout(() => {
    swappedPulseKey = "";
    document.querySelectorAll(".is-swapped").forEach(el => el.classList.remove("is-swapped"));
  }, 1100);
}

// =========================================================
// Core Business Actions (100% Shared Across Manager & Barista)
// =========================================================

function schedule() {
  const pool = getSchedulePool();
  const started=performance.now();
  const result = buildSchedule(pool, SHIFTS);
  const checked=performance.now();
  const missing=result.uncovered.reduce((n,x)=>n+x.missing,0);
  const coverage=SHIFTS.length-result.uncovered.length;
  state.assignments = result.assignments;
  selectedShiftId = "";
  persist();
  announce(
    '排班 '+result.assignments.length+' 人次 · 满编 '+coverage+'/'+SHIFTS.length+' 班 · 缺 '+missing+' 人次 · 匹配 '+(checked-started).toFixed(1)+' ms · 保存 '+(performance.now()-checked).toFixed(1)+' ms',
    true,
    { tag: "自动排班", tone: "green", logKind: "schedule" },
  );
  render("auto-schedule");
}

function resetRoster() {
  state.assignments = [];
  selectedShiftId = "";
  scheduleDrawerOpen = false;
  swappedPulseKey = "";
  persist();
  announce(
    "已清空本周排班表，可点击「一键公平排班」重新排满 42 人次，或点击空班次手动指派。",
    true,
    { tag: "清空重排", tone: "blue", logKind: "schedule" },
  );
  render("auto-schedule");
}

function quickCoverShift() {
  if (!state.assignments.length) {
    schedule();
    return;
  }
  const pool = getSchedulePool();
  let targetIdx = -1;
  if (selectedShiftId) {
    targetIdx = state.assignments.findIndex(a => a.shiftId === selectedShiftId && a.employeeId === selectedEmployee);
    if (targetIdx < 0) {
      targetIdx = state.assignments.findIndex(a => a.shiftId === selectedShiftId);
    }
  }
  if (targetIdx < 0) {
    targetIdx = state.assignments.findIndex(a => a.employeeId === selectedEmployee);
  }
  if (targetIdx < 0) targetIdx = 0;

  const currentAssign = state.assignments[targetIdx];
  const targetShift = shift(currentAssign.shiftId);
  const fromEmp = employee(currentAssign.employeeId);

  const candidates = findCompliantSwapCandidates(
    pool,
    state.assignments,
    state.trained,
    targetShift.id,
    fromEmp.id,
  );

  const replacement = candidates[0];
  if (!replacement) {
    announce(
      `${DAYS[targetShift.day]}${targetShift.role}暂无同日空闲且时段匹配的同胞可代班，建议呼叫店长紧急接管。`,
      true,
      { tag: "代班校验", tone: "amber", logKind: "schedule" },
    );
    render();
    return;
  }

  state.assignments[targetIdx] = { shiftId: targetShift.id, employeeId: replacement.id };
  selectedEmployee = replacement.id;
  selectedShiftId = targetShift.id;
  selectedDay = targetShift.day;
  triggerSwapPulse(targetShift.id, replacement.id);
  persist();
  announce(
    `智能顶班已生效：${DAYS[targetShift.day]}${targetShift.role}（${minutesLabel(targetShift.start)}–${minutesLabel(targetShift.end)}）由${fromEmp.name}调换为符合排班条件的同胞${replacement.name}。`,
    true,
    { tag: "智能顶班", tone: "blue", logKind: "schedule" },
  );
  render("quick-cover");
}

function submitBaristaSwapRequest(targetShiftId: string, rawReason: string) {
  const emp = employee(baristaEmployeeId);
  const req = createSwapRequest(state, emp, targetShiftId, rawReason, Date.now());
  const s = shift(targetShiftId);
  swapDraftShiftId = "";
  persist();
  announce(
    `已提交${DAYS[s.day]}${shiftPeriodName(s)}（${s.role}）代班申请（原因：${req.reason}），零扣罚，店长端已实时收到待审批提醒。`,
    true,
    { tag: "代班申请已送达", tone: "amber" },
  );
  render();
}

function handleManagerApproveSwap(requestId: string) {
  const pool = getSchedulePool();
  const chosenId = swapSelectedCandidates[requestId];
  const res = approveSwapRequest(state, requestId, pool, chosenId, Date.now());
  if (!res.ok) {
    announce(res.error, true, { tag: "顶班提醒", tone: "amber" });
    render();
    return;
  }
  const s = shift(res.request.shiftId);
  selectedEmployee = res.replacement.id;
  selectedShiftId = s.id;
  selectedDay = s.day;
  triggerSwapPulse(s.id, res.replacement.id);
  persist();
  announce(
    `已完成智能顶班：${DAYS[s.day]}${shiftPeriodName(s)}（${s.role}）由${res.fromEmployee.name}调换为${res.replacement.name}（${res.replacement.id}），符合时段且当日零连轴。`,
    true,
    { tag: "智能顶班完成", tone: "green" },
  );
  render();
}

function manualAssignOrSwap(targetShiftId: string, newEmpId: string, replaceEmpId?: string) {
  const targetShift = shift(targetShiftId);
  const nextEmp = employee(newEmpId);
  if (state.assignments.some(a => a.shiftId === targetShiftId && a.employeeId === newEmpId)) {
    announce(`${nextEmp.name}已在该班次名单中。`, false);
    return;
  }

  const currentSlotIdx = replaceEmpId
    ? state.assignments.findIndex(a => a.shiftId === targetShiftId && a.employeeId === replaceEmpId)
    : -1;

  if (currentSlotIdx >= 0 && replaceEmpId) {
    const oldEmp = employee(replaceEmpId);
    state.assignments[currentSlotIdx] = { shiftId: targetShiftId, employeeId: nextEmp.id };
    selectedEmployee = nextEmp.id;
    selectedShiftId = targetShiftId;
    triggerSwapPulse(targetShiftId, nextEmp.id);
    persist();
    announce(
      `手动调班成功：${DAYS[targetShift.day]}${shiftPeriodName(targetShift)}（${targetShift.role}）已由${oldEmp.name}替换为符合排班条件的同胞${nextEmp.name}。`,
      true,
      { tag: "手动调班", tone: "blue", logKind: "schedule" },
    );
    render();
    return;
  }

  const countInShift = state.assignments.filter(a => a.shiftId === targetShiftId).length;
  if (countInShift >= targetShift.needed) {
    const lastIdx = state.assignments.findIndex(a => a.shiftId === targetShiftId);
    if (lastIdx >= 0) state.assignments[lastIdx] = { shiftId: targetShiftId, employeeId: nextEmp.id };
  } else {
    state.assignments.push({ shiftId: targetShiftId, employeeId: nextEmp.id });
  }
  selectedEmployee = nextEmp.id;
  selectedShiftId = targetShiftId;
  triggerSwapPulse(targetShiftId, nextEmp.id);
  persist();
  announce(
    `手动排班已保存：已将${nextEmp.name}排入${DAYS[targetShift.day]}${shiftPeriodName(targetShift)}（${targetShift.role}）。`,
    true,
    { tag: "手动排班", tone: "blue", logKind: "schedule" },
  );
  render();
}

function assignEmployeeViaCommand(empId: string, preferredDay?: number) {
  const emp = employee(empId);
  const busyDays = new Set(
    state.assignments
      .filter(a => a.employeeId === emp.id)
      .map(a => shift(a.shiftId).day),
  );
  const candidateShifts = SHIFTS.filter(s => {
    if (typeof preferredDay === "number" && s.day !== preferredDay) return false;
    if (busyDays.has(s.day)) return false;
    return canWork(emp, s);
  });

  const target =
    candidateShifts.find(s => state.assignments.filter(a => a.shiftId === s.id).length < s.needed) ??
    candidateShifts[0];

  if (!target) {
    announce(`${emp.name}（${emp.id}）在匹配时段内均已排满单日班次，无需重复加排。`, true, {
      tag: "排班条件检查",
      tone: "blue",
      logKind: "schedule",
    });
    render();
    return;
  }

  const inTarget = state.assignments.filter(a => a.shiftId === target.id);
  const replaceId = inTarget.length >= target.needed ? inTarget[inTarget.length - 1].employeeId : undefined;
  manualAssignOrSwap(target.id, emp.id, replaceId);
}

function removeAssignmentSlot(targetShiftId: string, empId: string) {
  const idx = state.assignments.findIndex(a => a.shiftId === targetShiftId && a.employeeId === empId);
  if (idx < 0) return;
  const emp = employee(empId);
  const s = shift(targetShiftId);
  state.assignments.splice(idx, 1);
  persist();
  announce(
    `已将${emp.name}从${DAYS[s.day]}${shiftPeriodName(s)}（${s.role}）移出，该岗位当前空出 1 个名额。`,
    false,
    { tag: "班次调整", tone: "amber", logKind: "schedule" },
  );
  render();
}

function changeFont(direction: number) {
  state.fontScale = direction === 0 ? 100 : Math.max(100, Math.min(150, state.fontScale + direction * 25));
  persist();
  render(direction >= 0 ? "font-up" : "font-down");
  announce('字号 '+state.fontScale+'%',true);
}

function cycleFontScale() {
  const next = state.fontScale === 100 ? 125 : state.fontScale === 125 ? 150 : 100;
  setExplicitFontScale(next);
}

function setExplicitFontScale(scale: number) {
  const clamped = scale <= 100 ? 100 : scale >= 150 ? 150 : 125;
  state.fontScale = clamped;
  persist();
  render("font-up");
  announce(`界面字号已切换为 ${state.fontScale}% 模式。`, true, {
    tag: `字号 ${state.fontScale}%`,
    tone: "blue",
    logKind: "voice",
  });
}

function toggleTraining(empId = activeContextEmployeeId(), forceComplete = false) {
  const emp = employee(empId);
  const isDone = trained(empId);
  state.courseProgress = state.courseProgress || {};
  if (isDone && !forceComplete) {
    state.trained = state.trained.filter(id => id !== empId);
    state.courseProgress[empId] = [true, false];
    persist();
    announce(`${emp.name}的培训状态已重置为「待完成必修培训」。`, false, {
      tag: "培训状态更新",
      tone: "amber",
      logKind: "staff",
    });
  } else if (!isDone) {
    state.trained.push(empId);
    state.courseProgress[empId] = [true, true];
    persist();
    announce(`${emp.name}已完成 2 项必修无障碍上岗培训打卡，状态更新为已就绪。`, true, {
      tag: "培训打卡完成",
      tone: "green",
      logKind: "staff",
    });
  } else {
    state.courseProgress[empId] = [true, true];
    persist();
    announce(`${emp.name}已完成全部必修培训。`, false);
  }
  render(currentPortal === "barista" ? "barista-course-1" : "training-check");
}

function toggleBaristaCourse(courseIndex: 0 | 1) {
  const empId = baristaEmployeeId;
  const emp = employee(empId);
  const nextTuple = applyCourseToggle(state, empId, courseIndex);
  const courseTitle = MANDATORY_COURSES[courseIndex].title;
  const bothDone = nextTuple[0] && nextTuple[1];
  persist();
  announce(
    nextTuple[courseIndex]
      ? `${emp.name}已完成${courseTitle}学习打卡${bothDone ? "，2 节必修全部完成，可随时开始远程上岗" : ""}。`
      : `${emp.name}已将${courseTitle}切换为待复温状态。`,
    true,
    {
      tag: bothDone ? "必修全部完成" : "课程进度已同步",
      tone: bothDone ? "green" : "amber",
      logKind: "staff",
    },
  );
  render(`barista-course-${courseIndex}`);
}

function clockIn(targetEmpId = activeContextEmployeeId()) {
  const emp = employee(targetEmpId);
  if (!trained(emp.id)) {
    announce(`请先完成必修无障碍课程打卡后再开始远程上岗。`, true, {
      tag: "上岗前检查",
      tone: "amber",
    });
    return;
  }
  const running = activeSession();
  if (running) {
    if (running.employeeId === emp.id) {
      announce(`${emp.name}当前已在远程计时上岗中。`, false);
      return;
    }
    announce('已有员工在岗，请先完成交接。',true,{tag:'未开始计时',tone:'amber'});
    return;
  }
  const assignment = anyAssignmentFor(emp.id);
  if(!assignment){announce('本周未排班，请先安排班次。',true,{tag:'未开始计时',tone:'amber'});return}
  if (state.handoverByEmployee) delete state.handoverByEmployee[emp.id];
  const session: WorkSession = {
    id: crypto.randomUUID(),
    employeeId: emp.id,
    assignmentId: assignment ? assignment.shiftId : "D0-M",
    startedAt: Date.now(),
    note: currentPortal === "barista" ? "员工端远程实时上岗" : "远程实时计时上岗",
  };
  state.sessions.push(session);
  activeSessionId = session.id;
  offlineGuardMessage = "";
  persist();
  announce(`${emp.name}（${emp.id}）已开启远程机器人上岗秒级计时，每 15 秒自动保存防丢记录。`, true, {
    tag: "远程上岗开始",
    tone: "green",
    logKind: "staff",
  });
  render(currentPortal === "barista" ? "barista-clock-pause" : "clock-out");
}

function pauseClock() {
  const session = activeSession();
  if (!session) return;
  if(currentPortal==='barista' && session.employeeId!==baristaEmployeeId)return;
  const emp = employee(session.employeeId);
  session.endedAt = Date.now();
  const mins = workMinutes(session);
  activeSessionId = "";
  persist();
  announce(`${emp.name}已暂停本次上岗计时，当前分段 ${mins} 分钟已安全写入结算账本。`, true, {
    tag: "暂停并记账",
    tone: "blue",
    logKind: "staff",
  });
  render(currentPortal === "barista" ? "barista-clock-in" : "clock-in");
}

function clockOut() {
  const session = activeSession();
  if (!session) {
    announce("当前没有进行中的上岗计时。", true);
    return;
  }
  const emp = employee(session.employeeId);
  session.endedAt = Date.now();
  const mins = workMinutes(session);
  activeSessionId = "";
  persist();
  announce(`${emp.name}已结束本班远程上岗，本次核定 ${mins} 分钟，已同步至店长薪资结算页。`, true, {
    tag: "下班工时入账",
    tone: "green",
    logKind: "payroll",
  });
  render(currentPortal === "barista" ? "barista-clock-in" : "clock-in");
}

function triggerBaristaRobotAction(actionId: RobotActionId) {
  const emp = employee(baristaEmployeeId);
  const res = applyRobotQuickAction(state, emp, actionId, Date.now(), selectedCustomerCallId || undefined);
  if (res.handledCall && selectedCustomerCallId === res.handledCall.id) {
    selectedCustomerCallId = "";
  }
  triggerRobotWaveFeedback(`播报中 · ${res.actionLabel}`);
  persist();
  const callNote = res.handledCall ? `（已响应${res.handledCall.seat}）` : "";
  void readAloud(res.speech);
  announce(`吧台机器人已播报「${res.actionLabel}」${callNote}：“${res.speech}”`, false, {
    tag: `机器人 · ${res.actionLabel}`,
    tone: "blue",
  });
  render(`robot-tile-${actionId}`);
}

function triggerBaristaCustomTts() {
  const text = customTtsDraft.trim();
  if (!text) {
    announce("请先输入需要吧台机器人代说的文字内容。", true, {
      tag: "文字代说提示",
      tone: "amber",
    });
    render("barista-custom-tts-input");
    return;
  }
  const emp = employee(baristaEmployeeId);
  const res = applyRobotCustomSpeech(state, emp, text, Date.now(), selectedCustomerCallId || undefined);
  if (!res) return;
  if (res.handledCall && selectedCustomerCallId === res.handledCall.id) {
    selectedCustomerCallId = "";
  }
  customTtsDraft = "";
  triggerRobotWaveFeedback("自定义语音播报中");
  persist();
  announce(res.speech, true, {
    tag: "机器人自定义代说",
    tone: "blue",
  });
  render("barista-custom-tts-input");
}

function triggerSimulateNewCall() {
  const created = pushSimulatedCustomerCall(state, Date.now());
  selectedCustomerCallId = created.id;
  persist();
  announce(`新顾客呼叫：${created.seat} ${created.prompt}`, true, {
    tag: "新顾客进店呼叫",
    tone: "blue",
    logKind: "voice",
  });
  render("barista-sim-call-btn");
}

function previewMinutes(empId:string, minutes:number){
  const emp=employee(empId);
  announce(emp.name+' · '+minutes+' 分钟试算 '+money(Math.round(minutes*emp.rateCents/60))+'，未记入结算。',true,{tag:'试算',tone:'blue'})
}

function handoverSupervisor(targetEmpId = activeContextEmployeeId()) {
  const running = activeSession();
  const effectiveEmpId = currentPortal === "barista" ? baristaEmployeeId : running ? running.employeeId : targetEmpId;
  const emp = employee(effectiveEmpId);
  if (running && running.employeeId === emp.id) {
    activeSessionId = "";
  }
  const { lockedMinutes } = applyEmergencyHandover(state, emp, Date.now());
  const displayMinutes = Math.max(lockedMinutes, employeeTotalMinutes(emp.id, state.sessions));
  selectedEmployee = emp.id;
  persist();
  announce(
    `店长紧急接管 (Alt+H) 已启动：门店店长已接管吧台机器人，${emp.name}（${emp.id}）已累计 ${displayMinutes} 分钟工时 100% 全额计入保底零扣罚。`,
    true,
    { tag: "店长紧急接管 (Alt+H)", tone: "amber" },
  );
  render(currentPortal === "barista" ? "barista-resume-btn" : "top-handover-btn");
}

function resumeRemote(targetEmpId = activeContextEmployeeId()) {
  const emp = employee(targetEmpId);
  if (state.handoverByEmployee) delete state.handoverByEmployee[emp.id];
  offlineGuardMessage = "";
  persist();
  announce(`${emp.name}（${emp.id}）已解除店长接管并恢复远程操控权限。`, true, {
    tag: "恢复远程操控",
    tone: "green",
    logKind: "handover",
  });
  render(currentPortal === "barista" ? "barista-handover-btn" : "top-handover-btn");
}

function simulateOfflineGuard() {
  persist();
  offlineGuardMessage = "已从断网保护继续计时 · 刷新不丢工时";
  announce("断网保护检查完成：网络波动时机器人自动驻留安全位并锁定本地工时记录，刷新不丢工时。", true, {
    tag: "断网保护已检查",
    tone: "blue",
    logKind: "payroll",
  });
  render("netdrop-btn");
}

function triggerBlobCsvDownload(csvContent: string, filename: string, rowCount: number, globalKey: "__lastCsvExport" | "__lastScheduleCsvExport") {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  (window as unknown as Record<string, { filename: string; bytes: number; rows: number }>)[globalKey] = {
    filename,
    bytes: blob.size,
    rows: rowCount,
  };
}

interface PayrollRowItem {
  emp: Employee;
  shiftCount: number;
  split: ReturnType<typeof splitEmployeeMinutes>;
  payCents: number;
  ho: boolean;
  isTrained: boolean;
}

const PAYROLL_COMPARATORS: Record<PayrollSortKey, (a: PayrollRowItem, b: PayrollRowItem) => number> = {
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

function buildPayrollRowItems(employees: readonly Employee[], now: number): PayrollRowItem[] {
  return employees.map(emp => {
    const shiftCount = state.assignments.filter(a => a.employeeId === emp.id).length;
    const split = splitEmployeeMinutes(emp.id, state.sessions, state.handoverByEmployee, now);
    const payCents = settlementCents(emp, state.sessions, now);
    const ho = Boolean(state.handoverByEmployee?.[emp.id]) || split.protectedMinutes > 0;
    const isTrained = trained(emp.id);
    return { emp, shiftCount, split, payCents, ho, isTrained };
  });
}

function exportPayrollCsv() {
  const now = Date.now();
  const baseItems = buildPayrollRowItems(getAllEmployees(), now);
  const sortedEmployees = stableSortItems(baseItems, payrollTableSort, PAYROLL_COMPARATORS).map(r => r.emp);
  const csvContent = buildPayrollCsv(sortedEmployees, state.assignments, state.sessions, state.handoverByEmployee, now);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `同心咖啡厅-工时薪资结算表-${stamp}.csv`;
  triggerBlobCsvDownload(csvContent, filename, sortedEmployees.length, "__lastCsvExport");

  announce(`已导出 ${sortedEmployees.length} 位同胞工时拆解与薪资明细 CSV（${filename}）。`, true, {
    tag: "薪资单 CSV 已导出",
    tone: "green",
    logKind: "payroll",
  });
  render("export-csv-btn");
}

function exportScheduleCsv() {
  const pool = getSchedulePool();
  const csvContent = buildScheduleCsv(SHIFTS, state.assignments, pool, state.trained);
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `同心咖啡厅-本周排班表-${stamp}.csv`;
  triggerBlobCsvDownload(csvContent, filename, SHIFTS.length, "__lastScheduleCsvExport");

  announce(`已导出本周 21 个班次、${state.assignments.length} 人次排班矩阵 CSV（${filename}）。`, true, {
    tag: "排班表 CSV 已导出",
    tone: "blue",
    logKind: "schedule",
  });
  render("export-schedule-csv-btn");
}

function saveCurrentStaffProfileEdit() {
  const emp = employee(selectedEmployee);
  if (editEmpRoles.size === 0) {
    announce("请至少保留 1 项适配岗位。", true, { tag: "档案校验", tone: "amber" });
    return;
  }
  if (editEmpDays.size === 0) {
    announce("请至少保留 1 天可出勤星期。", true, { tag: "档案校验", tone: "amber" });
    return;
  }
  const updated = updateEmployeeProfile(
    state,
    emp.id,
    {
      roles: Array.from(editEmpRoles),
      activeDays: Array.from(editEmpDays),
      presetId: editEmpPreset,
      commPref: emp.commPref,
    },
    Date.now(),
  );
  persist();
  announce(
    `已保存${updated.name}（${updated.id}）的适配岗位与可工作时段至本地档案，下次排班立即按新时段生效。`,
    true,
    { tag: "员工档案已保存", tone: "green" },
  );
  render("save-staff-profile-btn");
}

function submitNewEmployeeForm() {
  const trimmedName = draftStaffName.trim();
  if (!trimmedName) {
    addStaffError = "请填写新同胞员工姓名（如：陈向阳）。";
    render("new-staff-name");
    return;
  }
  if (draftStaffRoles.size === 0) {
    addStaffError = "请至少勾选 1 项适配岗位。";
    render("new-staff-name");
    return;
  }
  if (draftStaffDays.size === 0) {
    addStaffError = "请至少勾选 1 天可工作日期。";
    render("new-staff-name");
    return;
  }

  const allExisting = getSchedulePool();
  const created = createCustomEmployee(allExisting, {
    name: trimmedName,
    roles: Array.from(draftStaffRoles),
    commPref: draftStaffComm,
    rateCents: draftStaffRate,
    activeDays: Array.from(draftStaffDays).sort((a, b) => a - b),
    presetId: draftStaffPreset,
  });

  state.customEmployees.push(created);
  state.courseProgress = state.courseProgress || {};
  state.courseProgress[created.id] = draftStaffTrained ? [true, true] : [true, false];
  if (draftStaffTrained && !state.trained.includes(created.id)) {
    state.trained.push(created.id);
  }
  if (draftStaffAutoSchedule) {
    const rebuilt = buildSchedule(getSchedulePool(), SHIFTS);
    state.assignments = rebuilt.assignments;
  }

  selectedEmployee = created.id;
  profileEditEmpId = "";
  staffSearch = "";
  staffRoleFilter = "ALL";
  staffStatusFilter = "ALL";
  staffPage = 1;
  addStaffOpen = false;
  addStaffError = "";
  draftStaffName = "";
  persist();

  const assignedCnt = state.assignments.filter(a => a.employeeId === created.id).length;
  announce(
    `同胞员工「${created.name}」（${created.id}）已入档，可直接使用工号或姓名在大卡端登录上岗${draftStaffAutoSchedule ? `，本周已公平排入 ${assignedCnt} 个班次` : ""}。`,
    true,
    { tag: "新增员工已入档", tone: "green", logKind: "staff" },
  );
  render("open-add-staff-btn");
}

function readDaySchedule(dayIndex: number) {
  const dayName = DAYS[dayIndex] ?? DAYS[0];
  const dayShifts = SHIFTS.filter(s => s.day === dayIndex);
  const parts = dayShifts.map(s => {
    const namesInShift = state.assignments
      .filter(a => a.shiftId === s.id)
      .map(a => employee(a.employeeId).name);
    return `${shiftPeriodName(s)}${s.role}：${namesInShift.length ? namesInShift.join("、") : "待排班"}`;
  });
  announce(`${dayName}排班播报 —— ${parts.join("；")}。`, true, {
    tag: `${dayName}排班朗读`,
    tone: "blue",
    logKind: "voice",
  });
  render();
}

function broadcastPayrollSummary() {
  const now = Date.now();
  const pool = getAllEmployees();
  let regMins = 0;
  let protMins = 0;
  let totalCents = 0;
  let activeCount = 0;
  for (const emp of pool) {
    const sp = splitEmployeeMinutes(emp.id, state.sessions, state.handoverByEmployee, now);
    regMins += sp.regularMinutes;
    protMins += sp.protectedMinutes;
    if (sp.totalMinutes > 0) activeCount++;
    totalCents += settlementCents(emp, state.sessions, now);
  }
  const totalMins = regMins + protMins;
  const msg = `全店薪资汇总播报：共 ${activeCount} 位同胞产生计薪工时，常规在岗 ${(regMins / 60).toFixed(2)} 小时，紧急接管保底 ${(protMins / 60).toFixed(2)} 小时（零扣罚），合计计薪 ${(totalMins / 60).toFixed(2)} 小时，预计实发总额 ${money(totalCents)}。`;
  announce(msg, true, { tag: "薪资汇总播报", tone: "green", logKind: "payroll" });
  render();
}

function readBaristaShiftsSummary() {
  const emp = employee(baristaEmployeeId);
  const myShifts = state.assignments
    .filter(a => a.employeeId === emp.id)
    .map(a => shift(a.shiftId))
    .sort((a, b) => a.day - b.day || a.start - b.start);
  const shiftDesc = myShifts.length
    ? myShifts
        .map(s => `${DAYS[s.day]}${shiftPeriodName(s)}（${minutesLabel(s.start)}至${minutesLabel(s.end)}，${s.role}）`)
        .join("、")
    : "本周暂未排入固定班次，可随时自主体验上岗";
  const mins = employeeTotalMinutes(emp.id, state.sessions);
  const pay = money(settlementCents(emp, state.sessions));
  announce(
    `${emp.name}（${emp.id}）排班与报酬播报：本周共排 ${myShifts.length} 个班次 —— ${shiftDesc}。累计已记工时 ${mins} 分钟，预计报酬 ${pay}。`,
    true,
    { tag: "我的排班语音播报", tone: "blue", logKind: "voice" },
  );
  render("barista-speak-shifts");
}

function readPage() {
  if (currentPortal === "barista") {
    const emp = employee(baristaEmployeeId);
    const myShiftCount = state.assignments.filter(a => a.employeeId === emp.id).length;
    const mins = employeeTotalMinutes(emp.id, state.sessions);
    const pay = money(settlementCents(emp, state.sessions));
    const ho = isHandover(emp.id) ? "当前已由店长紧急接管保底中，零扣罚。" : "随时可按 Alt+H 呼叫店长紧急接管。";
    const msg = `你好，${emp.name}（${emp.id}），欢迎使用同心咖啡厅员工上岗专页。本周已排 ${myShiftCount} 个班次，累计已记工时 ${mins} 分钟，预计报酬 ${pay}。${ho}`;
    announce(msg, true, { tag: "大卡整页朗读", tone: "blue", logKind: "voice" });
    render("barista-read-page");
    return;
  }
  const covered = new Set(state.assignments.map(a => a.shiftId)).size;
  const pool = getSchedulePool();
  const emp = employee(selectedEmployee);
  const ho = isHandover(selectedEmployee) ? "，当前由店长协同接管保底中" : "";
  const msg = `当前位于${VIEW_META[state.currentView].title}。全店共 ${pool.length} 位同胞，本周已排 ${state.assignments.length} 人次，覆盖 ${covered} 个班次。当前聚焦员工 ${emp.name}，${trained(emp.id) ? "必修培训已完成" : "待完成培训"}${ho}，预计实发薪资 ${money(settlementCents(emp, state.sessions))}。`;
  announce(msg, true, { tag: "无障碍整页朗读", tone: "blue", logKind: "voice" });
  render("read-page");
}

function executeVoiceText(raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) return;
  if(/[?？]|不要|不想|取消|别|如果|能否|是不是|是否|几点|怎么|还没|吗$|没有/.test(trimmed)){
    announce('没有执行，请只说一条明确的操作。',true,{tag:'请核对口令',tone:'amber'});return
  }
  const pool = getSchedulePool();
  const command = parseVoice(trimmed, activeContextEmployeeId(), pool);
  voiceFallbackQuery = "";

  if ("employeeId" in command && command.employeeId) {
    selectedEmployee = command.employeeId;
  }
  switch (command.type) {
    case "schedule":
      schedule();
      break;
    case "reset":
      resetRoster();
      break;
    case "cover":
      quickCoverShift();
      break;
    case "request_swap": {
      const targetEmp = employee(command.employeeId);
      const empShifts = state.assignments.filter(a => {
        if (a.employeeId !== targetEmp.id) return false;
        if (typeof command.day === "number") return shift(a.shiftId).day === command.day;
        return true;
      });
      const targetShiftId = empShifts[0]?.shiftId ?? "D0-M";
      const req = createSwapRequest(state, targetEmp, targetShiftId, "语音口令申请调班", Date.now());
      const s = shift(req.shiftId);
      persist();
      announce(
        `已为${targetEmp.name}（${targetEmp.id}）创建${DAYS[s.day]}${shiftPeriodName(s)}（${s.role}）代班申请，可一键智能匹配符合排班条件的同胞顶班。`,
        true,
        { tag: "代班申请已创建", tone: "amber" },
      );
      render("command");
      break;
    }
    case "assign_employee":
      assignEmployeeViaCommand(command.employeeId, command.day);
      break;
    case "payroll_summary":
      broadcastPayrollSummary();
      break;
    case "export_schedule_csv":
      exportScheduleCsv();
      break;
    case "export_payroll_csv":
      exportPayrollCsv();
      break;
    case "font":
      changeFont(command.delta);
      break;
    case "font_set":
      setExplicitFontScale(command.scale);
      break;
    case "training":
      toggleTraining(selectedEmployee, true);
      break;
    case "start":
      clockIn(selectedEmployee);
      break;
    case "stop":
      clockOut();
      break;
    case "add_minutes":
      previewMinutes(command.employeeId, command.minutes);
      break;
    case "handover":
      handoverSupervisor(selectedEmployee);
      break;
    case "resume":
      resumeRemote(selectedEmployee);
      break;
    case "read_day":
      readDaySchedule(command.day);
      break;
    case "settlement":
      navigateTo("payroll");
      broadcastPayrollSummary();
      break;
    case "read":
      readPage();
      break;
    default:
      voiceFallbackQuery = trimmed;
      announce(
        `暂未直接匹配“${trimmed}”，已在下方列出可一键点击执行的相近口令建议。`,
        true,
        { tag: "口令智能建议", tone: "amber", logKind: "voice" },
      );
      render("command");
  }
}

function toggleVoice() {
  const speechWindow = window as unknown as {
    SpeechRecognition?: new () => typeof recognition;
    webkitSpeechRecognition?: new () => typeof recognition;
  };
  const Constructor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
  if (!Constructor) {
    if (state.currentView !== "voice") {
      navigateTo("voice", { focusId: "command" });
    }
    announce("当前浏览器环境未启用麦克风语音识别，已聚焦至同权文本口令输入框，输入相同语句即可执行。", true);
    document.querySelector<HTMLInputElement>("#command")?.focus();
    return;
  }
  if (listening) {
    recognition?.stop();
    return;
  }
  recognition = new Constructor();
  if (!recognition) return;
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.onresult = event => {
    if(currentPortal!=='manager'||!listening)return;
    const text=event.results[0][0].transcript;
    voiceDraft=text;render('command');
    announce('已识别：'+text+'。核对后按执行口令。',true,{tag:'等待确认',tone:'blue'});
  };
  recognition.onerror = () => announce("未听清语音，请重试或直接在口令框输入文字。", true);
  recognition.onend = () => {
    listening = false;
    render("voice");
  };
  listening = true;
  render("voice");
  recognition.start();
  announce('正在听，请说出操作。', false,{tag:'语音识别',tone:'blue'});
}

// =========================================================
// Portal 1: Minimal Split-Column Login Page (?portal=login)
// =========================================================

function renderLoginPortal(): string {
  const allEmployees = getAllEmployees();
  const quickPickPeers: Employee[] = [];
  if (state.customEmployees.length > 0) {
    quickPickPeers.push(state.customEmployees[state.customEmployees.length - 1]);
  }
  for (const id of ["E01", "E06", "E14"]) {
    const found = allEmployees.find(e => e.id === id);
    if (found && !quickPickPeers.some(p => p.id === found.id)) quickPickPeers.push(found);
  }

  return `
    <div class="login-split-shell">
      <section class="login-photo-pane" aria-label="同心咖啡厅使命与实景">
        <img class="login-bg-photo" src="/cafe.webp" width="1280" height="900" fetchpriority="high" alt="温暖明亮、无障碍低位吧台通行的同心咖啡厅实景">
        <div class="login-photo-scrim"></div>
        <div class="login-photo-top">
          <span class="login-photo-badge">同心咖啡厅 · 无障碍双端协同系统</span>
        </div>
        <div class="login-photo-bottom">
          <h2 class="login-mission-quote">“让每位残疾人同胞，都能按自己的身体节奏安心远程上岗。”</h2>
          <div class="login-stat-grid">
            <div>
              <strong class="login-stat-num">${allEmployees.length}</strong>
              <span class="login-stat-label">在册同胞档案</span>
            </div>
            <div>
              <strong class="login-stat-num">100%</strong>
              <span class="login-stat-label">时段匹配与接管保底</span>
            </div>
            <div>
              <strong class="login-stat-num">21</strong>
              <span class="login-stat-label">每周双人满编班次</span>
            </div>
          </div>
        </div>
      </section>

      <div class="login-form-pane">
        <header class="login-pane-head">
          <div class="login-brand">
            <span class="login-brand-ico">${NAV_ICONS.brand}</span>
            <span>同心咖啡厅</span>
          </div>
          <div class="login-head-tools">
            <div class="font-control" role="group" aria-label="登录页无障碍字号缩放">
              <button id="font-down" type="button" aria-label="缩小字体" title="缩小字号">A−</button>
              <output id="font-size" aria-live="polite">${state.fontScale}%</output>
              <button id="font-up" type="button" aria-label="放大字体" title="放大字号">A＋</button>
            </div>
            ${renderThemeToggleBtn()}
          </div>
        </header>

        <main id="main" class="login-main" tabindex="-1">
          <div id="stamp-toast-host" class="toast-host" aria-hidden="true"></div>


          <div class="login-card">
            <nav class="login-role-nav" aria-label="选择登录端角色">
              <div class="login-role-tabs" role="tablist" aria-label="登录角色切换">
                <button type="button"
                  role="tab"
                  id="tab-role-barista"
                  class="login-role-tab ${loginRoleTab === "barista" ? "is-active" : ""}"
                  aria-selected="${loginRoleTab === "barista"}"
                  data-login-tab="barista">
                  员工端
                </button>
                <button type="button"
                  role="tab"
                  id="tab-role-manager"
                  class="login-role-tab ${loginRoleTab === "manager" ? "is-active" : ""}"
                  aria-selected="${loginRoleTab === "manager"}"
                  data-login-tab="manager">
                  店长管理工作台
                </button>
              </div>
            </nav>

            ${
              loginRoleTab === "barista"
                ? `
                <div class="login-card-header">
                  <h1 id="login-heading">员工登录</h1>
                </div>

                <form id="barista-login-form" class="login-form-stack" novalidate>
                  <div class="login-field">
                    <label for="barista-login-query">
                      <span>员工工号或姓名</span>
                      <span class="login-field-hint">共 ${allEmployees.length} 位在册同胞</span>
                    </label>
                    <input id="barista-login-query"
                      data-focus-key="barista-login-query"
                      class="login-input"
                      type="text"
                      list="barista-emp-datalist"
                      autocomplete="off"
                      placeholder="输入工号或姓名，如 E01、安然、陈向阳"
                      value="${escapeHtml(loginBaristaQuery)}">
                    <datalist id="barista-emp-datalist">
                      ${allEmployees
                        .map(
                          e =>
                            `<option value="${e.id} ${escapeHtml(e.name)}">${escapeHtml(e.roles.join(" / "))}</option>`,
                        )
                        .join("")}
                    </datalist>
                    <div class="login-peer-chips" role="group" aria-label="快捷点选在册同胞">
                      ${quickPickPeers
                        .map(
                          p =>
                            `<button type="button" class="pill-btn" data-pick-peer="${p.id} ${escapeHtml(p.name)}">${escapeHtml(p.name)} ${p.id}</button>`,
                        )
                        .join("")}
                    </div>
                  </div>

                  <div class="login-field">
                    <label for="barista-login-pin">
                      <span>4 位简洁上岗口令</span>

                    </label>
                    <input id="barista-login-pin"
                      data-focus-key="barista-login-pin"
                      class="login-input"
                      type="password"
                      inputmode="numeric"
                      autocomplete="current-password"
                      placeholder="请输入 4 位口令"
                      value="${escapeHtml(loginBaristaPin)}">
                  </div>

                  ${
                    loginError
                      ? `<div id="login-error-box" class="login-err-stamp" role="alert">${ACTION_ICONS.alert}<span>${escapeHtml(loginError)}</span></div>`
                      : ""
                  }

                  <button type="submit" id="barista-login-submit" class="btn-tint login-submit-btn">进入上岗台</button>
                </form>

                <div class="login-divider"><span>或快速进入</span></div>

                <button type="button" id="barista-quick-demo" class="btn-ghost login-submit-btn">
                  快速进入员工端（安然 E01）
                </button>
              `
                : `
                <div class="login-card-header">
                  <h1 id="login-heading">店长管理端登录</h1>
                </div>

                <form id="manager-login-form" class="login-form-stack" novalidate>
                  <div class="login-field">
                    <label for="manager-login-user">
                      <span>店长账号</span>

                    </label>
                    <input id="manager-login-user"
                      data-focus-key="manager-login-user"
                      class="login-input"
                      type="text"
                      autocomplete="username"
                      placeholder="请输入店长管理账号"
                      value="${escapeHtml(loginManagerUser)}">
                  </div>

                  <div class="login-field">
                    <label for="manager-login-pass">
                      <span>管理密码</span>

                    </label>
                    <input id="manager-login-pass"
                      data-focus-key="manager-login-pass"
                      class="login-input"
                      type="password"
                      autocomplete="current-password"
                      placeholder="请输入管理端密码"
                      value="${escapeHtml(loginManagerPass)}">
                  </div>

                  ${
                    loginError
                      ? `<div id="login-error-box" class="login-err-stamp" role="alert">${ACTION_ICONS.alert}<span>${escapeHtml(loginError)}</span></div>`
                      : ""
                  }

                  <button type="submit" id="manager-login-submit" class="btn-tint login-submit-btn">登录店长管理工作台</button>
                </form>

                <div class="login-divider"><span>或快速进入</span></div>

                <button type="button" id="manager-quick-demo" class="btn-ghost login-submit-btn">
                  快速进入店长端
                </button>
              `
            }
          </div>
        </main>

        <footer class="login-pane-foot">
          <span>同心咖啡厅</span>
          <span>·</span>
          <span>员工端与店长端实时同步</span>
          <span>·</span>
          <span>无障碍友好设计</span>
          <span>·</span>
          <span>不采集个人隐私</span>
        </footer>
      </div>
    </div>
  `;
}

// =========================================================
// Portal 2: Barista Accessible Large-Card Portal (?portal=barista)
// =========================================================

function renderBaristaPortal(now: number): string {
  const emp = employee(baristaEmployeeId);
  const running = activeSession();
  const runningForMe = running && running.employeeId === emp.id ? running : undefined;
  const handoverInfo = state.handoverByEmployee?.[emp.id];
  const isReady = trained(emp.id) && !!anyAssignmentFor(emp.id);
  const [course0Done, course1Done] = getCourseTuple(state, emp.id);

  const myShifts = state.assignments
    .filter(a => a.employeeId === emp.id)
    .map(a => shift(a.shiftId))
    .sort((a, b) => a.day - b.day || a.start - b.start);

  const empMins = employeeTotalMinutes(emp.id, state.sessions, now);
  const empPay = settlementCents(emp, state.sessions, now);

  const robotBucket = state.robotCounts?.[emp.id] || {};
  const totalRobotActions = getEmployeeRobotTotal(state, emp.id);

  const calls = (state.customerCalls || []).slice(0, 4);
  const pendingCalls = (state.customerCalls || []).filter(c => c.status === "pending");
  const activeCallId =
    selectedCustomerCallId && pendingCalls.some(c => c.id === selectedCustomerCallId)
      ? selectedCustomerCallId
      : pendingCalls[0]?.id || "";

  const statusBadgeText = runningForMe
    ? "远程在岗中"
    : handoverInfo
      ? "店长接管保底"
      : isReady
        ? "已训就绪"
        : "待完成培训";
  const statusBadgeClass = runningForMe
    ? ""
    : handoverInfo
      ? "is-amber"
      : isReady
        ? "is-blue"
        : "is-amber";

  const myPendingSwapMap = new Map(
    (state.swapRequests || [])
      .filter(r => r.fromEmployeeId === emp.id && r.status === "pending")
      .map(r => [r.shiftId, r]),
  );

  return `
    <div class="barista-shell">
      <header class="barista-topbar">
        <div class="barista-top-left">
          <span class="barista-brand-mark" aria-hidden="true">${NAV_ICONS.brand}</span>
          <span class="barista-brand-name">同心咖啡厅</span>
          <h1 id="barista-welcome" class="barista-welcome">
            你好，${escapeHtml(emp.name)}<span class="barista-emp-meta">（${emp.id}） · ${emp.roles.join(" / ")}</span>
          </h1>
        </div>
        <div class="barista-top-actions" role="toolbar" aria-label="大卡无障碍与会话工具栏">
          ${talkControl()}
          <button type="button" id="barista-read-page" class="btn-quiet" title="朗读本页全部无障碍大卡状态">
            <span>读屏</span>
          </button>
          <div class="font-control" role="group" aria-label="大卡字号缩放比例">
            <button id="font-down" type="button" aria-label="缩小字体" title="缩小字号">A−</button>
            <button id="font-cycle" type="button" class="font-cycle-btn hide-sm" title="点击切换 100% / 125% / 150%" aria-label="当前字号 ${state.fontScale}%，点击循环切换">${state.fontScale}%</button>
            <button id="font-up" type="button" aria-label="放大字体" title="放大字号">A＋</button>
          </div>
          ${renderThemeToggleBtn()}
          <div class="barista-account-wrap ${baristaMenuOpen ? "is-open" : ""}">
            <button type="button"
              id="barista-menu-btn"
              class="btn-quiet barista-menu-trigger"
              aria-label="切换端与退出菜单"
              aria-expanded="${baristaMenuOpen}"
              title="切换店长端或退出登录">
              ${NAV_ICONS.menu}
            </button>
            <div class="barista-account-menu" role="group" aria-label="角色切换与退出">
              <button type="button" id="barista-switch-manager" class="btn-quiet" title="切换至店长管理工作台">切店长端</button>
              <button type="button" id="barista-logout" class="btn-quiet" title="退出登录返回角色选择页">退出登录</button>
            </div>
          </div>
        </div>
      </header>

      <main id="main" class="barista-main" tabindex="-1">
        <div id="stamp-toast-host" class="toast-host" aria-hidden="true"></div>


        <div class="barista-large-grid">
          <!-- 大卡 1：今日我的班次与上岗打卡 -->
          <section class="bcard" id="bcard-shift-clock" aria-labelledby="bcard-title-1">
            <div class="bcard-head">
              <h2 id="bcard-title-1">今日我的班次与上岗打卡</h2>
              <span class="badge-soft ${statusBadgeClass}">${statusBadgeText}</span>
            </div>

            <div class="bcard-shifts-stack" aria-label="本人本周已排班次与代班申请">
              ${
                myShifts.length
                  ? myShifts
                      .map(s => {
                        const pendingReq = myPendingSwapMap.get(s.id);
                        const isDrafting = swapDraftShiftId === s.id;
                        return `
                          <div class="bcard-shift-row">
                            <div class="bcard-shift-info">
                              <span class="bcard-shift-day">${DAYS[s.day]} · ${shiftPeriodName(s)}</span>
                              <span class="bcard-shift-time">${minutesLabel(s.start)}–${minutesLabel(s.end)}</span>
                              <span class="badge-soft is-blue">${s.role}</span>
                            </div>
                            ${
                              pendingReq
                                ? `<span class="badge-soft is-amber" data-pending-swap-badge="${s.id}">待店长顶班 · ${escapeHtml(pendingReq.reason)}</span>`
                                : `<button type="button"
                                    class="btn-quiet bcard-swap-btn ${isDrafting ? "is-active-swap" : ""}"
                                    data-open-swap-req="${s.id}"
                                    aria-expanded="${isDrafting}">
                                    申请代班
                                  </button>`
                            }
                          </div>
                        `;
                      })
                      .join("")
                  : `<p class="bcard-empty-note">本周暂未排入固定班次，您仍可随时开启远程上岗体验与计时。</p>`
              }

              ${
                swapDraftShiftId
                  ? (() => {
                      const targetS = shift(swapDraftShiftId);
                      return `
                        <div class="bcard-swap-confirm" id="barista-swap-panel" role="region" aria-label="确认提交代班申请">
                          <div class="bcard-swap-head">
                            <strong>申请「${DAYS[targetS.day]}${shiftPeriodName(targetS)} · ${targetS.role}」代班（零扣罚）</strong>
                            <span>店长确认顶班前原班次仍保留</span>
                          </div>
                          <div class="bcard-reason-chips" role="group" aria-label="快捷原因选择">
                            ${SWAP_REASON_PRESETS.map(
                              r =>
                                `<button type="button" class="pill-btn ${swapDraftReason === r ? "is-on" : ""}" data-pick-swap-reason="${r}">${r}</button>`,
                            ).join("")}
                          </div>
                          <div class="bcard-swap-actions">
                            <label for="barista-swap-reason-input" class="sr-only">代班简短原因</label>
                            <input id="barista-swap-reason-input"
                              data-focus-key="barista-swap-reason-input"
                              class="input-ctrl"
                              type="text"
                              placeholder="可选填简短原因，如：临时复诊"
                              value="${escapeHtml(swapDraftReason)}">
                            <button type="button" id="barista-confirm-swap-btn" class="btn-amber">确认申请代班</button>
                            <button type="button" id="barista-cancel-swap-btn" class="btn-ghost">取消</button>
                          </div>
                        </div>
                      `;
                    })()
                  : ""
              }
            </div>

            <div class="bcard-timer-wrap">
              <div class="bcard-timer-panel">
                <div class="bcard-timer-meta">
                  <span class="bcard-timer-label">${
                    handoverInfo
                      ? "店长已接管 · 工时全额保底"
                      : runningForMe
                        ? "远程上岗实时跳秒计时中"
                        : "本次远程上岗计时器"
                  }</span>
                  <span class="bcard-timer-hint">${escapeHtml(emp.commPref || "读屏语音播报")}</span>
                </div>
                <strong id="live-timer" class="bcard-giant-num">${
                  runningForMe ? formatElapsed(runningForMe.startedAt, now) : "00:00"
                }</strong>
              </div>
              ${
                offlineGuardMessage
                  ? `
                  <div class="inline-recovery-row" id="inline-recovery-row" role="status">
                    <span class="inline-recovery-dot" aria-hidden="true"></span>
                    <span class="inline-recovery-text">${escapeHtml(offlineGuardMessage)}</span>
                    <button type="button" id="dismiss-recovery-btn" class="inline-recovery-close" aria-label="关闭断网续计提示">知道了</button>
                  </div>
                `
                  : ""
              }
            </div>

            <div class="bcard-action-row-3">
              <button type="button"
                id="barista-clock-in"
                class="bcard-large-btn is-tint"
                ${!isReady || Boolean(runningForMe) ? "disabled" : ""}>
                ${ACTION_ICONS.play}
                <span>开始远程上岗</span>
              </button>
              <button type="button"
                id="barista-clock-pause"
                class="bcard-large-btn"
                ${!runningForMe ? "disabled" : ""}>
                ${ACTION_ICONS.pause}
                <span>暂停记账</span>
              </button>
              <button type="button"
                id="barista-clock-out"
                class="bcard-large-btn"
                ${!runningForMe ? "disabled" : ""}>
                ${ACTION_ICONS.stop}
                <span>结束本班</span>
              </button>
            </div>
          </section>

          <!-- 大卡 2：远程机器人吧台工作台 -->
          <section class="bcard" id="bcard-robot-desk" aria-labelledby="bcard-title-2">
            <div class="bcard-head">
              <h2 id="bcard-title-2">远程机器人吧台工作台</h2>
              <span class="badge-soft is-blue" id="barista-robot-total">协同 ${totalRobotActions} 次</span>
            </div>

            <div class="call-queue-panel" aria-label="吧台实时顾客呼叫队列">
              <div class="call-queue-head">
                <div class="call-queue-title">
                  ${NAV_ICONS.robot}
                  <strong>吧台实时顾客呼叫</strong>
                  <span class="badge-soft ${pendingCalls.length > 0 ? "is-blue" : "is-neutral"}">待响应 ${pendingCalls.length}</span>
                  ${
                    robotSpeakingLabel
                      ? `<span id="robot-wave-indicator" class="robot-wave-pill" aria-live="off"><i class="wave-bar"></i><i class="wave-bar"></i><i class="wave-bar"></i><span>${escapeHtml(robotSpeakingLabel)}</span></span>`
                      : ""
                  }
                </div>
                <button type="button" id="barista-sim-call-btn" class="btn-ghost">+ 模拟顾客呼叫</button>
              </div>

              <div class="call-queue-list" role="list">
                ${calls
                  .map(c => {
                    const isPending = c.status === "pending";
                    const isFocused = isPending && c.id === activeCallId;
                    return `
                      <div role="listitem"
                        class="call-queue-item ${isPending ? "is-pending" : "is-handled"} ${isFocused ? "is-focused-call" : ""}"
                        data-select-call="${c.id}">
                        <div class="call-item-main">
                          <span class="call-seat-tag">${escapeHtml(c.seat)}</span>
                          <span class="call-prompt-text">${escapeHtml(c.prompt)}</span>
                        </div>
                        <span class="badge-soft ${isPending ? "is-blue" : "is-neutral"}">
                          ${isPending ? (isFocused ? "当前待回" : "待响应") : "已响应"}
                        </span>
                      </div>
                    `;
                  })
                  .join("")}
              </div>
            </div>

            <div class="bcard-robot-grid" role="group" aria-label="吧台机器人语音快捷响应瓷砖">
              ${ROBOT_ACTIONS.map(act => {
                const count = robotBucket[act.id] || 0;
                const iconSvg = ACTION_ICONS[act.id];
                return `
                  <button type="button"
                    id="robot-tile-${act.id}"
                    data-focus-key="robot-tile-${act.id}"
                    data-robot-action="${act.id}"
                    class="robot-large-tile tone-${act.tone}"
                    aria-label="${act.label}，${act.sub}，已触发 ${count} 次">
                    <span class="robot-tile-left">
                      ${iconSvg}
                      <span class="robot-tile-label">${act.label}</span>
                    </span>
                    <span class="robot-tile-count">${count} 次</span>
                  </button>
                `;
              }).join("")}
            </div>

            <form id="barista-custom-tts-form" class="custom-tts-box" novalidate>
              <label for="barista-custom-tts-input" class="custom-tts-label">自定义文字代说</label>
              <div class="custom-tts-row">
                <input id="barista-custom-tts-input"
                  data-focus-key="barista-custom-tts-input"
                  class="custom-tts-input"
                  type="text"
                  autocomplete="off"
                  placeholder="输入文字由吧台机器人播报…"
                  value="${escapeHtml(customTtsDraft)}">
                <button type="submit" id="barista-custom-tts-btn" class="bcard-large-btn is-blue-btn custom-tts-submit">
                  ${ACTION_ICONS.speaker}
                  <span>机器人播报</span>
                </button>
              </div>
            </form>
          </section>

          <!-- 大卡 3：一键店长接管 (Alt+H) -->
          <section class="bcard" id="bcard-handover" aria-labelledby="bcard-title-3">
            <div class="bcard-head">
              <h2 id="bcard-title-3">紧急接管保障</h2>
              <span class="badge-soft is-amber">Alt+H 零扣罚</span>
            </div>

            <p class="bcard-reassure-line ${handoverInfo ? "is-active" : ""}">
              ${
                handoverInfo
                  ? `店长已接管吧台 · 已记 <strong>${empMins} 分钟</strong> 工时全额锁定保底。`
                  : `突发不适随时切换店长接管，已记 <strong>${empMins} 分钟</strong> 工时 100% 保底零扣罚。`
              }
            </p>

            ${
              handoverInfo
                ? `
                <button type="button" id="barista-resume-btn" class="bcard-large-btn is-tint is-full">
                  ${ACTION_ICONS.checkOn}
                  <span>恢复远程操控 (Alt+R)</span>
                </button>
              `
                : `
                <button type="button" id="barista-handover-btn" class="bcard-large-btn is-amber-btn is-full">
                  ${ACTION_ICONS.shield}
                  <span>一键店长接管 (Alt+H)</span>
                </button>
              `
            }
          </section>

          <!-- 大卡 4：我的必修培训与本周预计报酬 -->
          <section class="bcard" id="bcard-training-pay" aria-labelledby="bcard-title-4">
            <div class="bcard-head">
              <h2 id="bcard-title-4">必修培训与本周报酬</h2>
              <span class="badge-soft ${isReady ? "" : "is-amber"}">${Number(course0Done) + Number(course1Done)} / 2 已完成</span>
            </div>

            <div class="bcard-course-list" role="group" aria-label="必修无障碍上岗课程">
              ${MANDATORY_COURSES.map((c, idx) => {
                const done = idx === 0 ? course0Done : course1Done;
                return `
                  <button type="button"
                    id="barista-course-${idx}"
                    data-focus-key="barista-course-${idx}"
                    data-barista-course="${idx}"
                    role="checkbox"
                    aria-checked="${done}"
                    class="bcard-course-btn ${done ? "is-done" : ""}">
                    <span class="bcard-course-left">
                      ${done ? ACTION_ICONS.checkOn : ACTION_ICONS.checkOff}
                      <span>${c.title} · ${c.duration}</span>
                    </span>
                    <span class="bcard-course-state">${done ? "已完成" : "点击打卡"}</span>
                  </button>
                `;
              }).join("")}
            </div>

            <div class="bcard-pay-strip" aria-label="本周工时与预计报酬">
              <div class="bcard-pay-cell">
                <span class="bcard-pay-label">本周已记工时</span>
                <div class="bcard-pay-val">
                  <strong id="barista-live-hours" class="bcard-giant-num is-compact">${(empMins / 60).toFixed(2)}</strong>
                  <span class="bcard-pay-unit">小时（${empMins} 分钟）</span>
                </div>
              </div>
              <div class="bcard-pay-cell">
                <span class="bcard-pay-label">本周预计报酬</span>
                <div class="bcard-pay-val">
                  <strong id="barista-live-pay" class="bcard-giant-num is-compact is-green">${money(empPay)}</strong>
                  <span class="bcard-pay-unit">时薪 ${money(emp.rateCents)}/h</span>
                </div>
              </div>
            </div>

            <button type="button" id="barista-speak-shifts" class="bcard-large-btn is-full">
              ${ACTION_ICONS.speaker}
              <span>一键语音播报我的排班与预计报酬</span>
            </button>
          </section>
        </div>
      </main>
    </div>
  `;
}

// =========================================================
// Portal 3: Manager 5-Page SaaS Sub-View Renderers
// =========================================================

function renderPaginationControls(
  prefix: string,
  navLabel: string,
  page: number,
  totalPages: number,
  totalItems: number,
  unitLabel: string,
): string {
  const pages: number[] = [];
  for (let i = 1; i <= totalPages; i++) pages.push(i);
  return `
    <nav class="pagination-bar" aria-label="${navLabel}">
      <span class="pagination-info" id="${prefix}-page-summary">第 ${page} / ${totalPages} 页 · 共 ${totalItems} ${unitLabel}</span>
      <div class="pagination-btns">
        <button type="button" class="page-btn" id="${prefix}-prev" data-page-target="${prefix}" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>上一页</button>
        ${pages
          .map(
            p =>
              `<button type="button" class="page-btn ${p === page ? "is-current" : ""}" data-focus-key="${prefix}-p-${p}" data-page-target="${prefix}" data-page="${p}" ${p === page ? 'aria-current="page"' : ""} aria-label="第 ${p} 页">${p}</button>`,
          )
          .join("")}
        <button type="button" class="page-btn" id="${prefix}-next" data-page-target="${prefix}" data-page="${page + 1}" ${page >= totalPages ? "disabled" : ""}>下一页</button>
      </div>
    </nav>
  `;
}

function renderPendingSwapRequestsBanner(): string {
  const pending = pendingSwapRequests();
  if (pending.length === 0) return "";
  const pool = getSchedulePool();

  return `
    <section class="swap-alert-card" id="pending-swaps-section" aria-label="待处理代班申请">
      <div class="swap-alert-head">
        <div class="swap-alert-title">
          ${ACTION_ICONS.alert}
          <strong>待处理代班申请（${pending.length}）</strong>
        </div>
      </div>
      <div class="swap-alert-list">
        ${pending
          .map(req => {
            const fromEmp = employee(req.fromEmployeeId);
            const s = shift(req.shiftId);
            const candidates = findCompliantSwapCandidates(
              pool,
              state.assignments,
              state.trained,
              req.shiftId,
              req.fromEmployeeId,
            );
            const selectedCandId =
              swapSelectedCandidates[req.id] && candidates.some(c => c.id === swapSelectedCandidates[req.id])
                ? swapSelectedCandidates[req.id]
                : candidates[0]?.id || "";
            return `
              <div class="swap-req-row" data-swap-req-id="${req.id}">
                <div class="swap-req-info">
                  <span class="badge-soft is-amber">申请代班</span>
                  <b>${escapeHtml(fromEmp.name)}（${fromEmp.id}）</b>
                  <span>${DAYS[s.day]} · ${shiftPeriodName(s)}（${minutesLabel(s.start)}–${minutesLabel(s.end)} ${s.role}）</span>
                  <span class="swap-req-reason">原因：${escapeHtml(req.reason)}</span>
                </div>
                <div class="swap-req-controls">
                  <label for="swap-cand-${req.id}" class="sr-only">选择符合排班条件的顶班同胞</label>
                  <select id="swap-cand-${req.id}" class="select-ctrl" data-swap-pick="${req.id}">
                    ${
                      candidates.length
                        ? candidates
                            .map(c => {
                              const weekCnt = state.assignments.filter(a => a.employeeId === c.id).length;
                              return `<option value="${c.id}" ${c.id === selectedCandId ? "selected" : ""}>${escapeHtml(c.name)} (${c.id}) · ${trained(c.id) ? "已训" : "待训"} · 周排${weekCnt}班 · 当日空闲</option>`;
                            })
                            .join("")
                        : `<option value="">暂无同日空闲候选人</option>`
                    }
                  </select>
                  <button type="button"
                    class="btn-tint"
                    data-approve-swap="${req.id}"
                    ${candidates.length === 0 ? "disabled" : ""}>
                    一键智能顶班
                  </button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderStationDutyStrip(): string {
  const running = activeSession();
  const pendingCount = pendingSwapRequests().length;
  const coop = computeStationCoopSeries(state.robotCounts, state.customSpeechCounts);
  const stationDefs: { stationId: "s1" | "s2" | "s3"; stationNo: string; title: string; role: Role; shiftCode: "M" | "A" | "E" }[] = [
    { stationId: "s1", stationNo: "1 号工位", title: "1 号点单迎客位", role: "点单引导", shiftCode: "M" },
    { stationId: "s2", stationNo: "2 号工位", title: "2 号出品播报位", role: "出品协助", shiftCode: "A" },
    { stationId: "s3", stationNo: "3 号工位", title: "3 号客席陪伴位", role: "顾客陪伴", shiftCode: "E" },
  ];

  return `
    <section class="station-strip" aria-label="门店吧台机器人实时值守状态条">
      <div class="station-strip-head">
        <div class="station-strip-title">
          ${NAV_ICONS.robot}
          <h2>工位值守</h2>
          <span class="badge-soft is-blue">${DAYS[selectedDay]}</span>
        </div>
        <div class="station-strip-actions">
          <button type="button" class="btn-tint" id="auto-schedule">一键公平排班</button>
          <button type="button"
            class="${pendingCount > 0 ? "btn-amber" : "btn-ghost"}"
            id="goto-pending-swaps">
            调班审批${pendingCount > 0 ? ` (${pendingCount})` : ""}
          </button>
        </div>
      </div>

      <div class="station-grid">
        ${stationDefs
          .map(st => {
            const shiftId = `D${selectedDay}-${st.shiftCode}`;
            const assignedIds = state.assignments.filter(a => a.shiftId === shiftId).map(a => a.employeeId);
            // Prioritize currently clocked-in employee if their role matches this station, or handover employee
            let primaryEmpId =
              running && employee(running.employeeId).roles.includes(st.role)
                ? running.employeeId
                : assignedIds.find(id => isHandover(id)) ?? assignedIds[0] ?? "E01";
            const emp = employee(primaryEmpId);
            const partnerId = assignedIds.find(id => id !== emp.id);
            const partner = partnerId ? employee(partnerId) : null;
            const isLive = running?.employeeId === emp.id;
            const ho = isHandover(emp.id);
            const coopCount = coop.stations.find(s => s.stationId === st.stationId)?.count ?? 0;

            const badgeCls = isLive ? "" : ho ? "is-amber" : "is-blue";
            const badgeTxt = isLive ? "远程在岗中" : ho ? "店长接管保底" : "待命";

            return `
              <article class="station-card">
                <div class="station-card-top">
                  <div class="station-name-group">
                    <span class="station-dot ${isLive ? "is-green" : ho ? "is-amber" : "is-blue"}" aria-hidden="true"></span>
                    <strong>${st.title}</strong>
                  </div>
                  <span class="badge-soft ${badgeCls}">${badgeTxt}</span>
                </div>
                <div class="station-card-mid">
                  <button type="button" class="station-emp-btn" data-open-staff="${emp.id}" title="查看 ${escapeHtml(emp.name)} 上岗控制台">
                    <b>${escapeHtml(emp.name)}（${emp.id}）</b>
                    ${partner ? `<span>· 搭档 ${escapeHtml(partner.name)}</span>` : ""}
                  </button>
                  <span class="station-coop-pill">协同 ${coopCount} 次</span>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderOverviewChartsRow(now: number): string {
  const weekly = computeWeeklyHoursSeries(state.assignments, state.sessions, state.handoverByEmployee, now);
  const totalRegMins = weekly.reduce((sum, d) => sum + d.regularMinutes, 0);
  const totalProtMins = weekly.reduce((sum, d) => sum + d.protectedMinutes, 0);
  const totalWeekMins = totalRegMins + totalProtMins;
  const activePeers = new Set(
    state.sessions.filter(s => workMinutes(s, now) > 0).map(s => s.employeeId),
  ).size;

  const maxDayHours = Math.max(
    6,
    Math.ceil(Math.max(...weekly.map(d => d.totalMinutes / 60), 5) / 2) * 2,
  );
  const plotLeft = 30;
  const plotRight = 436;
  const plotTop = 20;
  const plotBottom = 114;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  const step = plotW / 7;
  const barW = 24;

  const trendPts = weekly.map((pt, idx) => {
    const cx = Number((plotLeft + step * (idx + 0.5)).toFixed(1));
    const totH = Math.min(plotH, ((pt.totalMinutes / 60) / maxDayHours) * plotH);
    const cy = Number((plotBottom - totH).toFixed(1));
    return { cx, cy, totH, pt, idx };
  });

  const areaPath = [
    `M ${trendPts[0].cx} ${plotBottom}`,
    ...trendPts.map(p => `L ${p.cx} ${p.cy}`),
    `L ${trendPts[trendPts.length - 1].cx} ${plotBottom} Z`,
  ].join(" ");
  const polyPoints = trendPts.map(p => `${p.cx},${p.cy}`).join(" ");

  const coop = computeStationCoopSeries(state.robotCounts, state.customSpeechCounts);
  const calls = state.customerCalls || [];
  const handledCalls = calls.filter(c => c.status === "handled").length;
  const maxStationCount = Math.max(1, ...coop.stations.map(s => s.count));

  return `
    <section class="overview-charts-grid" aria-label="工时趋势与工位协同可视化图表">
      <article class="panel-box chart-card" id="overview-hours-chart-card" aria-labelledby="hours-chart-title">
        <div class="chart-card-head">
          <h2 id="hours-chart-title">7 日在岗与保底工时趋势</h2>
          <div class="chart-legend" aria-label="图表图例">
            <span class="legend-item"><i class="legend-dot is-green" aria-hidden="true"></i>常规 ${(totalRegMins / 60).toFixed(1)}h</span>
            <span class="legend-item"><i class="legend-dot is-amber" aria-hidden="true"></i>保底 ${(totalProtMins / 60).toFixed(1)}h</span>
            <span class="legend-item"><i class="legend-dot is-blue" aria-hidden="true"></i>趋势线</span>
          </div>
        </div>

        <div class="chart-kpi-inline">
          <div class="chart-stat">
            <div class="chart-stat-val">
              <strong class="chart-big-num">${(totalWeekMins / 60).toFixed(1)}</strong>
              <span class="kpi-unit">小时</span>
            </div>
            <span class="chart-stat-label">周核定总工时</span>
          </div>
          <div class="chart-stat">
            <div class="chart-stat-val">
              <strong class="chart-big-num is-amber-num">${(totalProtMins / 60).toFixed(1)}</strong>
              <span class="kpi-unit">小时</span>
            </div>
            <span class="chart-stat-label">Alt+H 保底零扣罚</span>
          </div>
          <div class="chart-stat">
            <div class="chart-stat-val">
              <strong class="chart-big-num is-blue-num">${activePeers}</strong>
              <span class="kpi-unit">位</span>
            </div>
            <span class="chart-stat-label">已出勤计薪同胞</span>
          </div>
        </div>

        <div class="chart-svg-wrap" data-art="1">
          <svg class="tally-svg" viewBox="0 0 448 140" role="img" aria-label="周一至周日在岗工时与保底工时柱状面积趋势图">
            <defs>
              <linearGradient id="tallyHoursAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="var(--blue-accent)" stop-opacity="0.18"/>
                <stop offset="100%" stop-color="var(--blue-accent)" stop-opacity="0.01"/>
              </linearGradient>
            </defs>
            <line x1="${plotLeft}" y1="${plotTop}" x2="${plotRight}" y2="${plotTop}" stroke="var(--chart-grid)" stroke-dasharray="3 3" stroke-width="1"/>
            <line x1="${plotLeft}" y1="${(plotTop + plotBottom) / 2}" x2="${plotRight}" y2="${(plotTop + plotBottom) / 2}" stroke="var(--chart-grid)" stroke-dasharray="3 3" stroke-width="1"/>
            <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="var(--line)" stroke-width="1"/>

            <text x="24" y="${plotTop + 3}" text-anchor="end" class="svg-axis-txt">${maxDayHours}h</text>
            <text x="24" y="${(plotTop + plotBottom) / 2 + 3}" text-anchor="end" class="svg-axis-txt">${maxDayHours / 2}h</text>
            <text x="24" y="${plotBottom + 3}" text-anchor="end" class="svg-axis-txt">0h</text>

            <path d="${areaPath}" fill="url(#tallyHoursAreaGrad)"/>

            ${trendPts
              .map(({ cx, totH, pt, idx }) => {
                const bx = Number((cx - barW / 2).toFixed(1));
                const regH = Math.min(plotH, ((pt.regularMinutes / 60) / maxDayHours) * plotH);
                const protH = Math.min(plotH - regH, ((pt.protectedMinutes / 60) / maxDayHours) * plotH);
                const regY = Number((plotBottom - regH).toFixed(1));
                const protY = Number((plotBottom - regH - protH).toFixed(1));
                const valY = Math.max(12, Number((plotBottom - totH - 6).toFixed(1)));
                const isSel = idx === selectedDay;
                return `
                  <g>
                    <rect x="${bx}" y="${plotTop}" width="${barW}" height="${plotH}" rx="4" fill="var(--surface-subtle)"/>
                    ${
                      regH > 0
                        ? `<rect x="${bx}" y="${regY}" width="${barW}" height="${Number(regH.toFixed(1))}" rx="4" fill="var(--green-bar)" fill-opacity="${isSel ? "0.96" : "0.78"}"/>`
                        : ""
                    }
                    ${
                      protH > 0
                        ? `<rect x="${bx}" y="${protY}" width="${barW}" height="${Number(protH.toFixed(1))}" rx="4" fill="var(--amber-bar)"/>`
                        : ""
                    }
                    <text x="${cx}" y="${valY}" text-anchor="middle" class="svg-val-txt">${(pt.totalMinutes / 60).toFixed(1)}</text>
                    <text x="${cx}" y="132" text-anchor="middle" class="svg-day-txt ${isSel ? "is-active" : ""}">${pt.dayLabel}</text>
                  </g>
                `;
              })
              .join("")}

            <polyline points="${polyPoints}" fill="none" stroke="var(--blue-accent)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
            ${trendPts
              .map(
                p =>
                  `<circle cx="${p.cx}" cy="${p.cy}" r="2.8" fill="var(--card)" stroke="var(--blue-accent)" stroke-width="1.75"/>`,
              )
              .join("")}
          </svg>
        </div>
      </article>

      <article class="panel-box chart-card" id="overview-robot-chart-card" aria-labelledby="robot-chart-title">
        <div class="chart-card-head">
          <h2 id="robot-chart-title">三工位机器人今日协同分布</h2>
          <span class="badge-soft is-blue">累计 ${coop.totalCount} 次</span>
        </div>

        <div class="chart-kpi-inline">
          <div class="chart-stat">
            <div class="chart-stat-val">
              <strong class="chart-big-num is-green-num">${coop.totalCount}</strong>
              <span class="kpi-unit">次</span>
            </div>
            <span class="chart-stat-label">双端语音协同</span>
          </div>
          <div class="chart-stat">
            <div class="chart-stat-val">
              <strong class="chart-big-num is-blue-num">${handledCalls} / ${calls.length}</strong>
              <span class="kpi-unit">单</span>
            </div>
            <span class="chart-stat-label">顾客呼叫已响应</span>
          </div>
        </div>

        <div class="chart-svg-wrap" data-art="1">
          <svg class="tally-svg" viewBox="0 0 336 140" role="img" aria-label="三工位机器人今日协同分布迷你条形图">
            ${coop.stations
              .map((st, idx) => {
                const rowY = 10 + idx * 45;
                const barWFull = 336;
                const fillW =
                  st.count > 0 ? Math.max(14, Math.round((st.count / maxStationCount) * barWFull)) : 0;
                const fillTone =
                  st.tone === "green"
                    ? "var(--green-bar)"
                    : st.tone === "blue"
                      ? "var(--blue-accent)"
                      : "var(--amber-bar)";
                return `
                  <g>
                    <text x="0" y="${rowY + 11}" class="svg-row-title">${st.title}</text>
                    <text x="${barWFull}" y="${rowY + 11}" text-anchor="end" class="svg-row-meta">${st.count} 次 · ${st.sharePercent}%</text>
                    <rect x="0" y="${rowY + 19}" width="${barWFull}" height="10" rx="5" fill="var(--surface-subtle)" stroke="var(--line)" stroke-width="0.8"/>
                    ${
                      fillW > 0
                        ? `<rect x="0" y="${rowY + 19}" width="${fillW}" height="10" rx="5" fill="${fillTone}"/>`
                        : ""
                    }
                  </g>
                `;
              })
              .join("")}
          </svg>
        </div>
      </article>
    </section>
  `;
}

function renderOverviewView(now: number): string {
  const pool = getSchedulePool();
  const totalMinutes = state.sessions.reduce((n, s) => n + workMinutes(s, now), 0);
  const totalCents = pool.reduce((n, e) => n + settlementCents(e, state.sessions, now), 0);
  const covered = new Set(state.assignments.map(a => a.shiftId)).size;
  const dayShifts = SHIFTS.filter(s => s.day === selectedDay);
  const recentLogs = state.logs.slice(0, 4);

  return `
    ${renderStationDutyStrip()}
    ${renderPendingSwapRequestsBanner()}

    <section class="kpi-strip" aria-label="核心运营指标">
      <div class="kpi-cell">
        <div class="kpi-head">
          <span class="kpi-label">本周排班人次</span>
          <button type="button" class="kpi-jump" data-goto-view="schedule">排班表</button>
        </div>
        <div class="kpi-val-row">
          <strong class="kpi-num" id="live-assigned">${state.assignments.length} / 42</strong>
          <span class="kpi-unit">人次</span>
        </div>
        <span class="kpi-foot">每日限 1 班</span>
      </div>
      <div class="kpi-cell">
        <div class="kpi-head">
          <span class="kpi-label">岗位满编覆盖</span>
          <button type="button" class="kpi-jump" data-goto-view="schedule">查矩阵</button>
        </div>
        <div class="kpi-val-row">
          <strong class="kpi-num" id="live-covered">${covered} / 21</strong>
          <span class="kpi-unit">班次</span>
        </div>
        <span class="kpi-foot">三工位双人编</span>
      </div>
      <div class="kpi-cell">
        <div class="kpi-head">
          <span class="kpi-label">本周累计计薪工时</span>
          <button type="button" class="kpi-jump" data-goto-view="staff">上岗台</button>
        </div>
        <div class="kpi-val-row">
          <strong class="kpi-num" id="live-hours">${hoursLabel(totalMinutes)}</strong>
          <span class="kpi-unit">小时</span>
        </div>
        <span class="kpi-foot">常规 + 保底</span>
      </div>
      <div class="kpi-cell">
        <div class="kpi-head">
          <span class="kpi-label">本周预计实发总额</span>
          <button type="button" class="kpi-jump" data-goto-view="payroll">结算单</button>
        </div>
        <div class="kpi-val-row">
          <strong class="kpi-num" id="live-total-pay">${money(totalCents)}</strong>
        </div>
        <span class="kpi-foot">零扣罚折算</span>
      </div>
    </section>

    ${renderOverviewChartsRow(now)}

    <div class="overview-grid">
      <section class="panel-box" aria-labelledby="today-duty-title">
        <div class="panel-head">
          <div class="panel-title-group">
            <h2 id="today-duty-title">${DAYS[selectedDay]} 3 班次值守速览</h2>
          </div>
          <div class="day-pill-bar" role="group" aria-label="切换速览星期">
            ${DAYS.map(
              (d, idx) =>
                `<button type="button" class="pill-btn ${idx === selectedDay ? "is-on" : ""}" data-overview-day="${idx}" aria-pressed="${idx === selectedDay}">${d}</button>`,
            ).join("")}
          </div>
        </div>

        <div class="today-shifts">
          ${dayShifts
            .map(s => {
              const assigned = state.assignments.filter(a => a.shiftId === s.id);
              return `
                <div class="today-shift-row">
                  <div class="ts-meta">
                    <strong>${shiftPeriodName(s)} · ${s.role}</strong>
                    <span>${minutesLabel(s.start)}–${minutesLabel(s.end)}</span>
                  </div>
                  <div class="ts-staff-list">
                    ${
                      assigned.length
                        ? assigned
                            .map(a => {
                              const emp = employee(a.employeeId);
                              const ready = trained(emp.id);
                              const ho = isHandover(emp.id);
                              const stateCls = ho ? "is-handover" : ready ? "" : "is-untrained";
                              return `<button type="button" class="staff-tag-btn ${stateCls}" data-open-staff="${emp.id}" title="打开 ${escapeHtml(emp.name)} 的个人上岗控制台"><b>${escapeHtml(emp.name)}</b><span>${ho ? "店长接管" : ready ? "已就绪" : "待培训"}</span></button>`;
                            })
                            .join("")
                        : `<span class="toolbar-meta">当前空缺 2 人</span>`
                    }
                  </div>
                  <button type="button" class="btn-ghost" data-jump-shift="${s.id}">调班</button>
                </div>
              `;
            })
            .join("")}
        </div>

        <div class="quick-entry-bar" aria-label="快捷业务入口">
          <button type="button" class="btn-tint" data-goto-add-staff="1">+ 新增同胞员工</button>
          <button type="button" class="btn-ghost" data-goto-view="schedule">打开 7 日排班矩阵</button>
          <button type="button" class="btn-ghost" data-goto-view="payroll">查看工时薪资拆解</button>
        </div>
      </section>

      <section class="panel-box" aria-labelledby="recent-logs-title">
        <div class="panel-head">
          <div class="panel-title-group">
            <h2 id="recent-logs-title">双端实时协同日志</h2>
          </div>
          <button type="button" class="btn-link" data-goto-view="voice">全部 (${state.logs.length})</button>
        </div>
        <div class="log-list">
          ${recentLogs
            .map(item => {
              const badgeTone =
                item.kind === "handover"
                  ? "is-amber"
                  : item.kind === "voice" || item.kind === "schedule"
                    ? "is-blue"
                    : "is-neutral";
              return `
              <article class="log-item">
                <div class="log-item-top">
                  <span class="badge-soft ${badgeTone}">${escapeHtml(item.tag)}</span>
                  <span class="log-time">${formatLogTime(item.at)}</span>
                </div>
                <p class="log-text">${escapeHtml(item.text)}</p>
              </article>
            `;
            })
            .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderScheduleDrawer(): string {
  if (!scheduleDrawerOpen || !selectedShiftId) return "";
  const targetShift = shift(selectedShiftId);
  const assignedInShift = state.assignments.filter(a => a.shiftId === targetShift.id);
  const focusedInShift = assignedInShift.find(a => a.employeeId === selectedEmployee);
  const currentEmp = focusedInShift ? employee(focusedInShift.employeeId) : null;
  const pool = getSchedulePool();

  // Strictly compliant candidates: match role skill + personal availability window + NOT scheduled on targetShift.day
  const compliantCandidates = findCompliantSwapCandidates(
    pool,
    state.assignments,
    state.trained,
    targetShift.id,
    currentEmp?.id,
  );

  const shiftCountMap = new Map<string, number>(pool.map(e => [e.id, 0]));
  for (const a of state.assignments) {
    shiftCountMap.set(a.employeeId, (shiftCountMap.get(a.employeeId) || 0) + 1);
  }

  const dayWinText = (emp: Employee) => {
    const wins = emp.availability[targetShift.day] || [];
    return wins.length ? wins.map(w => `${minutesLabel(w.start)}–${minutesLabel(w.end)}`).join("、") : "本日休息";
  };

  return `
    <aside class="shift-drawer" role="region" aria-labelledby="drawer-title">
      <div class="drawer-head">
        <div>
          <h2 id="drawer-title">${DAYS[targetShift.day]} · ${shiftPeriodName(targetShift)}（${targetShift.role}）</h2>
          <p>${minutesLabel(targetShift.start)}–${minutesLabel(targetShift.end)}</p>
        </div>
        <button type="button" class="btn-ghost" id="close-shift-drawer" aria-label="关闭可排班候选人替换面板">关闭</button>
      </div>

      ${
        currentEmp
          ? `
          <div class="drawer-detail-list">
            <div class="drawer-detail-row"><span>当前槽位同胞</span><b>${escapeHtml(currentEmp.name)}（${currentEmp.id}）</b></div>
            <div class="drawer-detail-row"><span>适配岗位</span><span>${currentEmp.roles.join(" · ")}</span></div>
            <div class="drawer-detail-row"><span>${DAYS[targetShift.day]}可排时段</span><span>${dayWinText(currentEmp)}</span></div>
            <div class="drawer-detail-row"><span>培训状态</span><span>${trained(currentEmp.id) ? "必修已就绪" : "待完成培训"}</span></div>
          </div>
          <div class="console-btn-row">
            <button type="button" class="btn-tint" id="drawer-quick-cover">一键智能顶班</button>
            <button type="button" class="btn-ghost" data-open-staff="${currentEmp.id}">个人档案台</button>
            <button type="button" class="btn-ghost" data-remove-slot="${targetShift.id}:${currentEmp.id}">移出本班</button>
          </div>
        `
          : `
          <p class="toolbar-meta">选择符合排班条件的同胞排入：</p>
        `
      }

      <div class="drawer-swap-box">
        <label for="manual-swap-select">${currentEmp ? `将「${escapeHtml(currentEmp.name)}」替换为符合排班条件的候选人：` : "选择符合排班条件的同胞排入本班："}</label>
        <div class="command-row">
          <select id="manual-swap-select" class="select-ctrl">
            ${compliantCandidates
              .map(c => {
                const cnt = shiftCountMap.get(c.id) || 0;
                return `<option value="${c.id}">${escapeHtml(c.name)} (${c.id}) · ${trained(c.id) ? "已训" : "待训"} · 周排${cnt}班 · 当日空闲</option>`;
              })
              .join("")}
          </select>
          <button type="button" class="btn-ghost" id="confirm-manual-swap" ${compliantCandidates.length === 0 ? "disabled" : ""}>确认替换</button>
        </div>

        <div class="candidate-list" aria-label="可排班候选同胞列表">
          ${
            compliantCandidates.length
              ? compliantCandidates
                  .slice(0, 8)
                  .map(c => {
                    const cnt = shiftCountMap.get(c.id) || 0;
                    return `
                      <div class="candidate-row">
                        <div class="candidate-meta">
                          <b>${escapeHtml(c.name)} <span class="emp-id-tag">${c.id}</span></b>
                          <small>${trained(c.id) ? "已训就绪" : "待培训"} · 周排 ${cnt} 班 · 当日未排班</small>
                        </div>
                        <button type="button" class="btn-ghost" data-direct-swap="${c.id}">${currentEmp ? "换TA上岗" : "排入本班"}</button>
                      </div>
                    `;
                  })
                  .join("")
              : `<p class="toolbar-meta">当日暂无其他同时满足该时段与岗位技能的空闲同胞。</p>`
          }
        </div>
      </div>
    </aside>
  `;
}

function renderScheduleView(): string {
  const rowDefs: { code: "M" | "A" | "E"; label: string; time: string; role: Role; rowIdx: number }[] = [
    { code: "M", label: "上午班", time: "09:00–12:00", role: "点单引导", rowIdx: 0 },
    { code: "A", label: "下午班", time: "12:00–17:00", role: "出品协助", rowIdx: 1 },
    { code: "E", label: "晚间班", time: "17:00–21:00", role: "顾客陪伴", rowIdx: 2 },
  ];
  const visibleRows = scheduleRoleFilter === "ALL" ? rowDefs : rowDefs.filter(r => r.role === scheduleRoleFilter);
  const covered = new Set(state.assignments.map(a => a.shiftId)).size;

  return `
    ${renderPendingSwapRequestsBanner()}

    <div class="schedule-compact" aria-label="快捷排班">
      <select aria-label="岗位筛选" id="schedule-role">${['ALL', ...ROLES].map(role=>'<option value="'+role+'" '+(scheduleRoleFilter===role?'selected':'')+'>'+(role==='ALL'?'全部岗位':role)+'</option>').join('')}</select>
      <button class="btn-tint" data-sched-action="auto-schedule">排班</button>
      <button class="btn-ghost" data-sched-action="quick-cover">顶班</button>
      <details><summary>更多</summary><div><button class="btn-ghost" data-sched-action="export-schedule-csv-btn">导出 CSV</button><button class="btn-ghost" data-sched-action="reset-roster">清空重排</button></div></details>
    </div>
    <div class="toolbar-single" role="region" aria-label="排班操作工具栏">
      <div class="toolbar-group" role="group" aria-label="按岗位筛选排班行">
        ${(["ALL", ...ROLES] as const)
          .map(
            r =>
              `<button type="button" class="pill-btn ${scheduleRoleFilter === r ? "is-on" : ""}" data-sched-role="${r}" aria-pressed="${scheduleRoleFilter === r}">${r === "ALL" ? "全部岗位 (21)" : r}</button>`,
          )
          .join("")}
        <span class="toolbar-meta">已排 ${state.assignments.length} / 42 人次 · 覆盖 ${covered} / 21 班次</span>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn-tint" id="auto-schedule">一键公平排班</button>
        <button type="button" class="btn-ghost" id="quick-cover">一键智能顶班</button>
        <button type="button" class="btn-ghost" id="export-schedule-csv-btn">导出本周排班表 CSV</button>
        <button type="button" class="btn-ghost" id="reset-roster">清空重排</button>
      </div>
    </div>

    <div class="schedule-workspace ${scheduleDrawerOpen && selectedShiftId ? "has-drawer" : ""}">
      <div>
        <div class="table-scroll" tabindex="0" role="region" aria-label="周一至周日排班矩阵表">
          <table class="roster">
            <thead>
              <tr>
                <th scope="col">班次 / 时段</th>
                ${DAYS.map((d, i) => `<th scope="col" class="${i === selectedDay ? "is-today" : ""}">${d}<small>${12 + i}日</small></th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${visibleRows
                .map(
                  row => `
                  <tr>
                    <th scope="row">
                      <span>${row.label}</span>
                      <small>${row.time}</small>
                      <em>${row.role}</em>
                    </th>
                    ${DAYS.map((_, day) => {
                      const s = SHIFTS[day * 3 + row.rowIdx];
                      const assigned = state.assignments.filter(a => a.shiftId === s.id);
                      const slotsHtml = assigned
                        .map(a => {
                          const emp = employee(a.employeeId);
                          const pulseKey = `${s.id}:${emp.id}`;
                          const isCurrent = scheduleDrawerOpen && selectedShiftId === s.id && selectedEmployee === emp.id;
                          const isSwapped = swappedPulseKey === pulseKey;
                          const ho = isHandover(emp.id);
                          const statusTxt = ho ? "接管" : "调班";
                          return `
                            <button type="button"
                              class="shift-block ${trained(emp.id) ? "" : "needs-training"} ${isCurrent ? "is-selected" : ""} ${isSwapped ? "is-swapped" : ""}"
                              data-focus-key="shift-${s.id}-${emp.id}"
                              data-shift-open="${s.id}"
                              data-emp-open="${emp.id}"
                              aria-pressed="${isCurrent}"
                              aria-label="${DAYS[day]}${row.label}${s.role}，${escapeHtml(emp.name)}，点击打开可排班候选人替换面板">
                              <span class="shift-block-top"><b>${escapeHtml(emp.name)}</b><i>${statusTxt}</i></span>
                              <span class="shift-block-sub">${escapeHtml(emp.commPref || s.role)}</span>
                            </button>
                          `;
                        })
                        .join("");
                      const missingCount = Math.max(0, s.needed - assigned.length);
                      const emptyBtn =
                        missingCount > 0
                          ? `<button type="button" class="empty-shift" data-focus-key="empty-${s.id}" data-shift-empty="${s.id}">+ 排入同胞 (${missingCount}空位)</button>`
                          : "";
                      return `<td class="${day === selectedDay ? "is-today" : ""}">${slotsHtml}${emptyBtn}</td>`;
                    }).join("")}
                  </tr>
                `,
                )
                .join("")}
            </tbody>
          </table>
        </div>

        <div class="mobile-day-tabs" role="tablist" aria-label="选择排班星期">
          ${DAYS.map(
            (d, idx) =>
              `<button type="button" role="tab" aria-selected="${idx === selectedDay}" class="${idx === selectedDay ? "is-on" : ""}" data-sched-day="${idx}">${d}</button>`,
          ).join("")}
        </div>
        <div class="mobile-roster">
          ${visibleRows
            .map(row => {
              const s = SHIFTS[selectedDay * 3 + row.rowIdx];
              const assigned = state.assignments.filter(a => a.shiftId === s.id);
              return `
                <article class="mobile-shift-card">
                  <div class="mobile-shift-head">
                    <strong>${DAYS[selectedDay]} · ${row.label}（${row.role}）</strong>
                    <span class="toolbar-meta">${row.time}</span>
                  </div>
                  ${assigned
                    .map(a => {
                      const emp = employee(a.employeeId);
                      return `
                        <button type="button" class="shift-block ${trained(emp.id) ? "" : "needs-training"}" data-shift-open="${s.id}" data-emp-open="${emp.id}">
                          <span class="shift-block-top"><b>${escapeHtml(emp.name)}（${emp.id}）</b><i>调班</i></span>
                          <span class="shift-block-sub">${escapeHtml(emp.commPref || s.role)}</span>
                        </button>
                      `;
                    })
                    .join("")}
                  ${
                    assigned.length < s.needed
                      ? `<button type="button" class="empty-shift" data-shift-empty="${s.id}">+ 手动排入员工 (${s.needed - assigned.length}空位)</button>`
                      : ""
                  }
                </article>
              `;
            })
            .join("")}
        </div>
      </div>

      ${renderScheduleDrawer()}
    </div>
  `;
}

function renderAddStaffModal(): string {
  if (!addStaffOpen) return "";
  return `
    <section class="add-staff-card" aria-labelledby="add-staff-title">
      <div class="panel-head">
        <div class="panel-title-group">
          <h2 id="add-staff-title">新增同胞员工档案</h2>
        </div>
        <button type="button" class="btn-ghost" id="cancel-add-staff">收起表单</button>
      </div>
      <form id="add-staff-form" novalidate>
        <div class="form-grid">
          <div class="field-col">
            <label for="new-staff-name">员工姓名 *</label>
            <input id="new-staff-name" class="input-ctrl" type="text" autocomplete="off" placeholder="例如：陈向阳" value="${escapeHtml(draftStaffName)}">
          </div>
          <div class="field-col">
            <label for="new-staff-comm">无障碍沟通偏好</label>
            <select id="new-staff-comm" class="select-ctrl">
              ${COMM_PREFS.map(p => `<option value="${p}" ${draftStaffComm === p ? "selected" : ""}>${p}</option>`).join("")}
            </select>
          </div>
          <div class="field-col">
            <label for="new-staff-window">本人可工作时段</label>
            <select id="new-staff-window" class="select-ctrl">
              ${WINDOW_PRESETS.map(p => `<option value="${p.id}" ${draftStaffPreset === p.id ? "selected" : ""}>${p.label}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="form-grid">
          <div class="field-col">
            <span class="field-label">适配岗位（可多选）*</span>
            <div class="check-group">
              ${ROLES.map(
                r =>
                  `<label class="check-pill"><input type="checkbox" data-draft-role="${r}" ${draftStaffRoles.has(r) ? "checked" : ""}><span>${r}</span></label>`,
              ).join("")}
            </div>
          </div>
          <div class="field-col">
            <label for="new-staff-rate">计薪标准时薪</label>
            <select id="new-staff-rate" class="select-ctrl">
              ${[2400, 2550, 2700, 2850]
                .map(
                  c =>
                    `<option value="${c}" ${draftStaffRate === c ? "selected" : ""}>¥${(c / 100).toFixed(2)} / 小时</option>`,
                )
                .join("")}
            </select>
          </div>
          <div class="field-col">
            <span class="field-label">入职与排班联动</span>
            <div class="check-group">
              <label class="check-pill"><input type="checkbox" id="draft-trained-chk" ${draftStaffTrained ? "checked" : ""}><span>已完成必修培训</span></label>
              <label class="check-pill"><input type="checkbox" id="draft-autosched-chk" ${draftStaffAutoSchedule ? "checked" : ""}><span>立即参与排班</span></label>
            </div>
          </div>
        </div>

        <div class="field-col">
          <span class="field-label">每周可出勤星期</span>
          <div class="check-group">
            ${DAYS.map(
              (d, idx) =>
                `<label class="check-pill"><input type="checkbox" data-draft-day="${idx}" ${draftStaffDays.has(idx) ? "checked" : ""}><span>${d}</span></label>`,
            ).join("")}
          </div>
        </div>

        ${addStaffError ? `<p class="form-err" role="alert">${escapeHtml(addStaffError)}</p>` : ""}

        <div class="quick-entry-bar">
          <button type="submit" class="btn-tint" id="submit-add-staff">确认加入名册</button>
          <button type="button" class="btn-ghost" id="cancel-add-staff-bottom">取消</button>
        </div>
      </form>
    </section>
  `;
}

function renderSortableTh<K extends string>(
  tableId: "staff" | "payroll" | "voice",
  sort: TableSortState<K>,
  colKey: K,
  label: string,
  thClass = "",
): string {
  const ariaSort = ariaSortValue(sort, colKey);
  const arrow = sortArrowSymbol(sort, colKey);
  const isSorted = ariaSort !== "none";
  const curDesc =
    ariaSort === "ascending"
      ? "从小到大 ↑"
      : ariaSort === "descending"
        ? "从大到小 ↓"
        : "默认顺序 ↕";
  const nextDesc =
    ariaSort === "none"
      ? "从小到大 ↑"
      : ariaSort === "ascending"
        ? "从大到小 ↓"
        : "恢复默认 ↕";
  const cls = ["is-sortable", thClass].filter(Boolean).join(" ");
  return `
    <th scope="col" class="${cls}" aria-sort="${ariaSort}">
      <button type="button"
        class="th-sort-btn ${isSorted ? "is-sorted" : ""}"
        data-sort-table="${tableId}"
        data-sort-key="${colKey}"
        data-focus-key="sort-${tableId}-${colKey}"
        title="点击切换：从小到大 ↑ → 从大到小 ↓ → 恢复默认 ↕"
        aria-label="按${label}排序，当前${curDesc}，点击切换为${nextDesc}">
        <span class="th-sort-label">${label}</span>
        <span class="sort-arrow" aria-hidden="true">${arrow}</span>
      </button>
    </th>
  `;
}

function activityKindLabel(kind: ActivityLog["kind"]): string {
  switch (kind) {
    case "schedule":
      return "排班调度";
    case "handover":
      return "接管保底";
    case "staff":
      return "名册培训";
    case "payroll":
      return "工时薪资";
    case "voice":
      return "语音口令";
  }
}

const PAYROLL_COL_LABELS: Record<PayrollSortKey, string> = {
  id: "工号",
  name: "员工姓名",
  shifts: "本周班次",
  regular: "常规在岗工时",
  protected: "紧急接管保底",
  total: "合计计薪工时",
  trained: "培训状态",
  policy: "结算政策",
  rate: "计薪时薪",
  pay: "预计实发薪酬",
};

function renderStaffView(now: number): string {
  const allList = getAllEmployees();
  const running = activeSession();
  const q = staffSearch.trim().toLowerCase();
  const filtered = allList.filter(emp => {
    if (q) {
      const hay = `${emp.id} ${emp.name} ${emp.roles.join(" ")} ${emp.commPref || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (staffRoleFilter !== "ALL" && !emp.roles.includes(staffRoleFilter)) return false;
    if (staffStatusFilter === "READY" && !trained(emp.id)) return false;
    if (staffStatusFilter === "UNTRAINED" && trained(emp.id)) return false;
    if (staffStatusFilter === "HANDOVER" && !isHandover(emp.id)) return false;
    if (staffStatusFilter === "CUSTOM" && !emp.isCustom) return false;
    return true;
  });

  const enrichedStaff = filtered.map(emp => {
    const shiftCount = state.assignments.filter(a => a.employeeId === emp.id).length;
    const isRun = running?.employeeId === emp.id;
    const ho = isHandover(emp.id);
    const isTrained = trained(emp.id);
    const statusRank = isRun ? 3 : ho ? 2 : isTrained ? 1 : 0;
    return { emp, shiftCount, isRun, ho, isTrained, statusRank };
  });

  const sortedStaff = stableSortItems(enrichedStaff, staffTableSort, {
    name: (a, b) => compareZhText(a.emp.name, b.emp.name),
    roles: (a, b) => compareZhText(a.emp.roles.join(" · "), b.emp.roles.join(" · ")),
    commPref: (a, b) => compareZhText(a.emp.commPref || "读屏语音播报", b.emp.commPref || "读屏语音播报"),
    shifts: (a, b) => a.shiftCount - b.shiftCount,
    status: (a, b) => a.statusRank - b.statusRank,
  });

  const slice = paginate(sortedStaff, staffPage, staffPageSize);
  staffPage = slice.page;

  const current = employee(selectedEmployee);
  syncProfileEditorToEmployee(current.id);

  const runningForCurrent = running && running.employeeId === current.id ? running : undefined;
  const handoverInfo = state.handoverByEmployee?.[current.id];
  const empShifts = state.assignments.filter(a => a.employeeId === current.id);
  const empMins = employeeTotalMinutes(current.id, state.sessions, now);
  const empPay = settlementCents(current, state.sessions, now);
  const [c0, c1] = getCourseTuple(state, current.id);

  return `
    <div class="toolbar-single" role="region" aria-label="员工名册搜索与筛选">
      <div class="toolbar-group">
        <label for="staff-search" class="sr-only">搜索员工姓名或工号</label>
        <input id="staff-search" data-focus-key="staff-search" class="input-ctrl" type="search" placeholder="搜索姓名 / 工号 / 沟通偏好…" value="${escapeHtml(staffSearch)}">
        <label for="staff-role-filter" class="sr-only">按适配岗位筛选</label>
        <select id="staff-role-filter" class="select-ctrl">
          <option value="ALL" ${staffRoleFilter === "ALL" ? "selected" : ""}>全部适配岗位</option>
          ${ROLES.map(r => `<option value="${r}" ${staffRoleFilter === r ? "selected" : ""}>${r}</option>`).join("")}
        </select>
        <label for="staff-status-filter" class="sr-only">按培训与在岗状态筛选</label>
        <select id="staff-status-filter" class="select-ctrl">
          <option value="ALL" ${staffStatusFilter === "ALL" ? "selected" : ""}>全部状态 (${allList.length})</option>
          <option value="READY" ${staffStatusFilter === "READY" ? "selected" : ""}>已训就绪</option>
          <option value="UNTRAINED" ${staffStatusFilter === "UNTRAINED" ? "selected" : ""}>待完成培训</option>
          <option value="HANDOVER" ${staffStatusFilter === "HANDOVER" ? "selected" : ""}>店长接管保底中</option>
          <option value="CUSTOM" ${staffStatusFilter === "CUSTOM" ? "selected" : ""}>新增入档 (${state.customEmployees.length})</option>
        </select>
        <label for="staff-page-size" class="sr-only">每页显示人数</label>
        <select id="staff-page-size" class="select-ctrl">
          <option value="6" ${staffPageSize === 6 ? "selected" : ""}>每页 6 人</option>
          <option value="10" ${staffPageSize === 10 ? "selected" : ""}>每页 10 人</option>
        </select>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn-tint" id="open-add-staff-btn">${addStaffOpen ? "收起新增表单" : "+ 新增同胞员工"}</button>
      </div>
    </div>

    ${renderAddStaffModal()}

    <div class="staff-layout">
      <section aria-label="残疾人同胞员工分页名册">
        <div class="data-table-wrap">
          <table class="data-table" id="staff-data-table">
            <thead>
              <tr>
                ${renderSortableTh("staff", staffTableSort, "name", "姓名 / 工号", "col-emp-name")}
                ${renderSortableTh("staff", staffTableSort, "roles", "适配岗位")}
                ${renderSortableTh("staff", staffTableSort, "commPref", "无障碍偏好")}
                ${renderSortableTh("staff", staffTableSort, "shifts", "周排班", "num-col")}
                ${renderSortableTh("staff", staffTableSort, "status", "状态")}
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              ${
                slice.items.length
                  ? slice.items
                      .map(({ emp, shiftCount, isRun, ho, isTrained }) => {
                        const isCur = emp.id === current.id;
                        const badgeClass = isRun ? "" : ho ? "is-amber" : isTrained ? "is-neutral" : "is-amber";
                        const badgeLabel = isRun ? "在岗中" : ho ? "店长接管" : isTrained ? "已就绪" : "待培训";
                        return `
                          <tr class="${isCur ? "is-active-row" : ""}" data-staff-row="${emp.id}">
                            <td class="col-emp-name">
                              <div class="emp-name-cell">
                                <b>${escapeHtml(emp.name)}</b>
                                <span class="emp-id-tag">${emp.id}</span>
                                ${emp.isCustom ? `<span class="badge-soft is-blue">新入档</span>` : ""}
                              </div>
                            </td>
                            <td>${emp.roles.join(" · ")}</td>
                            <td>${escapeHtml(emp.commPref || "读屏语音播报")}</td>
                            <td class="num-col">${shiftCount} 班</td>
                            <td><span class="badge-soft ${badgeClass}">${badgeLabel}</span></td>
                            <td>
                              <button type="button" class="btn-ghost ${isCur ? "is-row-selected" : ""}" data-select-staff="${emp.id}" aria-pressed="${isCur}">
                                ${isCur ? "已选中" : "上岗台"}
                              </button>
                            </td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="6">没有符合当前搜索或筛选条件的员工档案。</td></tr>`
              }
            </tbody>
          </table>
          ${renderPaginationControls("staff", "员工名册分页导航", slice.page, slice.totalPages, slice.total, "位同胞")}
        </div>
      </section>

      <section class="console-card" aria-labelledby="console-person-title">
        <div class="console-person-head">
          <span class="person-avatar" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none"><circle cx="12" cy="8" r="3.4" fill="var(--blue-soft)" stroke="var(--blue-accent)" stroke-width="1.6"/><path d="M5.5 19c0-3.1 2.9-5.2 6.5-5.2s6.5 2.1 6.5 5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          </span>
          <div class="console-person-meta">
            <h2 id="console-person-title">${escapeHtml(current.name)}（${current.id}）档案与上岗台</h2>
            <p>${escapeHtml(current.commPref || "读屏语音播报")} · 周排 ${empShifts.length} 班 · ${empMins} 分钟（${money(empPay)}）</p>
          </div>
          <label for="employee-select" class="sr-only">快速切换控制台员工</label>
          <select id="employee-select" class="select-ctrl" style="width:auto">
            ${allList
              .map(e => `<option value="${e.id}" ${e.id === current.id ? "selected" : ""}>${escapeHtml(e.name)} (${e.id})</option>`)
              .join("")}
          </select>
        </div>

        <div class="console-subbox">
          <div class="console-subhead">
            <h3>1. 适配岗位与可工作时段</h3>
          </div>
          <div class="profile-edit-stack">
            <div class="check-group" role="group" aria-label="编辑适配岗位">
              ${ROLES.map(
                r =>
                  `<label class="check-pill"><input type="checkbox" data-edit-role="${r}" ${editEmpRoles.has(r) ? "checked" : ""}><span>${r}</span></label>`,
              ).join("")}
            </div>
            <div class="check-group" role="group" aria-label="编辑可工作星期">
              ${DAYS.map(
                (d, idx) =>
                  `<label class="check-pill"><input type="checkbox" data-edit-day="${idx}" ${editEmpDays.has(idx) ? "checked" : ""}><span>${d}</span></label>`,
              ).join("")}
            </div>
            <div class="command-row">
              <label for="edit-staff-window" class="sr-only">可工作时段模板</label>
              <select id="edit-staff-window" class="select-ctrl" style="flex:1">
                ${WINDOW_PRESETS.map(
                  p => `<option value="${p.id}" ${editEmpPreset === p.id ? "selected" : ""}>${p.label}</option>`,
                ).join("")}
              </select>
              <button type="button" class="btn-ghost" id="save-staff-profile-btn">保存档案修改</button>
            </div>
          </div>
        </div>

        <div class="console-subbox">
          <div class="console-subhead">
            <h3>2. 必修无障碍培训打卡</h3>
            <span>${Number(c0) + Number(c1)} / 2 已完成</span>
          </div>
          <div class="course-row"><span>《机器人吧台远程连接规范》 · 8 分钟</span><span>${c0 ? "已完成" : "待打卡"}</span></div>
          <div class="course-row"><span>《无障碍顾客沟通与应急呼叫》 · 12 分钟</span><span>${c1 ? "已完成" : "待打卡"}</span></div>
          <div class="console-btn-row" style="margin-top:8px">
            <button type="button" class="btn-ghost" id="training-check">
              ${trained(current.id) ? "重置为待培训" : "完成必修培训打卡"}
            </button>
            <button type="button" class="btn-ghost" data-enter-barista="${current.id}">进入TA的大卡专页</button>
          </div>
        </div>

        <div class="console-subbox">
          <div class="console-subhead">
            <h3>3. 秒级远程上岗计时与紧急接管</h3>
            <span>${empShifts.length ? empShifts.map(a => `${DAYS[shift(a.shiftId).day]}${shiftPeriodName(shift(a.shiftId))}`).join(" / ") : "可随时打卡计时"}</span>
          </div>
          <div class="timer-readout">
            <span>${handoverInfo ? "店长接管保底锁定中" : runningForCurrent ? "实时跳秒计时中" : "本次计时读数"}</span>
            <strong id="live-timer">${runningForCurrent ? formatElapsed(runningForCurrent.startedAt, now) : "00:00"}</strong>
          </div>
          ${
            offlineGuardMessage
              ? `<div class="inline-recovery-row" style="margin-bottom:8px"><span class="inline-recovery-dot" aria-hidden="true"></span><span class="inline-recovery-text">${escapeHtml(offlineGuardMessage)}</span><button type="button" id="dismiss-recovery-btn" class="inline-recovery-close" aria-label="关闭断网续计提示">知道了</button></div>`
              : ""
          }
          <div class="console-btn-row">
            <button type="button" class="btn-tint" id="clock-in" ${!trained(current.id) || Boolean(runningForCurrent) ? "disabled" : ""}>
              ${handoverInfo ? "恢复并开始计时" : "开始上岗"}
            </button>
            <button type="button" class="btn-ghost" id="clock-pause" ${!runningForCurrent ? "disabled" : ""}>暂停记账</button>
            <button type="button" class="btn-ghost" id="clock-out" ${!runningForCurrent ? "disabled" : ""}>结束上岗</button>
            <button type="button" class="btn-ghost" id="demo-session">试算 90 分钟</button>
          </div>
          <div class="console-btn-row" style="margin-top:8px">
            ${
              handoverInfo
                ? `<button type="button" class="btn-ghost" id="resume-remote">恢复远程操控 (Alt+R)</button>`
                : `<button type="button" class="btn-amber" id="handover-btn">店长紧急接管 (Alt+H)</button>`
            }
            <button type="button" class="btn-ghost" id="netdrop-btn">断网保护检查</button>
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderPayrollView(now: number): string {
  const allList = getAllEmployees();
  const q = payrollSearch.trim().toLowerCase();

  const fullRows = buildPayrollRowItems(allList, now);
  let storeRegularMins = 0;
  let storeProtectedMins = 0;
  let storeTotalCents = 0;
  for (const row of fullRows) {
    storeRegularMins += row.split.regularMinutes;
    storeProtectedMins += row.split.protectedMinutes;
    storeTotalCents += row.payCents;
  }

  const filteredRows = fullRows.filter(item => {
    if (!q) return true;
    return `${item.emp.id} ${item.emp.name} ${item.emp.roles.join(" ")}`.toLowerCase().includes(q);
  });

  const sortedRows = stableSortItems(filteredRows, payrollTableSort, PAYROLL_COMPARATORS);
  const slice = paginate(sortedRows, payrollPage, PAYROLL_PAGE_SIZE);
  payrollPage = slice.page;

  const storeTotalMins = storeRegularMins + storeProtectedMins;
  const activeSortToken =
    payrollTableSort.key && payrollTableSort.dir !== "none"
      ? `${payrollTableSort.key}:${payrollTableSort.dir}`
      : "none";
  const presetTokens = new Set(["none", "total:desc", "total:asc", "pay:desc", "pay:asc", "id:asc"]);
  const hasCustomHeaderSort = !presetTokens.has(activeSortToken) && payrollTableSort.key !== null;

  return `
    <section class="kpi-strip" aria-label="工时拆解与薪资汇总指标">
      <div class="kpi-cell">
        <span class="kpi-label">常规在岗工时</span>
        <div class="kpi-val-row"><strong class="kpi-num">${(storeRegularMins / 60).toFixed(2)}</strong><span class="kpi-unit">小时（${storeRegularMins} 分钟）</span></div>
        <span class="kpi-foot">远程打卡累计</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">紧急接管保底工时</span>
        <div class="kpi-val-row"><strong class="kpi-num">${(storeProtectedMins / 60).toFixed(2)}</strong><span class="kpi-unit">小时（${storeProtectedMins} 分钟）</span></div>
        <span class="kpi-foot">Alt+H 零扣罚</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">合计计薪工时</span>
        <div class="kpi-val-row"><strong class="kpi-num" id="live-hours">${(storeTotalMins / 60).toFixed(2)}</strong><span class="kpi-unit">小时（常规+保底）</span></div>
        <span class="kpi-foot">共 ${storeTotalMins} 分钟</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">预计实发薪资总额</span>
        <div class="kpi-val-row"><strong class="kpi-num" id="live-total-pay">${money(storeTotalCents)}</strong></div>
        <span class="kpi-foot">分钟级折算</span>
      </div>
    </section>

    <div class="toolbar-single" role="region" aria-label="薪资结算筛选排序与导出">
      <div class="toolbar-group">
        <label for="payroll-search" class="sr-only">搜索员工薪资明细</label>
        <input id="payroll-search" data-focus-key="payroll-search" class="input-ctrl" type="search" placeholder="搜索员工姓名 / 工号 / 岗位…" value="${escapeHtml(payrollSearch)}">
        <label for="payroll-sort" class="sr-only">薪资表排序方式</label>
        <select id="payroll-sort" class="select-ctrl">
          <option value="none" ${activeSortToken === "none" ? "selected" : ""}>默认名册顺序</option>
          <option value="total:asc" ${activeSortToken === "total:asc" ? "selected" : ""}>按合计计薪工时：从小到大 ↑</option>
          <option value="total:desc" ${activeSortToken === "total:desc" ? "selected" : ""}>按合计计薪工时：从大到小 ↓</option>
          <option value="pay:asc" ${activeSortToken === "pay:asc" ? "selected" : ""}>按预计实发薪酬：从小到大 ↑</option>
          <option value="pay:desc" ${activeSortToken === "pay:desc" ? "selected" : ""}>按预计实发薪酬：从大到小 ↓</option>
          <option value="id:asc" ${activeSortToken === "id:asc" ? "selected" : ""}>按员工工号：从小到大 ↑</option>
          ${
            hasCustomHeaderSort && payrollTableSort.key
              ? `<option value="${activeSortToken}" selected>表头排序：${PAYROLL_COL_LABELS[payrollTableSort.key]}（${payrollTableSort.dir === "asc" ? "从小到大 ↑" : "从大到小 ↓"}）</option>`
              : ""
          }
        </select>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn-tint" id="export-csv-btn">导出结算表 (.csv)</button>
      </div>
    </div>

    <div class="data-table-wrap">
      <table class="data-table" id="payroll-data-table">
        <thead>
          <tr>
            ${renderSortableTh("payroll", payrollTableSort, "id", "工号")}
            ${renderSortableTh("payroll", payrollTableSort, "name", "员工姓名", "col-emp-name")}
            ${renderSortableTh("payroll", payrollTableSort, "shifts", "本周班次", "num-col")}
            ${renderSortableTh("payroll", payrollTableSort, "regular", "常规在岗工时", "num-col")}
            ${renderSortableTh("payroll", payrollTableSort, "protected", "紧急接管保底", "num-col")}
            ${renderSortableTh("payroll", payrollTableSort, "total", "合计计薪工时", "num-col")}
            ${renderSortableTh("payroll", payrollTableSort, "trained", "培训状态")}
            ${renderSortableTh("payroll", payrollTableSort, "policy", "结算政策")}
            ${renderSortableTh("payroll", payrollTableSort, "rate", "计薪时薪", "num-col")}
            ${renderSortableTh("payroll", payrollTableSort, "pay", "预计实发薪酬", "num-col")}
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          ${
            slice.items.length
              ? slice.items
                  .map(
                    ({ emp, shiftCount, split, payCents, ho, isTrained }) => `
                    <tr data-payroll-row="${emp.id}">
                      <td class="emp-id-tag">${emp.id}</td>
                      <td class="col-emp-name">
                        <div class="emp-name-cell">
                          <b>${escapeHtml(emp.name)}</b>
                          ${emp.isCustom ? `<span class="badge-soft is-blue">新入档</span>` : ""}
                        </div>
                      </td>
                      <td class="num-col">${shiftCount}</td>
                      <td class="num-col">${(split.regularMinutes / 60).toFixed(2)} h</td>
                      <td class="num-col">${split.protectedMinutes > 0 ? `${(split.protectedMinutes / 60).toFixed(2)} h` : "0.00 h"}</td>
                      <td class="num-col"><b>${(split.totalMinutes / 60).toFixed(2)} h</b></td>
                      <td><span class="badge-soft ${isTrained ? "is-neutral" : "is-amber"}">${isTrained ? "已就绪" : "待培训"}</span></td>
                      <td><span class="badge-soft ${ho ? "is-amber" : "is-neutral"}">${ho ? "接管0扣罚保底" : "常规全额计薪"}</span></td>
                      <td class="num-col">${money(emp.rateCents)}/h</td>
                      <td class="num-col"><b>${money(payCents)}</b></td>
                      <td>
                        <div class="toolbar-group">
                          <button type="button" class="btn-ghost" data-add-30="${emp.id}">试算 30 分钟</button>
                          <button type="button" class="btn-link" data-open-staff="${emp.id}">档案台</button>
                        </div>
                      </td>
                    </tr>
                  `,
                  )
                  .join("")
              : `<tr><td colspan="11">没有符合筛选条件的薪资结算记录。</td></tr>`
          }
        </tbody>
      </table>
      ${renderPaginationControls("payroll", "薪资结算分页导航", slice.page, slice.totalPages, slice.total, "行明细")}
    </div>
  `;
}

function renderVoiceView(): string {
  const quickCapsules = [
    { label: "帮安然申请代班", cmd: "帮安然申请代班" },
    { label: "播报今日薪资汇总", cmd: "播报今日薪资汇总" },
    { label: "导出排班表", cmd: "导出排班表" },
    { label: "导出薪资单", cmd: "导出薪资单" },
    { label: "给思远排班", cmd: "给思远排班" },
    { label: "切换125%大字模式", cmd: "切换125%大字模式" },
  ];
  const fallbackSuggestions = [
    "帮安然申请代班",
    "播报今日薪资汇总",
    "导出排班表",
    "导出薪资单",
    "一键公平排班",
  ];

  const sortedLogs = stableSortItems(state.logs, voiceTableSort, {
    at: (a, b) => a.at - b.at,
    kind: (a, b) => compareZhText(activityKindLabel(a.kind), activityKindLabel(b.kind)),
    tag: (a, b) => compareZhText(a.tag, b.tag),
    text: (a, b) => compareZhText(a.text, b.text),
  });
  const logSlice = paginate(sortedLogs, voiceLogPage, VOICE_LOG_PAGE_SIZE);
  voiceLogPage = logSlice.page;

  return `
    <div class="voice-hub-grid">
      <section class="panel-box" aria-labelledby="voice-cmd-title">
        <div class="panel-head">
          <div class="panel-title-group">
            <h2 id="voice-cmd-title">语音与自然语言口令执行台</h2>
          </div>
          <button type="button" class="btn-tint" id="voice">${listening ? "停止倾听" : "开启语音识别"}</button>
        </div>

        <form id="command-form">
          <label for="command" class="field-label">自然语言口令</label>
          <div class="command-row">
            <input id="command" value="${escapeHtml(voiceDraft)}" data-focus-key="voice-command" class="input-ctrl" type="text" autocomplete="off" placeholder="输入口令，如：帮安然申请代班 / 播报今日薪资汇总">
            <button type="submit" class="btn-ghost" id="command-submit">执行口令</button>
          </div>
        </form>

        ${
          voiceFallbackQuery
            ? `
            <div class="voice-fallback-box" id="voice-fallback-box" role="status">
              <p class="voice-fallback-title">未直接匹配「${escapeHtml(voiceFallbackQuery)}」，点击下方任一建议即可立即执行：</p>
              <div class="capsule-row">
                ${fallbackSuggestions
                  .map(
                    s =>
                      `<button type="button" class="pill-btn" data-quick-cmd="${escapeHtml(s)}">${escapeHtml(s)}</button>`,
                  )
                  .join("")}
              </div>
            </div>
          `
            : ""
        }

        <div class="capsule-row" role="group" aria-label="快捷口令胶囊">
          ${quickCapsules
            .map(
              c =>
                `<button type="button" class="pill-btn" data-quick-cmd="${escapeHtml(c.cmd)}">${escapeHtml(c.label)}</button>`,
            )
            .join("")}
        </div>

        <div class="console-subbox" style="margin-top:12px">
          <div class="console-subhead">
            <h3>常用口令示例</h3>
          </div>
          <div class="course-row"><span>代班与排班</span><span>「帮安然申请代班」「给思远排班」「一键公平排班」</span></div>
          <div class="course-row"><span>薪资与导出</span><span>「播报今日薪资汇总」「导出排班表」「导出薪资单」</span></div>
          <div class="course-row"><span>打卡与应急</span><span>「2号完成培训」「朗读周三排班」「呼叫店长接管」</span></div>
        </div>
      </section>

      <section class="panel-box" aria-labelledby="voice-stream-title">
        <div class="panel-head">
          <div class="panel-title-group">
            <h2 id="voice-stream-title">口令与双端协同日志表</h2>
          </div>
          <button type="button" class="btn-ghost" id="clear-voice-logs" ${state.logs.length === 0 ? "disabled" : ""}>清空记录</button>
        </div>

        <div class="data-table-wrap">
          <table class="data-table voice-log-table" id="voice-data-table">
            <thead>
              <tr>
                ${renderSortableTh("voice", voiceTableSort, "at", "时间")}
                ${renderSortableTh("voice", voiceTableSort, "kind", "分类")}
                ${renderSortableTh("voice", voiceTableSort, "tag", "事件标签")}
                ${renderSortableTh("voice", voiceTableSort, "text", "口令与协同明细")}
              </tr>
            </thead>
            <tbody>
              ${
                logSlice.items.length
                  ? logSlice.items
                      .map(item => {
                        const badgeTone =
                          item.kind === "handover"
                            ? "is-amber"
                            : item.kind === "voice" || item.kind === "schedule"
                              ? "is-blue"
                              : "is-neutral";
                        return `
                          <tr data-log-row="${item.id}">
                            <td class="col-log-time emp-id-tag">${formatLogTime(item.at)}</td>
                            <td class="col-log-kind">${activityKindLabel(item.kind)}</td>
                            <td class="col-log-tag"><span class="badge-soft ${badgeTone}">${escapeHtml(item.tag)}</span></td>
                            <td class="col-log-text">${escapeHtml(item.text)}</td>
                          </tr>
                        `;
                      })
                      .join("")
                  : `<tr><td colspan="4">当前暂无播报记录，点击左侧快捷口令胶囊即可执行并记录。</td></tr>`
              }
            </tbody>
          </table>
          ${renderPaginationControls("voicelog", "读屏播报记录分页", logSlice.page, logSlice.totalPages, logSlice.total, "条记录")}
        </div>
      </section>
    </div>
  `;
}

// =========================================================
// Master Shell Renderer & Event Binding
// =========================================================

function renderManagerPortal(now: number): string {
  const pool = getSchedulePool();
  const totalCents = pool.reduce((n, e) => n + settlementCents(e, state.sessions, now), 0);
  const covered = new Set(state.assignments.map(a => a.shiftId)).size;
  const running = activeSession();
  const curHandover = isHandover(selectedEmployee);
  const anyHandoverIds = Object.keys(state.handoverByEmployee || {});
  const pendingSwapsCount = pendingSwapRequests().length;
  const viewMeta = VIEW_META[state.currentView];

  const navBadges: Record<ViewId, string> = {
    overview: `${covered}/21`,
    schedule: pendingSwapsCount > 0 ? `${pendingSwapsCount}待办` : `${state.assignments.length}`,
    staff: `${pool.length}`,
    payroll: money(totalCents),
    voice: `${state.logs.length}`,
  };

  const viewBody =
    state.currentView === "overview"
      ? renderOverviewView(now)
      : state.currentView === "schedule"
        ? renderScheduleView()
        : state.currentView === "staff"
          ? renderStaffView(now)
          : state.currentView === "payroll"
            ? renderPayrollView(now)
            : renderVoiceView();

  const collapseLabel = state.sidebarCollapsed ? "展开侧边栏 (⌘B / Ctrl+B)" : "收起侧边栏 (⌘B / Ctrl+B)";
  const handoverPillId = curHandover ? selectedEmployee : anyHandoverIds[0];

  return `
    <div class="app-layout">
      <aside id="app-sidebar" class="sidebar ${state.sidebarCollapsed ? "is-collapsed" : ""}" data-collapsed="${state.sidebarCollapsed}" aria-label="同心咖啡厅工作台侧边栏">
        <div class="sb-head">
          <button type="button" class="sb-brand" id="sb-brand-btn" data-goto-view="overview" title="同心咖啡厅 · 返回运营总览" aria-label="同心咖啡厅，返回运营总览">
            <span class="sb-ico">${NAV_ICONS.brand}</span>
            <span class="sb-brand-text">
              <strong>同心咖啡厅</strong>
              <small>店长管理工作台</small>
            </span>
          </button>
          <div class="sb-divider" aria-hidden="true"></div>
          <nav class="sb-nav" aria-label="主导航">
            ${window.top===window.self?'<a class="sb-link" href="'+(location.hostname.endsWith('.citygenius.top')?'https://hub.citygenius.top':'http://'+location.hostname+':4180')+'/studio?agent=34" title="返回对话"><span class="sb-ico">'+NAV_ICONS.voice+'</span><span class="sb-label">返回对话</span></a>':''}
            ${VALID_VIEWS.map(v => {
              const m = VIEW_META[v];
              const active = state.currentView === v;
              return `
                <button type="button"
                  id="nav-${v}"
                  data-focus-key="nav-${v}"
                  class="sb-link ${active ? "is-active" : ""}"
                  data-nav-view="${v}"
                  ${active ? 'aria-current="page"' : ""}
                  title="${m.label} (${m.shortcut})">
                  <span class="sb-ico">${NAV_ICONS[v]}</span>
                  <span class="sb-label">${m.label}</span>
                  <span class="sb-badge">${navBadges[v]}</span>
                </button>
              `;
            }).join("")}
          </nav>
        </div>

        <div class="sb-foot">
          <div class="sb-divider" aria-hidden="true"></div>
          <button type="button"
            id="sb-switch-barista"
            class="sb-toggle"
            title="切换为员工端"
            aria-label="员工上岗">
            <span class="sb-ico">${NAV_ICONS.barista}</span>
            <span class="sb-label">员工上岗</span>
          </button>
          <button type="button"
            id="sb-logout-btn"
            class="sb-toggle"
            title="退出登录返回角色登录页"
            aria-label="退出登录">
            <span class="sb-ico">${NAV_ICONS.logout}</span>
            <span class="sb-label">退出登录</span>
          </button>
          <button type="button"
            id="sb-toggle-btn"
            data-focus-key="sb-toggle-btn"
            class="sb-toggle"
            aria-expanded="${!state.sidebarCollapsed}"
            aria-label="${collapseLabel}"
            title="${collapseLabel}">
            <span class="sb-ico">${NAV_ICONS.collapse}</span>
            <span class="sb-label">收起侧栏</span>
            <span class="sb-kbd">⌘B</span>
          </button>
        </div>
      </aside>

      <div class="workspace-shell">
        <header class="topbar">
          <div class="topbar-left">
            <h1 id="page-title" class="topbar-title">${viewMeta.title}</h1>
            ${
              running
                ? `<span class="topbar-live-pill" id="topbar-timer-pill"><i class="live-dot" aria-hidden="true"></i>${escapeHtml(employee(running.employeeId).name)} 在岗 ${formatElapsed(running.startedAt, now)}</span>`
                : handoverPillId
                  ? `<span class="topbar-live-pill is-amber">${escapeHtml(employee(handoverPillId).name)} 店长接管保底中</span>`
                  : `<span class="topbar-live-pill is-blue">吧台 3 工位机器人协同在线</span>`
            }
          </div>
          <div class="a11y-controls" role="toolbar" aria-label="无障碍与紧急接管工具栏">
            ${talkControl()}
            <button id="read-page" class="btn-quiet" type="button" title="语音播报当前页面核心摘要">
              <span>朗读</span>
            </button>
            <div class="font-control" role="group" aria-label="字号缩放比例">
              <button id="font-down" type="button" aria-label="缩小字体" title="缩小字号">A−</button>
              <output id="font-size" aria-live="polite">${state.fontScale}%</output>
              <button id="font-up" type="button" aria-label="放大字体" title="放大字号">A＋</button>
            </div>
            ${
              curHandover
                ? `<button id="top-handover-btn" class="btn-ghost" type="button" title="恢复远程操控权限 (Alt+R)">恢复远程</button>`
                : `<button id="top-handover-btn" class="btn-amber" type="button" aria-label="紧急接管 (Alt+H)" title="一键呼叫店长紧急接管并锁定工时 (Alt+H)">紧急接管</button>`
            }
            ${renderThemeToggleBtn()}
          </div>
        </header>

        <main id="main" tabindex="-1">
          <div id="stamp-toast-host" class="toast-host" aria-hidden="true"></div>

          ${viewBody}
        </main>
        <div class="mobile-bottom-spacer" aria-hidden="true"></div>
      </div>

      <nav class="mobile-tabbar" aria-label="移动端底部主导航">
        ${VALID_VIEWS.map(v => {
          const m = VIEW_META[v];
          const active = state.currentView === v;
          return `
            <button type="button"
              class="mobile-tab-btn ${active ? "is-active" : ""}"
              data-nav-view="${v}"
              ${active ? 'aria-current="page"' : ""}
              aria-label="${m.label}">
              ${NAV_ICONS[v]}
              <span>${m.shortLabel}</span>
            </button>
          `;
        }).join("")}
      </nav>
    </div>
  `;
}

function render(fallbackFocusId?: string) {
  const focusSnap = captureFocus(fallbackFocusId);
  document.documentElement.dataset.theme = currentTheme;
  document.documentElement.style.setProperty("--fs-scale", String(state.fontScale / 100));
  document.title = "同心咖啡厅 · 无障碍双端工作台";

  const now = Date.now();
  if (currentPortal === "login") {
    app.innerHTML = renderLoginPortal();
    renderToastDom();
    bindLoginEvents();
    restoreFocus(focusSnap);
    return;
  }

  if (currentPortal === "barista") {
    app.innerHTML = renderBaristaPortal(now);
    renderToastDom();
    bindBaristaEvents();
    restoreFocus(focusSnap);
    return;
  }

  app.innerHTML = renderManagerPortal(now);
  renderToastDom();
  bindManagerEvents();
  restoreFocus(focusSnap);

  const pool = getSchedulePool();
  const totalMinutes = state.sessions.reduce((n, s) => n + workMinutes(s, now), 0);
  const totalHoursNum = Number((totalMinutes / 60).toFixed(1));
  const totalCents = pool.reduce((n, e) => n + settlementCents(e, state.sessions, now), 0);
  const covered = new Set(state.assignments.map(a => a.shiftId)).size;

  if (prevMetrics) {
    animateNumber("live-assigned", prevMetrics.assignedCount, state.assignments.length, v => `${Math.round(v)} / 42`);
    animateNumber("live-covered", prevMetrics.coveredCount, covered, v => `${Math.round(v)} / 21`);
    animateNumber(
      "live-hours",
      prevMetrics.totalHours,
      totalHoursNum,
      v => (state.currentView === "payroll" ? v.toFixed(2) : v.toFixed(1)),
    );
    animateNumber("live-total-pay", prevMetrics.totalCents, totalCents, v => money(Math.round(v)));
  }
  prevMetrics = {
    assignedCount: state.assignments.length,
    coveredCount: covered,
    totalHours: totalHoursNum,
    totalCents,
  };
}

function bindLoginEvents() {
  document.querySelector("#font-up")?.addEventListener("click", () => changeFont(1));
  document.querySelector("#font-down")?.addEventListener("click", () => changeFont(-1));
  document.querySelectorAll<HTMLElement>("[data-theme-toggle]").forEach(btn =>
    btn.addEventListener("click", toggleTheme),
  );

  document.querySelectorAll<HTMLElement>("[data-login-tab]").forEach(tab =>
    tab.addEventListener("click", () => {
      loginRoleTab = tab.dataset.loginTab as "barista" | "manager";
      loginError = "";
      render(loginRoleTab === "barista" ? "barista-login-query" : "manager-login-user");
    }),
  );

  document.querySelector<HTMLInputElement>("#barista-login-query")?.addEventListener("input", e => {
    loginBaristaQuery = (e.target as HTMLInputElement).value;
    if (loginError) loginError = "";
  });
  document.querySelector<HTMLInputElement>("#barista-login-pin")?.addEventListener("input", e => {
    loginBaristaPin = (e.target as HTMLInputElement).value;
    if (loginError) loginError = "";
  });
  document.querySelectorAll<HTMLElement>("[data-pick-peer]").forEach(btn =>
    btn.addEventListener("click", () => {
      loginBaristaQuery = btn.dataset.pickPeer!;
      loginError = "";
      render("barista-login-submit");
    }),
  );
  document.querySelector("#barista-login-form")?.addEventListener("submit", e => {
    e.preventDefault();
    handleBaristaLoginSubmit();
  });
  document.querySelector("#barista-quick-demo")?.addEventListener("click", () => {
    enterBaristaPortal("E01", true);
  });

  document.querySelector<HTMLInputElement>("#manager-login-user")?.addEventListener("input", e => {
    loginManagerUser = (e.target as HTMLInputElement).value;
    if (loginError) loginError = "";
  });
  document.querySelector<HTMLInputElement>("#manager-login-pass")?.addEventListener("input", e => {
    loginManagerPass = (e.target as HTMLInputElement).value;
    if (loginError) loginError = "";
  });
  document.querySelector("#manager-login-form")?.addEventListener("submit", e => {
    e.preventDefault();
    handleManagerLoginSubmit();
  });
  document.querySelector("#manager-quick-demo")?.addEventListener("click", () => {
    enterManagerPortal(DEFAULT_MANAGER_USER, "overview");
  });
}

function bindBaristaEvents() {
  document.querySelector("#barista-read-page")?.addEventListener("click", readPage);
  document.querySelector("#font-up")?.addEventListener("click", () => changeFont(1));
  document.querySelector("#font-down")?.addEventListener("click", () => changeFont(-1));
  document.querySelector("#font-cycle")?.addEventListener("click", cycleFontScale);
  document.querySelectorAll<HTMLElement>("[data-theme-toggle]").forEach(btn =>
    btn.addEventListener("click", toggleTheme),
  );

  document.querySelector("#barista-menu-btn")?.addEventListener("click", () => {
    baristaMenuOpen = !baristaMenuOpen;
    render("barista-menu-btn");
  });
  document.querySelector("#barista-switch-manager")?.addEventListener("click", () => {
    enterManagerPortal(DEFAULT_MANAGER_USER, "overview");
  });
  document.querySelector("#barista-logout")?.addEventListener("click", () => {
    logoutToLogin("manager");
  });

  // Card 1: Shift swap request & inline recovery dismiss & clock controls
  document.querySelectorAll<HTMLElement>("[data-open-swap-req]").forEach(btn =>
    btn.addEventListener("click", () => {
      const sid = btn.dataset.openSwapReq!;
      swapDraftShiftId = swapDraftShiftId === sid ? "" : sid;
      render(swapDraftShiftId ? "barista-confirm-swap-btn" : undefined);
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-pick-swap-reason]").forEach(btn =>
    btn.addEventListener("click", () => {
      swapDraftReason = btn.dataset.pickSwapReason!;
      render("barista-confirm-swap-btn");
    }),
  );
  document.querySelector<HTMLInputElement>("#barista-swap-reason-input")?.addEventListener("input", e => {
    swapDraftReason = (e.target as HTMLInputElement).value;
  });
  document.querySelector("#barista-confirm-swap-btn")?.addEventListener("click", () => {
    if (!swapDraftShiftId) return;
    submitBaristaSwapRequest(swapDraftShiftId, swapDraftReason);
  });
  document.querySelector("#barista-cancel-swap-btn")?.addEventListener("click", () => {
    swapDraftShiftId = "";
    render();
  });
  document.querySelector("#dismiss-recovery-btn")?.addEventListener("click", () => {
    offlineGuardMessage = "";
    render();
  });

  document.querySelector("#barista-clock-in")?.addEventListener("click", () => clockIn(baristaEmployeeId));
  document.querySelector("#barista-clock-pause")?.addEventListener("click", pauseClock);
  document.querySelector("#barista-clock-out")?.addEventListener("click", clockOut);

  // Card 2: Customer call queue + 4 quick tiles + custom TTS broadcast
  document.querySelector("#barista-sim-call-btn")?.addEventListener("click", triggerSimulateNewCall);
  document.querySelectorAll<HTMLElement>("[data-select-call]").forEach(row =>
    row.addEventListener("click", () => {
      selectedCustomerCallId = row.dataset.selectCall!;
      render();
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-robot-action]").forEach(btn =>
    btn.addEventListener("click", () => {
      triggerBaristaRobotAction(btn.dataset.robotAction as RobotActionId);
    }),
  );
  document.querySelector<HTMLInputElement>("#barista-custom-tts-input")?.addEventListener("input", e => {
    customTtsDraft = (e.target as HTMLInputElement).value;
  });
  document.querySelector("#barista-custom-tts-form")?.addEventListener("submit", e => {
    e.preventDefault();
    triggerBaristaCustomTts();
  });

  // Card 3: Emergency supervisor handover (Alt+H) & resume
  document.querySelector("#barista-handover-btn")?.addEventListener("click", () => handoverSupervisor(baristaEmployeeId));
  document.querySelector("#barista-resume-btn")?.addEventListener("click", () => resumeRemote(baristaEmployeeId));

  // Card 4: Mandatory courses & speak shifts
  document.querySelectorAll<HTMLElement>("[data-barista-course]").forEach(btn =>
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.baristaCourse) === 1 ? 1 : 0;
      toggleBaristaCourse(idx);
    }),
  );
  document.querySelector("#barista-speak-shifts")?.addEventListener("click", readBaristaShiftsSummary);
}

function bindManagerEvents() {
  document.querySelectorAll<HTMLElement>("[data-nav-view]").forEach(btn =>
    btn.addEventListener("click", () => navigateTo(btn.dataset.navView as ViewId)),
  );
  document.querySelectorAll<HTMLElement>("[data-goto-view]").forEach(btn =>
    btn.addEventListener("click", () => navigateTo(btn.dataset.gotoView as ViewId)),
  );
  document.querySelectorAll<HTMLElement>("[data-goto-add-staff]").forEach(btn =>
    btn.addEventListener("click", () => navigateTo("staff", { openAddStaff: true, focusId: "new-staff-name" })),
  );
  document.querySelector("#sb-toggle-btn")?.addEventListener("click", toggleSidebar);

  // Only sidebar bottom houses switch-barista & logout on Manager (zero duplication)
  document.querySelector("#sb-switch-barista")?.addEventListener("click", () =>
    enterBaristaPortal(selectedEmployee || "E01", false),
  );
  document.querySelector("#sb-logout-btn")?.addEventListener("click", () => logoutToLogin("barista"));
  document.querySelectorAll<HTMLElement>("[data-enter-barista]").forEach(btn =>
    btn.addEventListener("click", () => enterBaristaPortal(btn.dataset.enterBarista!, false)),
  );

  // Topbar accessibility tools
  document.querySelector("#read-page")?.addEventListener("click", readPage);
  document.querySelector("#font-up")?.addEventListener("click", () => changeFont(1));
  document.querySelector("#font-down")?.addEventListener("click", () => changeFont(-1));
  document.querySelectorAll<HTMLElement>("[data-theme-toggle]").forEach(btn =>
    btn.addEventListener("click", toggleTheme),
  );
  document.querySelector("#top-handover-btn")?.addEventListener("click", () => {
    if (isHandover(selectedEmployee)) resumeRemote(selectedEmployee);
    else handoverSupervisor(selectedEmployee);
  });

  // Station strip & pending swap approval actions
  document.querySelector("#goto-pending-swaps")?.addEventListener("click", () => {
    const pending = pendingSwapRequests();
    if (pending.length > 0) {
      const sec = document.querySelector<HTMLElement>("#pending-swaps-section");
      sec?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const firstBtn = document.querySelector<HTMLButtonElement>("[data-approve-swap]");
      firstBtn?.focus();
      announce(`当前有 ${pending.length} 条待审批代班申请，点击「一键智能顶班」即可立即完成换班。`, true, {
        tag: "待处理代班申请",
        tone: "amber",
      });
    } else {
      navigateTo("schedule");
      announce("当前暂无待审批代班申请，已打开一周排班表，可点击任意班次手动调班。", false, {
        tag: "排班矩阵",
        tone: "blue",
      });
    }
  });
  document.querySelectorAll<HTMLSelectElement>("[data-swap-pick]").forEach(sel =>
    sel.addEventListener("change", () => {
      swapSelectedCandidates[sel.dataset.swapPick!] = sel.value;
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-approve-swap]").forEach(btn =>
    btn.addEventListener("click", () => {
      handleManagerApproveSwap(btn.dataset.approveSwap!);
    }),
  );

  // Overview interactions
  document.querySelectorAll<HTMLElement>("[data-overview-day]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedDay = Number(btn.dataset.overviewDay);
      render();
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-open-staff]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedEmployee = btn.dataset.openStaff!;
      profileEditEmpId = "";
      navigateTo("staff", { focusId: "employee-select" });
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-jump-shift]").forEach(btn =>
    btn.addEventListener("click", () => {
      const sid = btn.dataset.jumpShift!;
      selectedShiftId = sid;
      selectedDay = shift(sid).day;
      const firstAssign = state.assignments.find(a => a.shiftId === sid);
      if (firstAssign) selectedEmployee = firstAssign.employeeId;
      scheduleDrawerOpen = true;
      navigateTo("schedule");
    }),
  );

  // Schedule actions, CSV export & compliant candidate drawer
  document.querySelector("#auto-schedule")?.addEventListener("click", schedule);
  document.querySelector("#quick-cover")?.addEventListener("click", quickCoverShift);
  document.querySelector("#export-schedule-csv-btn")?.addEventListener("click", exportScheduleCsv);
  document.querySelector("#reset-roster")?.addEventListener("click", resetRoster);
  document.querySelector<HTMLSelectElement>('#schedule-role')?.addEventListener('change',event=>{scheduleRoleFilter=(event.target as HTMLSelectElement).value as 'ALL'|Role;render('schedule-role')})
  document.querySelectorAll<HTMLElement>('[data-sched-action]').forEach(btn=>btn.onclick=()=>{btn.closest('details')?.removeAttribute('open');document.getElementById(btn.dataset.schedAction!)?.click()})
  document.querySelectorAll<HTMLElement>("[data-sched-role]").forEach(btn =>
    btn.addEventListener("click", () => {
      scheduleRoleFilter = btn.dataset.schedRole as "ALL" | Role;
      render();
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-sched-day]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedDay = Number(btn.dataset.schedDay);
      render();
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-shift-open]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedShiftId = btn.dataset.shiftOpen!;
      selectedEmployee = btn.dataset.empOpen!;
      selectedDay = shift(selectedShiftId).day;
      scheduleDrawerOpen = true;
      render();
      const s = shift(selectedShiftId);
      announce(`已打开${DAYS[s.day]}${shiftPeriodName(s)}（${employee(selectedEmployee).name}）可排班候选人替换面板。`);
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-shift-empty]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedShiftId = btn.dataset.shiftEmpty!;
      selectedDay = shift(selectedShiftId).day;
      scheduleDrawerOpen = true;
      render("manual-swap-select");
    }),
  );
  document.querySelector("#close-shift-drawer")?.addEventListener("click", () => {
    scheduleDrawerOpen = false;
    render();
  });
  document.querySelector("#drawer-quick-cover")?.addEventListener("click", quickCoverShift);
  document.querySelector("#confirm-manual-swap")?.addEventListener("click", () => {
    const sel = document.querySelector<HTMLSelectElement>("#manual-swap-select");
    if (!sel || !sel.value || !selectedShiftId) return;
    const hasCurrentInShift = state.assignments.some(
      a => a.shiftId === selectedShiftId && a.employeeId === selectedEmployee,
    );
    manualAssignOrSwap(selectedShiftId, sel.value, hasCurrentInShift ? selectedEmployee : undefined);
  });
  document.querySelectorAll<HTMLElement>("[data-direct-swap]").forEach(btn =>
    btn.addEventListener("click", () => {
      const nextId = btn.dataset.directSwap!;
      if (!selectedShiftId) return;
      const hasCurrentInShift = state.assignments.some(
        a => a.shiftId === selectedShiftId && a.employeeId === selectedEmployee,
      );
      manualAssignOrSwap(selectedShiftId, nextId, hasCurrentInShift ? selectedEmployee : undefined);
    }),
  );
  document.querySelectorAll<HTMLElement>("[data-remove-slot]").forEach(btn =>
    btn.addEventListener("click", () => {
      const [sid, eid] = btn.dataset.removeSlot!.split(":");
      removeAssignmentSlot(sid, eid);
    }),
  );

  // Staff directory filters, pagination, add form, profile editor & onboarding console
  document.querySelector<HTMLInputElement>("#staff-search")?.addEventListener("input", e => {
    staffSearch = (e.target as HTMLInputElement).value;
    staffPage = 1;
    render("staff-search");
  });
  document.querySelector<HTMLSelectElement>("#staff-role-filter")?.addEventListener("change", e => {
    staffRoleFilter = (e.target as HTMLSelectElement).value as "ALL" | Role;
    staffPage = 1;
    render("staff-role-filter");
  });
  document.querySelector<HTMLSelectElement>("#staff-status-filter")?.addEventListener("change", e => {
    staffStatusFilter = (e.target as HTMLSelectElement).value as typeof staffStatusFilter;
    staffPage = 1;
    render("staff-status-filter");
  });
  document.querySelector<HTMLSelectElement>("#staff-page-size")?.addEventListener("change", e => {
    staffPageSize = Number((e.target as HTMLSelectElement).value) || 6;
    staffPage = 1;
    render("staff-page-size");
  });
  document.querySelector("#open-add-staff-btn")?.addEventListener("click", () => {
    addStaffOpen = !addStaffOpen;
    addStaffError = "";
    render(addStaffOpen ? "new-staff-name" : "open-add-staff-btn");
  });
  document.querySelector("#cancel-add-staff")?.addEventListener("click", () => {
    addStaffOpen = false;
    addStaffError = "";
    render("open-add-staff-btn");
  });
  document.querySelector("#cancel-add-staff-bottom")?.addEventListener("click", () => {
    addStaffOpen = false;
    addStaffError = "";
    render("open-add-staff-btn");
  });
  document.querySelector<HTMLInputElement>("#new-staff-name")?.addEventListener("input", e => {
    draftStaffName = (e.target as HTMLInputElement).value;
  });
  document.querySelector<HTMLSelectElement>("#new-staff-comm")?.addEventListener("change", e => {
    draftStaffComm = (e.target as HTMLSelectElement).value as CommPref;
  });
  document.querySelector<HTMLSelectElement>("#new-staff-window")?.addEventListener("change", e => {
    draftStaffPreset = (e.target as HTMLSelectElement).value;
  });
  document.querySelector<HTMLSelectElement>("#new-staff-rate")?.addEventListener("change", e => {
    draftStaffRate = Number((e.target as HTMLSelectElement).value) || 2550;
  });
  document.querySelectorAll<HTMLInputElement>("[data-draft-role]").forEach(chk =>
    chk.addEventListener("change", () => {
      const r = chk.dataset.draftRole as Role;
      if (chk.checked) draftStaffRoles.add(r);
      else draftStaffRoles.delete(r);
    }),
  );
  document.querySelectorAll<HTMLInputElement>("[data-draft-day]").forEach(chk =>
    chk.addEventListener("change", () => {
      const d = Number(chk.dataset.draftDay);
      if (chk.checked) draftStaffDays.add(d);
      else draftStaffDays.delete(d);
    }),
  );
  document.querySelector<HTMLInputElement>("#draft-trained-chk")?.addEventListener("change", e => {
    draftStaffTrained = (e.target as HTMLInputElement).checked;
  });
  document.querySelector<HTMLInputElement>("#draft-autosched-chk")?.addEventListener("change", e => {
    draftStaffAutoSchedule = (e.target as HTMLInputElement).checked;
  });
  document.querySelector("#add-staff-form")?.addEventListener("submit", e => {
    e.preventDefault();
    submitNewEmployeeForm();
  });

  document.querySelectorAll<HTMLElement>("[data-select-staff]").forEach(btn =>
    btn.addEventListener("click", () => {
      selectedEmployee = btn.dataset.selectStaff!;
      profileEditEmpId = "";
      render();
      announce(`已切换至 ${employee(selectedEmployee).name} 的个人档案与上岗台。`);
    }),
  );
  document.querySelector<HTMLSelectElement>("#employee-select")?.addEventListener("change", e => {
    selectedEmployee = (e.target as HTMLSelectElement).value;
    profileEditEmpId = "";
    render("employee-select");
  });

  // Profile editor events
  document.querySelectorAll<HTMLInputElement>("[data-edit-role]").forEach(chk =>
    chk.addEventListener("change", () => {
      const r = chk.dataset.editRole as Role;
      if (chk.checked) editEmpRoles.add(r);
      else editEmpRoles.delete(r);
    }),
  );
  document.querySelectorAll<HTMLInputElement>("[data-edit-day]").forEach(chk =>
    chk.addEventListener("change", () => {
      const d = Number(chk.dataset.editDay);
      if (chk.checked) editEmpDays.add(d);
      else editEmpDays.delete(d);
    }),
  );
  document.querySelector<HTMLSelectElement>("#edit-staff-window")?.addEventListener("change", e => {
    editEmpPreset = (e.target as HTMLSelectElement).value;
  });
  document.querySelector("#save-staff-profile-btn")?.addEventListener("click", saveCurrentStaffProfileEdit);

  document.querySelector("#training-check")?.addEventListener("click", () => toggleTraining(selectedEmployee, false));
  document.querySelector("#clock-in")?.addEventListener("click", () => clockIn(selectedEmployee));
  document.querySelector("#clock-pause")?.addEventListener("click", pauseClock);
  document.querySelector("#clock-out")?.addEventListener("click", clockOut);
  document.querySelector("#demo-session")?.addEventListener("click", () =>
    previewMinutes(selectedEmployee,90),
  );
  document.querySelector("#handover-btn")?.addEventListener("click", () => handoverSupervisor(selectedEmployee));
  document.querySelector("#resume-remote")?.addEventListener("click", () => resumeRemote(selectedEmployee));
  document.querySelector("#netdrop-btn")?.addEventListener("click", simulateOfflineGuard);
  document.querySelector("#dismiss-recovery-btn")?.addEventListener("click", () => {
    offlineGuardMessage = "";
    render();
  });

  // Shared 3-state column header sort buttons (staff / payroll / voice)
  document.querySelectorAll<HTMLButtonElement>("[data-sort-table]").forEach(btn =>
    btn.addEventListener("click", () => {
      const tableId = btn.dataset.sortTable;
      const colKey = btn.dataset.sortKey!;
      const label = btn.querySelector(".th-sort-label")?.textContent?.trim() || colKey;
      const dirDesc = (d: SortDir) =>
        d === "asc" ? "从小到大 ↑" : d === "desc" ? "从大到小 ↓" : "已恢复默认顺序 ↕";
      if (tableId === "staff") {
        staffTableSort = cycleTableSort(staffTableSort, colKey as StaffSortKey);
        staffPage = 1;
        render();
        announce(`员工名册已按「${label}」${dirDesc(staffTableSort.dir)}，并回到第 1 页。`);
      } else if (tableId === "payroll") {
        payrollTableSort = cycleTableSort(payrollTableSort, colKey as PayrollSortKey);
        payrollPage = 1;
        render();
        announce(`薪资结算表已按「${label}」${dirDesc(payrollTableSort.dir)}，并回到第 1 页。`);
      } else if (tableId === "voice") {
        voiceTableSort = cycleTableSort(voiceTableSort, colKey as VoiceLogSortKey);
        voiceLogPage = 1;
        render();
        announce(`口令与协同日志表已按「${label}」${dirDesc(voiceTableSort.dir)}，并回到第 1 页。`);
      }
    }),
  );

  // Payroll search, sort, quick add & CSV export
  document.querySelector<HTMLInputElement>("#payroll-search")?.addEventListener("input", e => {
    payrollSearch = (e.target as HTMLInputElement).value;
    payrollPage = 1;
    render("payroll-search");
  });
  document.querySelector<HTMLSelectElement>("#payroll-sort")?.addEventListener("change", e => {
    const val = (e.target as HTMLSelectElement).value;
    if (!val || val === "none") {
      payrollTableSort = { key: null, dir: "none" };
    } else {
      const [k, d] = val.split(":");
      payrollTableSort = {
        key: k as PayrollSortKey,
        dir: d === "asc" || d === "desc" ? d : "desc",
      };
    }
    payrollPage = 1;
    render("payroll-sort");
  });
  document.querySelector("#export-csv-btn")?.addEventListener("click", exportPayrollCsv);
  document.querySelectorAll<HTMLElement>("[data-add-30]").forEach(btn =>
    btn.addEventListener("click", () => previewMinutes(btn.dataset.add30!,30)),
  );

  // Voice & command center
  document.querySelector("#voice")?.addEventListener("click", toggleVoice);
  document.querySelector("#command-form")?.addEventListener("submit", e => {
    e.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#command");
    if (!input) return;
    const raw = input.value;
    input.value = "";
    voiceDraft='';
    executeVoiceText(raw);
  });
  document.querySelectorAll<HTMLElement>("[data-quick-cmd]").forEach(btn =>
    btn.addEventListener("click", () => executeVoiceText(btn.dataset.quickCmd!)),
  );
  document.querySelector("#clear-voice-logs")?.addEventListener("click", () => {
    state.logs = [];
    voiceLogPage = 1;
    persist();
    announce("已清空读屏播报历史记录流。");
    render("command");
  });

  // Shared pagination buttons
  document.querySelectorAll<HTMLButtonElement>("[data-page-target]").forEach(btn =>
    btn.addEventListener("click", () => {
      const target = btn.dataset.pageTarget;
      const nextP = Number(btn.dataset.page) || 1;
      if (target === "staff") {
        staffPage = nextP;
        render();
        announce(`员工名册已翻至第 ${staffPage} 页。`);
      } else if (target === "payroll") {
        payrollPage = nextP;
        render();
        announce(`薪资结算表已翻至第 ${payrollPage} 页。`);
      } else if (target === "voicelog") {
        voiceLogPage = nextP;
        render();
      }
    }),
  );
}

// Live 1s ticker without innerHTML rebuild + 15s offline snapshot
let tickCount = 0;
setInterval(() => {
  const running = activeSession();
  if (!running) return;
  tickCount++;
  const now = Date.now();
  const targetEmp = currentPortal === "barista" ? baristaEmployeeId : selectedEmployee;

  const timerEl = document.querySelector("#live-timer");
  if (timerEl && running.employeeId === targetEmp) {
    timerEl.textContent = formatElapsed(running.startedAt, now);
  }
  const pillEl = document.querySelector("#topbar-timer-pill");
  if (pillEl) {
    pillEl.textContent = `${employee(running.employeeId).name} 在岗 ${formatElapsed(running.startedAt, now)}`;
  }
  if (currentPortal === "barista" && running.employeeId === baristaEmployeeId) {
    const emp = employee(baristaEmployeeId);
    const empMins = employeeTotalMinutes(emp.id, state.sessions, now);
    const bHours = document.querySelector("#barista-live-hours");
    if (bHours) bHours.textContent = (empMins / 60).toFixed(2);
    const bPay = document.querySelector("#barista-live-pay");
    if (bPay) bPay.textContent = money(settlementCents(emp, state.sessions, now));
  } else {
    const totalMinutes = state.sessions.reduce((n, s) => n + workMinutes(s, now), 0);
    const hoursEl = document.querySelector("#live-hours");
    if (hoursEl) {
      hoursEl.textContent =
        state.currentView === "payroll" ? (totalMinutes / 60).toFixed(2) : hoursLabel(totalMinutes);
    }
    const totalCents = getSchedulePool().reduce((n, e) => n + settlementCents(e, state.sessions, now), 0);
    const totalPayEl = document.querySelector("#live-total-pay");
    if (totalPayEl) totalPayEl.textContent = money(totalCents);
  }
  if (tickCount % 15 === 0) persist();
}, 1000);

// Cross-tab real-time sync via storage event (tongxin.cafe.v2 + cafe-theme)
window.addEventListener("storage", e => {
  if (e.key === THEME_STORAGE_KEY || !e.key) {
    const syncedTheme = loadThemePreference();
    if (syncedTheme !== currentTheme) {
      applyThemeToDom(syncedTheme, false);
    }
    if (e.key === THEME_STORAGE_KEY) {
      render();
      return;
    }
  }
  if (e.key && e.key !== STATE_STORAGE_KEY && e.key !== AUTH_STORAGE_KEY) return;
  state = loadState();
  profileEditEmpId = "";
  const unfinishedNow = state.sessions.find(s => !s.endedAt);
  activeSessionId = unfinishedNow ? unfinishedNow.id : "";
  render();
});

// Only accept requests from the configured parent. Shift changes require a local confirmation.
window.addEventListener('message',ev=>{
 if(window.parent===window || ev.source!==window.parent || ev.data?.type!=='cafe:request')return
 const parent=location.hostname.endsWith('.citygenius.top')?'https://hub.citygenius.top':((import.meta as ImportMeta & {env:{VITE_HUB_ORIGIN?:string}}).env.VITE_HUB_ORIGIN||'http://'+location.hostname+':4180')
 if(ev.origin!==parent)return
 const p=ev.data.payload;if(!p||typeof p!=='object')return
 if(currentPortal==='login'){announce('请先选择员工或店长身份，再操作工作台。',false,{tag:'请选择身份'});return}
 const id=p.employeeId||activeContextEmployeeId();if(!getSchedulePool().some(x=>x.id===id))return
 if(currentPortal==='barista'&&id!==baristaEmployeeId){announce('员工端只能操作本人的班次。',false,{tag:'未执行'});return}
 if(p.fontScale&&[100,125,150].includes(+p.fontScale))setExplicitFontScale(+p.fontScale)
 if(p.action==='auto_schedule'&&currentPortal==='manager'){navigateTo('schedule');schedule();return}
 const keys:Record<string,string>={clock_in:'开始上岗',clock_out:'结束本班',handover_supervisor:'呼叫店长',resume_remote:'恢复上岗'}
 if(currentPortal==='barista'&&keys[p.action]){access.accept(keys[p.action]);return}
 if(currentPortal==='manager'&&p.action && p.action!=='set_font_scale'){selectedEmployee=id;profileEditEmpId='';navigateTo('staff')}
 const target:Record<string,string>={complete_training:currentPortal==='barista'?'barista-course-1':'training-check',clock_in:'clock-in',clock_out:'clock-out',handover_supervisor:'handover-btn',resume_remote:'resume-remote',select_employee:'staff-search'}
 const btn=document.getElementById(target[p.action]);if(btn){btn.scrollIntoView({block:'center'});btn.focus({preventScroll:true});if(!matchMedia('(prefers-reduced-motion:reduce)').matches)btn.animate([{boxShadow:'0 0 0 3px #3093e966'},{boxShadow:'none'}],600);announce('已定位到'+employee(id).name+'，请在工作台确认操作。',false,{tag:'待确认'})}
})
// Global keyboard shortcuts: ⌘B / Ctrl+B toggle sidebar, Alt+H supervisor handover, Alt+R resume, Alt+1..5 switch views
const access=setupAccess(()=>currentPortal==='barista',msg=>announce(msg,true),()=>{silence();conversation.stop()});
const conversation=createConversation(()=>{
  const isStaff=currentPortal==='barista';const id=activeContextEmployeeId();
  const rows=state.assignments.filter(a=>!isStaff||a.employeeId===id).map(a=>{const s=shift(a.shiftId);return DAYS[s.day]+s.start/60+'-'+s.end/60+' '+employee(a.employeeId).name})
  return (isStaff?'员工':'店长')+'，当前员工'+employee(id).name+'，培训'+(trained(id)?'已完成':'未完成')+'。本周：'+rows.join('，')
},text=>access.accept(text))
document.addEventListener('cafe-conversation',()=>{if(currentPortal==='barista')talk()});
notifyHost();
function talkControl(){const key=shortcut();return '<button class="voice-launch" type="button" aria-label="语音助手 '+key+'" aria-keyshortcuts="'+key+'" title="语音助手 · '+key+'"><span class="voice-orb" aria-hidden="true"><i></i><i></i><i></i><svg viewBox="0 0 40 40"><path d="M9 20h2m3-5v10m4-15v20m4-17v14m4-11v8m3-4h2" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"/></svg></span></button>'}
window.addEventListener('message',ev=>{if(window.parent===window||ev.source!==window.parent||currentPortal==='login')return;const parentOrigin=location.hostname.endsWith('.citygenius.top')?'https://hub.citygenius.top':'http://'+location.hostname+':4180';if(ev.origin!==parentOrigin)return;if(ev.data==='cafe:talk')talk();if(ev.data==='cafe:stop'){conversation.stop();access.close()}})
function talk(){if(document.querySelector('.access-panel[open]')){access.close();return}if(listening){recognition?.stop();return}silence();void conversation.toggle()}
document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('.voice-launch')){if(currentPortal==='barista'&&!conversation.visible())access.open();else talk()}})
window.addEventListener("keydown", e => {
  if (currentPortal === "login") return;
  if(currentPortal==='barista' && e.altKey && !e.repeat && !e.ctrlKey && !e.metaKey){
    if(e.code==='KeyM'){e.preventDefault();access.open();return}
    if(e.code==='KeyS'){e.preventDefault();readPage();return}
  }
  if(document.querySelector('.access-panel[open]'))return;
  if(e.key==='Escape')silence();
  if(e.key==='Escape'&&conversation.visible()){conversation.stop();return}
  if(keyName(e)===shortcut()&&!e.repeat){e.preventDefault();talk();return}
  if (currentPortal === "manager" && (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "b") {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (e.altKey && e.key.toLowerCase() === "h") {
    e.preventDefault();
    handoverSupervisor(activeContextEmployeeId());
    return;
  }
  if (e.altKey && e.key.toLowerCase() === "r" && isHandover(activeContextEmployeeId())) {
    e.preventDefault();
    resumeRemote(activeContextEmployeeId());
    return;
  }
  if (currentPortal === "manager" && e.altKey && /^[1-5]$/.test(e.key)) {
    e.preventDefault();
    const idx = Number(e.key) - 1;
    navigateTo(VALID_VIEWS[idx]);
  }
});

window.addEventListener("popstate", () => {
  syncRouteFromLocation(false);
  render();
});

render();
