#![windows_subsystem = "windows"]
mod animation;
mod canvas;
mod i18n;
mod media;
mod menus;
mod model;
mod outputs;
mod overview;
mod project;
mod projects;
mod qr;
mod remote;
mod server;
mod shell;
mod webshell;
mod update;
fn ensure_runtime() -> crate::Result<()> {
    if wry::webview_version().is_ok_and(|v| !v.is_empty()) {
        return Ok(());
    }
    let setup = std::env::current_exe()?.with_file_name("MicrosoftEdgeWebview2Setup.exe");
    if std::fs::read(&setup)?.as_slice()
        != include_bytes!("../../installer/webview2/MicrosoftEdgeWebview2Setup.exe")
    {
        return Err("WebView2 setup integrity check failed".into());
    }
    use std::os::windows::process::CommandExt;
    let status = std::process::Command::new(setup)
        .args(["/silent", "/install"])
        .creation_flags(0x08000000)
        .status()?;
    if !status.success() || wry::webview_version().is_err() {
        return Err("Microsoft Edge WebView2 Runtime installation failed. Check your internet connection. https://developer.microsoft.com/microsoft-edge/webview2/".into());
    }
    Ok(())
}

use std::{
    io::{self, Write},
    path::PathBuf,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.iter().any(|a| a == "--ensure-runtime") {
        std::process::exit(if ensure_runtime().is_ok() { 0 } else { 1 })
    }
    crate::i18n::init();
    let headless = args.iter().any(|a| a == "--serve" || a == "--smoke");
    if let Err(e) = launch(args) {
        if headless {
            eprintln!("{e}");
        } else {
            rfd::MessageDialog::new()
                .set_title("ReArena")
                .set_description(crate::fmt_ui!(
                    "Не удалось запустить ReArena. Проверьте графический драйвер.\n{e}",
                    "{e}"
                ))
                .set_level(rfd::MessageLevel::Error)
                .show();
        }
        std::process::exit(1)
    }
}
fn launch(args: Vec<std::ffi::OsString>) -> Result<()> {
    let (mut lan, mut serve, mut smoke, mut port, mut initial) = (false, false, false, 0u16, None);
    let mut native = false;
    let mut args = args.into_iter();
    while let Some(a) = args.next() {
        match a.to_str() {
            Some("--native-preview") => native = true,
            Some("--lan") => lan = true,
            Some("--serve") => serve = true,
            Some("--smoke") => smoke = true,
            Some("--port") => {
                port = args
                    .next()
                    .ok_or(crate::i18n::t("Нет порта"))?
                    .to_string_lossy()
                    .parse()?
            }
            Some("--open") => {
                initial = Some(PathBuf::from(
                    args.next().ok_or(crate::i18n::t("Нет пути"))?,
                ))
            }
            _ => return Err(crate::i18n::t("Неизвестный параметр запуска").into()),
        }
    }
    if let Some(path) = &initial {
        if !path.is_file()
            || !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("arena"))
        {
            return Err(crate::i18n::t("Файл .arena не найден").into());
        }
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()?;
    let (stop, shutdown) = tokio::sync::oneshot::channel::<()>();
    let (tx, rx) = std::sync::mpsc::channel();
    let service = runtime.spawn(server::run(
        lan,
        port,
        move |url| {
            let _ = tx.send(url);
        },
        async move {
            let _ = shutdown.await;
        },
    ));
    let Ok(url) = rx.recv() else {
        runtime.block_on(service)??;
        return Err(crate::i18n::t("Сервер не запустился").into());
    };
    let result = if serve {
        println!("{url}");
        io::stdout().flush()?;
        io::copy(&mut io::stdin().lock(), &mut io::sink())?;
        Ok(())
    } else if native {
        shell::run(url, lan, initial, smoke)
    } else {
        ensure_runtime()?;
        let scratch = if smoke {
            Some(tempfile::tempdir()?)
        } else {
            None
        };
        let test = scratch.as_ref().map(|dir| dir.path().join("test.arena"));
        let _ = projects::SETTINGS.set(projects::Settings {
            initial,
            smoke: test,
        });
        webshell::run(url, smoke)
    };
    let _ = stop.send(());
    runtime.block_on(service)??;
    result
}
