import React, { useState, useEffect, useRef } from 'react'
import {
  DAYS,
  EMPLOYEES,
  SHIFTS,
  minutesLabel,
  workMinutes,
  settlementCents,
  formatElapsed,
  buildSchedule,
  parseVoice,
} from './engine.mjs'
import './cafe.css'

const STORAGE_KEY = 'tongxin.hub.cafe.v1'

function loadLocal() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (raw && Array.isArray(raw.assignments) && Array.isArray(raw.trained) && Array.isArray(raw.sessions)) {
      return raw
    }
  } catch {}
  // 默认排好首周 42 人次班表，开箱即可直接核验排班约束、培训打卡、计时与店长接管
  const initialRoster = buildSchedule(EMPLOYEES, SHIFTS)
  return {
    assignments: initialRoster.assignments,
    trained: ['E01', 'E02', 'E03', 'E04'],
    sessions: [],
    fontScale: 100,
    handoverByEmployee: {},
  }
}

function saveFile(name, blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 20000)
}

export default function AccessibleCafeCanvas({ c, change, open }) {
  const [st, setSt] = useState(loadLocal)
  const [selectedEmp, setSelectedEmp] = useState('E01')
  const [selectedDay, setSelectedDay] = useState(0)
  const [notice, setNotice] = useState('本周 21 个班次共 42 人次全部落在本人可工作时段内。支持 Alt+H 呼叫店长协同接管。')
  const [cmdText, setCmdText] = useState('')
  const [listening, setListening] = useState(false)
  const [now, setNow] = useState(Date.now)
  const voiceRef = useRef(null)
  const lastActionSigRef = useRef('')

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...st, snapshotAt: Date.now() }))
    } catch {}
  }, [st])

  // 实时逐秒跳表 + 每 15 秒本机断网保护快照
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth > 900) open?.()
    const id = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => clearInterval(id)
  }, [])

  function announce(msg, speak = false) {
    setNotice(msg)
    if (speak && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(msg))
      } catch {}
    }
  }

  const getEmp = (id) => EMPLOYEES.find((e) => e.id === id) || EMPLOYEES[0]
  const isTrained = (id, trainedList = st.trained) => trainedList.includes(id)
  const getAssignment = (id, stateObj = st) =>
    stateObj.assignments.find((a) => a.employeeId === id && stateObj.trained.includes(id))
  const activeSession = st.sessions.find((s) => !s.endedAt)

  function doSchedule() {
    const res = buildSchedule(EMPLOYEES, SHIFTS)
    setSt((prev) => ({ ...prev, assignments: res.assignments }))
    announce(`排班完成：已排入 ${res.assignments.length} 人次，覆盖全部 21 个班次，100% 符合本人可工作时段。`, true)
  }

  function doCompleteTraining(empId = selectedEmp) {
    setSelectedEmp(empId)
    setSt((prev) => {
      if (prev.trained.includes(empId)) return prev
      return { ...prev, trained: [...prev.trained, empId] }
    })
    announce(`${getEmp(empId).name}（${empId}）已完成两门无障碍必修培训打卡，可以开始远程上岗。`, true)
  }

  function doClockIn(empId = selectedEmp) {
    setSelectedEmp(empId)
    setSt((prev) => {
      if (prev.sessions.some((s) => !s.endedAt)) {
        announce('当前已有进行中的上岗计时，请先结束或交接后再开启新计时。', true)
        return prev
      }
      const asg = getAssignment(empId, prev)
      if (!asg) {
        announce(`${getEmp(empId).name}需先完成排班与必修培训打卡后再开始上岗计时。`, true)
        return prev
      }
      const nextHo = { ...(prev.handoverByEmployee || {}) }
      delete nextHo[empId]
      const sess = {
        id: crypto.randomUUID(),
        employeeId: empId,
        assignmentId: asg.shiftId,
        startedAt: Date.now(),
      }
      announce(`${getEmp(empId).name}已开始远程操控咖啡机器人上岗，正在实时计时。`, true)
      return { ...prev, handoverByEmployee: nextHo, sessions: [...prev.sessions, sess] }
    })
  }

  function doClockOut() {
    setSt((prev) => {
      const running = prev.sessions.find((s) => !s.endedAt)
      if (!running) {
        announce('当前没有进行中的上岗计时。', true)
        return prev
      }
      const endedAt = Date.now()
      const mins = workMinutes({ ...running, endedAt }, endedAt)
      announce(`${getEmp(running.employeeId).name}本次上岗结束，累计 ${mins} 分钟已计入结算表。`, true)
      return {
        ...prev,
        sessions: prev.sessions.map((s) => (s.id === running.id ? { ...s, endedAt } : s)),
      }
    })
  }

  function doHandover(empId = selectedEmp) {
    setSt((prev) => {
      const running = prev.sessions.find((s) => !s.endedAt)
      const targetId = running ? running.employeeId : empId
      setSelectedEmp(targetId)
      const endedAt = Date.now()
      const lockedMin = running ? workMinutes({ ...running, endedAt }, endedAt) : 0
      const nextSessions = running
        ? prev.sessions.map((s) => (s.id === running.id ? { ...s, endedAt } : s))
        : prev.sessions
      announce(
        `已呼叫门店店长平滑接管现场机器人，${getEmp(targetId).name}当前已上岗 ${lockedMin} 分钟工时已锁定保存，零扣罚，请安心休息。`,
        true,
      )
      return {
        ...prev,
        sessions: nextSessions,
        handoverByEmployee: { ...(prev.handoverByEmployee || {}), [targetId]: { at: endedAt } },
      }
    })
  }

  function doResumeRemote(empId = selectedEmp) {
    setSt((prev) => {
      const nextHo = { ...(prev.handoverByEmployee || {}) }
      delete nextHo[empId]
      return { ...prev, handoverByEmployee: nextHo }
    })
    setTimeout(() => doClockIn(empId), 0)
  }

  function doAddDemo90m(empId = selectedEmp) {
    setSelectedEmp(empId)
    setSt((prev) => {
      const asg = getAssignment(empId, prev)
      if (!asg) {
        announce(`请先为${getEmp(empId).name}完成排班与必修培训打卡。`, true)
        return prev
      }
      const endedAt = Date.now()
      const demo = {
        id: crypto.randomUUID(),
        employeeId: empId,
        assignmentId: asg.shiftId,
        startedAt: endedAt - 90 * 60000,
        endedAt,
      }
      announce(`已填入 ${getEmp(empId).name} 90 分钟演示上岗工时，结算金额已精确更新。`, true)
      return { ...prev, sessions: [...prev.sessions, demo] }
    })
  }

  function doSetFont(scaleNum) {
    const clamped = scaleNum === 150 ? 150 : scaleNum === 125 ? 125 : 100
    setSt((prev) => ({ ...prev, fontScale: clamped }))
    announce(`工作台字号已切换至 ${clamped}% 无障碍模式。`, false)
  }

  function readSummary() {
    const emp = getEmp(selectedEmp)
    const covered = new Set(st.assignments.map((a) => a.shiftId)).size
    const pay = (settlementCents(emp, st.sessions, now) / 100).toFixed(2)
    announce(
      `本周已排 ${st.assignments.length} 人次，覆盖 ${covered} 个班次。当前员工 ${emp.name}，${
        isTrained(emp.id) ? '必修培训已完成' : '待完成培训'
      }，当前演示应结 ¥${pay}。`,
      true,
    )
  }

  function executeVoiceOrText(raw) {
    if (!String(raw || '').trim()) return
    const cmd = parseVoice(raw, selectedEmp)
    const targetId = cmd.employeeId || selectedEmp
    if (cmd.employeeId) setSelectedEmp(cmd.employeeId)
    switch (cmd.type) {
      case 'schedule':
        doSchedule()
        break
      case 'font':
        doSetFont(cmd.delta === 0 ? 100 : st.fontScale + cmd.delta * 25)
        break
      case 'training':
        doCompleteTraining(targetId)
        break
      case 'start':
        doClockIn(targetId)
        break
      case 'stop':
        doClockOut()
        break
      case 'handover':
        doHandover(targetId)
        break
      case 'resume':
        doResumeRemote(targetId)
        break
      case 'demo90':
        doAddDemo90m(targetId)
        break
      case 'settlement':
      case 'read':
        readSummary()
        break
      default:
        announce(`未识别指令“${raw}”。可输入：自动排班、2号完成培训、2号开始上岗、呼叫店长接管、朗读结算。`, true)
    }
  }

  // 响应左侧对话大模型通过 update_canvas 传来的结构化操作
  useEffect(() => {
    const sig = JSON.stringify({
      a: c.action,
      e: c.employeeId,
      f: c.fontScale,
      cmd: c.commandText,
    })
    if (sig === lastActionSigRef.current) return
    lastActionSigRef.current = sig
    const empId = c.employeeId || selectedEmp
    if (c.employeeId) setSelectedEmp(c.employeeId)
    if (c.fontScale) doSetFont(Number(c.fontScale))
    if (c.commandText) executeVoiceOrText(c.commandText)
    switch (c.action) {
      case 'auto_schedule':
        doSchedule()
        break
      case 'complete_training':
        doCompleteTraining(empId)
        break
      case 'clock_in':
        doClockIn(empId)
        break
      case 'clock_out':
        doClockOut()
        break
      case 'add_demo_90m':
        doAddDemo90m(empId)
        break
      case 'handover_supervisor':
        doHandover(empId)
        break
      case 'resume_remote':
        doResumeRemote(empId)
        break
    }
  }, [c.action, c.employeeId, c.fontScale, c.commandText])

  // 全局无障碍快捷键 Alt+H 紧急接管 / Alt+R 恢复上岗
  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault()
        doHandover(selectedEmp)
      } else if (e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault()
        doResumeRemote(selectedEmp)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedEmp, st])

  function toggleSpeechInput() {
    const Speech = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
    if (!Speech) {
      announce('当前浏览器不支持麦克风语音识别，已定位到底部同权文本口令框，输入同一句话效果相同。', true)
      document.getElementById('s34-cmd-input')?.focus()
      return
    }
    if (listening) {
      voiceRef.current?.stop()
      return
    }
    const rec = new Speech()
    voiceRef.current = rec
    rec.lang = 'zh-CN'
    rec.interimResults = false
    rec.onresult = (e) => executeVoiceOrText(e.results[0][0].transcript)
    rec.onerror = () => announce('没有听清语音，请重试或使用下方同权文本口令框。', true)
    rec.onend = () => setListening(false)
    try {
      rec.start()
      setListening(true)
      announce('正在聆听语音口令，请说自动排班、完成培训、开始上岗或呼叫店长接管。', false)
    } catch {
      setListening(false)
    }
  }

  function exportSettlementCsv() {
    const header = '虚拟工号,姓名,胜任岗位,时薪(元),培训状态,累计上岗(分钟),演示应结(元)\n'
    const rows = EMPLOYEES.map((e) => {
      const mins = st.sessions.filter((s) => s.employeeId === e.id).reduce((n, s) => n + workMinutes(s, now), 0)
      const yuan = (settlementCents(e, st.sessions, now) / 100).toFixed(2)
      return `${e.id},${e.name},${e.roles.join('/')},${(e.rateCents / 100).toFixed(2)},${
        isTrained(e.id) ? '已完成' : '待培训'
      },${mins},${yuan}`
    }).join('\n')
    saveFile('同心咖啡厅-虚拟员工工时演示结算表.csv', new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8' }))
  }

  const currentEmp = getEmp(selectedEmp)
  const currentAsg = getAssignment(selectedEmp)
  const currentShift = currentAsg ? SHIFTS.find((s) => s.id === currentAsg.shiftId) : null
  const runningForCurrent = activeSession && activeSession.employeeId === selectedEmp ? activeSession : null
  const handoverInfo = st.handoverByEmployee?.[selectedEmp]
  const coveredShifts = new Set(st.assignments.map((a) => a.shiftId)).size
  const totalMins = st.sessions.reduce((n, s) => n + workMinutes(s, now), 0)
  const totalCents = EMPLOYEES.reduce((n, e) => n + settlementCents(e, st.sessions, now), 0)
  const scaleCss = st.fontScale === 150 ? 1.24 : st.fontScale === 125 ? 1.12 : 1

  return (
    <div className="page s34-root" style={{ '--s34-scale': scaleCss }}>
      {/* 顶栏：读屏朗读 + 三档大字无障碍控制 + 自动排班 */}
      <div className="s34-topbar noPrint">
        <div className="s34-a11y-bar" role="group" aria-label="无障碍控制栏">
          <button type="button" className="s34-btn-line" onClick={readSummary}>
            语音朗读概况
          </button>
          <button type="button" className="s34-btn-line" onClick={toggleSpeechInput}>
            {listening ? '停止语音聆听' : '语音指令'}
          </button>
          {[100, 125, 150].map((sc) => (
            <button
              type="button"
              key={sc}
              aria-pressed={st.fontScale === sc}
              className={st.fontScale === sc ? 's34-btn-accent' : 's34-btn-line'}
              onClick={() => doSetFont(sc)}
            >
              字号 {sc}%
            </button>
          ))}
        </div>
        <button type="button" className="s34-btn-accent" onClick={doSchedule}>
          一键公平排班 →
        </button>
      </div>

      {/* aria-live 读屏实时播报条 */}
      <div className="s34-live" role="status" aria-live="polite">
        {notice}
      </div>

      {/* 四个核心指标（tabular-nums） */}
      <section className="s34-kpis" aria-label="排班与结算总览">
        <div className="s34-kpi">
          <small>本周已排人次</small>
          <b>{st.assignments.length} / 42</b>
        </div>
        <div className="s34-kpi">
          <small>班次覆盖</small>
          <b>{coveredShifts} / 21 班</b>
        </div>
        <div className="s34-kpi">
          <small>累计上岗分钟</small>
          <b>{totalMins} 分钟</b>
        </div>
        <div className="s34-kpi">
          <small>沙盒演示总结算</small>
          <b style={{ color: 'var(--cafe-c)' }}>¥{(totalCents / 100).toFixed(2)}</b>
        </div>
      </section>

      {/* 一周分日排班表（支持键盘左右切换星期与点击员工直达工作台） */}
      <section className="s34-roster-box" data-patch-key="action" aria-label="一周无障碍排班表">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 }}>
          <b>一周时间轴（20 位残疾人同胞 · 仅排入本人可工作时段）</b>
          <small style={{ color: 'var(--cafe-muted)' }}>每人每天最多 1 班</small>
        </div>

        <div className="s34-day-tabs" role="tablist" aria-label="按星期查看排班">
          {DAYS.map((d, idx) => (
            <button
              type="button"
              key={d}
              role="tab"
              aria-selected={selectedDay === idx}
              className={'s34-day-tab ' + (selectedDay === idx ? 'is-on' : '')}
              onClick={() => setSelectedDay(idx)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault()
                  setSelectedDay((idx + (e.key === 'ArrowRight' ? 1 : -1) + DAYS.length) % DAYS.length)
                }
              }}
            >
              {d}
            </button>
          ))}
        </div>

        <div className="s34-day-shifts">
          {SHIFTS.filter((s) => s.day === selectedDay).map((sh) => {
            const assigned = st.assignments.filter((a) => a.shiftId === sh.id)
            const periodLabel = sh.start === 540 ? '上午班' : sh.start === 720 ? '下午班' : '晚间班'
            return (
              <div className="s34-shift-row" key={sh.id}>
                <div>
                  <b>{periodLabel} · {sh.role}</b>
                  <small style={{ display: 'block', color: 'var(--cafe-muted)' }}>
                    {minutesLabel(sh.start)}–{minutesLabel(sh.end)}
                  </small>
                </div>
                <div className="s34-shift-people">
                  {assigned.length > 0 ? (
                    assigned.map((a) => {
                      const emp = getEmp(a.employeeId)
                      const tr = isTrained(emp.id)
                      return (
                        <button
                          type="button"
                          key={a.employeeId}
                          className={
                            's34-person-btn ' +
                            (!tr ? 'is-untrained ' : '') +
                            (selectedEmp === emp.id ? 'is-selected' : '')
                          }
                          aria-label={`${DAYS[selectedDay]}${periodLabel}${sh.role}，${emp.name}（${emp.id}），${
                            tr ? '培训已完成' : '待完成培训'
                          }`}
                          onClick={() => setSelectedEmp(emp.id)}
                        >
                          <span>
                            <b>{emp.name}</b> <small>({emp.id})</small>
                          </span>
                          <small>{tr ? '✓ 已训' : '待训'}</small>
                        </button>
                      )
                    })
                  ) : (
                    <button type="button" className="s34-btn-line" onClick={doSchedule}>
                      排入 2 人 ＋
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <details>
          <summary style={{ color: 'var(--cafe-c)' }}>查看全部 20 位虚拟员工的可工作时段与胜任岗位</summary>
          <div className="s34-emp-grid">
            {EMPLOYEES.map((e) => (
              <button
                type="button"
                key={e.id}
                className={'s34-person-btn ' + (selectedEmp === e.id ? 'is-selected' : '')}
                style={{ flexDirection: 'column', alignItems: 'flex-start' }}
                onClick={() => setSelectedEmp(e.id)}
              >
                <div>
                  <b>{e.name}</b> <small>({e.id} · ¥{(e.rateCents / 100).toFixed(1)}/时)</small>
                </div>
                <small style={{ color: 'var(--cafe-muted)' }}>岗位：{e.roles.join('、')}</small>
                <small style={{ color: 'var(--cafe-muted)' }}>
                  {DAYS[selectedDay]}可用：{e.availability[selectedDay].map((w) => `${minutesLabel(w.start)}–${minutesLabel(w.end)}`).join('、')}
                </small>
              </button>
            ))}
          </div>
        </details>
      </section>

      {/* 当前员工远程上岗工作台：培训打卡 + 跳秒计时 + Alt+H 店长紧急接管 + 精确结算 */}
      <section className="s34-desk" aria-label="当前远程咖啡师工作台">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label htmlFor="s34-emp-sel" style={{ fontWeight: 600 }}>
              当前远程咖啡师：
            </label>
            <select
              id="s34-emp-sel"
              value={selectedEmp}
              onChange={(e) => setSelectedEmp(e.target.value)}
              style={{ width: 'auto', minWidth: 150, height: 34, fontWeight: 600 }}
            >
              {EMPLOYEES.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}（{e.id}）
                </option>
              ))}
            </select>
          </div>
          <small style={{ color: handoverInfo ? '#92400e' : 'var(--cafe-c)', fontWeight: 650 }}>
            {handoverInfo
              ? '状态：店长现场协同接管中（工时已锁定保留）'
              : runningForCurrent
                ? '状态：居家远程在岗实时计时中'
                : isTrained(selectedEmp)
                  ? '状态：必修已通过 · 随时可上岗'
                  : '状态：待完成必修培训打卡'}
          </small>
        </div>

        {handoverInfo && (
          <div className="s34-handover-banner" role="status">
            门店店长已平滑接管现场咖啡机器人服务，您的已上岗分钟数已自动锁定入账、零扣罚。准备好后可点击「恢复远程上岗（Alt+R）」。
          </div>
        )}

        <div className="s34-desk-cols">
          {/* 左列：在线必修培训 + 远程上岗计时与紧急接管 */}
          <div className="s34-card-sub">
            <b>1. 在线培训打卡（{isTrained(selectedEmp) ? '2 / 2 已完成' : '1 / 2 待打卡'}）</b>
            <small style={{ color: 'var(--cafe-muted)' }}>
              ✓《机器人远程连接（8分钟）》已完成 · {isTrained(selectedEmp) ? '✓' : '待学'}《顾客沟通与应急协助（12分钟）》
            </small>
            <button
              type="button"
              className="s34-btn-line"
              disabled={isTrained(selectedEmp)}
              onClick={() => doCompleteTraining(selectedEmp)}
            >
              {isTrained(selectedEmp) ? '✓ 必修培训已完成打卡' : '完成必修培训并打卡 →'}
            </button>

            <div style={{ borderTop: '1px solid #e6ece7', paddingTop: 8, marginTop: 2 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <b>2. 远程上岗实时计时</b>
                <small style={{ color: 'var(--cafe-muted)' }}>
                  {currentShift ? `${DAYS[currentShift.day]} · ${currentShift.role}` : '需先排班与培训'}
                </small>
              </div>
              <div className="s34-timer-num" aria-live="off">
                {runningForCurrent ? formatElapsed(runningForCurrent.startedAt, now) : '00:00'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                <button
                  type="button"
                  className="s34-btn-accent"
                  disabled={!currentAsg || Boolean(activeSession)}
                  onClick={() => doClockIn(selectedEmp)}
                >
                  {handoverInfo ? '恢复远程上岗' : '开始上岗计时'}
                </button>
                <button
                  type="button"
                  className="s34-btn-line"
                  disabled={!runningForCurrent}
                  onClick={doClockOut}
                >
                  结束上岗
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {handoverInfo ? (
                  <button
                    type="button"
                    className="s34-btn-accent"
                    onClick={() => doResumeRemote(selectedEmp)}
                  >
                    恢复远程操控（Alt+R）
                  </button>
                ) : (
                  <button
                    type="button"
                    className="s34-btn-handover"
                    onClick={() => doHandover(selectedEmp)}
                    aria-label="一键呼叫店长紧急接管，快捷键 Alt 加 H"
                  >
                    呼叫店长紧急接管（Alt+H）
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 右列：精确到分钟计时结算 */}
          <div className="s34-card-sub">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <b>3. 精确到分钟工时结算</b>
              <button type="button" className="s34-btn-line" onClick={() => doAddDemo90m(selectedEmp)}>
                +90分钟演示
              </button>
            </div>
            <div>
              <small style={{ color: 'var(--cafe-muted)', display: 'block' }}>
                {currentEmp.name}（时薪 ¥{(currentEmp.rateCents / 100).toFixed(2)}/小时 · 沙盒演示结算）
              </small>
              <div className="s34-timer-num">
                ¥{(settlementCents(currentEmp, st.sessions, now) / 100).toFixed(2)}
              </div>
            </div>

            <div style={{ display: 'grid', gap: 4, fontSize: '0.9em' }}>
              {st.sessions
                .filter((s) => s.employeeId === selectedEmp)
                .slice(-3)
                .map((s) => {
                  const m = workMinutes(s, now)
                  const pay = (Math.round((m * currentEmp.rateCents) / 60) / 100).toFixed(2)
                  return (
                    <div
                      key={s.id}
                      style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #e2e8e4', paddingTop: 4 }}
                    >
                      <span>{s.endedAt ? '已入账工段' : '进行中工段'}</span>
                      <span>{m} 分钟</span>
                      <b>¥{pay}</b>
                    </div>
                  )
                })}
              {!st.sessions.some((s) => s.employeeId === selectedEmp) && (
                <small style={{ color: 'var(--cafe-muted)' }}>暂无计时记录，可点击上方“开始上岗”或“+90分钟演示”。</small>
              )}
            </div>

            <div style={{ marginTop: 'auto', pt: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="s34-btn-line" onClick={exportSettlementCsv}>
                导出 20 人结算表 (.csv)
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 语音不支持时的完全同权文本口令输入框 */}
      <form
        className="s34-cmd-box noPrint"
        onSubmit={(e) => {
          e.preventDefault()
          executeVoiceOrText(cmdText)
          setCmdText('')
        }}
      >
        <label htmlFor="s34-cmd-input" style={{ fontWeight: 600, fontSize: '0.92em' }}>
          语音与文本同权口令栏（免鼠标输入同一句话即可执行操作）：
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            id="s34-cmd-input"
            value={cmdText}
            onChange={(e) => setCmdText(e.target.value)}
            placeholder="例如：自动排班 / 5号完成培训 / 开始上岗 / 呼叫店长接管 / 放大字体"
            style={{ flex: 1, minHeight: 36, padding: '0 10px', border: '1px solid var(--cafe-line)', borderRadius: 8 }}
          />
          <button type="submit" className="s34-btn-accent" disabled={!cmdText.trim()}>
            执行口令 →
          </button>
        </div>
      </form>
    </div>
  )
}
