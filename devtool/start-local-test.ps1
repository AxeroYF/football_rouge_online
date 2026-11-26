param([switch]$LocalOnly)
$ErrorActionPreference = 'Stop'
$opsDir = (Resolve-Path (Join-Path $PSScriptRoot '../data/s4-test/yffm1-beta/ops')).Path
$dataDir = Join-Path (Split-Path $opsDir) 'worlds/playtest-01'
$projectDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
[IO.Directory]::CreateDirectory($dataDir) | Out-Null
$port = 4338
$health = "http://127.0.0.1:$port/api/health"
$env:APP_LABEL = "YFFM1 v2.12 玩家测试服"
$env:APP_ENV = 'test'
$env:NODE_ENV = 'test'
$env:VERSUS_HOST = '127.0.0.1'
$env:DEVTOOL_PORT = "$port"
$env:VERSUS_PUBLIC_ONLY = '1'
$env:YDL_OFFLINE_MODE = '0'
$env:YFFM_AUTO_SHARD = '1'
$env:YDL_V4_SCHEDULE = '1'
$env:YFFM_TEST_ANYTIME = '1'
$env:YFFM_TEST_REALIGN_ON_BOOT = '1'
$env:YFFM_TEST_BOOT_DELAY_SEC = '60'
$env:YFFM_TEST_STOP_REQUEST = Join-Path $opsDir 'stop.request'
if (Test-Path -LiteralPath $env:YFFM_TEST_STOP_REQUEST) { throw '上次关服尚未完成，请检查 game.err.log' }
$env:YFFM_MATCH_ENGINE = 'v3'
$env:VERSUS_ACCOUNTS_PATH = Join-Path $dataDir 'versus-accounts.json'
$env:YELLOWDOGS_LEAGUE_PATH = Join-Path $dataDir 'yellowdogs-league.json'
$env:YDL_CONTENT_OVERRIDES_PATH = Join-Path $dataDir 'ydl-content-overrides.json'
$env:YDL_PLAYER_CARD_STUDIO_PATH = Join-Path $dataDir 'ydl-player-card-studio.json'
foreach ($filename in @('ydl-content-overrides.json','ydl-player-card-studio.json')) {
  $target = Join-Path $dataDir $filename
  if (!(Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath (Join-Path $projectDir "data/$filename") -Destination $target }
}
$passwordFile = Join-Path $opsDir 'admin-password.dpapi'
if (!(Test-Path -LiteralPath $passwordFile)) {
  throw '当前 Windows 用户尚未设置测试服管理员密码。'
}
$secured = Get-Content -Raw -LiteralPath $passwordFile
$credential = [pscredential]::new('local-admin',(ConvertTo-SecureString ($secured.Trim())))
$env:YFFM_ADMIN_PASSWORD = $credential.GetNetworkCredential().Password
function Read-TestHealth { try { Invoke-RestMethod -Uri $health -TimeoutSec 2 } catch { $null } }
$running = Read-TestHealth
if (!$running) {
  $server = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'devtool/test-server.js' -WorkingDirectory $projectDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $opsDir 'game.log') -RedirectStandardError (Join-Path $opsDir 'game.err.log') -PassThru
  for ($i = 0; $i -lt 40; $i++) {
    if ($server.HasExited) { throw '游戏启动失败，请查看 game.err.log' }
    Start-Sleep -Milliseconds 500
    $running = Read-TestHealth
    if ($running) { break }
  }
  if (!$running) { throw '游戏启动超时，请查看 game.err.log' }
  $server.Id | Set-Content -LiteralPath (Join-Path $opsDir 'game.pid')
}
if ($running.environmentLabel -ne $env:APP_LABEL -or !$running.publicOnly -or !$running.anytimeSchedule -or !$running.realignOnBoot) { throw '4338 端口服务与测试服配置不一致' }
Remove-Item Env:YFFM_ADMIN_PASSWORD
if ($LocalOnly) { Write-Output '本机测试服已就绪'; return }
$ready = 'http://127.0.0.1:49338/ready'
try { $tunnelReady = (Invoke-WebRequest -UseBasicParsing -Uri $ready -TimeoutSec 2).StatusCode -eq 200 } catch { $tunnelReady = $false }
if (!$tunnelReady) {
  $tunnelPid = Join-Path $opsDir 'tunnel.pid'
  $existing = if (Test-Path -LiteralPath $tunnelPid) { Get-Process -Id ([int](Get-Content $tunnelPid)) -ErrorAction SilentlyContinue }
  if (!$existing -or $existing.ProcessName -ne 'cloudflared') {
    $config = Join-Path $opsDir 'cloudflared.yml'
    $tunnel = Start-Process -FilePath (Get-Command cloudflared.exe).Source -ArgumentList @('tunnel','--config',('"' + $config + '"'),'run','yffm1-test') -WorkingDirectory $opsDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $opsDir 'tunnel.log') -RedirectStandardError (Join-Path $opsDir 'tunnel.err.log') -PassThru
    $tunnel.Id | Set-Content -LiteralPath (Join-Path $opsDir 'tunnel.pid')
  }
  for ($i = 0; $i -lt 60; $i++) {
    try { $tunnelReady = (Invoke-RestMethod -Uri $ready -TimeoutSec 2).readyConnections -gt 0 } catch { $tunnelReady = $false }
    if ($tunnelReady) { break }
    Start-Sleep -Seconds 1
  }
  if (!$tunnelReady) { throw '本机游戏已启动，公网隧道仍在连接，请查看 tunnel.err.log' }
}
Write-Output '测试服已开启：https://yffm1-test.yellowdogsleague.online/versus/'
