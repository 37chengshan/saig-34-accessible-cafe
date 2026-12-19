<p align="center"><img src="docs/icon.svg" width="64" alt=""></p>
<h1 align="center">同心咖啡厅 · 远程上岗排班</h1>

员工可以在家查班、完成培训、记录工时；店长按大家的空闲时间排班，月底按班次核对工资。

[▶ 在线体验](https://cafe.citygenius.top/) · [🏠 数命平台总站](https://hub.citygenius.top/) · ▶ 演示视频：待补

## 对照赛题

| 要求 | 实现方式 | 状态 |
| --- | --- | :---: |
| 按每个人可工作的时段自动排班 | 先核对可用时段和岗位技能，再分配班次。无法覆盖的岗位显示缺口，不强行安排。 | ✅ |
| 在线培训打卡和上岗计时 | 记录课程进度和上岗时段，按整分钟与小时工资计算报酬，支持 CSV 导出。 | ✅ |
| 界面支持读屏、大字、语音操作 | 支持动态读屏提示、三级字号和语音指令。语音识别依赖浏览器与麦克风权限，尚未完成真实读屏器和真机语音联测。 | ⚠️ |

### 验收标准

| 标准 | 分值 | 实测证据 |
| --- | ---: | --- |
| 排班满足每人时段 | 30 | [排班用例](tests/scheduler.test.ts) 核对 20 位虚构员工、21 个班次、42 人次，以及同日不重复和缺员提示。 |
| 计时结算正确 | 25 | `node --test tests/scheduler.test.ts` 本次工作区 19 项通过，含跨午夜、交接、工时和结算导出。 |
| 读屏和语音操作可用 | 25 | `aria-live` 状态提示；字号 100%、125%、150%。测试覆盖指令解析，不等于系统读屏和真实麦克风验收。 |
| 说明完整 | 20 | [验收清单](acceptance.yaml) 与下方双角色体验步骤。 |

## 架构

![同心咖啡厅 · 远程上岗排班架构图](docs/architecture.png)

[下载交互图源](docs/architecture.html)（保存后用浏览器打开）

- 前端：TypeScript 和 Vite 构建角色入口，`scheduler.ts` 排班，`model.ts` 核算工时与报酬。
- 服务：独立版由 Vite 在本机同端口提供网页和 /api/cafe/voice/read、/api/cafe/voice/turn。启动前在服务端环境设置 DEEPSEEK_TOOLS_API_KEY 与 OPENDESIGN_API_KEY；不填仍可试用 43 段预录素材、系统朗读和文字口令。不得将密钥写入前端或提交仓库。
- 结算：默认 0 分钟，旧示例与补录记录隔离保留，不计薪；30/90 分钟试算不入账。模拟顾客呼叫用于演练，不是真实订单。
- 存储：`store.ts` 将班次、培训、工时与体验会话存入本机 localStorage；不同设备不自动同步。
- 语音：浏览器 SpeechRecognition 识别口令，`voice.ts` 解析动作，系统语音可朗读。扩展版可用预录音频与平台朗读接口，独立排班不依赖文本模型。

## 快速开始

准备 Node.js 24 和 npm，`PORT` 可更改启动端口。使用麦克风需要浏览器支持并授权。变量名及示例见 [.env.example](.env.example)。

```bash
npm install
npm run build
bash start.sh
```

打开 [本地页面](http://127.0.0.1:4192/)。先体验店长，调整一名员工的可用时段并排班。再在同一浏览器切换员工体验，完成培训、开始和结束上岗，最后回到店长端核对结算表。

## 目录结构

```text
.
├── README.md
├── acceptance.yaml
├── docs/
│   ├── architecture.html
│   ├── architecture.png
│   └── icon.svg
├── env.example
├── hub-plugin/
│   └── agents/
├── index.html
├── package-lock.json
├── package.json
├── public/
│   ├── cafe.webp
│   └── icons/
├── src/
│   ├── main.ts
│   ├── model.ts
│   ├── scheduler.ts
│   ├── store.ts
│   ├── style.css
│   └── voice.ts
├── start.sh
├── tests/
│   ├── a11y.mjs
│   └── scheduler.test.ts
└── tsconfig.json
```

## 合规与红线

- **不使用真实员工信息**：默认使用 20 位虚构员工，演示只录入示例资料。体验登录与本地存储不适合保存真实人事数据。
- **界面和文字尊重每一位员工**：班次按技能与可用时间安排，界面按岗位和任务提示，提供键盘、字号和语音等操作选择。

## 截图

仓库未收录界面截图。可从 [同心咖啡厅](https://cafe.citygenius.top/) 分别进入员工上岗页和店长工作台。
