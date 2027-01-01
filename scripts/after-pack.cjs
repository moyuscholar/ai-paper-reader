const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

function findRceditExe() {
  const candidates = []
  const localAppData = process.env.LOCALAPPDATA || ''
  const cacheDir = path.join(localAppData, 'electron-builder', 'Cache', 'winCodeSign')
  if (fs.existsSync(cacheDir)) {
    for (const sub of fs.readdirSync(cacheDir)) {
      candidates.push(path.join(cacheDir, sub, 'rcedit-x64.exe'))
    }
  }
  candidates.push(path.join(__dirname, '..', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'))
  return candidates.find((p) => fs.existsSync(p)) || null
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`)
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico')
  const rcedit = findRceditExe()
  if (!rcedit || !fs.existsSync(exePath) || !fs.existsSync(iconPath)) {
    console.warn('[afterPack] skip rcedit:', { rcedit: Boolean(rcedit), exePath, iconPath })
    return
  }
  const ver = context.packager.appInfo.version || '1.0.0'
  execFileSync(rcedit, [
    exePath,
    '--set-icon',
    iconPath,
    '--set-version-string',
    'ProductName',
    '纸鹤研读 (PaperCrane)',
    '--set-version-string',
    'FileDescription',
    '纸鹤研读 — 免费离线 AI 科研文献伴读器',
    '--set-version-string',
    'CompanyName',
    'Moyu Scholar',
    '--set-version-string',
    'OriginalFilename',
    'PaperCrane.exe',
    '--set-file-version',
    ver,
    '--set-product-version',
    ver
  ])
  console.log('[afterPack] embedded PaperCrane icon & PE metadata into', exePath)
}
