<#
.SYNOPSIS
Fubako の作業を、アプリを開かずに探して読む。新しい作業を作り、要約を書き、名前を変えることもできる。

.DESCRIPTION
各作業フォルダの .todo.json を読んで、一覧や1件の詳細を出す。

今ある .todo.json で書き換えるのは、要約（summary・summary_at）、関連するメール・予定・
チャット（related）、このままでよいと確かめた印（reviewed_at）、名前を変えた記録
（previous_names）だけ。状態・期限・補足・やること・
参照は Fubako の画面で変える。書くときは、読んでからほかで書き換えられていないかを確かめ、
書き換えられていれば書かずに終わる（終了コード 3）。

フォルダの中身を読んで要約や名前を考える道具（エージェントなど）から使うことを想定している。
-NeedsReview で整理が要る作業を理由つきで出し、-SetSummary で要約を書き、-Rename で名前を変える。

作業は id で指す。id は .todo.json に入っていて、フォルダの名前を変えても、アーカイブへ
移しても変わらない。ほかの道具が作業を覚えておくときは、パスではなく id を使う。

-Json を付けると、ほかのプログラム向けに JSON で出す。

このスクリプトは Fubako が起動のたびに %APPDATA%\Fubako\tools\ に置く。Fubako の版と一緒に
更新されるので、読み書きする .todo.json の形とずれない。

.EXAMPLE
fubako-tasks.ps1
作業中の作業を、期限切れ・今日まで・近いうち・放置・保留に分けて出す。

.EXAMPLE
fubako-tasks.ps1 -Id 1a2b3c4d
id（先頭の8文字以上でよい）で1件を探し、詳細を出す。アーカイブとディープアーカイブも探す。

.EXAMPLE
fubako-tasks.ps1 -Name 見積 -Archived -Json
名前に「見積」を含む作業を、アーカイブも含めて JSON で出す。

.EXAMPLE
fubako-tasks.ps1 -Create -Name 障害調査 -Due 2026-12-01 -Tags 問い合わせ,至急
作業ディレクトリに 20261123_障害調査 のような新しい作業を作り、その id を出す。

.EXAMPLE
fubako-tasks.ps1 -NeedsReview -Json
要約が無い・要約のあとにファイルが更新された・名前があいまい・手がかりが無い作業を、理由（review_reasons）つきで出す。

.EXAMPLE
fubako-tasks.ps1 -SetSummary 1a2b3c4d -TextFile C:\temp\summary.txt
要約を書く。短ければ -Text でもよい。書いた日時も一緒に残る。-Clear で消す。

.EXAMPLE
fubako-tasks.ps1 -AddRelated 1a2b3c4d -Kind mail -Title "見積のご相談" -From 山田 -Date 2026-12-03
関連するメールを足す。-Kind は mail（メール）・event（予定）・chat（チャット）・other（口頭・電話など）。同じものは重ねない。
外すときは -RemoveRelated 1a2b3c4d -Title "見積のご相談"。

.EXAMPLE
fubako-tasks.ps1 -Rename 1a2b3c4d -NewName 見積の比較 -WhatIf
名前を変えたあとのフォルダ名を見せるだけで、変えない。-WhatIf を外すと変え、前の名前を記録に残す。

.EXAMPLE
fubako-tasks.ps1 -MarkReviewed 1a2b3c4d
このままでよいと確かめた印を付ける。フォルダの中身が変わるまで -NeedsReview に出なくなる。

.EXAMPLE
fubako-tasks.ps1 -OpenInApp 1a2b3c4d
Fubako の画面でその作業を選んで、詳細を出す（fubako:// のリンクを開く）。

.EXAMPLE
fubako-tasks.ps1 -SearchInApp "見積 #調査"
Fubako の画面の検索欄にその言葉を入れる。-WhatIf を付けると、開くリンクを見せるだけで開かない。

.NOTES
終了コード: 0 = 成功、1 = 失敗（設定が読めない、作れない等）、2 = id で見つからない、
3 = 読んだあとにほかで書き換えられていたので書かなかった（CONFLICT）、
4 = フォルダや中のファイルが開かれていて名前を変えられない（IN_USE）。
3 と 4 では、標準エラーの先頭に CONFLICT: / IN_USE: と出す。

書き換えられるのは作業ディレクトリとアーカイブの作業だけ。ディープアーカイブは読むだけ。

画面を動かすリンク（fubako://）は、Fubako の設定で受け付けをオンにしたときだけ使える。
できるのは、表示を変えることだけ（作業を選ぶ、検索欄に言葉を入れる）。
作る・書き換える・ファイルを開く操作は、リンクからは受け付けない。
#>
[CmdletBinding(DefaultParameterSetName = 'List', SupportsShouldProcess = $true)]
param(
    # Fubako の画面で、この作業を選んで詳細を出す（id の全体か、先頭の8文字以上）
    [Parameter(ParameterSetName = 'OpenInApp', Mandatory = $true)]
    [string]$OpenInApp,

    # Fubako の画面の検索欄に、この言葉を入れる（200文字まで）
    [Parameter(ParameterSetName = 'SearchInApp', Mandatory = $true)]
    [string]$SearchInApp,

    # id の全体か、先頭の8文字以上
    [Parameter(ParameterSetName = 'List')]
    [string]$Id,

    # 一覧では名前の一部（大文字小文字を区別しない）。-Create では作る作業の名前
    [Parameter(ParameterSetName = 'List')]
    [Parameter(ParameterSetName = 'Create', Mandatory = $true)]
    [string]$Name,

    # 完了してアーカイブにある作業も含める
    [Parameter(ParameterSetName = 'List')]
    [switch]$Archived,

    # ディープアーカイブの作業も含める（量が多いので普段は読まない）
    [Parameter(ParameterSetName = 'List')]
    [switch]$Deep,

    # 「近いうち」とみなす日数
    [Parameter(ParameterSetName = 'List')]
    [int]$SoonDays = 3,

    # 整理が要る作業だけを、理由（review_reasons）つきで出す
    [Parameter(ParameterSetName = 'List')]
    [switch]$NeedsReview,

    # この作業に要約を書く（id の全体か、先頭の8文字以上）。本文は -Text か -TextFile で渡す
    [Parameter(ParameterSetName = 'SetSummary', Mandatory = $true)]
    [string]$SetSummary,

    # 要約の本文
    [Parameter(ParameterSetName = 'SetSummary')]
    [string]$Text,

    # 要約の本文を読む UTF-8 のファイル。複数行の要約を渡すとき向け
    [Parameter(ParameterSetName = 'SetSummary')]
    [string]$TextFile,

    # 要約を消す。空の文字列は PowerShell から渡すと落ちることがあるので、消すときはこれを使う
    [Parameter(ParameterSetName = 'SetSummary')]
    [switch]$Clear,

    # この作業に、関連するメール・予定・チャットを足す（id の全体か、先頭の8文字以上）
    [Parameter(ParameterSetName = 'AddRelated', Mandatory = $true)]
    [string]$AddRelated,

    # この作業から、件名が一致する関連の項目を外す（id の全体か、先頭の8文字以上）
    [Parameter(ParameterSetName = 'RemoveRelated', Mandatory = $true)]
    [string]$RemoveRelated,

    # 関連の種類。mail（メール）・event（予定）・chat（チャット）・other（口頭・電話など）
    [Parameter(ParameterSetName = 'AddRelated', Mandatory = $true)]
    [Parameter(ParameterSetName = 'RemoveRelated')]
    [ValidateSet('mail', 'event', 'chat', 'other')]
    [string]$Kind,

    # 件名・予定名・スレッド名
    [Parameter(ParameterSetName = 'AddRelated', Mandatory = $true)]
    [Parameter(ParameterSetName = 'RemoveRelated', Mandatory = $true)]
    [string]$Title,

    # 差出人・相手・ツール名（Teams、Slack など）
    [Parameter(ParameterSetName = 'AddRelated')]
    [string]$From = '',

    # 日付（YYYY-MM-DD）。年まで書く
    [Parameter(ParameterSetName = 'AddRelated')]
    [string]$Date = '',

    # この作業の名前を変える（id の全体か、先頭の8文字以上）。先頭の日付は残る
    [Parameter(ParameterSetName = 'Rename', Mandatory = $true)]
    [string]$Rename,

    # 新しい作業名（日付を除いた部分）
    [Parameter(ParameterSetName = 'Rename', Mandatory = $true)]
    [string]$NewName,

    # この作業に、このままでよいと確かめた印を付ける（id の全体か、先頭の8文字以上）
    [Parameter(ParameterSetName = 'MarkReviewed', Mandatory = $true)]
    [string]$MarkReviewed,

    [Parameter(ParameterSetName = 'Create', Mandatory = $true)]
    [switch]$Create,

    # 期限（YYYY-MM-DD）
    [Parameter(ParameterSetName = 'Create')]
    [string]$Due,

    # タグ。複数はカンマで区切る（-Tags 問い合わせ,至急）。ほかのプログラムから -File で
    # 呼ばれても1つの引数で渡せるよう、配列ではなく文字列で受ける
    [Parameter(ParameterSetName = 'Create')]
    [string]$Tags = '',

    [Parameter(ParameterSetName = 'Create')]
    [ValidateSet('backlog', 'doing')]
    [string]$Status = 'backlog',

    [switch]$Json,

    # Fubako の設定ファイル。普段は指定しない
    [string]$Config = (Join-Path $env:APPDATA 'Fubako\config.json'),

    # 使い方を出す。--help、-h、help でも出る
    [switch]$Help,

    # 名前の付いていない引数を受け止める。--help のような書き方にも使い方で応えるため
    [Parameter(Position = 0, ValueFromRemainingArguments = $true)]
    [string[]]$Rest
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# このスクリプトが読める .todo.json の版
$MetaVersion = 1
$MetaFile = '.todo.json'
$Utf8NoBom = New-Object Text.UTF8Encoding($false)

function Stop-WithError([string]$message, [int]$code = 1) {
    [Console]::Error.WriteLine($message)
    exit $code
}

function Get-Prop($obj, [string]$name) {
    if ($null -eq $obj) { return $null }
    $p = $obj.PSObject.Properties[$name]
    if ($p) { return $p.Value }
    return $null
}

function Read-FubakoConfig {
    if (-not (Test-Path -LiteralPath $Config)) {
        Stop-WithError "Fubako の設定が見つかりません（$Config）。Fubako を一度起動して、作業ディレクトリを設定してください"
    }
    try {
        return Get-Content -LiteralPath $Config -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        Stop-WithError "Fubako の設定を読めません（$Config）: $($_.Exception.Message)"
    }
}

function Get-FullPathOrNull([string]$path) {
    if (-not $path) { return $null }
    $resolved = Resolve-Path -LiteralPath $path -ErrorAction SilentlyContinue
    if ($resolved) { return $resolved.Path.TrimEnd('\') }
    return $null
}

function Get-SubDirs([string]$root) {
    if (-not $root -or -not (Test-Path -LiteralPath $root -PathType Container)) { return @() }
    # 名前が . で始まるフォルダは作業として扱わない（Fubako と同じ）
    @(Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
        Where-Object { -not $_.Name.StartsWith('.') })
}

function Test-YearDir($dir) { $dir.Name -match '^\d{4}$' }

# Fubako と同じ考え方で、最後に手を付けた時刻を探す。
# 2階層まで降り、.todo.json は数えない（アプリ自身や要約の書き込みで更新されるため）。1000 件で打ち切る
# 中のファイルの時刻を返す。中が空なら $null
function Get-ContentTime([string]$dir) {
    $script:budget = 1000
    return Get-NewestTime $dir 2
}

function Get-NewestTime([string]$dir, [int]$depth) {
    $newest = $null
    foreach ($e in @(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue)) {
        if ($script:budget -le 0) { break }
        $script:budget--
        # 書き換えの途中に一瞬できる一時ファイル（.todo.json.xxx.tmp）も数えない
        if ($e.Name.StartsWith($MetaFile)) { continue }
        if ($null -eq $newest -or $e.LastWriteTime -gt $newest) { $newest = $e.LastWriteTime }
        if ($e.PSIsContainer -and $depth -gt 0) {
            $sub = Get-NewestTime $e.FullName ($depth - 1)
            if ($null -ne $sub -and $sub -gt $newest) { $newest = $sub }
        }
    }
    return $newest
}

function Split-FolderName([string]$folder) {
    if ($folder -match '^(\d{8})_(.+)$') { return @($Matches[1], $Matches[2]) }
    if ($folder -match '^(\d{8})_?$') { return @($Matches[1], $Matches[1]) }
    return @($null, $folder)
}

# 整理が要るかを、中身を読まずに決められる条件だけで判断する。
# 名前や要約の良し悪しのような中身の判断は、呼んだ側（エージェント）が行う
$ReasonLabel = [ordered]@{
    no_summary       = '要約なし'
    summary_outdated = '要約のあとにファイルが更新された'
    generic_name     = '名前があいまい'
    no_clues         = '手がかりなし'
}

# 作った直後のまま、何の作業か読み取れない名前
function Test-GenericName([string]$name, $prefix) {
    $n = $name.Trim()
    if ($prefix -and $n -eq $prefix) { return $true }
    # 2文字の名前（採用、経理など）は作業名として成り立つので、1文字だけを拾う
    if ($n.Length -le 1) { return $true }
    $base = $n -replace '\s*(\(\d+\)|- コピー( \(\d+\))?|- Copy( \(\d+\))?)$', ''
    if ($base -ne $n) { return $true }
    return $base -match '^(新しいフォルダー?|新規フォルダー?|New folder|無題|untitled|test\d*|テスト\d*|tmp|temp|作業\d*|メモ|memo|work|aaa+|xxx+)$'
}

function ConvertTo-TimeOrNull($text) {
    if (-not $text) { return $null }
    $parsed = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse([string]$text, [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$parsed)) {
        return $parsed
    }
    return $null
}

# $content は中のファイルの時刻。フォルダ自身の時刻は .todo.json を書くだけで進むので使わない
function Get-ReviewReasons($readable, $parts, $content, [string]$summary, $summaryAt, $reviewedAt, [string]$memo, $tags, $checklist, $links) {
    if (-not $readable) { return @() }
    $lastAt = if ($null -ne $content) { [DateTimeOffset]$content } else { [DateTimeOffset]::MinValue }
    # このままでよいと確かめたあと、中身が変わっていなければ聞き直さない
    $reviewed = ConvertTo-TimeOrNull $reviewedAt
    if ($reviewed -and $lastAt -le $reviewed) { return @() }
    $reasons = @()
    if (-not $summary.Trim()) { $reasons += 'no_summary' }
    else {
        $written = ConvertTo-TimeOrNull $summaryAt
        if ($written -and $lastAt -gt $written) { $reasons += 'summary_outdated' }
    }
    if (Test-GenericName $parts[1] $parts[0]) { $reasons += 'generic_name' }
    # $links には参照と関連の項目をまとめて渡す（どちらも手がかりになる）
    if (-not $memo.Trim() -and -not $summary.Trim() -and $tags.Count -eq 0 -and $checklist.Count -eq 0 -and $links.Count -eq 0) {
        $reasons += 'no_clues'
    }
    return $reasons
}

function Read-Task($dir, [string]$location, [int]$staleDays) {
    $metaPath = Join-Path $dir.FullName $MetaFile
    $meta = $null
    $readable = $true
    if (Test-Path -LiteralPath $metaPath) {
        try {
            $meta = Get-Content -LiteralPath $metaPath -Raw -Encoding UTF8 | ConvertFrom-Json
        } catch {
            $readable = $false
        }
    }
    $parts = Split-FolderName $dir.Name
    $archived = $location -ne 'work'

    # 完了かどうかはフォルダの位置で決まる（Fubako と同じ）
    $status = Get-Prop $meta 'status'
    if ($archived) { $status = 'done' }
    elseif ($status -eq 'done' -or -not $status) {
        $status = if ($status -eq 'done') { 'doing' } else { 'backlog' }
    }

    $id = Get-Prop $meta 'id'
    if ($id -is [string] -and -not $id.Trim()) { $id = $null }
    $checklist = @(Get-Prop $meta 'checklist' | Where-Object { $_ })
    $onHold = Get-Prop $meta 'on_hold_since'
    $due = Get-Prop $meta 'due'
    $daysLeft = $null
    if ($due) {
        $parsed = [datetime]::MinValue
        if ([datetime]::TryParseExact($due, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$parsed)) {
            $daysLeft = ($parsed.Date - (Get-Date).Date).Days
        }
    }
    $content = Get-ContentTime $dir.FullName
    # 中が空のときはフォルダ自身の時刻で代える（放置の判定用。Fubako と同じ）
    $last = if ($null -ne $content) { $content } else { (Get-Item -LiteralPath $dir.FullName).LastWriteTime }
    $idle = ((Get-Date).Date - $last.Date).Days
    $summary = [string](Get-Prop $meta 'summary')
    $summaryAt = Get-Prop $meta 'summary_at'
    $reviewedAt = Get-Prop $meta 'reviewed_at'
    $links = @(Get-Prop $meta 'links' | Where-Object { $_ })
    $related = @(Get-Prop $meta 'related' | Where-Object { $_ })
    $tagList = @(Get-Prop $meta 'tags' | Where-Object { $_ })
    $memo = [string](Get-Prop $meta 'memo')

    $version = Get-Prop $meta 'v'
    [pscustomobject][ordered]@{
        id              = $id
        name            = $parts[1]
        folder          = $dir.Name
        path            = $dir.FullName
        location        = $location
        status          = $status
        on_hold_since   = $onHold
        priority        = Get-Prop $meta 'priority'
        due             = $due
        days_until_due  = $daysLeft
        tags            = $tagList
        memo            = $memo
        summary         = $summary
        summary_at      = $summaryAt
        reviewed_at     = $reviewedAt
        previous_names  = @(Get-Prop $meta 'previous_names' | Where-Object { $_ } | ForEach-Object { [string]$_.name })
        checklist_done  = @($checklist | Where-Object { $_.done }).Count
        checklist_total = $checklist.Count
        checklist_open  = @($checklist | Where-Object { -not $_.done } | ForEach-Object { $_.text })
        related         = @($related | ForEach-Object {
                [pscustomobject][ordered]@{ kind = [string]$_.kind; title = [string]$_.title; from = [string](Get-Prop $_ 'from'); date = Get-Prop $_ 'date' }
            })
        review_reasons  = @(Get-ReviewReasons $readable $parts $content $summary $summaryAt $reviewedAt $memo $tagList $checklist (@($links) + @($related)))
        links           = @($links | ForEach-Object {
                [pscustomobject][ordered]@{ url = $_.url; label = [string]$_.label }
            })
        created_at      = Get-Prop $meta 'created_at'
        completed_at    = Get-Prop $meta 'completed_at'
        last_activity   = $last.ToString('yyyy-MM-ddTHH:mm:sszzz')
        idle_days       = $idle
        stale           = (-not $archived) -and (-not $onHold) -and ($idle -gt $staleDays)
        # 読めない記録や、このスクリプトより新しい版の記録は、中身を当てにしない
        readable        = $readable
        newer_format    = ($null -ne $version) -and ([int]$version -gt $MetaVersion)
    }
}

function Get-Tasks($cfg, [bool]$withArchive, [bool]$withDeep) {
    $work = Get-FullPathOrNull (Get-Prop $cfg 'work_root')
    $archive = Get-FullPathOrNull (Get-Prop $cfg 'archive_root')
    $deep = Get-FullPathOrNull (Get-Prop $cfg 'deep_archive_root')
    $staleDays = Get-Prop $cfg 'stale_days'
    if (-not $staleDays) { $staleDays = 14 }
    if (-not $work) {
        Stop-WithError "Fubako の作業ディレクトリが見つかりません（$(Get-Prop $cfg 'work_root')）"
    }
    $tasks = New-Object System.Collections.Generic.List[object]
    foreach ($d in Get-SubDirs $work) {
        # アーカイブが作業ディレクトリの直下にある構成でも二重に数えない
        if ($d.FullName -eq $archive -or $d.FullName -eq $deep) { continue }
        $tasks.Add((Read-Task $d 'work' $staleDays))
    }
    $cold = @()
    if ($withArchive -and $archive) { $cold += , @($archive, 'archive') }
    if ($withDeep -and $deep) { $cold += , @($deep, 'deep_archive') }
    foreach ($pair in $cold) {
        # アーカイブは年ごとのフォルダの中と、直下に置かれたものの両方を見る
        foreach ($d in Get-SubDirs $pair[0]) {
            if ($d.FullName -eq $deep) { continue }
            if (Test-YearDir $d) {
                foreach ($sub in Get-SubDirs $d.FullName) {
                    if ($sub.FullName -ne $deep) { $tasks.Add((Read-Task $sub $pair[1] $staleDays)) }
                }
            } else {
                $tasks.Add((Read-Task $d $pair[1] $staleDays))
            }
        }
    }
    return , $tasks.ToArray()
}

$statusLabel = @{ backlog = '未着手'; doing = '作業中'; done = '完了' }

function Format-Line($t) {
    $parts = @("- $($t.name)", "[$($statusLabel[$t.status])]")
    if ($t.on_hold_since) { $parts += '[保留]' }
    if ($t.priority -eq 'high') { $parts += '[優先]' }
    if ($t.due) {
        $rest = ''
        if ($null -ne $t.days_until_due) {
            if ($t.days_until_due -lt 0) { $rest = "（$(-$t.days_until_due) 日過ぎ）" }
            elseif ($t.days_until_due -eq 0) { $rest = '（今日）' }
            else { $rest = "（あと $($t.days_until_due) 日）" }
        }
        $parts += "📅 $($t.due)$rest"
    }
    if ($t.checklist_total -gt 0) { $parts += "やること $($t.checklist_done)/$($t.checklist_total)" }
    if ($t.location -ne 'work') { $parts += "（$(if ($t.location -eq 'archive') { 'アーカイブ' } else { 'ディープアーカイブ' })）" }
    if (-not $t.readable) { $parts += '（.todo.json が読めません）' }
    $parts += "id:$(if ($t.id) { $t.id.Substring(0, [Math]::Min(8, $t.id.Length)) } else { 'なし' })"
    return ($parts -join ' ')
}

function Write-Detail($t) {
    Write-Output "# $($t.name)"
    Write-Output "- id: $(if ($t.id) { $t.id } else { 'まだありません（Fubako が一覧を読むときに振ります）' })"
    Write-Output "- 状態: $($statusLabel[$t.status])$(if ($t.on_hold_since) { "（保留: $($t.on_hold_since.Substring(0, 10)) から）" })"
    if ($t.priority -eq 'high') { Write-Output '- 優先: ★' }
    Write-Output "- 場所: $($t.path)"
    if ($t.due) { Write-Output "- 期限: $($t.due)" }
    if ($t.tags.Count) { Write-Output "- タグ: $($t.tags -join ', ')" }
    if ($t.completed_at) { Write-Output "- 完了: $($t.completed_at.Substring(0, 10))" }
    Write-Output "- 最後に手を付けた日: $($t.last_activity.Substring(0, 10))（$($t.idle_days) 日前）"
    if (-not $t.readable) { Write-Output '- 注意: .todo.json が読めません（書き方が崩れています）' }
    if ($t.newer_format) { Write-Output '- 注意: このスクリプトより新しい形の記録です。中身が正しく読めていない場合があります' }
    if ($t.previous_names.Count) { Write-Output "- 元の名前: $($t.previous_names[-1])" }
    if ($t.review_reasons.Count) { Write-Output "- 整理: $(($t.review_reasons | ForEach-Object { $ReasonLabel[$_] }) -join '・')" }
    if ($t.summary) {
        Write-Output ''
        Write-Output "## 要約$(if ($t.summary_at) { "（$($t.summary_at.Substring(0, 10))）" })"
        Write-Output $t.summary
    }
    if ($t.related.Count) {
        $kindLabel = @{ mail = 'メール'; event = '予定'; chat = 'チャット'; other = 'その他' }
        Write-Output ''
        Write-Output '## 関連'
        $t.related | ForEach-Object {
            $meta = @(@($_.from, $(if ($_.date) { ([string]$_.date).Replace('-', '/') })) | Where-Object { $_ }) -join '、'
            Write-Output "- [$(if ($kindLabel[$_.kind]) { $kindLabel[$_.kind] } else { $_.kind })] $($_.title)$(if ($meta) { "（$meta）" })"
        }
    }
    if ($t.memo) { Write-Output ''; Write-Output '## 補足'; Write-Output $t.memo }
    if ($t.checklist_total -gt 0) {
        Write-Output ''
        Write-Output "## やること（$($t.checklist_done)/$($t.checklist_total) 済み）"
        $t.checklist_open | ForEach-Object { Write-Output "- [ ] $_" }
    }
    if ($t.links.Count) {
        Write-Output ''
        Write-Output '## 参照'
        $t.links | ForEach-Object { Write-Output "- $(if ($_.label) { "$($_.label): " })$($_.url)" }
    }
}

function Write-Summary($tasks) {
    $active = @($tasks | Where-Object { $_.location -eq 'work' })
    $dated = @($active | Where-Object { $null -ne $_.days_until_due } | Sort-Object days_until_due, name)
    $groups = [ordered]@{
        '期限切れ'                 = @($dated | Where-Object { $_.days_until_due -lt 0 })
        '今日まで'                 = @($dated | Where-Object { $_.days_until_due -eq 0 })
        "$SoonDays 日以内"         = @($dated | Where-Object { $_.days_until_due -gt 0 -and $_.days_until_due -le $SoonDays })
        '放置'                     = @($active | Where-Object { $_.stale } | Sort-Object idle_days -Descending)
        '保留'                     = @($active | Where-Object { $_.on_hold_since } | Sort-Object name)
    }
    Write-Output "# Fubako（作業中 $($active.Count) 件）"
    foreach ($k in $groups.Keys) {
        Write-Output ''
        Write-Output "## $k（$($groups[$k].Count)）"
        foreach ($t in $groups[$k]) {
            $line = Format-Line $t
            if ($k -eq '放置') { $line += "（$($t.idle_days) 日動きなし）" }
            Write-Output $line
        }
    }
    $others = @($active | Where-Object {
            $null -eq $_.days_until_due -or $_.days_until_due -gt $SoonDays
        } | Where-Object { -not $_.stale -and -not $_.on_hold_since } | Sort-Object name)
    Write-Output ''
    Write-Output "## そのほか（$($others.Count)）"
    $others | ForEach-Object { Write-Output (Format-Line $_) }
    $cold = @($tasks | Where-Object { $_.location -ne 'work' })
    if ($cold.Count) {
        Write-Output ''
        Write-Output "## 完了（$($cold.Count)）"
        $cold | Sort-Object completed_at -Descending | ForEach-Object { Write-Output (Format-Line $_) }
    }
}

function Write-JsonOut($value) {
    # 1件でも配列のまま出す（PowerShell 5.1 は1件の配列を中身だけにしてしまう）
    ConvertTo-Json -InputObject $value -Depth 6
}

function ConvertTo-SafeName([string]$raw) {
    # Fubako が作業名に使えない文字を置き換えるのと同じ規則
    ($raw.Trim() -replace '[\\/:*?"<>|]', '_')
}

function New-FubakoTask($cfg) {
    $work = Get-FullPathOrNull (Get-Prop $cfg 'work_root')
    if (-not $work) { Stop-WithError "Fubako の作業ディレクトリが見つかりません（$(Get-Prop $cfg 'work_root')）" }
    $safe = ConvertTo-SafeName $Name
    if (-not $safe) { Stop-WithError '作業名を指定してください' }
    if ($Due) {
        $parsed = [datetime]::MinValue
        if (-not [datetime]::TryParseExact($Due, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$parsed)) {
            Stop-WithError "期限は YYYY-MM-DD で指定してください（$Due）"
        }
    }
    $folder = "$((Get-Date).ToString('yyyyMMdd'))_$safe"
    $dest = Join-Path $work $folder
    if (Test-Path -LiteralPath $dest) { Stop-WithError "$folder は既にあります" }

    $id = [guid]::NewGuid().ToString()
    $meta = [ordered]@{ v = $MetaVersion; id = $id; status = $Status; created_at = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz') }
    if ($Due) { $meta.due = $Due }
    $cleanTags = @($Tags -split '[,、]' | ForEach-Object { $_.Trim() } | Where-Object { $_ } | Select-Object -Unique)
    if ($cleanTags.Count) { $meta.tags = $cleanTags }

    # . で始まる名前で中身を作り切ってから、作業の名前に変える。Fubako は . で始まるフォルダを
    # 読まないので、.todo.json の無いフォルダを先に見つけて別の id を振ってしまうことがない
    $staging = Join-Path $work ".fubako-new-$($id.Substring(0, 8))"
    try {
        New-Item -ItemType Directory -Path $staging | Out-Null
        [IO.File]::WriteAllText((Join-Path $staging $MetaFile), (ConvertTo-Json -InputObject $meta -Depth 4), $Utf8NoBom)
        Rename-Item -LiteralPath $staging -NewName $folder
    } catch {
        if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
        Stop-WithError "作業を作れませんでした: $($_.Exception.Message)"
    }
    $result = [pscustomobject][ordered]@{ id = $id; name = $safe; folder = $folder; path = $dest }
    if ($Json) { Write-JsonOut $result }
    else {
        Write-Output "作りました: $folder"
        Write-Output "- id: $id"
        Write-Output "- 場所: $dest"
    }
}

$Now = { (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz') }

# id（全体か先頭の8文字以上）で1件に決める。どこへ移っていても見つけられるよう全部を読む
function Find-OneTask($cfg, [string]$idText) {
    $needle = $idText.Trim().ToLowerInvariant()
    if ($needle.Length -lt 8) { Stop-WithError 'id は先頭の8文字以上を指定してください' }
    $all = Get-Tasks $cfg $true $true
    $found = @($all | Where-Object { $_.id -and $_.id.ToLowerInvariant().StartsWith($needle) })
    if ($found.Count -eq 0) { Stop-WithError "id が $idText の作業は見つかりません" 2 }
    if ($found.Count -gt 1) { Stop-WithError "id が $idText で始まる作業が $($found.Count) 件あります。もっと長く指定してください" }
    return $found[0]
}

# 書き換えてよい作業か。ディープアーカイブは読むだけ。読めない記録や新しい形の記録は、
# 書き戻すと中身を失うので触らない
function Assert-Writable($task) {
    if ($task.location -eq 'deep_archive') { Stop-WithError 'ディープアーカイブの作業は書き換えられません。Fubako の画面で作業に戻してください' }
    if (-not $task.readable) { Stop-WithError '.todo.json が読めない（書き方が崩れている）ため、書き換えません' }
    if ($task.newer_format) { Stop-WithError 'このスクリプトより新しい形の記録のため、書き換えません。Fubako を更新してください' }
}

# .todo.json の決まった欄だけを書き換える。ほかの欄（知らない欄も）はそのまま残す。
# 一時ファイルへ書き切ってから差し替え、その直前に、読んだあとでほかに書き換えられて
# いないかを確かめる。書き換えられていれば書かずに終わる
function Update-TaskMeta([string]$dir, [scriptblock]$change) {
    $path = Join-Path $dir $MetaFile
    $raw = $null
    if (Test-Path -LiteralPath $path) { $raw = [IO.File]::ReadAllText($path, $Utf8NoBom) }
    if ($raw) {
        try { $meta = $raw | ConvertFrom-Json } catch { Stop-WithError '.todo.json が読めないため、書き換えません' }
    } else {
        $meta = [pscustomobject][ordered]@{ v = $MetaVersion }
    }
    & $change $meta
    $json = ConvertTo-Json -InputObject $meta -Depth 32
    # 名前を .todo.json で始めておくと、Fubako も作業の更新に数えない
    $tmp = Join-Path $dir ".todo.json.$([guid]::NewGuid().ToString('N').Substring(0, 8)).tmp"
    [IO.File]::WriteAllText($tmp, $json, $Utf8NoBom)
    $current = $null
    if (Test-Path -LiteralPath $path) { $current = [IO.File]::ReadAllText($path, $Utf8NoBom) }
    if ($current -ne $raw) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        Stop-WithError 'CONFLICT: 読んだあとに、ほかで .todo.json が書き換えられました。読み直してからやり直してください' 3
    }
    # 書いた直後のファイルは、ウイルス対策や検索の索引づけが一瞬だけ開いて調べることがあり、
    # そのあいだは差し替えを断られる。少し待って何度かやり直す
    $attempt = 0
    while ($true) {
        try {
            if ($null -ne $raw) { [IO.File]::Replace($tmp, $path, [NullString]::Value) }
            else { [IO.File]::Move($tmp, $path) }
            break
        } catch {
            $attempt++
            if ($attempt -ge 10) {
                Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
                Stop-WithError ".todo.json を書けませんでした: $($_.Exception.Message)"
            }
            Start-Sleep -Milliseconds (50 * $attempt)
        }
    }
}

function Set-Prop($obj, [string]$name, $value) {
    $obj | Add-Member -NotePropertyName $name -NotePropertyValue $value -Force
}

function Write-Done($result, [string[]]$lines) {
    if ($Json) { Write-JsonOut $result } else { $lines | ForEach-Object { Write-Output $_ } }
}

function Set-FubakoSummary($cfg) {
    $body = $Text
    if ($TextFile) {
        if (-not (Test-Path -LiteralPath $TextFile -PathType Leaf)) { Stop-WithError "-TextFile が見つかりません（$TextFile）" }
        $body = [IO.File]::ReadAllText($TextFile, $Utf8NoBom)
    }
    # 改行は \n にそろえる。Windows の道具が書くファイルは \r\n で、そのまま入れると読み返したときに行が崩れる
    $body = ([string]$body -replace "`r`n", "`n" -replace "`r", "`n").Trim()
    if (-not $Clear -and -not $body) { Stop-WithError '要約の本文が空です。消すときは -Clear を使ってください' }
    $task = Find-OneTask $cfg $SetSummary
    Assert-Writable $task
    # -WhatIf のときは書かずに予定だけ出す。PowerShell 自身の「What if:」は JSON に混ざるので使わない
    if ($WhatIfPreference) {
        Write-Done ([pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; written = $false }) @("要約を書く予定: $($task.folder)（-WhatIf のため書いていません）")
        return
    }
    $at = & $Now
    Update-TaskMeta $task.path {
        param($m)
        Set-Prop $m 'summary' $body
        Set-Prop $m 'summary_at' $(if ($body) { $at } else { $null })
    }
    Write-Done ([pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; summary_at = $(if ($body) { $at } else { $null }) }) @(
        $(if ($body) { "要約を書きました: $($task.folder)" } else { "要約を消しました: $($task.folder)" })
    )
}

function Set-FubakoReviewed($cfg) {
    $task = Find-OneTask $cfg $MarkReviewed
    Assert-Writable $task
    if ($WhatIfPreference) {
        Write-Done ([pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; written = $false }) @("確かめた印を付ける予定: $($task.folder)（-WhatIf のため書いていません）")
        return
    }
    $at = & $Now
    Update-TaskMeta $task.path { param($m) Set-Prop $m 'reviewed_at' $at }
    Write-Done ([pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; reviewed_at = $at }) @(
        "確かめた印を付けました: $($task.folder)（中身が変わるまで -NeedsReview に出ません）"
    )
}

function Add-FubakoRelated($cfg) {
    $titleText = $Title.Trim()
    if (-not $titleText) { Stop-WithError '-Title を指定してください' }
    if ($Date) {
        $parsed = [datetime]::MinValue
        if (-not [datetime]::TryParseExact($Date, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$parsed)) {
            Stop-WithError "日付は YYYY-MM-DD で、年まで指定してください（$Date）"
        }
    }
    $task = Find-OneTask $cfg $AddRelated
    Assert-Writable $task
    # 同じものは重ねない（種類・件名・日付が同じなら同じとみなす）。続けて呼ばれても増えない
    $same = @($task.related | Where-Object { $_.kind -eq $Kind -and $_.title -eq $titleText -and [string]$_.date -eq $Date })
    $result = [pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; added = ($same.Count -eq 0) }
    if ($same.Count) { Write-Done $result @("もうあります: $titleText"); return }
    if ($WhatIfPreference) { $result.added = $false; Write-Done $result @("足す予定: $titleText（-WhatIf のため書いていません）"); return }
    Update-TaskMeta $task.path {
        param($m)
        $item = [ordered]@{ kind = $Kind; title = $titleText }
        if ($From.Trim()) { $item.from = $From.Trim() }
        if ($Date) { $item.date = $Date }
        $list = @(Get-Prop $m 'related' | Where-Object { $_ })
        $list += [pscustomobject]$item
        Set-Prop $m 'related' $list
    }
    Write-Done $result @("関連を足しました: $titleText")
}

function Remove-FubakoRelated($cfg) {
    $titleText = $Title.Trim()
    $task = Find-OneTask $cfg $RemoveRelated
    Assert-Writable $task
    $hit = { param($r) $r.title -eq $titleText -and (-not $Kind -or $r.kind -eq $Kind) }
    $count = @($task.related | Where-Object { & $hit $_ }).Count
    $result = [pscustomobject][ordered]@{ id = $task.id; folder = $task.folder; removed = $count }
    if ($count -eq 0) { Write-Done $result @("一致する関連はありません: $titleText"); return }
    if ($WhatIfPreference) { $result.removed = 0; Write-Done $result @("外す予定: $titleText（$count 件、-WhatIf のため書いていません）"); return }
    Update-TaskMeta $task.path {
        param($m)
        $list = @(Get-Prop $m 'related' | Where-Object { $_ -and -not (& $hit $_) })
        Set-Prop $m 'related' $list
    }
    Write-Done $result @("関連を外しました: $titleText（$count 件）")
}

# 使用中で動かせないときのエラーか（アクセス拒否・共有違反）
function Test-InUse($err) {
    $e = $err.Exception
    while ($e) {
        if ($e.HResult -in @(-2147024891, -2147024864)) { return $true }
        $e = $e.InnerException
    }
    return $false
}

function Rename-FubakoTask($cfg) {
    $task = Find-OneTask $cfg $Rename
    Assert-Writable $task
    $safe = ConvertTo-SafeName $NewName
    if (-not $safe) { Stop-WithError '新しい作業名を指定してください' }
    $parts = Split-FolderName $task.folder
    $folder = if ($parts[0]) { "$($parts[0])_$safe" } else { $safe }
    # Split-Path -LiteralPath と -Parent は 5.1 では一緒に使えない
    $parent = [IO.Path]::GetDirectoryName($task.path)
    $dest = Join-Path $parent $folder
    $plan = [pscustomobject][ordered]@{ id = $task.id; from = $task.folder; to = $folder; path = $dest; renamed = $false }
    if ($folder -ceq $task.folder) {
        Write-Done $plan @("名前は変わりません: $folder")
        return
    }
    # Windows は大文字小文字を区別しないので、綴りの大小だけの違いはぶつかったとみなさない
    $caseOnly = $folder -eq $task.folder
    if (-not $caseOnly -and (Test-Path -LiteralPath $dest)) { Stop-WithError "$folder は既にあります" }
    if ($WhatIfPreference) {
        Write-Done $plan @("変える予定: $($task.folder) → $folder（-WhatIf のため変えていません）")
        return
    }
    try {
        if ($caseOnly) {
            # 大小だけの変更は一度別の名前を経由する。. で始まる名前なら Fubako は読まない
            $via = Join-Path $parent ".fubako-renaming-$($task.id.Substring(0, 8))"
            [IO.Directory]::Move($task.path, $via)
            [IO.Directory]::Move($via, $dest)
        } else {
            [IO.Directory]::Move($task.path, $dest)
        }
    } catch {
        if (Test-InUse $_) {
            Stop-WithError "IN_USE: フォルダや中のファイルが開かれているため、名前を変えられません。Fubako でカードを右クリックし「使っているアプリを調べる」で確かめられます" 4
        }
        Stop-WithError "名前を変えられませんでした: $($_.Exception.Message)"
    }
    # 元に戻すときの手がかりとして、前の名前を残す。名前の変更そのものは済んでいる
    $at = & $Now
    Update-TaskMeta $dest {
        param($m)
        $list = @(Get-Prop $m 'previous_names' | Where-Object { $_ })
        $list += [pscustomobject][ordered]@{ name = $parts[1]; at = $at }
        Set-Prop $m 'previous_names' $list
    }
    $plan.renamed = $true
    Write-Done $plan @("名前を変えました: $($task.folder) → $folder", "- 場所: $dest")
}

if ($Help -or @($Rest | Where-Object { $_ -in @('--help', '-help', '-h', '/?', 'help') }).Count) {
    Get-Help $PSCommandPath -Detailed | Out-String -Width 120
    exit 0
}
if ($Rest) { Stop-WithError "知らない引数です: $($Rest -join ' ')。使い方は --help で出ます" }

# Fubako の画面を動かすリンクを開く。形は Fubako 側でも確かめるが、
# ここでも同じ決まりで確かめてから組み立て、壊れたリンクを渡さない
function Open-FubakoLink([string]$url) {
    if (-not $PSCmdlet.ShouldProcess($url, 'Fubako で開く')) { return }
    if (-not (Test-Path -LiteralPath 'Registry::HKEY_CLASSES_ROOT\fubako\shell\open\command')) {
        Stop-WithError 'fubako:// のリンクが有効になっていません。Fubako の設定で「fubako:// のリンクを受け付ける」をオンにしてください'
    }
    Start-Process $url
}

if ($PSCmdlet.ParameterSetName -eq 'SearchInApp') {
    $q = $SearchInApp.Trim()
    if (-not $q) { Stop-WithError '検索語を指定してください' }
    if ($q.Length -gt 200) { Stop-WithError '検索語は200文字までにしてください' }
    if ($q -match '\p{Cc}') { Stop-WithError '検索語に使えない文字が入っています' }
    Open-FubakoLink "fubako://search?q=$([Uri]::EscapeDataString($q))"
    exit 0
}

$cfg = Read-FubakoConfig

if ($PSCmdlet.ParameterSetName -eq 'OpenInApp') {
    $needle = $OpenInApp.Trim().ToLowerInvariant()
    if ($needle.Length -lt 8) { Stop-WithError 'id は先頭の8文字以上を指定してください' }
    $all = Get-Tasks $cfg $true $true
    $found = @($all | Where-Object { $_.id -and $_.id.ToLowerInvariant().StartsWith($needle) })
    if ($found.Count -eq 0) { Stop-WithError "id が $OpenInApp の作業は見つかりません" 2 }
    if ($found.Count -gt 1) { Stop-WithError "id が $OpenInApp で始まる作業が $($found.Count) 件あります。もっと長く指定してください" }
    $task = $found[0]
    if ($task.location -eq 'deep_archive') {
        Stop-WithError 'この作業はディープアーカイブにあるため、画面では開けません。Fubako の検索から探してください'
    }
    # Fubako がリンクで受け付ける id の形（英数字と - と _ だけ）に収まっているか
    if ($task.id -notmatch '^[A-Za-z0-9_-]{1,128}$') { Stop-WithError 'この作業の id はリンクに使えない形です' }
    Open-FubakoLink "fubako://open?id=$($task.id)"
    exit 0
}

if ($PSCmdlet.ParameterSetName -eq 'Create') {
    New-FubakoTask $cfg
    exit 0
}
if ($PSCmdlet.ParameterSetName -eq 'SetSummary') {
    $given = @(@($Text, $TextFile) | Where-Object { $_ }).Count + [int]$Clear.IsPresent
    if ($given -ne 1) {
        Stop-WithError '要約の本文を -Text か -TextFile のどちらか1つで指定してください（消すときは -Clear）'
    }
    Set-FubakoSummary $cfg
    exit 0
}
if ($PSCmdlet.ParameterSetName -eq 'AddRelated') {
    Add-FubakoRelated $cfg
    exit 0
}
if ($PSCmdlet.ParameterSetName -eq 'RemoveRelated') {
    Remove-FubakoRelated $cfg
    exit 0
}
if ($PSCmdlet.ParameterSetName -eq 'Rename') {
    Rename-FubakoTask $cfg
    exit 0
}
if ($PSCmdlet.ParameterSetName -eq 'MarkReviewed') {
    Set-FubakoReviewed $cfg
    exit 0
}

if ($Id) {
    $needle = $Id.Trim().ToLowerInvariant()
    if ($needle.Length -lt 8) { Stop-WithError 'id は先頭の8文字以上を指定してください' }
    # id で探すときは、どこへ移っていても見つけられるよう全部を読む
    $all = Get-Tasks $cfg $true $true
    $found = @($all | Where-Object { $_.id -and $_.id.ToLowerInvariant().StartsWith($needle) })
    if ($Json) { Write-JsonOut $found }
    elseif ($found.Count -eq 1) { Write-Detail $found[0] }
    elseif ($found.Count -gt 1) {
        Write-Output "id が $Id で始まる作業が $($found.Count) 件あります。もっと長く指定してください"
        $found | ForEach-Object { Write-Output (Format-Line $_) }
    }
    if ($found.Count -eq 0) {
        if (-not $Json) { [Console]::Error.WriteLine("id が $Id の作業は見つかりません") }
        exit 2
    }
    exit 0
}

$tasks = Get-Tasks $cfg $Archived.IsPresent $Deep.IsPresent
if ($Name) {
    $tasks = @($tasks | Where-Object { $_.name.IndexOf($Name, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
}
if ($NeedsReview) {
    $tasks = @($tasks | Where-Object { $_.review_reasons.Count -gt 0 })
    if ($Json) { Write-JsonOut @($tasks) }
    else {
        Write-Output "# 整理が要る作業（$($tasks.Count)）"
        $tasks | Sort-Object location, name | ForEach-Object {
            Write-Output "$(Format-Line $_)（$(($_.review_reasons | ForEach-Object { $ReasonLabel[$_] }) -join '・')）"
        }
    }
    exit 0
}
if ($Json) { Write-JsonOut @($tasks) }
elseif ($Name) {
    Write-Output "# 「$Name」を含む作業（$($tasks.Count)）"
    $tasks | Sort-Object location, name | ForEach-Object { Write-Output (Format-Line $_) }
} else {
    Write-Summary $tasks
}
exit 0
