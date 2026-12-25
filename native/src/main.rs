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
mod qr;
mod remote;
mod server;
mod shell;

use std::{
    io::{self, Write},
    path::PathBuf,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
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
    let mut args = args.into_iter();
    while let Some(a) = args.next() {
        match a.to_str() {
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
    } else {
        shell::run(url, lan, initial, smoke)
    };
    let _ = stop.send(());
    runtime.block_on(service)??;
    result
}
