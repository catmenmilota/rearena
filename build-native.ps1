param([switch]$SkipGpu)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
if (-not $SkipGpu) {
    & .\build-gpu.ps1
    if ($LASTEXITCODE) {throw 'WebAssembly build failed'}
}
if (Test-Path .tools/cargo/bin/cargo.exe) {
    $env:CARGO_HOME="$PWD\.tools\cargo"
    $env:RUSTUP_HOME="$PWD\.tools\rustup"
    $env:PATH="$env:CARGO_HOME\bin;$env:PATH"
}
$toolchain=Join-Path $PWD '.tools\llvm-mingw-20250613-msvcrt-x86_64\bin'
if (Test-Path $toolchain) {$env:PATH="$env:PATH;$toolchain"}
$hostTriple = (rustc -vV | Select-String '^host: ').Line
if ($hostTriple -match 'x86_64-pc-windows-gnu') {
    $env:RUSTFLAGS='-C link-self-contained=yes'
    cargo rustc --release --locked --manifest-path native/Cargo.toml -- -C linker=rust-lld -C linker-flavor=ld.lld
    if ($LASTEXITCODE) {throw 'Rust build failed'}
} else {
    cargo build --release --locked --manifest-path native/Cargo.toml
    if ($LASTEXITCODE) {throw 'Rust build failed'}
}
Get-Item native/target/release/rearena.exe | Select-Object Name,Length
