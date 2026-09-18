import { invoke } from '@tauri-apps/api/core';
import type { AppError, CodexAccount, LoginResult, QuotaRequestLog, QuotaRequestReason, QuotaResult, RuntimeStatus } from '../types/account';
// Single IPC boundary. No fetch, filesystem plugins, token storage or OAuth URL handling in JS.
export const api = {
  list: () => invoke<CodexAccount[]>('list_accounts'),
  status: () => invoke<RuntimeStatus[]>('get_runtime_status'),
  login: (accountId?: string) => invoke<LoginResult>('start_oauth_login', { accountId: accountId ?? null }),
  cancel: () => invoke<void>('cancel_oauth_login'),
  remove: (accountId: string) => invoke<void>('delete_account', { accountId }),
  refresh: (accountId: string, reason: QuotaRequestReason = 'manual') => invoke<CodexAccount>('refresh_account', { accountId, reason }),
  refreshAll: (reason: QuotaRequestReason = 'manualAll') => invoke<QuotaResult[]>('refresh_all_quotas', { reason }),
  requestLogs: () => invoke<QuotaRequestLog[]>('list_quota_request_logs'),
  configureBackgroundScheduler: (config: { autoSwitchEnabled: boolean; accountOrder: string[]; refreshMinutes: number }) => invoke<void>('configure_background_scheduler', { config }),
  switchCodex: (accountId: string) => invoke<void>('switch_codex_account', { accountId }),
  switchPi: (accountId: string) => invoke<void>('switch_pi_account', { accountId }),
  importCodex: () => invoke<CodexAccount>('import_current_codex_account'),
  importPi: () => invoke<CodexAccount>('import_current_pi_account'),
  toggleWidget: (accountId: string) => invoke<boolean>('show_account_widget', { accountId }),
  listOpenWidgets: () => invoke<string[]>('list_open_account_widgets'),
  closeWidget: (accountId: string) => invoke<void>('close_account_widget', { accountId }),
  setWidgetExpanded: (accountId: string, expanded: boolean) => invoke<void>('set_widget_expanded', { accountId, expanded }),
  snapWidget: (accountId: string, side?: 'left' | 'right') => invoke<void>('snap_account_widget', { accountId, side: side ?? null }),
  detectKeyboardKey: () => invoke<number>('detect_keyboard_key'),
  simulateKeyHold: (keyCode: number, durationMs: number) => invoke<void>('simulate_key_hold', { keyCode, durationMs }),
  simulateKeyDown: (keyCode: number) => invoke<void>('simulate_key_down', { keyCode }),
  simulateKeyUp: (keyCode: number) => invoke<void>('simulate_key_up', { keyCode }),
};
export function appError(value: unknown): AppError {
  if (value && typeof value === 'object' && 'code' in value && 'message' in value) return value as AppError;
  // Tauri reports an unavailable command and other IPC failures as strings.
  // Preserve that message so a packaged/old native binary is diagnosable.
  if (typeof value === 'string') return { code: 'IPC_ERROR', message: value };
  return { code: 'IPC_ERROR', message: '无法调用本地功能，请确认正在运行最新的 AI Pool 应用。' };
}
