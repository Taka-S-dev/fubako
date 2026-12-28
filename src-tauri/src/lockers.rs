//! フォルダやその中のファイルを開いたままにしているアプリを探す。
//!
//! Windows は、中のファイルを開いているアプリや、そのフォルダを現在のフォルダに
//! しているターミナルがあると、フォルダの名前を変えられない。エラーの文言だけでは
//! 相手が分からないため、失敗したときに限って、全プロセスのハンドルから
//! このフォルダの中を指すものを拾う。
//!
//! 中のファイルを開いているアプリだけなら Restart Manager で足りるが、それでは
//! フォルダそのものを押さえているもの（ターミナルの現在のフォルダ、フォルダを
//! 監視するエディタ）が見えない。名前を変えられない原因で一番見つけにくいのが
//! そちらなので、ハンドルを直接たどる。
//!
//! 見えないものもある。管理者として動いているアプリと、ほかの利用者のアプリは
//! ハンドルを複製できないため調べられない。

use std::path::{Path, PathBuf};

/// フォルダの中を開いているアプリ1つ分
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub pid: u32,
    /// 表示に使う名前。実行ファイルの説明（「Microsoft Excel」など）、無ければファイル名
    pub app: String,
    /// 実行ファイルの場所。アイコンを出すのに使う。調べられなければ None
    pub exe: Option<PathBuf>,
    /// 開いている場所。フォルダからの相対パスで、空文字はフォルダそのもの。
    /// フォルダそのものを先に並べる
    pub items: Vec<String>,
}

/// `dir` とその中を開いているアプリを探す。調べられなかったときは空で返す
pub fn find(dir: &Path) -> Vec<Holder> {
    #[cfg(windows)]
    {
        windows_impl::find_with_limit(dir)
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        Vec::new()
    }
}

#[cfg(windows)]
mod windows_impl {
    use super::Holder;
    use std::collections::{BTreeMap, HashMap};
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use std::sync::mpsc;
    use std::time::Duration;
    use windows::core::{HSTRING, PWSTR};
    use windows::Wdk::System::SystemInformation::{
        NtQuerySystemInformation, SYSTEM_INFORMATION_CLASS,
    };
    use windows::Win32::Foundation::{
        CloseHandle, DuplicateHandle, DUPLICATE_SAME_ACCESS, HANDLE, STATUS_INFO_LENGTH_MISMATCH,
    };
    use windows::Win32::Storage::FileSystem::{
        GetFileType, GetFileVersionInfoSizeW, GetFileVersionInfoW, GetFinalPathNameByHandleW,
        VerQueryValueW, FILE_NAME_NORMALIZED, FILE_TYPE_DISK,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_DUP_HANDLE,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    /// 調べる時間の上限。ハンドルの数はおおむね数万で、ふつうは1秒もかからない
    const LIMIT: Duration = Duration::from_secs(5);
    /// 全ハンドルの一覧を受け取る領域の上限
    const MAX_TABLE_BYTES: usize = 256 << 20;
    /// ハンドルの一覧を返す情報の種類（SystemExtendedHandleInformation）
    const EXTENDED_HANDLE_INFORMATION: SYSTEM_INFORMATION_CLASS = SYSTEM_INFORMATION_CLASS(64);
    /// 名前を問い合わせると応答が返らないことで知られるアクセス権の組み合わせ。
    /// 同期で読み待ちをしている名前付きパイプなどがこの形になる
    const HANGING_ACCESS: [u32; 4] = [0x0012_019f, 0x001a_019f, 0x0012_0189, 0x0010_0000];

    /// SYSTEM_HANDLE_TABLE_ENTRY_INFO_EX
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct HandleEntry {
        object: usize,
        pid: usize,
        handle: usize,
        access: u32,
        backtrace: u16,
        type_index: u16,
        attributes: u32,
        reserved: u32,
    }

    /// 別のスレッドで調べ、上限を過ぎたら待たずに諦める。
    /// 応答の返らないハンドルに当たったときに、移動の操作ごと固まらせない
    pub fn find_with_limit(dir: &Path) -> Vec<Holder> {
        let Ok(target) = std::fs::canonicalize(dir) else {
            return Vec::new();
        };
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(find(&target));
        });
        rx.recv_timeout(LIMIT).unwrap_or_default()
    }

    fn find(target: &Path) -> Vec<Holder> {
        let prefix = normalize(&target.to_string_lossy());
        // ファイルのハンドルの種類番号は Windows の版で変わるため、自分で開いた
        // ファイルのハンドルを一覧から探して確かめる。一覧を取り終えるまで閉じない
        let Ok(probe) = std::fs::File::open(std::env::current_exe().unwrap_or_default()) else {
            return Vec::new();
        };
        let Some(table) = handle_table() else {
            return Vec::new();
        };
        let me = std::process::id() as usize;
        let probe_value = probe.as_raw_handle() as usize;
        let Some(file_type) = table
            .iter()
            .find(|e| e.pid == me && e.handle == probe_value)
            .map(|e| e.type_index)
        else {
            return Vec::new();
        };
        drop(probe);

        let mut processes: HashMap<usize, Option<HANDLE>> = HashMap::new();
        // pid ごとに、開いている場所を集める。並びを安定させるため BTreeMap
        let mut found: BTreeMap<usize, Vec<String>> = BTreeMap::new();
        let mut buf = vec![0u16; 1024];
        for entry in &table {
            if entry.type_index != file_type
                || entry.pid <= 4
                || HANGING_ACCESS.contains(&entry.access)
            {
                continue;
            }
            let process = *processes.entry(entry.pid).or_insert_with(|| unsafe {
                OpenProcess(
                    PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION,
                    false,
                    entry.pid as u32,
                )
                .ok()
            });
            let Some(process) = process else { continue };
            let Some(path) = path_of(process, entry.handle, &mut buf) else {
                continue;
            };
            let normalized = normalize(&path);
            let rel = if normalized == prefix {
                String::new()
            } else if let Some(rest) = normalized.strip_prefix(&format!("{prefix}\\")) {
                // 表示は元の大文字小文字で出す
                path[path.len() - rest.len()..].to_string()
            } else {
                continue;
            };
            let items = found.entry(entry.pid).or_default();
            if !items.contains(&rel) {
                items.push(rel);
            }
        }

        let holders = found
            .into_iter()
            .map(|(pid, mut items)| {
                // フォルダそのものを先に出す。名前を変えられない原因として一番気づきにくい
                items.sort_by_key(|i| !i.is_empty());
                let exe = processes.get(&pid).copied().flatten().and_then(image_path);
                let app = exe
                    .as_deref()
                    .map(app_name)
                    .unwrap_or_else(|| format!("プロセス {pid}"));
                Holder {
                    pid: pid as u32,
                    app,
                    exe,
                    items,
                }
            })
            .collect();
        for process in processes.into_values().flatten() {
            unsafe {
                let _ = CloseHandle(process);
            }
        }
        holders
    }

    /// 全プロセスのハンドルの一覧
    fn handle_table() -> Option<Vec<HandleEntry>> {
        let mut len: usize = 4 << 20;
        loop {
            let mut buf = vec![0u8; len];
            let mut needed = 0u32;
            let status = unsafe {
                NtQuerySystemInformation(
                    EXTENDED_HANDLE_INFORMATION,
                    buf.as_mut_ptr().cast(),
                    len as u32,
                    &mut needed,
                )
            };
            if status == STATUS_INFO_LENGTH_MISMATCH {
                // 問い合わせの間にもハンドルは増えるので、言われた量より多めに取る
                len = (needed as usize).max(len) * 2;
                if len > MAX_TABLE_BYTES {
                    return None;
                }
                continue;
            }
            if status.is_err() {
                return None;
            }
            let word = size_of::<usize>();
            let count = usize::from_ne_bytes(buf[..word].try_into().ok()?);
            let start = word * 2;
            let size = size_of::<HandleEntry>();
            if start + count.checked_mul(size)? > buf.len() {
                return None;
            }
            let entries = (0..count)
                .map(|i| unsafe {
                    std::ptr::read_unaligned(
                        buf.as_ptr().add(start + i * size).cast::<HandleEntry>(),
                    )
                })
                .collect();
            return Some(entries);
        }
    }

    /// ほかのプロセスのハンドルを複製して、ディスク上のファイルやフォルダならその場所を返す
    fn path_of(process: HANDLE, handle: usize, buf: &mut Vec<u16>) -> Option<String> {
        let mut dup = HANDLE::default();
        unsafe {
            DuplicateHandle(
                process,
                HANDLE(handle as *mut c_void),
                GetCurrentProcess(),
                &mut dup,
                0,
                false,
                DUPLICATE_SAME_ACCESS,
            )
            .ok()?;
        }
        let path = (|| {
            // パイプやコンソールは名前の問い合わせで止まることがあるので、先に外す
            if unsafe { GetFileType(dup) } != FILE_TYPE_DISK {
                return None;
            }
            loop {
                let n =
                    unsafe { GetFinalPathNameByHandleW(dup, buf, FILE_NAME_NORMALIZED) } as usize;
                if n == 0 {
                    return None;
                }
                if n < buf.len() {
                    return Some(String::from_utf16_lossy(&buf[..n]));
                }
                buf.resize(n + 1, 0);
            }
        })();
        unsafe {
            let _ = CloseHandle(dup);
        }
        path
    }

    /// 比べるための形。`\\?\` を外し、大文字小文字をそろえ、末尾の区切りを落とす
    fn normalize(path: &str) -> String {
        let path = path.strip_prefix(r"\\?\").unwrap_or(path);
        path.trim_end_matches('\\').to_lowercase()
    }

    /// プロセスの実行ファイルの場所
    fn image_path(process: HANDLE) -> Option<PathBuf> {
        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .ok()?;
        }
        Some(PathBuf::from(String::from_utf16_lossy(
            &buf[..size as usize],
        )))
    }

    /// プロセスの表示名。実行ファイルの説明を優先し、無ければファイル名
    fn app_name(exe: &Path) -> String {
        let file = exe
            .file_name()
            .map(|f| f.to_string_lossy().to_string())
            .unwrap_or_default();
        file_description(&exe.to_string_lossy()).unwrap_or(file)
    }

    /// 実行ファイルのバージョン情報にある説明（エクスプローラーのプロパティに出るもの）
    fn file_description(exe: &str) -> Option<String> {
        let name = HSTRING::from(exe);
        let size = unsafe { GetFileVersionInfoSizeW(&name, None) };
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        unsafe { GetFileVersionInfoW(&name, None, size, data.as_mut_ptr().cast()).ok()? };
        // 最初の言語とコードページの組で引く
        let mut ptr: *mut c_void = std::ptr::null_mut();
        let mut len = 0u32;
        let ok = unsafe {
            VerQueryValueW(
                data.as_ptr().cast(),
                &HSTRING::from(r"\VarFileInfo\Translation"),
                &mut ptr,
                &mut len,
            )
        };
        if !ok.as_bool() || len < 4 {
            return None;
        }
        let (lang, codepage) = unsafe { (*(ptr as *const u16), *(ptr as *const u16).add(1)) };
        let key = format!(r"\StringFileInfo\{lang:04x}{codepage:04x}\FileDescription");
        let ok = unsafe {
            VerQueryValueW(
                data.as_ptr().cast(),
                &HSTRING::from(key),
                &mut ptr,
                &mut len,
            )
        };
        if !ok.as_bool() || len == 0 {
            return None;
        }
        let text = unsafe { std::slice::from_raw_parts(ptr as *const u16, len as usize) };
        let text = String::from_utf16_lossy(text)
            .trim_end_matches('\0')
            .trim()
            .to_string();
        (!text.is_empty()).then_some(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 自分で開いたファイルとフォルダが見つかること。ほかのアプリを起動せずに確かめられる
    #[cfg(windows)]
    #[test]
    fn find_reports_files_and_the_folder_held_by_this_process() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("作業");
        std::fs::create_dir_all(folder.join("資料")).unwrap();
        std::fs::write(folder.join("資料").join("表.txt"), "x").unwrap();
        let _file = std::fs::File::open(folder.join("資料").join("表.txt")).unwrap();
        // フォルダそのもののハンドル。ターミナルの現在のフォルダと同じ形で押さえる
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
        let _dir = std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(&folder)
            .unwrap();

        let holders = find(&folder);
        let me = holders
            .iter()
            .find(|h| h.pid == std::process::id())
            .unwrap_or_else(|| panic!("this process not found: {holders:?}"));
        assert!(me.exe.is_some(), "exe path missing: {me:?}");
        // フォルダそのものを先に並べる
        assert_eq!(me.items.first().map(String::as_str), Some(""), "{me:?}");
        let mine: Vec<&String> = holders.iter().flat_map(|h| &h.items).collect();
        assert!(
            mine.iter().any(|i| i.is_empty()),
            "folder handle not found: {holders:?}"
        );
        assert!(
            mine.iter().any(|i| i.as_str() == r"資料\表.txt"),
            "file handle not found: {holders:?}"
        );
    }

    #[cfg(windows)]
    #[test]
    fn find_ignores_handles_outside_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("作業");
        let other = dir.path().join("作業2");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("a.txt"), "x").unwrap();
        // 名前の先頭が同じだけの隣のフォルダは、中とみなさない
        let _held = std::fs::File::open(other.join("a.txt")).unwrap();
        assert!(find(&folder).is_empty());
    }
}
