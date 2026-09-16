use crate::error::{AppError, Result};

const ACCESSIBILITY_MESSAGE: &str = "请在“系统设置 > 隐私与安全性 > 辅助功能”中允许 AI Pool 控制电脑";

#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use std::{ffi::c_void, sync::mpsc, time::Duration};

    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_SESSION_EVENT_TAP: u32 = 1;
    const K_CG_HEAD_INSERT_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_TAP_OPTION_LISTEN_ONLY: u32 = 1;
    const K_CG_EVENT_KEY_DOWN: u32 = 10;
    const K_CG_KEYBOARD_EVENT_KEYCODE: i32 = 9;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn CGEventTapCreate(tap: u32, place: u32, options: u32, events: u64,
            callback: extern "C" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> *mut c_void,
            user_info: *mut c_void) -> *mut c_void;
        fn CGEventGetIntegerValueField(event: *mut c_void, field: i32) -> i64;
        fn CGEventCreateKeyboardEvent(source: *mut c_void, key: u16, key_down: bool) -> *mut c_void;
        fn CGEventPost(tap: u32, event: *mut c_void);
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFMachPortCreateRunLoopSource(allocator: *const c_void, port: *mut c_void, order: isize) -> *mut c_void;
        fn CFRunLoopGetCurrent() -> *mut c_void;
        fn CFRunLoopAddSource(run_loop: *mut c_void, source: *mut c_void, mode: *const c_void);
        fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source_handled: bool) -> i32;
        fn CFRelease(value: *mut c_void);
        static kCFRunLoopDefaultMode: *const c_void;
    }

    extern "C" fn capture_key(_: *mut c_void, event_type: u32, event: *mut c_void, user_info: *mut c_void) -> *mut c_void {
        if event_type == K_CG_EVENT_KEY_DOWN {
            // The sender is owned by the capture thread and remains valid until its run loop exits.
            let sender = unsafe { &*(user_info as *const mpsc::Sender<Result<u16>>) };
            let _ = sender.send(Ok(unsafe { CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) as u16 }));
        }
        event
    }

    pub fn require_accessibility() -> Result<()> {
        if unsafe { AXIsProcessTrusted() } { Ok(()) } else { Err(AppError::new("ACCESSIBILITY_PERMISSION", ACCESSIBILITY_MESSAGE)) }
    }

    pub fn detect_key() -> Result<u16> {
        // Listening for a key is governed by Input Monitoring. Do not require
        // Accessibility here: it is only necessary when we later inject a key.
        let (result_sender, result_receiver) = mpsc::channel::<Result<u16>>();
        std::thread::spawn(move || {
            let tap = unsafe {
                CGEventTapCreate(K_CG_SESSION_EVENT_TAP, K_CG_HEAD_INSERT_EVENT_TAP, K_CG_EVENT_TAP_OPTION_LISTEN_ONLY,
                    1_u64 << K_CG_EVENT_KEY_DOWN, capture_key, &result_sender as *const _ as *mut c_void)
            };
            if tap.is_null() {
                let _ = result_sender.send(Err(AppError::new("INPUT_MONITORING_PERMISSION", "请在“系统设置 > 隐私与安全性 > 输入监控”中允许 AI Pool 识别按键")));
                return;
            }
            let source = unsafe { CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0) };
            if !source.is_null() {
                unsafe {
                    CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
                    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 10.0, true);
                    CFRelease(source);
                }
            }
            unsafe { CFRelease(tap); }
        });
        result_receiver.recv_timeout(Duration::from_secs(11)).map_err(|_| AppError::new("KEY_CAPTURE_TIMEOUT", "未检测到按键，请重新开始识别"))?
    }

    pub fn hold_key(key_code: u16, duration_ms: u64) -> Result<()> {
        require_accessibility()?;
        let down = unsafe { CGEventCreateKeyboardEvent(std::ptr::null_mut(), key_code, true) };
        let up = unsafe { CGEventCreateKeyboardEvent(std::ptr::null_mut(), key_code, false) };
        if down.is_null() || up.is_null() {
            if !down.is_null() { unsafe { CFRelease(down); } }
            if !up.is_null() { unsafe { CFRelease(up); } }
            return Err(AppError::new("KEY_EVENT", "无法创建键盘事件"));
        }
        unsafe {
            CGEventPost(K_CG_HID_EVENT_TAP, down);
            std::thread::sleep(Duration::from_millis(duration_ms.clamp(100, 10_000)));
            CGEventPost(K_CG_HID_EVENT_TAP, up);
            CFRelease(down);
            CFRelease(up);
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn detect_keyboard_key() -> Result<u16> {
    #[cfg(target_os = "macos")]
    { return tokio::task::spawn_blocking(macos::detect_key).await.map_err(|_| AppError::new("KEY_CAPTURE", "按键识别任务已中断"))?; }
    #[cfg(not(target_os = "macos"))]
    Err(AppError::new("UNSUPPORTED_PLATFORM", "按键识别目前仅支持 macOS"))
}

#[tauri::command]
pub async fn simulate_key_hold(key_code: u16, duration_ms: u64) -> Result<()> {
    #[cfg(target_os = "macos")]
    { return tokio::task::spawn_blocking(move || macos::hold_key(key_code, duration_ms)).await.map_err(|_| AppError::new("KEY_SIMULATION", "按键模拟任务已中断"))?; }
    #[cfg(not(target_os = "macos"))]
    Err(AppError::new("UNSUPPORTED_PLATFORM", "按键模拟目前仅支持 macOS"))
}
