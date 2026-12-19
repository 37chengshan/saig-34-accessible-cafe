import { DAYS, EMPLOYEES, type Employee } from "./model.ts";

export type VoiceCommand =
  | { type: "schedule" }
  | { type: "reset" }
  | { type: "cover"; employeeId?: string }
  | { type: "request_swap"; employeeId: string; day?: number }
  | { type: "assign_employee"; employeeId: string; day?: number }
  | { type: "payroll_summary" }
  | { type: "export_schedule_csv" }
  | { type: "export_payroll_csv" }
  | { type: "read" }
  | { type: "read_day"; day: number }
  | { type: "font"; delta: number }
  | { type: "font_set"; scale: number }
  | { type: "training"; employeeId?: string }
  | { type: "start"; employeeId?: string }
  | { type: "stop"; employeeId?: string }
  | { type: "add_minutes"; employeeId: string; minutes: number }
  | { type: "handover"; employeeId?: string }
  | { type: "resume"; employeeId?: string }
  | { type: "settlement" }
  | { type: "unknown"; text: string };

const MIN_EXTRA_MINUTES = 5;
const MAX_EXTRA_MINUTES = 8 * 60;

/** Resolve an explicit employee first, otherwise use the current operator. */
export function parseVoice(
  raw: string,
  currentEmployeeId = "E01",
  employees: readonly Employee[] = EMPLOYEES,
): VoiceCommand {
  const text = raw.replace(/[，。！？、\s]/g, "");
  if (!text) return { type: "unknown", text: raw };

  const matchedEmp = findEmployee(text, employees);
  const dayIdx = DAYS.findIndex(d => text.includes(d));

  // 1. Export CSV commands ("导出排班表", "导出薪资单", "导出结算表")
  if (/导出|下载/.test(text)) {
    if (/排班/.test(text)) return { type: "export_schedule_csv" };
    if (/薪资|工资|结算|工时/.test(text)) return { type: "export_payroll_csv" };
  }

  // 2. Broadcast today's payroll summary ("播报今日薪资汇总", "朗读薪资汇总")
  if (/薪资汇总|工资汇总|结算汇总|播报今日薪资|播报薪资/.test(text)) {
    return { type: "payroll_summary" };
  }

  // 3. Explicit swap request ("帮安然申请代班", "申请代班", "请假代班")
  if (/申请代班|申请调班|请假/.test(text)) {
    return {
      type: "request_swap",
      employeeId: matchedEmp ?? currentEmployeeId,
      ...(dayIdx >= 0 ? { day: dayIdx } : {}),
    };
  }

  // 4. Assign specific employee into schedule ("给安然排班", "帮思远排周三班")
  if (matchedEmp && /(?:给|帮|为|安排).*(?:排.*班|排入)/.test(text)) {
    return {
      type: "assign_employee",
      employeeId: matchedEmp,
      ...(dayIdx >= 0 ? { day: dayIdx } : {}),
    };
  }

  if (/自动排班|公平排班|开始排班|排一班/.test(text)) return { type: "schedule" };
  if (/清空重排|清空排班/.test(text)) return { type: "reset" };

  // Explicit percentage font scale (e.g. "切换125%大字模式", "150%字号", "100%标准")
  const scaleMatch = text.match(/(100|125|150)%?/);
  if (scaleMatch && /字|模式|缩放|显示|%/.test(text)) {
    return { type: "font_set", scale: Number(scaleMatch[1]) };
  }
  if (/大字|放大字|字体放大/.test(text)) return { type: "font", delta: 1 };
  if (/小字|缩小字|字体缩小/.test(text)) return { type: "font", delta: -1 };
  if (/标准字|恢复字体/.test(text)) return { type: "font", delta: 0 };

  // Read a specific day's schedule (e.g. "朗读周一排班", "播报周三排班")
  if (dayIdx >= 0 && /朗读|读屏|读一下|播报|查看|排班/.test(text)) {
    return { type: "read_day", day: dayIdx };
  }

  // Add overtime / supplemental minutes to a specific employee (e.g. "给安然加时90分钟")
  const addMinMatch = text.match(/(?:加时|补录|核增|增加|加)(\d{1,3})(?:分钟|分)?/);
  if (addMinMatch) {
    const mins = Math.max(MIN_EXTRA_MINUTES, Math.min(MAX_EXTRA_MINUTES, Number(addMinMatch[1])));
    return { type: "add_minutes", employeeId: matchedEmp ?? currentEmployeeId, minutes: mins };
  }

  if (/一键代班|智能顶班|找人代班|换班|调班|代班/.test(text)) {
    return { type: "cover", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/呼叫店长|店长接管|紧急接管|请求协助|暂停休息/.test(text)) {
    return { type: "handover", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/恢复上岗|继续上岗|恢复远程/.test(text)) {
    return { type: "resume", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/结算|工资|薪资|工时汇总/.test(text)) return { type: "settlement" };
  if (/培训打卡|完成培训|打卡培训/.test(text)) {
    return { type: "training", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/结束上岗|下班|停止计时/.test(text)) {
    return { type: "stop", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/开始上岗|上班|开始计时/.test(text)) {
    return { type: "start", employeeId: matchedEmp ?? currentEmployeeId };
  }
  if (/朗读|读屏|读一下|播报/.test(text)) return { type: "read" };

  return { type: "unknown", text: raw };
}

function parseChineseNumber(token: string): number {
  if (/^\d+$/.test(token)) return Number(token);
  const cnMap: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (token === "十") return 10;
  if (token.length === 1 && cnMap[token]) return cnMap[token];
  if (token.startsWith("十") && token.length === 2) return 10 + (cnMap[token[1]] || 0);
  if (token.endsWith("十") && token.length === 2 && cnMap[token[0]]) return cnMap[token[0]] * 10;
  if (token.length === 3 && token[1] === "十" && cnMap[token[0]] && cnMap[token[2]]) {
    return cnMap[token[0]] * 10 + cnMap[token[2]];
  }
  return NaN;
}

function findEmployee(text: string, employees: readonly Employee[]): string | undefined {
  const idMatch = text.match(/E(\d{2,3})/i);
  if (idMatch) {
    const candidateId = `E${idMatch[1]}`;
    if (employees.some(e => e.id === candidateId)) return candidateId;
  }

  const byName = [...employees].sort((a, b) => b.name.length - a.name.length);
  for (const emp of byName) {
    if (emp.name && text.includes(emp.name)) return emp.id;
  }

  const numMatch = text.match(/(?:员工)?([0-9一二三四五六七八九十]{1,3})号/);
  if (!numMatch) return undefined;
  const number = parseChineseNumber(numMatch[1]);
  if (!Number.isFinite(number) || number < 1) return undefined;
  const targetId = `E${String(number).padStart(2, "0")}`;
  if (employees.some(e => e.id === targetId)) return targetId;
  return number <= 20 ? targetId : undefined;
}
