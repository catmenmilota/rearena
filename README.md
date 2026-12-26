# ReArena Studio

**Build and run multi-screen shows from one Windows workstation.** Arrange the displays on a shared canvas, animate layers independently, then take an entire scene live. Each output gets its assigned area. A phone can run the show while the computer uses its own display for the audience.

[Windows releases](https://github.com/catmenmilota/rearena/releases) · [Getting started](docs/START.md) · [Output routing](docs/OUTPUTS.md) · [Phone remote](docs/PHONE.md) · [Protocol](docs/API.md)

![Native ReArena Studio editor with a selected title and independent animation tracks](site/screens/en/editor.png)

## Desktop updates

Install or extract 0.4.2 or later once. The packaged Windows operator checks GitHub Releases on startup and downloads a newer stable installer in the background. Save your project and quit normally to apply it. Allow setup to finish before reopening. Portable copies stay portable. Use **Projects → Automatic updates** to opt out or check again. This setting applies to all copies under your Windows account.

Updates require Windows PowerShell and access to GitHub. The updater trusts this repository and GitHub's HTTPS API. It verifies the asset SHA-256 digest after download and before execution. Builds are unsigned, so this check does not independently authenticate the publisher.

## Run a show

1. Install the Windows x64 release or extract the entire portable ZIP. Keep the FFmpeg directory next to ReArena.exe. The builds are unsigned.
2. Launch **ReArena.exe** for local operation. For browser displays or a phone remote, use **ReArena-LAN.cmd** on a trusted network.
3. Choose your language from the two-letter menu beside the logo. Open the demo or create a project. Add one canvas per logical screen and enter its pixel dimensions.
4. Open the displays panel. Identify monitors, assign each logical screen, then start the assigned outputs. Windows must be in extended desktop mode for independent displays.
5. Send the entire scene live or use the rundown to preview and take cues. The preview selector changes what you monitor. It does not limit playout to that screen.
6. In LAN mode, select the network interface and reveal the operator QR code. Check the Windows network profile and IP address before scanning. Share only the separate viewer link with audience devices.

The editor, installer, remote and browser receiver support Arabic, Chinese, English, French, Russian and Spanish. The full offline manual is in Russian. Existing project content stays in its original language.

## Features

- WebView2 editor hosted by Rust with a wgpu compositor with Win32 context menus, free transform, snapping, guides and operator-only objects.
- Independent position, size, rotation and opacity tracks. Select multiple keys, adjust Bézier handles, save motion presets and define entry, idle and exit phases.
- Copy, move, mirror or span layers across displays. Use test patterns, bezel compensation and a camera-based latency check for video walls.
- Combine images, video with alpha, chroma key, capture devices, dynamic text and static PDF or PPTX pages. Replace media during playout or wait for a manual video start.
- Search cues and operator notes. Start, pause, restart or stop live video from the workstation or phone.
- Run the HTTP server in the same process. Browser receivers use local playback and share a scheduled timebase. The Windows host checks for the Microsoft Edge WebView2 Runtime. Setup and the portable app run the bundled Microsoft Evergreen bootstrapper silently when the runtime is missing. This initial installation requires internet access.

![Preview and program monitors in the English rundown](site/screens/en/show.png)

## Deployment limits

- The target is **at most 100 ms of inter-output skew**. A scheduled start includes lead time. Browser reports do not measure display processors or panel latency. Rehearse on the actual hardware and film a common test transition before relying on the result.
- LAN mode uses unencrypted HTTP. The QR link grants control of the show until the process exits. Use an isolated production network. Do not expose the port to the internet.
- Documents are rendered as static pages. For complex PowerPoint layouts, export a PDF first. Browser video codec support varies and browser output is muted.
- Very large projects need enough RAM for their embedded sources. Resolution also depends on the GPU texture limit and WebView2 decoder support.
- ReArena focuses on live playout. It does not export edited movies, encode RTMP streams or provide arbitrary projector warping.

## Landing page

The [site folder](site/README.md) is a standalone Docker Compose project. Run `docker compose up -d --build --wait` inside that folder to preview it on [localhost](http://127.0.0.1:8080/).

## Build from source

Use Windows x64, PowerShell 7, stable Rust and the Windows build tools. The GNU build uses LLVM-MinGW and rust-lld. The receiver module is included in this repository. To rebuild both targets, run the following in PowerShell.

```powershell
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.100 --locked
.\build-native.ps1
.\native\target\release\rearena.exe
```

Use `-SkipGpu` to reuse the checked-in receiver module. See [build instructions](docs/BUILD.md) and [FFmpeg provenance](installer/ffmpeg-notice.txt) for the exact shared runtime, packaging prerequisites and hashes. For development, copy WebView2Loader.dll and MicrosoftEdgeWebview2Setup.exe from installer/webview2 alongside the executable. The editor stores media inside .arena project files. Use copies when testing an older project.

## Verification

```powershell
cargo test --release --locked --manifest-path native/Cargo.toml
node tests/server.cjs
node tests/sync.cjs
node tests/calibration.cjs
node tests/manual.cjs
node site/build.cjs
node site/landing.cjs
```

Set `REARENA_FIXTURES` to the absolute path of `tests/media` to include document and video fixtures. Browser tests require Playwright and Chrome. The manual generator needs the Node package marked. The website generator has no third-party dependencies. It writes six static pages, metadata, alternate language links and a sitemap to `site/public`. Set `SITE_URL` to override the GitHub Pages base URL.

## License

Original ReArena code is licensed under the [Apache License 2.0](LICENSE). Third-party software, translations and assets remain under their respective licenses. Packaged builds include third-party notices and separate FFmpeg license information. Product names used for comparison belong to their respective owners.
