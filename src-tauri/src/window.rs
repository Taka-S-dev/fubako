use crate::model::{AppConfig, WindowState};
use crate::AppState;
use tauri::{
    App, AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalRect,
    PhysicalSize, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// 初めて開くときの大きさ
const DEFAULT_SIZE: (f64, f64) = (1180.0, 780.0);
/// 付箋の大きさと、画面の端からの間。画面側は幅が 520 を切ると付箋の表示に替わる
const COMPACT_SIZE: (f64, f64) = (360.0, 420.0);
const COMPACT_MARGIN: f64 = 16.0;

/// 保存しておいた大きさと位置で開く。
/// 位置は、外付けを外した後などで画面の外を指していることがある。
/// そのまま置くと二度と掴めなくなるため、どの画面にも重ならない位置は捨てる
pub fn restore(window: &WebviewWindow, state: &WindowState) {
    let _ = window.set_size(LogicalSize::new(state.width as f64, state.height as f64));
    if is_on_some_monitor(window, state) {
        let _ = window.set_position(LogicalPosition::new(state.x as f64, state.y as f64));
    } else {
        let _ = window.center();
    }
    if state.maximized {
        let _ = window.maximize();
    }
}

/// 左上の角がいずれかのモニタの内側にあるか
fn is_on_some_monitor(window: &WebviewWindow, state: &WindowState) -> bool {
    let scale = window.scale_factor().unwrap_or(1.0);
    let point = PhysicalPosition::new(
        (state.x as f64 * scale) as i32,
        (state.y as f64 * scale) as i32,
    );
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    monitors.iter().any(|m| {
        let p = m.position();
        let size = m.size();
        point.x >= p.x
            && point.y >= p.y
            && point.x < p.x + size.width as i32
            && point.y < p.y + size.height as i32
    })
}

/// 今の大きさと位置を読み取る。最小化中は値が意味を持たないので覚えない
pub fn current(window: &WebviewWindow) -> Option<WindowState> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    Some(WindowState {
        x: position.x as i32,
        y: position.y as i32,
        width: size.width as u32,
        height: size.height as u32,
        maximized: window.is_maximized().unwrap_or(false),
    })
}

/// 終了時に一度だけ書き出す。動かすたびに保存すると、ドラッグ中ずっと
/// 設定ファイルを書き換えることになる
pub fn save(app: &AppHandle, config: &mut AppConfig) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Some(state) = current(&window) else {
        return;
    };
    config.window = Some(state);
    let _ = crate::config::save(app, config);
}

/// ウィンドウを組み立てる。tauri.conf.json に書かず Rust 側で作るのは、
/// WebView の作業フォルダを指定するため。既定では
/// `%LOCALAPPDATA%\<バンドル識別子>\EBWebView` が作られ、逆ドメイン形式の
/// 名前が利用者のディスクに残る。設定の置き場所を製品名にした判断と揃える
pub fn create(app: &App) -> tauri::Result<WebviewWindow> {
    let data_dir = app
        .path()
        .local_data_dir()
        .map(|d| d.join(&app.package_info().name))?;
    WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title(&app.package_info().name)
        .inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1)
        .min_inner_size(340.0, 300.0)
        .decorations(false)
        .data_directory(data_dir)
        .build()
}

/// 今の大きさと位置を実ピクセルで読む
fn place(window: &WebviewWindow) -> tauri::Result<WindowState> {
    let position = window.outer_position()?;
    let size = window.inner_size()?;
    Ok(WindowState {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: false,
    })
}

/// 実ピクセルの場所へ動かす。拡大率の違う画面へ移ると Windows が大きさを変えるので、
/// 先に動かしてから大きさを決める
fn put(window: &WebviewWindow, to: &WindowState) -> tauri::Result<()> {
    window.set_position(PhysicalPosition::new(to.x, to.y))?;
    window.set_size(PhysicalSize::new(to.width, to.height))
}

/// 上の端の中ほど（つかんで動かす所）が、いずれかの画面の内側にあるか
fn is_reachable(areas: &[PhysicalRect<i32, u32>], at: &WindowState) -> bool {
    let (x, y) = (at.x + at.width as i32 / 2, at.y + 10);
    areas.iter().any(|a| {
        x >= a.position.x
            && y >= a.position.y
            && x < a.position.x + a.size.width as i32
            && y < a.position.y + a.size.height as i32
    })
}

/// 別の画面にあるなら、その画面の中央へ移した場所を返す。最大化を解いた窓は、最大化していた
/// のと違う画面に出ることがあり、そのまま覚えると戻したときに別の画面で最大化されてしまう
fn moved_into(area: &PhysicalRect<i32, u32>, at: WindowState) -> WindowState {
    if is_reachable(std::slice::from_ref(area), &at) {
        return at;
    }
    let width = at.width.min(area.size.width);
    let height = at.height.min(area.size.height);
    WindowState {
        x: area.position.x + (area.size.width - width) as i32 / 2,
        y: area.position.y + (area.size.height - height) as i32 / 2,
        width,
        height,
        ..at
    }
}

/// 初めて付箋にしたときの場所。タスクバーを除いた右上の隅に置く
fn default_compact_place(area: &PhysicalRect<i32, u32>, scale: f64) -> WindowState {
    let px = |v: f64| (v * scale).round() as i32;
    let width = px(COMPACT_SIZE.0);
    WindowState {
        x: area.position.x + area.size.width as i32 - width - px(COMPACT_MARGIN),
        y: area.position.y + px(COMPACT_MARGIN),
        width: width as u32,
        height: px(COMPACT_SIZE.1) as u32,
        maximized: false,
    }
}

fn work_areas(window: &WebviewWindow) -> Vec<PhysicalRect<i32, u32>> {
    window
        .available_monitors()
        .map(|all| all.iter().map(|m| *m.work_area()).collect())
        .unwrap_or_default()
}

/// 窓を小さくして付箋にする。元の大きさと位置は、戻すときのために覚えておく
#[tauri::command]
pub async fn enter_compact(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let enter = || -> tauri::Result<()> {
        let monitor = window.current_monitor()?;
        // 最大化のまま読むと画面いっぱいの大きさを覚えてしまい、戻したあとに縮小できなくなる
        let maximized = window.is_maximized()?;
        if maximized {
            window.unmaximize()?;
        }
        let mut full = place(&window)?;
        if let (true, Some(m)) = (maximized, &monitor) {
            full = WindowState {
                maximized,
                ..moved_into(m.work_area(), full)
            };
        }
        let remembered = {
            let mut config = state.config.lock().unwrap();
            config.full_window = Some(full);
            config.compact_window
        };
        let to = remembered
            .filter(|at| is_reachable(&work_areas(&window), at))
            .or_else(|| monitor.map(|m| default_compact_place(m.work_area(), m.scale_factor())));
        match to {
            Some(to) => put(&window, &to),
            None => window.set_size(LogicalSize::new(COMPACT_SIZE.0, COMPACT_SIZE.1)),
        }
    };
    enter().map_err(|e| e.to_string())
}

/// 付箋から元の大きさと位置に戻す。手で細くしたなどで覚えが無ければ、既定の大きさで中央に出す
#[tauri::command]
pub async fn leave_compact(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let leave = || -> tauri::Result<()> {
        let compact = place(&window)?;
        let full = {
            let mut config = state.config.lock().unwrap();
            config.compact_window = Some(compact);
            config.full_window
        };
        match full.filter(|at| is_reachable(&work_areas(&window), at)) {
            Some(full) => {
                put(&window, &full)?;
                if full.maximized {
                    window.maximize()?;
                }
                Ok(())
            }
            None => {
                window.set_size(LogicalSize::new(DEFAULT_SIZE.0, DEFAULT_SIZE.1))?;
                window.center()
            }
        }
    };
    leave().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: i32, y: i32, width: u32, height: u32) -> PhysicalRect<i32, u32> {
        PhysicalRect {
            position: PhysicalPosition::new(x, y),
            size: PhysicalSize::new(width, height),
        }
    }

    /// 拡大率を掛けた大きさで、左にある画面でもその画面の右上に収まる
    #[test]
    fn compact_goes_to_the_top_right_of_its_monitor() {
        let at = default_compact_place(&area(-2560, 0, 2560, 1400), 1.5);
        assert_eq!((at.width, at.height), (540, 630));
        assert_eq!((at.x, at.y), (-2560 + 2560 - 540 - 24, 24));
        assert!(is_reachable(&[area(-2560, 0, 2560, 1400)], &at));
    }

    /// 最大化していた画面と違う画面の場所は、最大化していた画面の中央に直す
    #[test]
    fn a_place_on_another_monitor_is_moved_into_the_given_one() {
        let left = area(0, 0, 2000, 1000);
        let at = |x, y, width, height| WindowState {
            x,
            y,
            width,
            height,
            maximized: false,
        };
        assert_eq!(
            moved_into(&left, at(100, 50, 800, 600)),
            at(100, 50, 800, 600)
        );
        assert_eq!(
            moved_into(&left, at(2500, 50, 800, 600)),
            at(600, 200, 800, 600)
        );
        assert_eq!(
            moved_into(&left, at(2500, 50, 3000, 600)),
            at(0, 200, 2000, 600)
        );
    }

    /// 外した画面にあった場所へは戻さない。左右に少しはみ出しただけなら戻す
    #[test]
    fn places_on_a_missing_monitor_are_not_reachable() {
        let main = [area(0, 0, 1920, 1040)];
        let at = |x, y| WindowState {
            x,
            y,
            width: 1000,
            height: 700,
            maximized: false,
        };
        assert!(is_reachable(&main, &at(-300, 0)));
        assert!(!is_reachable(&main, &at(2200, 100)));
        assert!(!is_reachable(&[], &at(0, 0)));
    }
}
