# VoiceBridge TODO

## UI / Features

1. **Input device 旁边加刷新按钮** — 让新接入的音频设备可以被发现，不需要重启 app。

2. **系统声音作为输入的教程** — 需要 BlackHole + macOS MIDI 设置中创建多输出设备（Aggregate/Multi-Output Device）。在 app 内或文档中提供简单教程。

3. **GPT Realtime prompt 可在 app 内设置** — 允许用户在界面上自定义发送给 GPT Realtime API 的 system prompt。

4. **允许不用 GPT 翻译，全走 fallback 方案** — 提供选项跳过 GPT Realtime，完全使用 fallback 翻译流程。

5. **双向翻译模式** — 开会场景：对方说的话显示原文字幕 + 翻译；我说的话也能翻译后传给对方。需要同时处理两路音频输入（系统声音 + 麦克风），双向实时翻译。

## Bugs

6. **麦克风作为输入时有问题** — 需排查具体表现和原因。

## Configuration

7. **模型设置使用公开 URL 和协议** — 当前用的是 SAP 内部的 endpoint，应改为公开可用的 API URL。
