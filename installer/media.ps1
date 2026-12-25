param([Parameter(Mandatory=$true)][string]$Destination,
      [string]$Source=(Join-Path $PSScriptRoot '..\.tools\ffmpeg-lgpl\ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'))
$ErrorActionPreference='Stop'
$runtime=Join-Path $Destination 'ffmpeg'
$bin=Join-Path $runtime 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null
foreach($name in 'ffmpeg.exe','ffprobe.exe','ffplay.exe'){
 Copy-Item -LiteralPath (Join-Path $Source "bin\$name") -Destination $bin
}
Copy-Item -Path (Join-Path $Source 'bin\*.dll') -Destination $bin
Copy-Item -LiteralPath (Join-Path $Source 'LICENSE.txt') -Destination $runtime
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ffmpeg-notice.txt') -Destination $runtime
& (Join-Path $bin 'ffmpeg.exe') -version | Set-Content -Encoding utf8 (Join-Path $runtime 'configuration.txt')
if($LASTEXITCODE){throw 'FFmpeg runtime is not usable'}
