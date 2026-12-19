import assert from "node:assert/strict";
import test from "node:test";
import { EMPLOYEES, SHIFTS } from "../src/model.ts";
import { buildSchedule } from "../src/scheduler.ts";
import { parseVoice } from "../src/voice.ts";

const morning = SHIFTS[0];
const employee = {
  ...EMPLOYEES[0], roles: [morning.role],
  availability: [[{ start: morning.start, end: morning.end }]],
};

test("同一天只排一次，第二个班次按实际人数报告缺口", () => {
  const shifts = [morning, { ...morning, id: "extra", needed: 1 }];
  assert.deepEqual(buildSchedule([employee], shifts), {
    assignments: [{ shiftId: morning.id, employeeId: employee.id }],
    uncovered: [{ shiftId: morning.id, missing: 1 }, { shiftId: "extra", missing: 1 }],
  });
});

test("候选人同工时按工号排序，排班不改变原名单", () => {
  const pool = [{ ...employee, id: "E02" }, { ...employee, id: "E01" }];
  const result = buildSchedule(pool, [{ ...morning, needed: 1 }]);
  assert.deepEqual(result.assignments, [{ shiftId: morning.id, employeeId: "E01" }]);
  assert.deepEqual(pool.map(e => e.id), ["E02", "E01"]);
});

test("口令补录工时限定为 5 到 480 分钟，未点名时使用当前员工", () => {
  for (const [input, minutes] of [[1, 5], [47, 47], [999, 480]]) {
    assert.deepEqual(parseVoice("补录" + input + "分钟", "E08"), { type: "add_minutes", employeeId: "E08", minutes });
  }
});
