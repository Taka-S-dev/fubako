use serde::{Deserialize, Serialize};

/// タスクの進行状態。Done はアーカイブ済み（フォルダの物理位置で決まる）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    #[default]
    Backlog,
    Doing,
    Done,
}

/// 進捗率の出どころ。auto=チェックリストから計算 / manual=手動入力
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProgressMode {
    #[default]
    Auto,
    Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecklistItem {
    pub text: String,
    #[serde(default)]
    pub done: bool,
    /// 見積(分)。未入力の項目は他項目の平均（全て未入力なら均等）で重み付けされる
    #[serde(default)]
    pub estimate_min: Option<u32>,
    /// ほかのツールが足した項目。読み書きで失わないよう、そのまま持ち回る
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// フォルダに入れられない置き場所への参照。共有ドライブや
/// チケットの URL など、作業に紐づくが中に持てないもの
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskLink {
    pub url: String,
    /// 表示名。空なら url をそのまま出す
    #[serde(default)]
    pub label: String,
    /// ほかのツールが足した項目。読み書きで失わないよう、そのまま持ち回る
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// 前回のウィンドウの大きさと位置。付箋として細く置いた形も次回そのまま出す
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

/// 保存した絞り込み。クエリは検索欄に打つものと同じ文法
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedFilter {
    pub name: String,
    pub query: String,
}

/// 画面の地の明暗。Auto は OS の設定に従う
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Auto,
    Light,
    Dark,
}

/// 各作業フォルダ内の .todo.json に保存するメタデータ。
/// フォルダを手動で移動してもデータが追従するよう、フォルダ内に持つ。
/// .todo.json の形の版。項目の意味を変えるときだけ上げる。
/// 項目を足すだけなら上げない（知らない項目は読む側が無視できる）
pub const META_VERSION: u32 = 1;

fn meta_version() -> u32 {
    META_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskMeta {
    /// 形の版。書かれていない古いファイルは 1 とみなす
    #[serde(default = "meta_version")]
    pub v: u32,
    /// 作業を指す id。一度振ったら変えない。名前を変えてもアーカイブへ移しても
    /// .todo.json と一緒に動くので、外の道具はパスではなくこれで作業を覚える
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default)]
    pub status: Status,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub memo: String,
    #[serde(default)]
    pub checklist: Vec<ChecklistItem>,
    /// 手動入力の進捗率
    #[serde(default)]
    pub progress: Option<u32>,
    #[serde(default)]
    pub progress_mode: ProgressMode,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub completed_at: Option<String>,
    /// 保留を始めた日時。None なら保留していない。
    /// 真偽値ではなく時刻にしておくと、保留がいつからかを表示でき、
    /// completed_at と同じ「状態は時刻で持つ」形に揃う
    #[serde(default)]
    pub on_hold_since: Option<String>,
    /// 優先度。画面で ★ を付けると "high"、外すと None。
    /// 段階を後から足せるよう真偽値にせず、知らない値も消さずに持ち回る
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    #[serde(default)]
    pub links: Vec<TaskLink>,
    /// 作業の要約。中身を読んだほかの道具（エージェントなど）が書く。
    /// Fubako は表示と検索に使うだけで、自分では書かない
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub summary: String,
    /// 要約を書いた日時。これより後にファイルが更新されていれば、要約は古いかもしれない
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary_at: Option<String>,
    /// 名前を変える前の名前。古いものから順に並ぶ。元に戻したいときの手がかり
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub previous_names: Vec<PreviousName>,
    /// この作業に関連するメール・予定・チャット。要約の本文とは分けて持ち、
    /// 文字の書き方の決まりに頼らずに一覧にできるようにする
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub related: Vec<RelatedItem>,
    /// ほかのツールが足した項目。Fubako は使わないが、書き戻すときに消さない
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// 関連するメール・予定・チャット1つ分
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RelatedItem {
    /// "mail"・"event"・"chat"・"other"（口頭・電話など）。知らない種類も消さずに持ち回る
    pub kind: String,
    /// 件名・予定名・スレッド名
    pub title: String,
    /// 差出人・相手・ツール名など。無ければ空
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub from: String,
    /// 日付（YYYY-MM-DD）。何年もあとに見返しても迷わないよう、年まで持つ
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// ほかのツールが足した項目。読み書きで失わないよう、そのまま持ち回る
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// 名前を変える前の名前1つ分
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviousName {
    /// 日付を除いた作業名
    pub name: String,
    /// 変えた日時
    #[serde(default)]
    pub at: Option<String>,
}

impl Default for TaskMeta {
    fn default() -> Self {
        Self {
            v: META_VERSION,
            id: None,
            status: Status::default(),
            tags: Vec::new(),
            due: None,
            memo: String::new(),
            checklist: Vec::new(),
            progress: None,
            progress_mode: ProgressMode::default(),
            created_at: None,
            completed_at: None,
            on_hold_since: None,
            priority: None,
            links: Vec::new(),
            summary: String::new(),
            summary_at: None,
            previous_names: Vec::new(),
            related: Vec::new(),
            extra: serde_json::Map::new(),
        }
    }
}

/// フロントエンドへ返すタスク一件分
#[derive(Debug, Clone, Serialize)]
pub struct Task {
    /// 作業の id。まだ振られていなければ None（一覧を読んだときに振られる）
    pub id: Option<String>,
    pub path: String,
    pub folder_name: String,
    pub name: String,
    pub date_prefix: Option<String>,
    pub status: Status,
    pub archived: bool,
    pub tags: Vec<String>,
    pub due: Option<String>,
    pub memo: String,
    pub checklist: Vec<ChecklistItem>,
    pub manual_progress: Option<u32>,
    pub progress_mode: ProgressMode,
    /// 表示用: チェックリストがあれば達成率、なければ手動値
    pub progress: Option<u32>,
    pub checklist_done: usize,
    pub checklist_total: usize,
    /// 未完了項目の見積合計(分)。見積が1つも無ければ None
    pub remaining_min: Option<u32>,
    pub created_at: Option<String>,
    pub completed_at: Option<String>,
    pub on_hold_since: Option<String>,
    pub priority: Option<String>,
    pub links: Vec<TaskLink>,
    /// ほかの道具が書いた要約。無ければ空
    pub summary: String,
    pub summary_at: Option<String>,
    /// 直前の名前。名前を変えたことが無ければ None
    pub previous_name: Option<String>,
    /// 関連するメール・予定・チャット
    pub related: Vec<RelatedItem>,
    /// 読んだときの .todo.json の中身から作った指紋。保存のときに返してもらい、
    /// その間にほかで書き換えられていないかを確かめる
    pub meta_rev: String,
    pub last_activity: Option<String>,
    /// 中のファイルが最後に更新された日時。中が空なら None（last_activity と違い、フォルダ自身の時刻で代えない）
    pub content_changed_at: Option<String>,
    /// フォルダ直下の項目数
    pub file_count: usize,
    /// 検索用のファイル・フォルダ名。サブフォルダの中も `資料\仕様書.xlsx` の形で含む
    pub file_names: Vec<String>,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct FolderEntry {
    /// タスクフォルダからの相対パス。サブフォルダの中身は `資料\仕様書.xlsx` のように出る
    pub rel: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<String>,
    /// シェルが持つ種類アイコンの data URI。取得できなければ None
    pub icon: Option<String>,
}

/// ディープアーカイブを読んだ結果。上限で打ち切った場合はその旨を伝え、
/// 見つからなかったのが「無い」のか「読んでいない」のかを区別できるようにする
#[derive(Debug, Clone, Serialize)]
pub struct DeepArchiveListing {
    pub tasks: Vec<Task>,
    /// 件数の上限に達して打ち切った
    pub capped: bool,
}

/// フォルダの中身の一覧。上限で打ち切った場合はその旨を伝え、
/// 「これで全部」と誤解させないようにする
#[derive(Debug, Clone, Serialize)]
pub struct FolderListing {
    pub entries: Vec<FolderEntry>,
    /// 深さの上限を超えるフォルダがあった
    pub deeper_omitted: bool,
    /// 件数の上限に達して打ち切った
    pub count_capped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub work_root: Option<String>,
    pub archive_root: Option<String>,
    #[serde(default = "default_hotkey")]
    pub hotkey: String,
    #[serde(default = "default_stale_days")]
    pub stale_days: u32,
    #[serde(default = "default_templates")]
    pub template_files: Vec<String>,
    /// 新規作成で選べる接頭辞。日付のすぐ後ろ、作業名の前に入れる
    #[serde(default)]
    pub name_prefixes: Vec<String>,
    /// タスクに属さないが日常的に開く場所（一時置き・共有の資料置き場など）。
    /// 作業ディレクトリとアーカイブは設定不要で常に開けるため、ここには入れない
    #[serde(default)]
    pub places: Vec<String>,
    /// 名前を付けて保存した検索語。絞り込みの定義だけを持ち、
    /// いま絞り込んでいるかどうかは持たない（起動のたびに全件表示へ戻す）
    #[serde(default)]
    pub saved_filters: Vec<SavedFilter>,
    #[serde(default)]
    pub theme: Theme,
    #[serde(default)]
    pub window: Option<WindowState>,
    /// 付箋にする前の大きさと位置。付箋のまま終了しても、次の起動で元の大きさに戻せる。
    /// 拡大率の違う画面へ動かしてから戻しても狂わないよう、`window` と違い実ピクセルで持つ
    #[serde(default)]
    pub full_window: Option<WindowState>,
    /// 前に付箋を置いていた場所。次に付箋にしたとき同じ所に出す。こちらも実ピクセル
    #[serde(default)]
    pub compact_window: Option<WindowState>,
    /// 隠し設定: ウィンドウタイトルとヘッダー表記を置き換える。
    /// 設定UIには出さず config.json の直接編集でのみ変更する。空文字で表記を消す
    #[serde(default)]
    pub display_name: Option<String>,
    /// 古い完了タスクの退避先。ここはスキャン対象外（コールドストレージ）
    #[serde(default)]
    pub deep_archive_root: Option<String>,
    #[serde(default = "default_deep_archive_months")]
    pub deep_archive_months: u32,
    /// 期限つきの作業を書き出す md のパス。None なら書き出さない。
    /// Vault の中に置くと、Tasks プラグインやノートから期限を拾う道具が Fubako の期限も拾う
    #[serde(default)]
    pub export_md: Option<String>,
    /// 保留中の作業も書き出すか。保留していても期限は来るので、既定は書き出す
    #[serde(default = "default_true")]
    pub export_include_on_hold: bool,
    /// ほかのアプリやノートから fubako:// のリンクで画面を動かせるようにするか。
    /// 外から操作される入り口なので、使う人だけが有効にする（既定は無効）
    #[serde(default)]
    pub accept_links: bool,
    /// 詳細に要約をすべて出すか。既定は最初の数行だけを出し、続きは拡大画面で読む
    #[serde(default)]
    pub summary_full: bool,
    /// 関連するメールを、メールソフトで探すための検索条件の形。{title}・{from}・{date}・{y}・{m}・{d} を差し込む。
    /// 既定は Outlook の書き方。版や地域の設定で通る書き方が変わるので、利用者が直せるようにする
    #[serde(default = "default_mail_search_template")]
    pub mail_search_template: String,
    /// チャット（Teams・Slack など）を探す検索条件の形。ツールで書き方が違うので既定は空で、
    /// 空なら件名のコピーだけを出す
    #[serde(default)]
    pub chat_search_template: String,
}

pub fn default_mail_search_template() -> String {
    r#"subject:"{title}" from:{from} received:{date}"#.into()
}

fn default_true() -> bool {
    true
}

fn default_deep_archive_months() -> u32 {
    6
}

fn default_hotkey() -> String {
    "Ctrl+Alt+KeyE".into()
}

fn default_stale_days() -> u32 {
    14
}

fn default_templates() -> Vec<String> {
    vec!["メモ.md".into()]
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            work_root: None,
            archive_root: None,
            hotkey: default_hotkey(),
            stale_days: default_stale_days(),
            template_files: default_templates(),
            name_prefixes: Vec::new(),
            places: Vec::new(),
            saved_filters: Vec::new(),
            theme: Theme::default(),
            window: None,
            full_window: None,
            compact_window: None,
            display_name: None,
            deep_archive_root: None,
            deep_archive_months: default_deep_archive_months(),
            export_md: None,
            export_include_on_hold: true,
            accept_links: false,
            summary_full: false,
            mail_search_template: default_mail_search_template(),
            chat_search_template: String::new(),
        }
    }
}
