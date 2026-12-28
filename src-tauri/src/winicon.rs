//! ウィンドウのアイコンを、画面の拡大率に合った大きさで .exe から読み込み直す。
//! Tauri が渡すアイコンはアイコンファイルの先頭の 1 枚 (32px) だけなので、
//! 拡大率 200% のタスクバー (48px) では引き伸ばされてぼやける。
//! .exe にはどの大きさも入っているので、Windows に合う 1 枚を選ばせる

use std::ffi::c_void;
use std::sync::Mutex;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, LoadImageW, SendMessageW, HICON, ICON_BIG, ICON_SMALL, IMAGE_ICON,
    LR_DEFAULTCOLOR, WM_SETICON,
};

/// tauri-build が .exe に入れるアプリのアイコンの番号
const APP_ICON_ID: u16 = 32512;

/// 自分で読み込んだアイコン。差し替えたら前のものを捨てる
static LOADED: Mutex<Vec<isize>> = Mutex::new(Vec::new());

/// ウィンドウを作ったときと、拡大率の違う画面へ移ったときに呼ぶ
pub fn apply(hwnd: *mut c_void) {
    let hwnd = HWND(hwnd);
    let dpi = match unsafe { GetDpiForWindow(hwnd) } {
        0 => 96,
        d => d,
    };
    let px = |logical: u32| ((logical * dpi + 48) / 96) as i32;
    let mut loaded = LOADED.lock().unwrap_or_else(|e| e.into_inner());
    let old = std::mem::take(&mut *loaded);
    // タイトルバーは 16、タスクバーは 24 (どちらも拡大率 100% のときの大きさ)
    for (kind, size) in [(ICON_SMALL, px(16)), (ICON_BIG, px(24))] {
        let Some(icon) = load(size) else { continue };
        unsafe {
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(kind as usize)),
                Some(LPARAM(icon.0 as isize)),
            );
        }
        loaded.push(icon.0 as isize);
    }
    for h in old {
        let _ = unsafe { DestroyIcon(HICON(h as *mut c_void)) };
    }
}

fn load(size: i32) -> Option<HICON> {
    let module = unsafe { GetModuleHandleW(PCWSTR::null()) }.ok()?;
    let handle = unsafe {
        LoadImageW(
            Some(module.into()),
            PCWSTR(APP_ICON_ID as usize as *const u16),
            IMAGE_ICON,
            size,
            size,
            LR_DEFAULTCOLOR,
        )
    }
    .ok()?;
    Some(HICON(handle.0))
}
