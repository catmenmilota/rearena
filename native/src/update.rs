use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    env, fs,
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Command, Stdio},
};

pub struct Update {
    pub version: String,
    hash: String,
}

pub struct Updater {
    root: PathBuf,
    app: PathBuf,
    pub busy: bool,
    pub enabled: bool,
    pub status: &'static str,
    pub ready: Option<Update>,
}

impl Updater {
    pub fn new() -> Option<Self> {
        let app = env::current_exe().ok()?;
        let dir = app.parent()?;
        // Never install into a developer's target directory or a standalone EXE folder.
        if ![
            "Guide.html",
            "WebView2Loader.dll",
            "ReArena-LAN.cmd",
            "ThirdPartyNotices.txt",
        ]
        .iter()
        .all(|f| dir.join(f).is_file())
        {
            return None;
        }
        let root = PathBuf::from(env::var_os("LOCALAPPDATA")?)
            .join("ReArena")
            .join("Updates");
        fs::create_dir_all(&root).ok()?;
        let enabled = !root.join("disabled").exists();
        let status = if fs::remove_file(root.join("failed")).is_ok() {
            "failed"
        } else {
            "idle"
        };
        Some(Self {
            root,
            app,
            busy: false,
            enabled,
            status,
            ready: None,
        })
    }
    fn command(&self, mode: &str) -> Command {
        let script: Vec<u8> = include_str!("update.ps1")
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        let system = PathBuf::from(env::var_os("SystemRoot").unwrap_or_default()).join("System32");
        let mut cmd = Command::new(system.join(r"WindowsPowerShell\v1.0\powershell.exe"));
        cmd.current_dir(system)
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .args(["-NoProfile", "-NonInteractive", "-EncodedCommand"])
            .arg(STANDARD.encode(script))
            .env("REARENA_UPDATE_MODE", mode)
            .env("REARENA_UPDATE_ROOT", &self.root)
            .env("REARENA_UPDATE_VERSION", env!("CARGO_PKG_VERSION"));
        cmd
    }
    pub fn toggle(&mut self, enabled: bool) {
        let flag = self.root.join("disabled");
        if enabled == self.enabled {
            return;
        }
        let result = if enabled {
            fs::remove_file(flag)
        } else {
            fs::write(flag, b"")
        };
        if result.is_ok() {
            self.enabled = enabled
        } else {
            self.status = "error"
        }
    }
    pub fn check(&mut self, done: impl FnOnce(Result<Option<Update>, ()>) + Send + 'static) {
        if self.busy || !self.enabled {
            return;
        }
        self.busy = true;
        self.status = "checking";
        self.ready = None;
        let mut cmd = self.command("check");
        std::thread::spawn(move || {
            done(cmd.output().map_err(|_| ()).and_then(|out| {
                if !out.status.success() {
                    return Err(());
                }
                let msg = std::str::from_utf8(&out.stdout).map_err(|_| ())?.trim();
                if msg.is_empty() {
                    return Ok(None);
                }
                let (version, hash) = msg.split_once(' ').ok_or(())?;
                if !version.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                    || hash.len() != 64
                    || !hash.bytes().all(|b| b.is_ascii_hexdigit())
                {
                    return Err(());
                }
                Ok(Some(Update {
                    version: version.into(),
                    hash: hash.into(),
                }))
            }))
        });
    }
    pub fn install_on_exit(&self) {
        if let Some(update) = &self.ready {
            if self.enabled && !self.root.join("disabled").exists() {
                let flag = self.root.join("failed");
                let _ = fs::remove_file(&flag);
                if self
                    .command("install")
                    .env("REARENA_UPDATE_PID", std::process::id().to_string())
                    .env("REARENA_UPDATE_APP", &self.app)
                    .env("REARENA_UPDATE_HASH", &update.hash)
                    .stdout(Stdio::null())
                    .spawn()
                    .is_err()
                {
                    let _ = fs::write(flag, b"Could not start updater");
                }
            }
        }
    }
}
