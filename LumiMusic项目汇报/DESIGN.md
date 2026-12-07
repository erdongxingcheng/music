# DESIGN.md · Lumi 桌面音乐播放器 项目汇报

## 一、全局视觉约定

### ① 画布与安全区

- 画布 1280×720，padding 上下 60 / 左右 60
- 四区纵向区间：页眉 y 60–92（A3 顶条高 6px 贴顶）／标题 y 92–160／正文 y 172–660／页脚 y 670–700

### ② 配色方案（学术蓝，全篇锁定）

| 槽位 | 色值 | 用途 |
| :-- | :-- | :-- |
| 主色 | `#1E4FA8` | 顶条、编号块、强调、结论条 |
| 辅色 | `#3D7BD9` | 第二系列、描边 |
| 强调色 | `#D9534F` | 踩坑/问题标记，单页 ≤1 处 |
| 底色 | `#FFFFFF` / 浅色区 `#F7F9FC` | 主背景 |
| 正文色 | `#1A2230` / 副 `#4A5568` / 辅助 `#8B97A8` | 标题/正文/注释 |

补充：卡片底 `#E8EFF8` 或 `#F0F5FC`，分隔线 `#D6DCE5`，数据黄 `#FFC107`（仅用于关键数字，≤3%）。

### ③ 字体系统

- 中文：思源黑体（Source Han Sans SC）／系统回退 Microsoft YaHei
- 西文/代码：Consolas
- 字号阶梯：封面主标 62 / 页面主标 34 / 卡内小标 24 / 正文 20–22 / 表格 18 / 注释 14

### ④ 视觉母题

每页顶部 6px 主色顶条 + 左上角「LUMI MUSIC · 项目汇报」页眉小字 + 主标题下 1px 贯通细线（`#D6DCE5`）。仅落在主标题一处。

### ⑤ 配图清单

本汇报不追求摄影素材，全部用**结构化图示 + 代码片段**承载证据（技术类汇报的合理选择），以 SVG 架构图与 CodeBlock 为主。

---

## 二、逐页设计

### P1 封面

- type: cover / role: hero / rhythm: peak
- layout: 顶部主色带 + 居中论文式标题 + 底部信息条
- density: 字数约 60 / 留白约 45%
- anti_pattern: 禁止四卡片预览；禁止装饰渐变球；禁止金装饰
- description: 中文主标「Lumi 桌面音乐播放器」，英文长标题 Across-Platform Desktop Music Player，副标「Electron + Web Audio API 本地音乐库实践」，汇报人、课程、日期。

### P2 系统架构与技术选型

- type: content / role: supporting / rhythm: valley
- layout: 5i 综合 —— 左侧三层架构图（SVG 节点串）+ 右侧选型理由与关键数据
- visual: SVG 三层架构（渲染层 / 桥接层 / 系统层）
- density: 字数约 260 / 图 1 / 留白约 15%
- anti_pattern: 禁止把三层画成等大三色块；禁止罗列技术名而不给理由
- description: 讲清 Electron 的三进程分工：主进程管窗口/托盘/热键，渲染进程管界面，preload 做安全桥。给出真实规模：12 个源文件 1626 行、1207 行 JS、Electron 31.7.7、产物 70MB。说明为何选 Electron 而非纯网页：托盘、全局热键、任务栏按钮只有原生进程能做。

### P3 六大技术栈与作用

- type: content / role: supporting / rhythm: valley
- layout: 5h 关键词矩阵 2×3
- density: 字数约 330 / 留白约 12%
- anti_pattern: 禁止六张卡完全同大而无重点；禁止只写名词不写作用
- description: Electron（跨平台桌面外壳）、Web Audio API（音频图：音源→10段 BiquadFilter EQ→AnalyserNode→输出）、ID3v2 二进制解析（自己读 MP3 标签与封面，不依赖库）、LRC 时间轴解析（桌面歌词逐行滚动）、IPC + contextBridge（渲染进程与系统通信的安全边界）、electron-builder（打包成免安装 exe）。

### P4 三个真实踩坑与修复

- type: content / role: supporting / rhythm: valley
- layout: 5c 流程/三行对照：现象 → 根因 → 修复
- density: 字数约 320 / 留白约 12%
- anti_pattern: 禁止只写"遇到问题已解决"式空话；禁止无代码证据
- description: 坑一 Tray 图标从 asar 内加载失败导致窗口永不显示（createTray 在 createWindow 前且无 try/catch）→ 图标移到 resources 外 + 异常兜底 + 单实例锁。坑二 内置歌曲在 asar 内，Chromium 媒体进程读不到 → extraResources 外置 songs 目录。坑三 双击多次开多份 → requestSingleInstanceLock。每个坑都说明"为什么开发时正常、打包后必炸"。

### P5 收获与不足

- type: content / role: supporting / rhythm: valley
- layout: 5a 双栏对照（左：学到什么 / 右：已知不足与下一步）
- density: 字数约 280 / 留白约 18%
- anti_pattern: 禁止"提高了综合能力"式空泛；禁止只写优点不写不足
- description: 左栏三点真实收获：理解进程模型与安全边界、学会读二进制格式规范、学会用开发者工具定位打包后问题。右栏不足：无在线音乐源、EQ 仅 10 段固定、歌词无手动校准、未做签名因此有 SmartScreen 提示。收尾一句判断。