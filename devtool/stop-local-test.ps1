$ErrorActionPreference = 'Stop'
$opsDir = (Resolve-Path (Join-Path $PSScriptRoot '../data/s4-test/yffm1-beta/ops')).Path
function Get-TestProcess($file, $name, $commandFragment) {
  $pidFile = Join-Path $opsDir $file
  if (!(Test-Path -LiteralPath $pidFile)) { return }
  $number = [int](Get-Content -LiteralPath $pidFile)
  $info = Get-CimInstance Win32_Process -Filter "ProcessId=$number"
  if (!$info -or $info.Name -ne $name -or $info.CommandLine -notlike "*$commandFragment*") { return }
  Get-Process -Id $number -ErrorAction SilentlyContinue
}
$tunnel = Get-TestProcess 'tunnel.pid' 'cloudflared.exe' (Join-Path $opsDir 'cloudflared.yml')
if ($tunnel) { $tunnel.Kill(); $tunnel.WaitForExit() }
$server = Get-TestProcess 'game.pid' 'node.exe' 'devtool/test-server.js'
if ($server) {
  $request = Join-Path $opsDir 'stop.request'
  if (!(Test-Path -LiteralPath $request)) {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4338/api/health' -TimeoutSec 5
    if (!$health.anytimeSchedule -or $health.environmentLabel -ne 'YFFM1 v2.12 玩家测试服') { throw '当前游戏进程未启用本地测试模式' }
    [IO.File]::WriteAllText($request,'stop')
  }
  Write-Output '公网入口已关闭，正在等待游戏完成存档…'
  $server.WaitForExit()
  if (Test-Path -LiteralPath $request) { throw '游戏退出但未完成关服确认，请查看 game.err.log' }
}
Write-Output '测试服已关闭。'
