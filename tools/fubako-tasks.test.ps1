# fubako-tasks.ps1 のテスト。Windows PowerShell 5.1 で動かす:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/fubako-tasks.test.ps1
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$script = Join-Path $PSScriptRoot 'fubako-tasks.ps1'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('fubako-tasks-test-' + [guid]::NewGuid().ToString('N'))
$utf8 = New-Object Text.UTF8Encoding($false)
$script:passed = 0

function Assert($condition, [string]$label) {
    if (-not $condition) { throw "FAIL: $label" }
    $script:passed++
    Write-Output "PASS: $label"
}

function Write-Meta([string]$dir, [string]$json) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir '.todo.json'), $json, $utf8)
}

function Invoke-Tasks([string[]]$arguments) {
    # 5.1 は Stop のままだと、子の標準エラーを受けた時点で止まってしまう
    $ErrorActionPreference = 'Continue'
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $script -Config $cfgPath @arguments 2>&1
    return [pscustomobject]@{ code = $LASTEXITCODE; text = ($out | Out-String) }
}

function Invoke-Json([string[]]$arguments) {
    $r = Invoke-Tasks ($arguments + '-Json')
    if ($r.code -ne 0) { throw "exit $($r.code): $($r.text)" }
    # 5.1 の ConvertFrom-Json は配列を1つのかたまりとして流すので、いったん受けてから配列にする
    $parsed = $r.text | ConvertFrom-Json
    return , @($parsed)
}

try {
    $work = Join-Path $tmp 'work'
    $archive = Join-Path $tmp 'archive'
    $deep = Join-Path $tmp 'deep'
    New-Item -ItemType Directory -Force -Path $work, $archive, $deep | Out-Null
    $cfgPath = Join-Path $tmp 'config.json'
    [IO.File]::WriteAllText($cfgPath, (@{ work_root = $work; archive_root = $archive; deep_archive_root = $deep; stale_days = 14 } | ConvertTo-Json), $utf8)

    $yesterday = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd')
    $soon = (Get-Date).AddDays(2).ToString('yyyy-MM-dd')
    Write-Meta (Join-Path $work '20261101_障害調査') "{`"v`":1,`"id`":`"aaaaaaaa-0000-4000-8000-000000000001`",`"status`":`"doing`",`"priority`":`"high`",`"due`":`"$yesterday`",`"memo`":`"ログを見る`",`"checklist`":[{`"text`":`"再現`",`"done`":true},{`"text`":`"報告`",`"done`":false}],`"mytool`":{`"x`":1}}"
    Write-Meta (Join-Path $work '20261102_見積もり') "{`"id`":`"bbbbbbbb-0000-4000-8000-000000000002`",`"status`":`"backlog`",`"due`":`"$soon`",`"on_hold_since`":`"2026-11-20T10:00:00.123456789+09:00`"}"
    Write-Meta (Join-Path $work '20261103_移動の途中') '{"id":"cccccccc-0000-4000-8000-000000000003","status":"done"}'
    Write-Meta (Join-Path $work '20261104_壊れた') '{ 途中'
    New-Item -ItemType Directory -Force -Path (Join-Path $work '.隠し') | Out-Null
    Write-Meta (Join-Path $archive '2026\20261010_終わった作業') '{"id":"dddddddd-0000-4000-8000-000000000004","status":"done","completed_at":"2026-10-20T12:00:00+09:00"}'
    Write-Meta (Join-Path $deep '2025\20250101_昔の作業') '{"id":"eeeeeeee-0000-4000-8000-000000000005","status":"done"}'
    $before = Get-FileHash (Join-Path $work '20261101_障害調査\.todo.json')

    # 一覧（作業ディレクトリだけ）
    $list = Invoke-Json @()
    Assert ($list.Count -eq 4) '一覧は作業ディレクトリの作業だけで、. で始まるフォルダは入らない'
    $byName = @{}; $list | ForEach-Object { $byName[$_.name] = $_ }
    Assert ($byName['障害調査'].status -eq 'doing' -and $byName['障害調査'].days_until_due -eq -1) '期限までの日数を出す'
    Assert ($byName['障害調査'].checklist_open.Count -eq 1 -and $byName['障害調査'].checklist_open[0] -eq '報告') '終わっていないやることを出す'
    Assert ($byName['移動の途中'].status -eq 'doing') '作業側にある done は作業中として扱う（Fubako と同じ）'
    Assert (-not $byName['壊れた'].readable) '読めない .todo.json は readable=false で一覧に出る'
    Assert ($byName['見積もり'].on_hold_since -and $byName['見積もり'].location -eq 'work') '保留の時刻をそのまま出す'

    Assert ($byName['障害調査'].priority -eq 'high' -and $null -eq $byName['見積もり'].priority) '優先度をそのまま出し、無ければ null'

    $summary = (Invoke-Tasks @()).text
    Assert ($summary -match '障害調査.*\[優先\]' -and $summary -notmatch '見積もり.*\[優先\]') 'まとめでは優先の作業に印を付ける'
    Assert ($summary -match '## 期限切れ（1）' -and $summary -match '障害調査') 'まとめでは期限切れを分けて出す'
    Assert ($summary -match '## 3 日以内（1）' -and $summary -match '## 保留（1）') 'まとめでは近いうちと保留を分けて出す'

    # 読むだけで書き換えない
    Assert ((Get-FileHash (Join-Path $work '20261101_障害調査\.todo.json')).Hash -eq $before.Hash) '今ある .todo.json を書き換えない'

    # アーカイブを含める
    $withArchive = Invoke-Json @('-Archived')
    Assert ($withArchive.Count -eq 5 -and @($withArchive | Where-Object { $_.location -eq 'archive' }).Count -eq 1) '-Archived で年のフォルダの中の完了も読む'

    # id で探す（どこへ移っていても見つかる）
    $deepHit = Invoke-Tasks @('-Id', 'eeeeeeee')
    Assert ($deepHit.code -eq 0 -and $deepHit.text -match '昔の作業') 'id の先頭8文字でディープアーカイブの作業も見つける'
    $full = Invoke-Json @('-Id', 'DDDDDDDD-0000-4000-8000-000000000004')
    Assert ($full.Count -eq 1 -and $full[0].location -eq 'archive') 'id は大文字小文字を区別しない'
    Assert ((Invoke-Tasks @('-Id', 'ffffffff')).code -eq 2) '見つからない id は終了コード 2'
    Assert ((Invoke-Tasks @('-Id', 'aaaa')).code -eq 1) '8文字より短い id は断る'

    # 名前で探す
    $byPart = Invoke-Json @('-Name', '見積')
    Assert ($byPart.Count -eq 1 -and $byPart[0].id -like 'bbbbbbbb*') '名前の一部で探す'

    # 作る
    $created = Invoke-Json @('-Create', '-Name', '問い合わせ:対応', '-Due', '2026-12-01', '-Tags', 'a,a、b')
    $c = $created[0]
    Assert ($c.folder -match '^\d{8}_問い合わせ_対応$') '作業名に使えない文字は Fubako と同じく _ にする'
    $meta = Get-Content -LiteralPath (Join-Path $c.path '.todo.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert ($meta.v -eq 1 -and $meta.id -eq $c.id -and $meta.status -eq 'backlog' -and $meta.due -eq '2026-12-01') '作った .todo.json に版・id・期限が入る'
    Assert (@($meta.tags).Count -eq 2) 'タグの重なりを除く'
    $bytes = [IO.File]::ReadAllBytes((Join-Path $c.path '.todo.json'))
    Assert (-not ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB)) '.todo.json は BOM なしで書く'
    Assert (@(Get-ChildItem -LiteralPath $work -Directory -Force | Where-Object { $_.Name -like '.fubako-new-*' }).Count -eq 0) '作りかけのフォルダを残さない'
    Assert ((Invoke-Json @('-Id', $c.id)).Count -eq 1) '作った作業をその場で id で探せる'

    $again = Invoke-Tasks @('-Create', '-Name', '問い合わせ:対応')
    Assert ($again.code -eq 1 -and $again.text -match '既にあります') '同じ名前の作業がある日は作らない'
    Assert ((Invoke-Tasks @('-Create', '-Name', 'x', '-Due', '来週')).code -eq 1) '読めない期限では作らない'

    # 整理が要る作業を、理由つきで出す
    Write-Meta (Join-Path $work '20261105_新しいフォルダー') '{"id":"ffff0000-0000-4000-8000-000000000006","status":"backlog"}'
    Write-Meta (Join-Path $work '20261106_abc') '{"id":"ffff1111-0000-4000-8000-000000000007","status":"backlog","tags":["一つ"],"links":[{"url":"https://example.com/a","label":"x","mytool":1}]}'
    $review = Invoke-Json @('-NeedsReview')
    $vague = @($review | Where-Object { $_.name -eq '新しいフォルダー' })[0]
    Assert ($vague -and ($vague.review_reasons -contains 'no_summary') -and ($vague.review_reasons -contains 'generic_name') -and ($vague.review_reasons -contains 'no_clues')) '-NeedsReview は要約なし・名前があいまい・手がかりなしを理由として出す'
    $issue = @($review | Where-Object { $_.name -eq '障害調査' })[0]
    Assert ($issue -and @($issue.review_reasons).Count -eq 1 -and $issue.review_reasons[0] -eq 'no_summary') '補足ややることがある作業の理由は要約なしだけ'
    Assert (@($review | Where-Object { $_.name -eq '壊れた' }).Count -eq 0) '読めない記録は整理の対象に出さない'

    # 要約を書く。ほかの欄は変えない
    $issueMeta = Join-Path $work '20261101_障害調査\.todo.json'
    $set = Invoke-Json @('-SetSummary', 'aaaaaaaa', '-Text', 'ログの調査。関連メール: 障害のご報告（佐藤、12/20）')
    $m = Get-Content -LiteralPath $issueMeta -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert ($m.summary -eq 'ログの調査。関連メール: 障害のご報告（佐藤、12/20）' -and $m.summary_at -and $set[0].summary_at -eq $m.summary_at) '-SetSummary は要約と書いた日時を残す'
    Assert ($m.id -eq 'aaaaaaaa-0000-4000-8000-000000000001' -and $m.memo -eq 'ログを見る' -and @($m.checklist).Count -eq 2 -and $m.checklist[0].text -eq '再現' -and $m.checklist[0].done -eq $true -and $m.mytool.x -eq 1) '要約を書いても、やることや知らない欄はそのまま残る'
    Assert (@((Invoke-Json @('-NeedsReview')) | Where-Object { $_.name -eq '障害調査' }).Count -eq 0) '要約を書けば整理の対象から外れる'
    $single = Join-Path $work '20261106_abc\.todo.json'
    Invoke-Json @('-SetSummary', 'ffff1111', '-Text', '一行') | Out-Null
    $raw = [IO.File]::ReadAllText($single, $utf8)
    $sm = $raw | ConvertFrom-Json
    Assert (($sm.tags -is [array]) -and @($sm.tags).Count -eq 1 -and ($sm.links -is [array]) -and $sm.links[0].mytool -eq 1) '要素が1つの配列も配列のまま書き戻す（PowerShell 5.1 の癖に負けない）'
    Assert (@(Get-ChildItem -LiteralPath (Join-Path $work '20261106_abc') -Force | Where-Object { $_.Name -like '.todo.json.*' }).Count -eq 0) '一時ファイルを残さない'

    # 要約のあとにファイルが増えたら、要約が古いと知らせる
    $later = Join-Path $work '20261101_障害調査\追加の資料.txt'
    [IO.File]::WriteAllText($later, 'x', $utf8)
    (Get-Item -LiteralPath $later).LastWriteTime = (Get-Date).AddMinutes(5)
    $stale = @((Invoke-Json @('-NeedsReview')) | Where-Object { $_.name -eq '障害調査' })[0]
    Assert ($stale -and ($stale.review_reasons -contains 'summary_outdated')) '要約のあとに更新されたファイルがあれば summary_outdated を出す'

    # 複数行の要約はファイルで渡す。空にすると消える
    $textFile = Join-Path $tmp 'summary.txt'
    [IO.File]::WriteAllText($textFile, "1行目`n- 要点", $utf8)
    Invoke-Json @('-SetSummary', 'ffff1111', '-TextFile', $textFile) | Out-Null
    Assert ((Get-Content -LiteralPath $single -Raw -Encoding UTF8 | ConvertFrom-Json).summary -eq "1行目`n- 要点") '-TextFile で複数行の要約を渡せる'
    [IO.File]::WriteAllText($textFile, "1行目`r`n2行目`r`r`n3行目", $utf8)
    Invoke-Json @('-SetSummary', 'ffff1111', '-TextFile', $textFile) | Out-Null
    Assert ((Get-Content -LiteralPath $single -Raw -Encoding UTF8 | ConvertFrom-Json).summary -eq "1行目`n2行目`n`n3行目") 'Windows の改行（\r\n）は \n にそろえて書く'
    Invoke-Json @('-SetSummary', 'ffff1111', '-Clear') | Out-Null
    $cleared = Get-Content -LiteralPath $single -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert (-not $cleared.summary -and $null -eq $cleared.summary_at) '-Clear で要約を消す'
    Assert ((Invoke-Tasks @('-SetSummary', 'ffff1111')).code -eq 1) '本文が無ければ断る'
    $deepSet = Invoke-Tasks @('-SetSummary', 'eeeeeeee', '-Text', 'x')
    Assert ($deepSet.code -eq 1 -and $deepSet.text -match 'ディープアーカイブ') 'ディープアーカイブの作業は書き換えない'
    Assert ((Invoke-Tasks @('-SetSummary', 'ffffffff', '-Text', 'x')).code -eq 2) '見つからない id は終了コード 2'

    # 名前を変える
    $plan = Invoke-Json @('-Rename', 'ffff0000', '-NewName', '見積:比較', '-WhatIf')
    Assert ($plan[0].to -eq '20261105_見積_比較' -and -not $plan[0].renamed -and (Test-Path -LiteralPath (Join-Path $work '20261105_新しいフォルダー'))) '-WhatIf は日付を残した新しい名前を見せるだけで変えない'
    $renamed = Invoke-Json @('-Rename', 'ffff0000', '-NewName', '見積:比較')
    $newDir = Join-Path $work '20261105_見積_比較'
    $rm = Get-Content -LiteralPath (Join-Path $newDir '.todo.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert ($renamed[0].renamed -and (Test-Path -LiteralPath $newDir) -and -not (Test-Path -LiteralPath (Join-Path $work '20261105_新しいフォルダー'))) '-Rename は先頭の日付を残して名前を変える'
    Assert ($rm.id -eq 'ffff0000-0000-4000-8000-000000000006' -and @($rm.previous_names).Count -eq 1 -and $rm.previous_names[0].name -eq '新しいフォルダー' -and $rm.previous_names[0].at) '前の名前と変えた日時を残す'
    $same = Invoke-Tasks @('-Rename', 'ffff0000', '-NewName', '見積_比較')
    Assert ($same.code -eq 0 -and $same.text -match '変わりません') '同じ名前なら何もしない'
    # 同じ日付の作業が既にあれば、フォルダ名がぶつかるので変えない
    New-Item -ItemType Directory -Force -Path (Join-Path $work '20261105_先客') | Out-Null
    $clash = Invoke-Tasks @('-Rename', 'ffff0000', '-NewName', '先客')
    Assert ($clash.code -eq 1 -and $clash.text -match '既にあります' -and (Test-Path -LiteralPath $newDir)) '別の作業と同じ名前にはしない'
    Remove-Item -LiteralPath (Join-Path $work '20261105_先客') -Recurse -Force
    $case = Invoke-Json @('-Rename', 'ffff1111', '-NewName', 'ABC')
    Assert ($case[0].renamed -and (Get-Item -LiteralPath (Join-Path $work '20261106_ABC')).Name -ceq '20261106_ABC') '大文字小文字だけの変更もできる'
    # 開いたまま押さえるのは中の別のファイル。.todo.json を押さえると記録そのものが読めなくなる
    [IO.File]::WriteAllText((Join-Path $newDir '見積.xlsx'), 'x', $utf8)
    $held = [IO.File]::Open((Join-Path $newDir '見積.xlsx'), 'Open', 'Read', 'None')
    try {
        $busy = Invoke-Tasks @('-Rename', 'ffff0000', '-NewName', '別の名前')
        Assert ($busy.code -eq 4 -and $busy.text -match 'IN_USE' -and (Test-Path -LiteralPath $newDir)) '中のファイルが開かれていれば IN_USE（終了コード 4）で断り、元のまま残す'
    } finally { $held.Dispose() }

    # このままでよいと確かめた印
    Invoke-Json @('-MarkReviewed', 'ffff1111') | Out-Null
    Assert (@((Invoke-Json @('-NeedsReview')) | Where-Object { $_.id -like 'ffff1111*' }).Count -eq 0) '-MarkReviewed を付けると整理の対象から外れる'
    $touch = Join-Path $work '20261106_ABC\新しい資料.txt'
    [IO.File]::WriteAllText($touch, 'x', $utf8)
    (Get-Item -LiteralPath $touch).LastWriteTime = (Get-Date).AddMinutes(5)
    Assert (@((Invoke-Json @('-NeedsReview')) | Where-Object { $_.id -like 'ffff1111*' }).Count -eq 1) '確かめたあとに中身が変われば、また整理の対象に出る'

    # 関連するメール・予定・チャット
    $abc = Join-Path $work '20261106_ABC\.todo.json'
    $added = Invoke-Json @('-AddRelated', 'ffff1111', '-Kind', 'mail', '-Title', '見積のご相談（再送）', '-From', '山田', '-Date', '2026-12-03')
    $am = Get-Content -LiteralPath $abc -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert ($added[0].added -and ($am.related -is [array]) -and @($am.related).Count -eq 1 -and $am.related[0].kind -eq 'mail' -and $am.related[0].title -eq '見積のご相談（再送）' -and $am.related[0].from -eq '山田' -and $am.related[0].date -eq '2026-12-03') '-AddRelated は種類・件名・相手・日付を related に足す（1件でも配列のまま）'
    $again2 = Invoke-Json @('-AddRelated', 'ffff1111', '-Kind', 'mail', '-Title', '見積のご相談（再送）', '-From', '山田', '-Date', '2026-12-03')
    Assert (-not $again2[0].added -and @((Get-Content -LiteralPath $abc -Raw -Encoding UTF8 | ConvertFrom-Json).related).Count -eq 1) '同じものは重ねない'
    Invoke-Json @('-AddRelated', 'ffff1111', '-Kind', 'chat', '-Title', '#調達', '-From', 'Teams') | Out-Null
    Invoke-Json @('-AddRelated', 'ffff1111', '-Kind', 'other', '-Title', '見積の前倒し依頼', '-From', '口頭・佐藤さん') | Out-Null
    $detail = (Invoke-Tasks @('-Id', 'ffff1111')).text
    Assert ($detail -match '## 関連' -and $detail -match '\[メール\] 見積のご相談（再送）（山田、2026/12/03）' -and $detail -match '\[チャット\] #調達（Teams）' -and $detail -match '\[その他\] 見積の前倒し依頼（口頭・佐藤さん）') '詳細に関連を種類つきで出す（口頭などはその他）'
    Assert ((Invoke-Tasks @('-AddRelated', 'ffff1111', '-Kind', 'mail', '-Title', 'x', '-Date', '12/03')).code -eq 1) '年の無い日付は断る'
    Assert ((Invoke-Tasks @('-AddRelated', 'ffff1111', '-Kind', 'fax', '-Title', 'x')).code -ne 0) '知らない種類は断る'
    $rem = Invoke-Json @('-RemoveRelated', 'ffff1111', '-Title', '見積のご相談（再送）')
    $rm2 = Get-Content -LiteralPath $abc -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert ($rem[0].removed -eq 1 -and @($rm2.related).Count -eq 2 -and $rm2.related[0].title -eq '#調達') '-RemoveRelated は件名が一致するものだけを外す'
    Assert ((Invoke-Json @('-RemoveRelated', 'ffff1111', '-Title', '無いもの'))[0].removed -eq 0) '一致しなければ何もしない'

    # 画面を動かすリンク（-WhatIf で組み立てだけを見る）
    $open = Invoke-Tasks @('-OpenInApp', 'aaaaaaaa', '-WhatIf')
    Assert ($open.code -eq 0 -and $open.text -match 'fubako://open\?id=aaaaaaaa-0000-4000-8000-000000000001') '-OpenInApp は id の先頭から作業を引き、全体の id でリンクを組む'
    Assert ((Invoke-Tasks @('-OpenInApp', 'ffffffff', '-WhatIf')).code -eq 2) '-OpenInApp で見つからない id は終了コード 2'
    $deepOpen = Invoke-Tasks @('-OpenInApp', 'eeeeeeee', '-WhatIf')
    Assert ($deepOpen.code -eq 1 -and $deepOpen.text -match 'ディープアーカイブ') 'ディープアーカイブの作業は画面で開けないと断る'
    $search = Invoke-Tasks @('-SearchInApp', '見積 #調査&x=1', '-WhatIf')
    Assert ($search.code -eq 0 -and $search.text -match 'fubako://search\?q=%E8%A6%8B%E7%A9%8D%20%23%E8%AA%BF%E6%9F%BB%26x%3D1') '-SearchInApp は検索語を符号化してリンクに入れる（& や = で別の指定を足せない）'
    Assert ((Invoke-Tasks @('-SearchInApp', ' ', '-WhatIf')).code -eq 1) '空の検索語は断る'
    Assert ((Invoke-Tasks @('-SearchInApp', ('あ' * 201), '-WhatIf')).code -eq 1) '長すぎる検索語は断る'

    # 使い方
    $usage = Invoke-Tasks @('--help')
    Assert ($usage.code -eq 0 -and $usage.text -match '-Create' -and $usage.text -match 'id') '--help で使い方を出す'
    Assert ((Invoke-Tasks @('-Help')).code -eq 0) '-Help でも使い方を出す'
    $unknown = Invoke-Tasks @('--list')
    Assert ($unknown.code -eq 1 -and $unknown.text -match '--help') '知らない引数は、使い方の出し方を添えて断る'

    # 設定が無い
    $cfgPath = Join-Path $tmp 'none.json'
    $missing = Invoke-Tasks @()
    Assert ($missing.code -eq 1 -and $missing.text -match '設定が見つかりません') '設定が無ければ理由を言って終わる'

    Write-Output "ok: $script:passed passed"
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
