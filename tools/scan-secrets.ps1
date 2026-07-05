$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$root = Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')
$patterns = @(
    'sk-[A-Za-z0-9_\-]{20,}',
    'gho_[A-Za-z0-9_]{20,}',
    'github_pat_[A-Za-z0-9_]{20,}',
    'api[_-]?key\s*[:=]',
    'access[_-]?token\s*[:=]',
    'refresh[_-]?token\s*[:=]',
    'do\.zhulee',
    'zhulee\.me',
    'C:\\Users\\',
    'D:\\历史\\酒馆'
)

$files = Get-ChildItem -LiteralPath $root -Recurse -File -Force |
    Where-Object {
        $_.FullName -notmatch '\\\.git\\' -and
        $_.FullName -notmatch '\\node_modules\\'
    }

$hits = @()
foreach ($file in $files) {
    $content = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    foreach ($pattern in $patterns) {
        if ($content -match $pattern) {
            $hits += [PSCustomObject]@{
                File = $file.FullName.Substring($root.Path.Length + 1)
                Pattern = $pattern
            }
        }
    }
}

if ($hits.Count -gt 0) {
    $hits | Format-Table -AutoSize
    throw "Potential sensitive content found."
}

Write-Host "No common sensitive patterns found."

