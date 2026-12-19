import { canWork, type Assignment, type Employee, type ScheduleResult, type Shift } from "./model.ts";

/** Deterministic backtracking: availability and skills are hard constraints. */
export function buildSchedule(employees: Employee[], shifts: Shift[]): ScheduleResult {
  const assignments: Assignment[] = [];
  const uncovered: ScheduleResult["uncovered"] = [];
  const minutes = new Map(employees.map(e => [e.id, 0]));
  const workedDays = new Map<string, Set<number>>();
  const orderedShifts = [...shifts].sort((a, b) => {
    const ac = employees.filter(e => canWork(e, a)).length;
    const bc = employees.filter(e => canWork(e, b)).length;
    return ac - bc || a.day - b.day || a.start - b.start;
  });

  function solve(index: number): boolean {
    if (index >= orderedShifts.length) return true;
    const shift = orderedShifts[index];
    const candidates = employees.filter(employee => {
      if (!canWork(employee, shift)) return false;
      const days = workedDays.get(employee.id);
      return !days?.has(shift.day);
    }).sort((a, b) => (minutes.get(a.id)! - minutes.get(b.id)!) || a.id.localeCompare(b.id));
    if (candidates.length < shift.needed) {
      uncovered.push({ shiftId: shift.id, missing: shift.needed - candidates.length });
      for (const employee of candidates) assign(employee, shift);
      const result = solve(index + 1);
      if (!result) for (const employee of candidates) unassign(employee, shift);
      return result;
    }
    // Explore combinations rather than greedily consuming scarce employees.
    const chosen: Employee[] = [];
    function choose(start: number): boolean {
      if (chosen.length === shift.needed) {
        chosen.forEach(e => assign(e, shift));
        if (solve(index + 1)) return true;
        chosen.forEach(e => unassign(e, shift));
        return false;
      }
      for (let i = start; i <= candidates.length - (shift.needed - chosen.length); i++) {
        chosen.push(candidates[i]);
        if (choose(i + 1)) return true;
        chosen.pop();
      }
      return false;
    }
    if (choose(0)) return true;
    uncovered.push({ shiftId: shift.id, missing: shift.needed });
    return solve(index + 1);
  }

  function assign(employee: Employee, shift: Shift) {
    assignments.push({ shiftId: shift.id, employeeId: employee.id });
    minutes.set(employee.id, minutes.get(employee.id)! + shift.end - shift.start);
    if (!workedDays.has(employee.id)) workedDays.set(employee.id, new Set());
    workedDays.get(employee.id)!.add(shift.day);
  }
  function unassign(employee: Employee, shift: Shift) {
    const i = assignments.findIndex(a => a.shiftId === shift.id && a.employeeId === employee.id);
    if (i >= 0) assignments.splice(i, 1);
    minutes.set(employee.id, minutes.get(employee.id)! - (shift.end - shift.start));
    workedDays.get(employee.id)!.delete(shift.day);
  }

  solve(0);
  return { assignments, uncovered };
}
