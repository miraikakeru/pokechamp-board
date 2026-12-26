# 日本酒ボードの data.json を作る（PowerShell 7 で実行：pwsh sake/build.ps1）
# 銘柄・味：さけのわデータ https://sakenowa.com （帰属表示が条件）／写真：Wikimedia Commons／概要：curated.txt
$ErrorActionPreference = 'Stop'
$ua = @{ 'User-Agent' = 'sake-board/1.0 (generic client)' }

# --- さけのわデータ（7つを同時に取得） ---
$api = @{}
'areas','breweries','brands','flavor-charts','flavor-tags','brand-flavor-tags','rankings' | ForEach-Object -ThrottleLimit 4 -Parallel {
  [pscustomobject]@{ k = $_; v = Invoke-RestMethod "https://muro.sakenowa.com/sakenowa-data/api/$_" -Headers $using:ua -TimeoutSec 30 -MaximumRetryCount 2 -RetryIntervalSec 2 }
} | ForEach-Object { $api[$_.k] = $_.v }

$areaName = @{}; $api['areas'].areas | ForEach-Object { $areaName["$($_.id)"] = $_.name }
$brew = @{}; $api['breweries'].breweries | ForEach-Object { $brew["$($_.id)"] = $_ }
$tagName = @{}; $api['flavor-tags'].tags | ForEach-Object { $tagName["$($_.id)"] = $_.tag }
$tagsOf = @{}; $api['brand-flavor-tags'].flavorTags | ForEach-Object { $tagsOf["$($_.brandId)"] = @($_.tagIds | ForEach-Object { $tagName["$_"] } | Where-Object { $_ }) }
$chart = @{}; $api['flavor-charts'].flavorCharts | ForEach-Object { $chart["$($_.brandId)"] = $_ }
$rank = @{}; $api['rankings'].overall | ForEach-Object { $rank["$($_.brandId)"] = $_.rank }
$aRank = @{}; $api['rankings'].areas | ForEach-Object { $_.ranking | ForEach-Object { $aRank["$($_.brandId)"] = $_.rank } }

# --- 甘辛の目安 0(甘口)〜100(辛口)：「ドライ」の値の全体での位置 65% ＋ 感想の「辛口・キレ／甘味」の出やすさ 35% ---
$dry = [double[]]@($chart.Values | ForEach-Object { $_.f5 } | Sort-Object)
function Get-TagTaste($tags) {
  $d = 0.0; $s = 0.0; $dw = @{ '辛口' = 1; 'キレ' = .5; 'シャープ' = .4 }; $sw = @{ '甘味' = 1; '甘酸っぱい' = .4; 'ジュース' = .4; 'ハチミツ' = .4; '蜜' = .4; '砂糖' = .5 }
  for ($i = 0; $i -lt $tags.Count; $i++) { $w = 1 / (1 + $i / 4); if ($dw[$tags[$i]]) { $d += $w * $dw[$tags[$i]] }; if ($sw[$tags[$i]]) { $s += $w * $sw[$tags[$i]] } }
  if ($d + $s -eq 0) { return $null }
  100 * ($d + .15) / ($d + $s + .3)
}
function Get-Taste($c, $tags) {
  $t = Get-TagTaste $tags
  if (-not $c) { return $t }
  $i = [Array]::BinarySearch($dry, [double]$c.f5); if ($i -lt 0) { $i = -bnot $i }
  $p = 100 * $i / ($dry.Count - 1)
  if ($null -eq $t) { $p } else { .65 * $p + .35 * $t }
}

# --- 手書きの概要・よみ ---
$cur = @{}
Get-Content "$PSScriptRoot/curated.txt" | Where-Object { $_ -and $_ -notmatch '^#' } | ForEach-Object { $a = $_ -split '\|', 4; $cur[$a[0]] = @{ name = $a[1]; r = $a[2]; s = $a[3] } }

$used = @{}
$items = foreach ($b in $api['brands'].brands) {
  $id = "$($b.id)"; $name = $b.name.Trim(); $w = $brew["$($b.breweryId)"]; if (-not $name) { continue }
  $tags = @($tagsOf[$id] | Where-Object { $_ }); $c = $chart[$id]; $t = Get-Taste $c $tags
  $o = [ordered]@{ i = $b.id; n = $name; b = [string]$w.name; a = [string]$areaName["$($w.areaId)"] }
  if ($null -ne $t) { $o.t = [int][Math]::Round([Math]::Clamp($t, 0, 100)) }
  if ($c) { $o.f = @('f1','f2','f3','f4','f5','f6' | ForEach-Object { [int][Math]::Round(100 * $c.$_) }) }
  if ($tags.Count) { $o.g = @($tags | Select-Object -First 8) }
  if ($rank[$id]) { $o.k = $rank[$id] }
  if ($aRank[$id]) { $o.ak = $aRank[$id] }
  if ($cur[$id]) { if ($cur[$id].name -ne $name) { throw "curated.txt の $id は $($cur[$id].name) ではなく $name です" }; $o.r = $cur[$id].r; $o.s = $cur[$id].s; $used[$id] = 1 }
  $o
}
$miss = $cur.Keys | Where-Object { -not $used[$_] }; if ($miss) { throw "データに無い銘柄が curated.txt にあります: $miss" }

# --- 写真（作者とライセンスも一緒に取る） ---
$want = Get-Content "$PSScriptRoot/photos.txt" | Where-Object { $_ -and $_ -notmatch '^#' } | ForEach-Object { $a = $_ -split '\|', 3; [pscustomobject]@{ id = $a[0]; cap = $a[1]; file = $a[2] } }
$photo = @{}
for ($n = 0; $n -lt $want.Count; $n += 20) {
  $part = $want[$n..([Math]::Min($n + 19, $want.Count - 1))]
  $body = @{ action = 'query'; format = 'json'; formatversion = 2; prop = 'imageinfo'; iiprop = 'url|extmetadata'; iiurlwidth = 500; iiextmetadatafilter = 'Artist|LicenseShortName|LicenseUrl'; titles = (($part | ForEach-Object { 'File:' + $_.file }) -join '|') }
  $q = (Invoke-RestMethod 'https://commons.wikimedia.org/w/api.php' -Method Post -Body $body -Headers $ua -TimeoutSec 30 -MaximumRetryCount 3 -RetryIntervalSec 5).query
  foreach ($p in $q.pages) { if (-not $p.imageinfo) { continue }; $i = $p.imageinfo[0]; $m = $i.extmetadata
    $photo[$p.title.Substring(5).Normalize()] = [ordered]@{ u = $i.thumburl -replace '\?.*$', ''; p = $i.descriptionurl; by = [Net.WebUtility]::HtmlDecode(([string]$m.Artist.value -replace '<[^>]+>', '')).Trim() -replace '\s+', ' '; l = [string]$m.LicenseShortName.value; lu = [string]$m.LicenseUrl.value } }
  Start-Sleep 1
}
$byId = @{}; $items | ForEach-Object { $byId["$($_.i)"] = $_ }
foreach ($x in $want) {
  $p = $photo[$x.file.Normalize()]; if (-not $p) { Write-Warning "写真が見つかりません: $($x.file)"; continue }
  if (-not $byId[$x.id]) { throw "写真のID $($x.id) がデータにありません" }
  $byId[$x.id].p = [ordered]@{ u = $p.u; p = $p.p; by = $p.by; l = $p.l; lu = $p.lu; c = $x.cap }
}

$data = [ordered]@{ updated = (Get-Date).ToUniversalTime().AddHours(9).ToString('yyyy-MM-dd'); rankMonth = [string]$api['rankings'].yearMonth; items = @($items) }
[IO.File]::WriteAllText("$PSScriptRoot/data.json", (ConvertTo-Json $data -Depth 6 -Compress))
"銘柄 $($items.Count)・甘辛あり $(@($items | Where-Object { $_.Contains('t') }).Count)・味グラフ $(@($items | Where-Object { $_.f }).Count)・写真 $(@($items | Where-Object { $_.p }).Count)・概要 $($used.Count)・$([int]((Get-Item "$PSScriptRoot/data.json").Length/1KB))KB"
