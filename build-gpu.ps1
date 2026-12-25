$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
if(Test-Path .tools/cargo/bin/cargo.exe){
  $env:CARGO_HOME="$PWD\.tools\cargo"
  $env:RUSTUP_HOME="$PWD\.tools\rustup"
  $env:PATH="$env:CARGO_HOME\bin;$env:PATH"
}
$bindgen='.tools\wasm-bindgen-0.2.100-x86_64-pc-windows-msvc\wasm-bindgen.exe'
if(!(Test-Path $bindgen)){$bindgen='wasm-bindgen'}
cargo build --target wasm32-unknown-unknown --release --locked
if($LASTEXITCODE){exit $LASTEXITCODE}
& $bindgen --target web --out-dir gpu --no-typescript target/wasm32-unknown-unknown/release/rearena.wasm
exit $LASTEXITCODE
