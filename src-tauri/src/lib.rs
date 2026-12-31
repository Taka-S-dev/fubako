mod config;
mod deeplink;
mod explorer;
mod export;
mod icons;
mod ids;
mod lockers;
mod model;
mod ops;
mod scan;
mod tools;
mod tray;
mod watch;
mod window;
mod winicon;

use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub struct AppState {
    pub config: Mutex<model::AppConfig>,
    pub watcher: Mutex<watch::WatcherHandle>,
    /// 起動時に伝えられなかった不具合。画面が出てから一度だけ取り出す
    pub startup_warning: Mutex<Option<String>>,
    /// 最後の期限の書き出しの失敗。同じ失敗を一覧を読み直すたびに知らせないため
    pub export_error: Mutex<Option<String>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 2回目の起動は、開いている Fubako に引数を渡して終わる。引数が fubako:// の
        // リンク1つだけならリンクとして扱い、それ以外の引数は使わずに窓を前に出す
        .plugin(tauri_plugin_single_instance::init(
            |app, argv, _cwd| match deeplink::link_from_args(argv) {
                Some(link) => deeplink::deliver(app, &link),
                None => tray::show_main(app),
            },
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        tray::show_main(app);
                        let _ = app.emit("focus-search", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let cfg = config::load(app.handle());
            // 置けなくてもアプリは動く。次の起動でまた試す
            if let Some(dir) = config::app_dir(app.handle()) {
                let _ = tools::install(&dir);
            }
            // リリースビルドには標準エラー出力が無いため、画面へ渡せるよう持っておく
            let warning = ops::register_hotkey(app.handle(), &cfg.hotkey)
                .err()
                .map(|e| format!("ホットキーを登録できませんでした: {e}"));
            app.manage(AppState {
                config: Mutex::new(cfg.clone()),
                watcher: Mutex::new(None),
                startup_warning: Mutex::new(warning),
                export_error: Mutex::new(None),
            });
            watch::restart(app.handle(), &cfg);
            tray::setup(app)?;
            let win = window::create(app)?;
            if let Ok(hwnd) = win.hwnd() {
                winicon::apply(hwnd.0);
            }
            ops::apply_display_name(app.handle(), &cfg);
            if let Some(state) = cfg.window {
                window::restore(&win, &state);
            }

            app.manage(deeplink::PendingLink::default());
            deeplink::sync_registration(cfg.accept_links);
            // リンクで起動されたときは、そのリンクが起動の引数に入っている
            if let Some(link) = deeplink::link_from_args(std::env::args()) {
                deeplink::deliver(app.handle(), &link);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::ScaleFactorChanged { .. } = event {
                if let Ok(hwnd) = window.hwnd() {
                    winicon::apply(hwnd.0);
                }
            }
            // 閉じる = トレイへ格納。終了はトレイメニューから
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            ops::get_config,
            ops::set_config,
            ops::list_tasks,
            ops::create_task,
            ops::set_task_meta,
            ops::rename_task,
            ops::complete_task,
            ops::reopen_task,
            ops::import_task,
            ops::deep_archive_task,
            ops::list_deep_archive,
            ops::open_link,
            ops::take_startup_warning,
            ops::open_in_explorer,
            ops::open_entry,
            ops::list_folder,
            ops::find_lockers,
            ops::get_autostart,
            ops::set_autostart,
            deeplink::take_pending_link,
            window::enter_compact,
            window::leave_compact,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // 動かすたびではなく終了時に一度だけ。ドラッグ中ずっと
            // 設定ファイルを書き換えないため
            if let tauri::RunEvent::ExitRequested { .. } = event {
                let state = app.state::<AppState>();
                let mut config = state.config.lock().unwrap();
                window::save(app, &mut config);
            }
        });
}
