# VoiceBridge

Real-time voice translation desktop app powered by SAP AI Core Proxy.

## Tech Stack
- **Tauri v2** + Rust backend
- React 19 + TypeScript + Tailwind CSS + shadcn/ui
- Zustand for state management
- tokio-tungstenite (Rust) for gpt-realtime WebSocket API
- cpal (Rust) for native audio output with dual device support

## API
All AI calls go through `http://localhost:3000` (SAP AI Core Proxy).

## Commands
- `npm run tauri:dev` - Start Tauri development
- `npm run tauri:build` - Build Tauri for production
- `npm run typecheck` - Run type checking

## Architecture
- `src-tauri/` — Rust backend (commands, services, state)
- `src/renderer/` — React frontend
- `src/renderer/src/lib/tauri-bridge.ts` — Typed API bridge for Tauri invoke/listen

## Code Conventions
- English comments
- No ternary expressions
- Keep code simple and decoupled
