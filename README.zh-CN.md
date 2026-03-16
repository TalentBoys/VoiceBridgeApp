# VoiceBridge

基于 SAP AI Core Proxy 的实时语音翻译桌面应用。

> [English Documentation](./README.md)

## 功能特性

- **实时翻译** — 通过 WebSocket 将音频流传输到 GPT Realtime API，即时获取转录和翻译
- **双音频捕获** — 支持物理麦克风（Web Audio API）或 BlackHole 等虚拟音频设备（原生 cpal）
- **语音合成** — 可选择将翻译结果朗读出来，支持多种语音
- **会议录音** — 自动保存会议音频为 WAV 文件，支持在归档中回放
- **AI 摘要** — 生成会议摘要，提取要点和行动项
- **多语言翻译** — 支持英语、中文、日语、韩语、德语、法语、西班牙语
- **界面国际化** — 应用界面支持简体中文、English、日本語
- **说话人识别** — 自动检测和标记不同说话人，支持重命名
- **学习模式** — 上传音频文件进行转录和翻译练习

## 技术栈

| 层级 | 技术 |
|------|------|
| 桌面框架 | [Tauri v2](https://v2.tauri.app/) + Rust |
| 前端 | React 19 + TypeScript + Tailwind CSS + shadcn/ui |
| 状态管理 | Zustand |
| WebSocket | tokio-tungstenite (Rust)，对接 GPT Realtime API |
| 音频捕获 | cpal (Rust) 原生设备 + Web Audio API 物理麦克风 |
| 音频录制 | hound (Rust) 输出 WAV 文件 |
| API 代理 | SAP AI Core Proxy (`http://localhost:3000`) |

## 项目结构

```
src-tauri/                  # Rust 后端
├── src/
│   ├── commands/           # Tauri 命令处理器（会议、实时、TTS 等）
│   ├── services/           # 核心服务（实时 WS、音频 I/O、录音器、API 客户端）
│   └── state/              # 应用状态（设置、会议存储）
└── Cargo.toml

src/renderer/               # React 前端
├── src/
│   ├── components/         # UI 组件（会议、归档、设置、学习）
│   ├── hooks/              # 自定义 Hooks（音频捕获、设备、播放）
│   ├── stores/             # Zustand 状态管理
│   ├── i18n/               # 国际化（zh-CN、en、ja）
│   ├── lib/                # 工具函数、常量、Tauri 桥接
│   └── types/              # TypeScript 类型定义
└── index.html
```

## 前置要求

- [Node.js](https://nodejs.org/) >= 18
- [Rust](https://rustup.rs/)（stable 工具链）
- [Tauri CLI](https://v2.tauri.app/start/create-project/)（`npm install -g @tauri-apps/cli`）
- SAP AI Core Proxy 运行在 `http://localhost:3000`

## 快速开始

```bash
# 安装依赖
npm install

# 启动开发环境
npm run tauri:dev

# 构建生产版本
npm run tauri:build
# 产物位于: src-tauri/target/release/bundle/dmg/*.dmg (macOS)

# 类型检查
npm run typecheck
```

## 音频设置

VoiceBridge 支持两种音频捕获模式：

1. **物理麦克风** — 开箱即用。浏览器通过 `getUserMedia` 捕获音频。
2. **虚拟音频设备** — 用于捕获系统或应用音频（如会议软件）。安装 [BlackHole 2ch](https://existential.audio/blackhole/)，然后在 设置 > 音频 > 输入设备 中选择。

### 会议中录制双方声音

使用虚拟音频设备（如 BlackHole）捕获 Teams/Zoom 会议音频时，只能录到**对方的声音** — 你自己的声音从麦克风直接发送到会议软件，不经过虚拟设备。

如需同时录制**双方声音**，需要在 macOS 上创建**聚合设备**：

1. 打开**音频 MIDI 设置**（Spotlight 搜索即可）
2. 点击左下角 **+** → **创建聚合设备**
3. 同时勾选 **BlackHole 2ch** 和你的**麦克风**（内置麦克风、USB 麦克风或蓝牙耳机）
4. 在 VoiceBridge 设置 > 音频 > 输入设备 中选择该聚合设备

> **注意：** 如果你经常切换麦克风（如内置麦克风 ↔ 蓝牙耳机），切换后需要更新聚合设备中勾选的麦克风。

## 配置说明

所有设置均通过应用内的设置页面配置：

| 设置项 | 说明 |
|--------|------|
| API 地址 | SAP AI Core Proxy 端点（默认：`http://localhost:3000`） |
| API 密钥 | 可选的 Bearer Token，用于远程端点认证 |
| 源语言 / 目标语言 | 翻译语言对 |
| 音频输入设备 | 物理麦克风或虚拟设备 |
| 语音合成 | 启用/禁用，语音选择 |
| 录音 | 启用/禁用，自定义保存目录 |
| 主题 | 浅色 / 深色 / 跟随系统 |
| 显示语言 | 自动 / 中文 / English / 日本語 |

设置存储在 `~/Library/Application Support/com.voicebridge.app/settings.json`（macOS），完全独立于项目目录，不会被 Git 跟踪。

## 数据存储

| 数据 | 位置 |
|------|------|
| 应用设置 | `~/Library/Application Support/com.voicebridge.app/settings.json` |
| 会议记录 | `~/Library/Application Support/com.voicebridge.app/meetings/*.json` |
| 音频录音 | 与会议记录相同目录（或在设置中自定义目录） |

## 许可证

MIT

## 作者

Darry ([darry.chen@sap.com](mailto:darry.chen@sap.com))
