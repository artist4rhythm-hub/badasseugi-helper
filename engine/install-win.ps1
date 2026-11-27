# Badasseugi helper engine - Windows install/update
# Usage: paste into PowerShell  powershell -ExecutionPolicy Bypass -c "irm <site>/engine/install-win.ps1 | iex"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Site = if ($env:BD_SITE) { $env:BD_SITE } else { 'https://artist4rhythm-hub.github.io/badasseugi-helper' }
$HomeDir = Join-Path $env:LOCALAPPDATA 'Badasseugi'
$Bin = Join-Path $HomeDir 'bin'
$NodeVer = 'v22.12.0'
$Tmp = Join-Path $env:TEMP ('bd_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $Bin, (Join-Path $HomeDir 'models'), $Tmp | Out-Null
function Say($t) { Write-Host "`n> $t" -ForegroundColor Yellow }
function Get-File($u, $o) { Invoke-WebRequest -Uri $u -OutFile $o -UseBasicParsing }

# stop running engine (for update)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*Badasseugi*engine.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Say '1/6 Node runtime'
$NodeExe = Join-Path $HomeDir 'node\node.exe'
if (-not (Test-Path $NodeExe) -or ((& $NodeExe -v) -ne $NodeVer)) {
  Get-File "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip" "$Tmp\node.zip"
  Expand-Archive "$Tmp\node.zip" $Tmp -Force
  if (Test-Path "$HomeDir\node") { Remove-Item "$HomeDir\node" -Recurse -Force }
  Move-Item "$Tmp\node-$NodeVer-win-x64" "$HomeDir\node"
} else { Write-Host 'already up to date' }

Say '2/6 yt-dlp (YouTube)'
Get-File 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' "$Bin\yt-dlp.exe"

Say '3/6 Deno (YouTube JS challenges)'
Get-File 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' "$Tmp\deno.zip"
Expand-Archive "$Tmp\deno.zip" $Bin -Force

Say '4/6 ffmpeg (audio)'
if (-not (Test-Path "$Bin\ffmpeg.exe") -or -not (Test-Path "$Bin\ffprobe.exe")) {
  Get-File 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' "$Tmp\ffmpeg.zip"
  Expand-Archive "$Tmp\ffmpeg.zip" "$Tmp\ff" -Force
  Get-ChildItem "$Tmp\ff" -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $Bin -Force
} else { Write-Host 'already installed' }

Say '5/6 engine + local transcription tool'
Get-File "$Site/engine/engine.js" "$HomeDir\engine.js"
Get-File "$Site/engine/site.json" "$HomeDir\site.json"
if (-not (Test-Path "$Bin\whisper-cli.exe")) {
  try {
    Get-File 'https://github.com/ggml-org/whisper.cpp/releases/latest/download/whisper-bin-x64.zip' "$Tmp\whisper.zip"
    Expand-Archive "$Tmp\whisper.zip" "$Tmp\wh" -Force
    Get-ChildItem "$Tmp\wh" -Recurse -Include *.exe, *.dll | Copy-Item -Destination $Bin -Force
  } catch { Write-Host '(skipped local transcription tool - use Groq free instead)' }
}

Say '6/6 auto start at login'
$Vbs = Join-Path $HomeDir 'start-engine.vbs'
@"
Set sh = CreateObject("WScript.Shell")
sh.Environment("PROCESS")("PATH") = "$Bin;" & sh.Environment("PROCESS")("PATH")
sh.Run """$NodeExe"" ""$HomeDir\engine.js""", 0, False
"@ | Set-Content -Path $Vbs -Encoding Unicode
$Startup = [Environment]::GetFolderPath('Startup')
$Ws = New-Object -ComObject WScript.Shell
$Lnk = $Ws.CreateShortcut((Join-Path $Startup 'Badasseugi Engine.lnk')); $Lnk.TargetPath = 'wscript.exe'; $Lnk.Arguments = "`"$Vbs`""; $Lnk.Save()
$Desk = $Ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Start Badasseugi Engine.lnk')); $Desk.TargetPath = 'wscript.exe'; $Desk.Arguments = "`"$Vbs`""; $Desk.Save()
Start-Process wscript.exe -ArgumentList "`"$Vbs`""
Start-Sleep -Seconds 3
Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
try { Invoke-WebRequest 'http://127.0.0.1:41730/status' -UseBasicParsing | Out-Null; Write-Host "`nDONE! Engine is running. Go back to the browser (Badasseugi helper)." -ForegroundColor Green; Write-Host 'Files are saved in your Downloads folder.' }
catch { Write-Host "`nInstalled, but the engine is not answering yet. Refresh the page in 10 seconds." -ForegroundColor Yellow }
