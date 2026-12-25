# Stage the Windows runtime dependencies only. Never run setup on the build host.
# Microsoft WebView2 Evergreen bootstrapper distributed from
# https://go.microsoft.com/fwlink/p/?LinkId=2124703
# Refresh the checked-in executable and its pinned digest together with the
# app's runtime check. A changing upstream build must never silently replace it.
param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot 'webview2'
$hashes=@{
 'MicrosoftEdgeWebview2Setup.exe'='63E5BF691A7EF836950A28AB98DCA63A0572BDADABE15A69588E61CF7F1812A1'
 'WebView2Loader.dll'='8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C'
}
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
foreach ($name in $hashes.Keys) {
    $src=Join-Path $source $name
    $signature=Get-AuthenticodeSignature -LiteralPath $src
    if ($signature.Status -ne 'Valid' -or
        $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') {
        throw "Expected a valid Microsoft signature for $name. $($signature.StatusMessage)"
    }
    if ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne $hashes[$name]) {
        throw "Unexpected WebView2 build in $src"
    }
    $target=Join-Path $Destination $name
    Copy-Item -LiteralPath $src -Destination $target -Force
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $hashes[$name]) {
        throw "Invalid staged WebView2 binary in $target"
    }
}
Copy-Item -LiteralPath (Join-Path $source 'LICENSE.txt') -Destination (Join-Path $Destination 'WebView2-License.txt')
Copy-Item -LiteralPath (Join-Path $source 'NOTICE.txt') -Destination (Join-Path $Destination 'WebView2-Notice.txt')
