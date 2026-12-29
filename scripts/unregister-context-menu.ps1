$regBase = "HKCU:\Software\Classes\SystemFileAssociations\.pdf\shell\AIPaperReader"
if (Test-Path $regBase) {
  Remove-Item -Path $regBase -Recurse -Force
  Write-Host "已移除 PDF 右键菜单：用 AI 文献伴读器打开" -ForegroundColor Yellow
} else {
  Write-Host "未检测到已注册的右键菜单项。"
}
