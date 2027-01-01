$ErrorActionPreference = 'Stop'
$exePath = Join-Path (Split-Path -Parent $PSScriptRoot) "release\win-unpacked\纸鹤研读.exe"
if (-not (Test-Path $exePath)) {
  Write-Error "未找到 $exePath ，请先运行 npm run pack:dir"
  exit 1
}

# 仅在当前用户 (HKCU) 的 .pdf 右键菜单新增「用 纸鹤研读 打开」，不抢占原有双击默认 PDF 阅读器
$regBase = "HKCU:\Software\Classes\SystemFileAssociations\.pdf\shell\PaperCrane"
$regCmd  = "$regBase\command"

$icoPath = Join-Path (Split-Path -Parent $PSScriptRoot) "build\icon.ico"
$iconValue = if (Test-Path $icoPath) { "`"$icoPath`",0" } else { "`"$exePath`",0" }

New-Item -Path $regCmd -Force | Out-Null
Set-ItemProperty -Path $regBase -Name "(Default)" -Value "用 纸鹤研读 打开"
Set-ItemProperty -Path $regBase -Name "Icon" -Value $iconValue
Set-ItemProperty -Path $regCmd  -Name "(Default)" -Value "`"$exePath`" `"%1`""

Write-Host "已成功添加 PDF 右键菜单：用 纸鹤研读 打开 -> $exePath" -ForegroundColor Green
