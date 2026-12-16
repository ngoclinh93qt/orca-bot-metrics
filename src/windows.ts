import { execFile, execFileSync } from 'node:child_process'
import * as path from 'node:path'

// Pass data separately from fixed scripts. Never use cmd, a profile or PATH lookup.
const system = process.env.SystemRoot ?? 'C:\\Windows'
const powershell = path.join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe')
const args = (script: string) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script]

export function show(target: string, reveal = false): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (error: Error | null) => resolve(!error)
    if (process.platform === 'darwin') execFile('/usr/bin/open', reveal ? ['-R', target] : [target], done)
    else if (process.platform !== 'win32') resolve(false)
    else if (reveal) execFile(path.join(system, 'explorer.exe'), ['/select,', target], done)
    else execFile(powershell, args('[Diagnostics.Process]::Start($env:BM_TARGET) | Out-Null'),
      { windowsHide: true, env: { ...process.env, BM_TARGET: target } }, done)
  })
}

export function windowsThumb(src: string, out: string, px: number): void {
  execFileSync(powershell, args(`
    Add-Type -AssemblyName System.Drawing
    $image = [Drawing.Image]::FromFile($env:BM_SOURCE)
    try {
      $scale = [Math]::Min(1.0, [double]$env:BM_SIZE / [Math]::Max($image.Width, $image.Height))
      $thumb = [Drawing.Bitmap]::new($image, [Math]::Max(1, [int]($image.Width * $scale)), [Math]::Max(1, [int]($image.Height * $scale)))
      try { $thumb.Save($env:BM_OUTPUT, [Drawing.Imaging.ImageFormat]::Jpeg) }
      finally { $thumb.Dispose() }
    } finally { $image.Dispose() }
  `), { windowsHide: true, timeout: 15000, stdio: 'ignore',
    env: { ...process.env, BM_SOURCE: src, BM_OUTPUT: out, BM_SIZE: String(px) } })
}
