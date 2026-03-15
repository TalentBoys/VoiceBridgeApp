# VoiceBridge

Real-time voice translation desktop app powered by SAP AI Core Proxy.

## Tech Stack
- **Tauri v2** + Rust backend (migrating from Electron)
- React 19 + TypeScript + Tailwind CSS + shadcn/ui
- Zustand for state management
- tokio-tungstenite (Rust) for gpt-realtime WebSocket API
- cpal (Rust) for native audio output with dual device support
- Legacy Electron code preserved in `src/main/`, `src/preload/` for reference

## API
All AI calls go through `http://localhost:3000` (SAP AI Core Proxy).

## Commands
- `npm run tauri:dev` - Start Tauri development
- `npm run tauri:build` - Build Tauri for production
- `npm run dev` - Start Electron development (legacy)
- `npm run build` - Build Electron (legacy)
- `npm run typecheck` - Run type checking

## Architecture
- `src-tauri/` — Rust backend (commands, services, state)
- `src/renderer/` — React frontend (shared between Electron and Tauri)
- `src/renderer/src/lib/tauri-bridge.ts` — Runtime bridge (auto-detects Tauri vs Electron)
- `src/main/` — Electron main process (legacy, kept for reference)
- `src/preload/` — Electron preload (legacy, kept for reference)

## Code Conventions
- English comments
- No ternary expressions
- Keep code simple and decoupled
