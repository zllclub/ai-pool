use super::{notify_account_data_changed, request_log::{self, QuotaRequestReason}, AppState};
use crate::{account::{model::{now, AccountView}, service::AccountService}, error::{AppError, Result}};
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

const LOW_REFRESH_MILLIS: i64 = 60_000;
const INACTIVE_REFRESH_MILLIS: i64 = 60 * 60_000;
const AUTO_SWITCH_QUOTA_MAX_AGE: i64 = 2 * 60_000;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulerConfig {
    pub auto_switch_enabled: bool,
    pub account_order: Vec<String>,
    pub refresh_minutes: u32,
}

impl Default for SchedulerConfig {
    fn default() -> Self {
        Self { auto_switch_enabled: false, account_order: Vec::new(), refresh_minutes: 5 }
    }
}

pub struct SchedulerState {
    config: Mutex<SchedulerConfig>,
    last_refresh: Mutex<HashMap<String, i64>>,
    run_lock: Mutex<()>,
}

impl Default for SchedulerState {
    fn default() -> Self {
        Self { config: Mutex::new(SchedulerConfig::default()), last_refresh: Mutex::new(HashMap::new()), run_lock: Mutex::new(()) }
    }
}

#[tauri::command]
pub async fn configure_background_scheduler(
    state: State<'_, SchedulerState>,
    config: SchedulerConfig,
) -> Result<()> {
    if !(1..=999).contains(&config.refresh_minutes) {
        return Err(AppError::new("INVALID_REFRESH_INTERVAL", "刷新间隔必须在 1 到 999 分钟之间"));
    }
    *state.config.lock().await = config;
    // Do not immediately duplicate the startup/manual refresh which normally precedes setup.
    *state.last_refresh.lock().await = HashMap::new();
    Ok(())
}

fn remaining(account: &AccountView, five_hour: bool) -> Option<f64> {
    let quota = account.quota.as_ref()?;
    quota.windows.as_ref().and_then(|windows| windows.iter().find_map(|window| {
        let matches = if five_hour {
            window.limit_window_seconds == Some(5 * 60 * 60) || window.label.to_lowercase().contains("5h")
        } else {
            window.limit_window_seconds == Some(7 * 24 * 60 * 60) || window.label.to_lowercase().contains("week") || window.label.contains('周')
        };
        matches.then_some(window.remaining).flatten()
    })).or(if five_hour { quota.five_hour_remaining } else { quota.weekly_remaining })
}

fn needs_switch(account: &AccountView) -> bool {
    remaining(account, false).is_some_and(|value| value < 3.0)
        || remaining(account, true).is_some_and(|value| value < 5.0)
}

fn low_refresh(account: &AccountView) -> bool {
    remaining(account, false).is_some_and(|value| value < 8.0)
        || remaining(account, true).is_some_and(|value| value < 20.0)
}

fn eligible_successor(account: &AccountView) -> bool {
    let weekly = remaining(account, false);
    let five_hour = remaining(account, true);
    (weekly.is_some() || five_hour.is_some())
        && weekly.is_none_or(|value| value > 3.0)
        && five_hour.is_none_or(|value| value > 5.0)
}

async fn refresh(service: &AccountService, app: &AppHandle, account: &AccountView, reason: QuotaRequestReason) -> Option<AccountView> {
    let result = service.refresh_quota(&account.id).await;
    request_log::record(app, account, reason, result.as_ref().err());
    match result {
        Ok(updated) => { notify_account_data_changed(app, Some(&account.id)); Some(updated) }
        Err(_) => None,
    }
}

impl SchedulerState {
    async fn tick(&self, app: &AppHandle, service: &AccountService) {
        let _run = match self.run_lock.try_lock() { Ok(lock) => lock, Err(_) => return };
        let config = self.config.lock().await.clone();
        let statuses = service.status().await;
        let active_id = statuses.iter().find(|status| status.runtime == "Pi Agent").and_then(|status| status.managed_id.clone());
        let accounts = service.list().await;
        let time = now();
        let mut due = Vec::new();
        {
            let mut last = self.last_refresh.lock().await;
            for account in &accounts {
                let active = active_id.as_deref() == Some(&account.id);
                let interval = if active && low_refresh(account) { LOW_REFRESH_MILLIS } else if active { i64::from(config.refresh_minutes) * 60_000 } else { INACTIVE_REFRESH_MILLIS };
                let last_refresh = *last.entry(account.id.clone()).or_insert(time);
                if time - last_refresh >= interval { due.push((account.clone(), active && low_refresh(account))); }
            }
        }
        for (account, low) in due {
            self.last_refresh.lock().await.insert(account.id.clone(), time);
            let reason = if low { QuotaRequestReason::LowQuotaAutomatic } else { QuotaRequestReason::Automatic };
            let Some(updated) = refresh(service, app, &account, reason).await else { continue };
            if !config.auto_switch_enabled || active_id.as_deref() != Some(&updated.id) || !needs_switch(&updated) { continue; }
            let mut ordered = accounts.clone();
            ordered.sort_by_key(|account| config.account_order.iter().position(|id| id == &account.id).unwrap_or(usize::MAX));
            let Some(current_index) = ordered.iter().position(|account| account.id == updated.id) else { continue };
            for candidate in ordered.into_iter().skip(current_index + 1) {
                let checked = if candidate.quota.as_ref().is_none_or(|quota| time - quota.updated_at > AUTO_SWITCH_QUOTA_MAX_AGE) {
                    self.last_refresh.lock().await.insert(candidate.id.clone(), time);
                    match refresh(service, app, &candidate, QuotaRequestReason::AutoSwitchCheck).await { Some(value) => value, None => continue }
                } else { candidate };
                if eligible_successor(&checked) {
                    // Re-read the runtime immediately before writing, so a manual switch wins.
                    if service.status().await.iter().find(|status| status.runtime == "Pi Agent").and_then(|status| status.managed_id.clone()).as_deref() == Some(&updated.id) {
                        if service.switch(&checked.id, &[1]).await.is_ok() { notify_account_data_changed(app, None); }
                    }
                    break;
                }
            }
        }
    }
}

pub fn start_background_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<SchedulerState>();
        loop {
            if let Ok(service) = app.state::<AppState>().0.as_ref().map(Arc::clone) {
                state.tick(&app, &service).await;
            }
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    });
}
