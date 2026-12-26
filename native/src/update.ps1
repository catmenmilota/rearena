# Embedded in the desktop operator. No commands or URLs supplied by the UI.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSModuleAutoLoadingPreference = 'None'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Management"
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility"
$assetName = 'ReArena-Setup-x64.exe'
$root = $env:REARENA_UPDATE_ROOT
$failed = Join-Path $root 'failed'

function Find-Update($release, [version]$current) {
    if ($release.draft -ne $false -or $release.prerelease -ne $false -or
        $release.tag_name -cnotmatch '^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\z') { throw 'Invalid release' }
    $version = [version]$release.tag_name.Substring(1)
    if ($version -le $current) { return }
    $assets = @($release.assets | Where-Object { $_.name -ceq $assetName })
    $asset = $assets[0]
    $url = "https://github.com/catmenmilota/rearena/releases/download/v$version/$assetName"
    if ($assets.Count -ne 1 -or $asset.browser_download_url -cne $url -or
        $asset.state -ne 'uploaded' -or $asset.digest -cnotmatch '^sha256:[a-f0-9]{64}\z' -or
        $asset.size -lt 1 -or $asset.size -gt 536870912) { throw 'Invalid setup metadata' }
    return $asset
}

function Get-Update {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/catmenmilota/rearena/releases/latest' -UserAgent 'ReArena-Updater' -MaximumRedirection 0 -TimeoutSec 20
    $asset = Find-Update $release $env:REARENA_UPDATE_VERSION
    if (!$asset) { return }
    $hash = $asset.digest.Substring(7)
    $file = Join-Path $root "$hash.exe"
    if (![IO.File]::Exists($file) -or (Get-FileHash -LiteralPath $file).Hash -ne $hash) {
        $part = Join-Path $root "$([guid]::NewGuid()).part"
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $part -UserAgent 'ReArena-Updater' -TimeoutSec 600
            if ((Get-Item -LiteralPath $part).Length -ne $asset.size -or
                (Get-FileHash -LiteralPath $part).Hash -ne $hash) { throw 'Corrupt download' }
            [IO.File]::Copy($part,$file,$true)
        } finally { [IO.File]::Delete($part) }
    }
    "$($release.tag_name.Substring(1)) $hash"
}

function Install-Update {
    $app = $env:REARENA_UPDATE_APP
    $dir = [IO.Path]::GetDirectoryName($app)
    $hash = $env:REARENA_UPDATE_HASH
    $file = Join-Path $root "$hash.exe"
    $parent = Get-Process -Id $env:REARENA_UPDATE_PID -ErrorAction SilentlyContinue
    if ($parent -and !$parent.WaitForExit(60000)) { throw 'Still running' }
    if (Get-Process -Name ReArena -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app }) { throw 'Another instance running' }
    $lock = [IO.File]::OpenRead($file)
    try {
        if ((Get-FileHash -InputStream $lock -Algorithm SHA256).Hash -ne $hash) { throw 'Checksum mismatch' }
        $flags = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS /DIR="' + $dir + '"'
        if (!(Test-Path -LiteralPath "$dir\ReArena.install")) { $flags += ' /ISOLATED=1 /NOICONS' }
        $setup = Start-Process -FilePath $file -ArgumentList $flags -Wait -PassThru
        if ($setup.ExitCode -ne 0) { throw "Setup failed $($setup.ExitCode)" }
    } finally { $lock.Dispose() }
    [IO.File]::Delete($file)
}

if ($env:REARENA_UPDATE_MODE -eq 'check') {
    Get-Update
} elseif ($env:REARENA_UPDATE_MODE -eq 'install') {
    try { Install-Update } catch {
        [IO.File]::WriteAllText($failed,$_.Exception.Message)
        exit 1
    }
}
