// Log levels and simple logger for main process
type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3
}

let currentLevel: LogLevel = 'info'

function formatMessage(level: LogLevel, module: string, message: string): string {
  const timestamp = new Date().toISOString()
  return `[${timestamp}] [${level.toUpperCase()}] [${module}] ${message}`
}

export function setLogLevel(level: LogLevel): void {
  currentLevel = level
}

export function createLogger(module: string) {
  return {
    debug(message: string, ...args: unknown[]): void {
      if (LOG_LEVELS.debug >= LOG_LEVELS[currentLevel]) {
        console.debug(formatMessage('debug', module, message), ...args)
      }
    },
    info(message: string, ...args: unknown[]): void {
      if (LOG_LEVELS.info >= LOG_LEVELS[currentLevel]) {
        console.info(formatMessage('info', module, message), ...args)
      }
    },
    warn(message: string, ...args: unknown[]): void {
      if (LOG_LEVELS.warn >= LOG_LEVELS[currentLevel]) {
        console.warn(formatMessage('warn', module, message), ...args)
      }
    },
    error(message: string, ...args: unknown[]): void {
      if (LOG_LEVELS.error >= LOG_LEVELS[currentLevel]) {
        console.error(formatMessage('error', module, message), ...args)
      }
    }
  }
}
