# Offline regression checks. Never execute a downloaded file.
$ErrorActionPreference = 'Stop'
$env:REARENA_UPDATE_MODE = 'test'
$env:REARENA_UPDATE_ROOT = $PSScriptRoot
. "$PSScriptRoot\..\native\src\update.ps1"

$asset = @{
    name = 'ReArena-Setup-x64.exe'
    browser_download_url = 'https://github.com/catmenmilota/rearena/releases/download/v0.10.0/ReArena-Setup-x64.exe'
    digest = 'sha256:' + ('a' * 64)
    state = 'uploaded'
    size = 123
}
$release = @{ tag_name='v0.10.0'; draft=$false; prerelease=$false; assets=@($asset) }
if (!(Find-Update $release '0.9.9')) { throw 'Numeric version comparison' }
if (Find-Update $release '0.10.0') { throw 'Equal version' }
if (Find-Update $release '1.0.0') { throw 'Downgrade' }
function Assert-Rejected($object,$field,$value) {
    $old = $object[$field]
    $object[$field] = $value
    try { Find-Update $release '0.9.9' | Out-Null }
    catch { return }
    finally { $object[$field] = $old }
    throw "Accepted invalid $field"
}
Assert-Rejected $release draft $true
Assert-Rejected $release prerelease $true
Assert-Rejected $release tag_name 'v0.10.0-rc'
Assert-Rejected $release assets @($asset,$asset)
Assert-Rejected $asset digest $null
Assert-Rejected $asset state 'open'
Assert-Rejected $asset browser_download_url 'https://example.org/setup.exe'
Assert-Rejected $asset size 0
Assert-Rejected $asset name 'other.exe'
'Release policy OK'
