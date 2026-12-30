# target 目录垃圾清理器：清掉 Cargo 永不回收的历史残留，只留最新几份热缓存。
#
# 为什么需要它：每次换 feature、Rust 版本、环境变量或改包名，Cargo 都会生成新哈希
# 的产物且旧文件永不删除。2026-12-30 实测本仓 target 堆到 305 GB，其中 280+ GB
# 是改名前（axon_*）或已不在依赖图里的旧 crate、同 crate 多哈希旧版本、上千个
# 过期 build 脚本目录和过期 incremental 会话。
#
# 清理规则（全部基于 cargo metadata 当前依赖图，不硬编码旧名字）：
#   1. deps / profile 根目录：清掉已不在当前依赖图里的 crate 产物（改名、删依赖残留）。
#   2. deps：同一 crate + 扩展名只保留最新 KeepVersions 个哈希版本（默认 2）。
#   3. build：同一包只保留最新 KeepVersions 个 build/<pkg>-<hash> 目录。
#   4. incremental：同一 crate 只保留最新 KeepVersions 个增量会话；超过
#      IncrementalKeepDays 天没动的也清掉。
#   5. .fingerprint：清掉已不在当前依赖图里的包目录。
#
# 前置安全：检测到 cargo / rustc / clippy-driver 正在运行就直接退出，避免删掉
# 活跃构建正在写的文件。被删内容 cargo 都会按需重建，只损失缓存命中速度。
# 先跑 -ReportOnly 可只统计不删除。

[CmdletBinding()]
param(
    # 仓库根目录；缺省取本脚本上一级目录。
    [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot),
    # 每个 crate / 包 / 扩展名保留最新几份哈希版本。
    [ValidateRange(1, 100)]
    [int]$KeepVersions = 2,
    # incremental 会话超过这个天数未修改就清理。
    [ValidateRange(1, 3650)]
    [int]$IncrementalKeepDays = 7,
    # 深度清理：每类只保留最新 1 份（等价于 -KeepVersions 1），回收最彻底。
    [switch]$Deep,
    # 只统计不删除。
    [switch]$ReportOnly
)

$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8

if ($Deep) { $KeepVersions = 1 }
$now = Get-Date

function Format-GB([double]$Bytes) {
    if (-not $Bytes) { $Bytes = 0 }
    '{0:N2} GB' -f ($Bytes / 1GB)
}

function Get-TreeBytes([string]$Path) {
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return [int64]0 }
    $total = [int64]0
    try {
        foreach ($file in [System.IO.Directory]::EnumerateFiles($Path, '*', [System.IO.SearchOption]::AllDirectories)) {
            try { $total += [System.IO.FileInfo]::new($file).Length } catch {}
        }
    } catch {}
    return $total
}

function Remove-FileFast([string]$Path) {
    if ($ReportOnly) { return }
    try {
        [System.IO.File]::Delete($Path)
    } catch {
        try {
            [System.IO.File]::SetAttributes($Path, [System.IO.FileAttributes]::Normal)
            [System.IO.File]::Delete($Path)
        } catch {}
    }
}

function Remove-DirFast([string]$Path) {
    if ($ReportOnly) { return }
    try {
        [System.IO.Directory]::Delete($Path, $true)
    } catch {
        Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# 活跃构建检测：有编译进程在跑时，任何删除都可能破坏正在写入的中间产物。
$active = Get-CimInstance Win32_Process -Filter "Name='cargo.exe' OR Name='rustc.exe' OR Name='clippy-driver.exe'" -ErrorAction SilentlyContinue
if ($active) {
    Write-Host ("[clean-target] 检测到 {0} 个编译进程，跳过清理（构建结束后再跑）。" -f $active.Count) -ForegroundColor Yellow
    $active | Select-Object ProcessId, Name | Format-Table -AutoSize | Out-String | Write-Host
    exit 2
}

$targetRoot = Join-Path $RepoRoot 'target'
if (-not (Test-Path -LiteralPath $targetRoot)) {
    Write-Host "[clean-target] 没有 target 目录：$targetRoot"
    exit 0
}

# 读取当前依赖图：包名用于 build / .fingerprint，目标名用于 deps 产物。
try {
    $cargoCmd = Get-Command cargo -ErrorAction Stop
    $manifestPath = Join-Path $RepoRoot 'Cargo.toml'
    $rawMetadata = & $cargoCmd.Source metadata --format-version 1 --locked --offline --manifest-path $manifestPath 2>$null
    if ($LASTEXITCODE -ne 0) { throw "cargo metadata 退出码 $LASTEXITCODE" }
    $metadata = ($rawMetadata -join "`n") | ConvertFrom-Json -AsHashtable
} catch {
    Write-Host ("[clean-target] 读取 cargo metadata 失败，停止清理（避免误删当前依赖产物）：{0}" -f $_.Exception.Message) -ForegroundColor Red
    exit 3
}

$packageNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$targetNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($pkg in $metadata['packages']) {
    $pkgName = $pkg['name']
    foreach ($v in @($pkgName, ($pkgName -replace '-', '_'))) {
        [void]$packageNames.Add($v)
        [void]$targetNames.Add($v)
    }
    foreach ($t in $pkg['targets']) {
        $targetName = $t['name']
        foreach ($v in @($targetName, ($targetName -replace '-', '_'))) {
            [void]$targetNames.Add($v)
        }
    }
}

$artifactExts = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($e in @('.exe', '.pdb', '.d', '.rlib', '.rmeta', '.dll', '.lib', '.exp', '.o', '.so', '.dylib', '.a')) {
    [void]$artifactExts.Add($e)
}

$hashedPattern = [regex]'^(?<stem>.+?)-(?<hash>[0-9a-f]{16})(?<ext>\..+)$'
$buildPattern = [regex]'^(?<pkg>.+)-[0-9a-f]{16}$'

function Resolve-TargetStem([string]$Raw) {
    if ([string]::IsNullOrEmpty($Raw)) { return $null }
    if ($targetNames.Contains($Raw)) { return $Raw }
    if ($Raw.StartsWith('lib', [System.StringComparison]::OrdinalIgnoreCase)) {
        $stripped = $Raw.Substring(3)
        if ($targetNames.Contains($stripped)) { return $stripped }
    }
    return $null
}

function Resolve-PackageName([string]$Raw) {
    if ([string]::IsNullOrEmpty($Raw)) { return $null }
    if ($packageNames.Contains($Raw)) { return $Raw }
    $alt = $Raw -replace '_', '-'
    if ($packageNames.Contains($alt)) { return $alt }
    $alt2 = $Raw -replace '-', '_'
    if ($packageNames.Contains($alt2)) { return $alt2 }
    return $null
}

$reclaimed = [double]0

foreach ($profile in @('debug', 'release')) {
    $profileDir = Join-Path $targetRoot $profile
    if (-not (Test-Path -LiteralPath $profileDir)) { continue }

    # 1) deps：废弃 crate 产物 + 多余哈希版本
    $depsDir = Join-Path $profileDir 'deps'
    if (Test-Path -LiteralPath $depsDir) {
        $obsoleteFiles = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
        $groups = @{}
        $keptCount = 0
        $keptBytes = [int64]0
        foreach ($file in (Get-ChildItem -LiteralPath $depsDir -File -ErrorAction SilentlyContinue)) {
            $m = $hashedPattern.Match($file.Name)
            if ($m.Success) {
                $stem = Resolve-TargetStem $m.Groups['stem'].Value
                if (-not $stem) {
                    $obsoleteFiles.Add($file)
                    continue
                }
                $ext = $m.Groups['ext'].Value.ToLowerInvariant()
                if ($ext.EndsWith('.rcgu.o')) { $ext = '.rcgu.o' }
                $key = "$stem|$ext"
                if (-not $groups.ContainsKey($key)) {
                    $groups[$key] = [System.Collections.Generic.List[object]]::new()
                }
                $groups[$key].Add([pscustomobject]@{
                        File  = $file
                        Hash  = $m.Groups['hash'].Value
                        MTime = $file.LastWriteTimeUtc
                    })
            } else {
                $base = $file.Name.Split('.')[0]
                $stem = Resolve-TargetStem $base
                if ($stem) {
                    $keptCount++
                    $keptBytes += $file.Length
                } else {
                    $ext = [System.IO.Path]::GetExtension($file.Name).ToLowerInvariant()
                    if ($artifactExts.Contains($ext) -or $file.Name.EndsWith('.rcgu.o')) {
                        $obsoleteFiles.Add($file)
                    } else {
                        $keptCount++
                        $keptBytes += $file.Length
                    }
                }
            }
        }

        $obsoleteBytes = [int64]0
        foreach ($f in $obsoleteFiles) { $obsoleteBytes += $f.Length }
        foreach ($f in $obsoleteFiles) { Remove-FileFast $f.FullName }

        $staleList = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
        foreach ($entry in $groups.GetEnumerator()) {
            $items = @($entry.Value)
            if ($entry.Key.EndsWith('|.rcgu.o')) {
                $sorted = @($items | Sort-Object @{ Expression = { $_.MTime }; Descending = $true }, @{ Expression = { $_.File.Name }; Descending = $true })
                $newestHash = $sorted[0].Hash
                foreach ($it in $sorted) {
                    if ($it.Hash -eq $newestHash) {
                        $keptCount++
                        $keptBytes += $it.File.Length
                    } else {
                        $staleList.Add($it.File)
                    }
                }
            } else {
                $sorted = @($items | Sort-Object @{ Expression = { $_.MTime }; Descending = $true }, @{ Expression = { $_.File.Name }; Descending = $true })
                for ($i = 0; $i -lt $sorted.Count; $i++) {
                    if ($i -lt $KeepVersions) {
                        $keptCount++
                        $keptBytes += $sorted[$i].File.Length
                    } else {
                        $staleList.Add($sorted[$i].File)
                    }
                }
            }
        }

        $staleBytes = [int64]0
        foreach ($f in $staleList) { $staleBytes += $f.Length }
        foreach ($f in $staleList) { Remove-FileFast $f.FullName }

        $reclaimed += ($obsoleteBytes + $staleBytes)
        Write-Host ("[clean-target] {0}\deps：清废弃 crate {1} 个文件 / {2}，清多余哈希 {3} 个文件 / {4}，保留 {5} 个文件 / {6}" -f `
                $profile, $obsoleteFiles.Count, (Format-GB $obsoleteBytes), $staleList.Count, (Format-GB $staleBytes), $keptCount, (Format-GB $keptBytes)) -ForegroundColor Cyan
    }

    # 2) profile 根目录：废弃名字的散落产物（如改名前旧 exe / pdb / rlib）
    $rootObsolete = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
    foreach ($file in (Get-ChildItem -LiteralPath $profileDir -File -ErrorAction SilentlyContinue)) {
        $base = $file.Name.Split('.')[0]
        if (Resolve-TargetStem $base) { continue }
        $ext = [System.IO.Path]::GetExtension($file.Name).ToLowerInvariant()
        if ($artifactExts.Contains($ext) -or $file.Name.EndsWith('.rcgu.o')) {
            $rootObsolete.Add($file)
        }
    }
    $rootObsoleteBytes = [int64]0
    foreach ($f in $rootObsolete) {
        $rootObsoleteBytes += $f.Length
        Remove-FileFast $f.FullName
    }
    $reclaimed += $rootObsoleteBytes
    if ($rootObsolete.Count -gt 0) {
        Write-Host ("[clean-target] {0}\ 根目录：清废弃产物 {1} 个文件 / {2}" -f $profile, $rootObsolete.Count, (Format-GB $rootObsoleteBytes)) -ForegroundColor Cyan
    }

    # 3) build：同一包只保留最新若干份 build/<pkg>-<hash>
    $buildDir = Join-Path $profileDir 'build'
    if (Test-Path -LiteralPath $buildDir) {
        $obsoleteBuild = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
        $byPkg = @{}
        foreach ($dir in (Get-ChildItem -LiteralPath $buildDir -Directory -ErrorAction SilentlyContinue)) {
            $m = $buildPattern.Match($dir.Name)
            $pkgName = if ($m.Success) { $m.Groups['pkg'].Value } else { $dir.Name }
            $pkg = Resolve-PackageName $pkgName
            if (-not $pkg) {
                $obsoleteBuild.Add($dir)
            } else {
                if (-not $byPkg.ContainsKey($pkg)) {
                    $byPkg[$pkg] = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
                }
                $byPkg[$pkg].Add($dir)
            }
        }
        $staleBuild = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
        foreach ($dirs in $byPkg.Values) {
            $sorted = @($dirs | Sort-Object @{ Expression = { $_.LastWriteTimeUtc }; Descending = $true }, @{ Expression = { $_.Name }; Descending = $true })
            for ($i = 0; $i -lt $sorted.Count; $i++) {
                if ($i -ge $KeepVersions) { $staleBuild.Add($sorted[$i]) }
            }
        }
        $obsoleteBuildBytes = [int64]0
        foreach ($d in $obsoleteBuild) { $obsoleteBuildBytes += Get-TreeBytes $d.FullName }
        foreach ($d in $obsoleteBuild) { Remove-DirFast $d.FullName }
        $staleBuildBytes = [int64]0
        foreach ($d in $staleBuild) { $staleBuildBytes += Get-TreeBytes $d.FullName }
        foreach ($d in $staleBuild) { Remove-DirFast $d.FullName }
        $reclaimed += ($obsoleteBuildBytes + $staleBuildBytes)
        Write-Host ("[clean-target] {0}\build：清废弃包 {1} 个目录 / {2}，清过期版本 {3} 个目录 / {4}" -f `
                $profile, $obsoleteBuild.Count, (Format-GB $obsoleteBuildBytes), $staleBuild.Count, (Format-GB $staleBuildBytes)) -ForegroundColor Cyan
    }

    # 4) incremental：按 crate 保留最新会话，同时清理超期会话
    $incDir = Join-Path $profileDir 'incremental'
    if (Test-Path -LiteralPath $incDir) {
        $staleInc = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
        $byStem = @{}
        foreach ($dir in (Get-ChildItem -LiteralPath $incDir -Directory -ErrorAction SilentlyContinue)) {
            $lastDash = $dir.Name.LastIndexOf('-')
            $stem = if ($lastDash -gt 0) { $dir.Name.Substring(0, $lastDash) } else { $dir.Name }
            $ageDays = ($now - $dir.LastWriteTime).TotalDays
            if ($ageDays -gt $IncrementalKeepDays) {
                $staleInc.Add($dir)
            } else {
                if (-not $byStem.ContainsKey($stem)) {
                    $byStem[$stem] = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
                }
                $byStem[$stem].Add($dir)
            }
        }
        foreach ($dirs in $byStem.Values) {
            $sorted = @($dirs | Sort-Object @{ Expression = { $_.LastWriteTimeUtc }; Descending = $true }, @{ Expression = { $_.Name }; Descending = $true })
            for ($i = 0; $i -lt $sorted.Count; $i++) {
                if ($i -ge $KeepVersions) { $staleInc.Add($sorted[$i]) }
            }
        }
        $staleIncBytes = [int64]0
        foreach ($d in $staleInc) { $staleIncBytes += Get-TreeBytes $d.FullName }
        foreach ($d in $staleInc) { Remove-DirFast $d.FullName }
        $reclaimed += $staleIncBytes
        Write-Host ("[clean-target] {0}\incremental：清过期会话 {1} 个目录 / {2}" -f $profile, $staleInc.Count, (Format-GB $staleIncBytes)) -ForegroundColor Cyan
    }

    # 5) .fingerprint：清掉旧包名（改名 / 删依赖遗留）的指纹目录
    $fpDir = Join-Path $profileDir '.fingerprint'
    if (Test-Path -LiteralPath $fpDir) {
        $staleFp = [System.Collections.Generic.List[System.IO.DirectoryInfo]]::new()
        foreach ($dir in (Get-ChildItem -LiteralPath $fpDir -Directory -ErrorAction SilentlyContinue)) {
            $m = $buildPattern.Match($dir.Name)
            if (-not $m.Success) { continue }
            if (-not (Resolve-PackageName $m.Groups['pkg'].Value)) { $staleFp.Add($dir) }
        }
        foreach ($d in $staleFp) { Remove-DirFast $d.FullName }
        if ($staleFp.Count -gt 0) {
            Write-Host ("[clean-target] {0}\.fingerprint：清旧包指纹 {1} 个目录" -f $profile, $staleFp.Count) -ForegroundColor Cyan
        }
    }
}

$total = Get-TreeBytes $targetRoot
Write-Host ''
$summaryVerb = if ($ReportOnly) { '预计可回收' } else { '已回收' }
Write-Host ("[clean-target] {0} {1}；target 当前 {2}" -f $summaryVerb, (Format-GB $reclaimed), (Format-GB $total)) -ForegroundColor Green
if ($ReportOnly) {
    Write-Host '[clean-target] -ReportOnly：本次只统计，没有删除任何文件。' -ForegroundColor Yellow
}
exit 0
