import { z } from 'zod'

export const label = '更新排班与上岗工作台'

export const schema = z.object({
  action: z
    .enum([
      'auto_schedule',
      'select_employee',
      'complete_training',
      'clock_in',
      'clock_out',
      'handover_supervisor',
      'resume_remote',
      'set_font_scale',
    ])
    .optional(),
  employeeId: z
    .string()
    .regex(/^E(0[1-9]|1\d|20)$/)
    .optional(),
  fontScale: z.enum(['100', '125', '150']).optional(),
  commandText: z.string().max(80).optional(),
  note: z.string().max(240).optional(),
})

export const instruction =
  '右侧嵌入同心咖啡厅真实工作台。只发起操作请求，打卡、培训和接管必须本人核对，不能声称已经完成或虚构薪资。排班填 action="auto_schedule"，选人填 employeeId（E01..E20，如安然=E01、晨曦=E02、嘉树=E03、雨禾=E04、思远=E05），培训打卡填 action="complete_training"，开始/结束上岗填 clock_in/clock_out，呼叫店长接管填 handover_supervisor，恢复上岗填 resume_remote，调整字号填 set_font_scale 与 fontScale。严禁包含真实个人信息或不尊重措辞。'
