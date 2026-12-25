param([string]$Compiler='ISCC.exe',[switch]$SkipBuild)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
if (!$SkipBuild) {& .\build-native.ps1}
$release=Join-Path $PWD 'dist\0.4.1'
$dest=Join-Path $release 'ReArena'
# Check the entire tree before writing to it. An old build, a user project
# or a log dropped next to the executable must never enter a distribution.
$runtime=Join-Path $PWD '.tools\ffmpeg-lgpl\ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'
$allowed=@('ReArena.exe','ReArena-LAN.cmd','Guide.html','ThirdPartyNotices.txt','LICENSE',
 'WebView2Loader.dll','WebView2-License.txt','WebView2-Notice.txt','MicrosoftEdgeWebview2Setup.exe',
 'ffmpeg\ffmpeg-notice.txt','ffmpeg\LICENSE.txt','ffmpeg\configuration.txt',
 'ffmpeg\bin\ffmpeg.exe','ffmpeg\bin\ffplay.exe','ffmpeg\bin\ffprobe.exe',
 'ffmpeg\bin\avcodec-62.dll','ffmpeg\bin\avdevice-62.dll','ffmpeg\bin\avfilter-11.dll',
 'ffmpeg\bin\avformat-62.dll','ffmpeg\bin\avutil-60.dll','ffmpeg\bin\swresample-6.dll',
 'ffmpeg\bin\swscale-9.dll')
function Assert-PackageTree {
 if (!(Test-Path -LiteralPath $dest)) {return}
 foreach ($item in Get-ChildItem -LiteralPath $dest -Recurse -Force) {
   $rel=$item.FullName.Substring($dest.Length+1)
   if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       ($item.PSIsContainer -and $rel -notin 'ffmpeg','ffmpeg\bin') -or
       (!$item.PSIsContainer -and $rel -notin $allowed)) {
     throw "Unexpected item in package. Preserve it outside the release folder first: $rel"
   }
 }
}
Assert-PackageTree
if (!(Test-Path -LiteralPath "$runtime\bin\ffmpeg.exe")) {
 $zip=Join-Path $PWD '.tools\ffmpeg-lgpl.zip'
 if ((Get-FileHash -LiteralPath $zip).Hash -ne '070a4496c0d4855404f29cfffd88843f917b0daf87af9c33666a08b3128ead8e') {
   throw 'Unexpected FFmpeg archive. Check installer/ffmpeg-notice.txt.'
 }
 Expand-Archive -LiteralPath $zip -DestinationPath (Split-Path $runtime)
}
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -LiteralPath native/target/release/rearena.exe -Destination "$dest\ReArena.exe"
& .\installer\runtime.ps1 -Destination $dest
& .\installer\media.ps1 -Destination $dest -Source $runtime
Copy-Item -LiteralPath installer/ReArena-LAN.cmd -Destination $dest
Copy-Item -LiteralPath LICENSE -Destination $dest
node installer/notices.cjs "$dest"
if ($LASTEXITCODE) {throw 'Notices failed'}
node installer/manual.cjs
if ($LASTEXITCODE) {throw 'Manual build failed'}
Copy-Item -LiteralPath docs/Guide.html -Destination $dest
Assert-PackageTree
foreach ($file in $allowed) {
 if (!(Test-Path -LiteralPath (Join-Path $dest $file) -PathType Leaf)) { throw "Missing $file" }
}
$portable=Join-Path $release 'ReArena-Portable-x64.zip'
$setup=Join-Path $release 'ReArena-Setup-x64.exe'
Compress-Archive -Path $dest -DestinationPath $portable -Force
& $Compiler /Qp .\installer\ReArena.iss
if ($LASTEXITCODE) {throw 'Installer compilation failed'}
Get-FileHash -LiteralPath $setup,$portable | ForEach-Object { "$($_.Hash)  $(Split-Path -Leaf $_.Path)" } | Set-Content -Encoding ascii (Join-Path $release 'SHA256SUMS.txt')
