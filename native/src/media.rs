//! Independent decoder workers; project data is immutable and shared by UUID.
use egui::{ColorImage, Context, TextureHandle, TextureId, TextureOptions};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, BufReader},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::Relaxed},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const BUILD: &str = "ffmpeg-n8.1-latest-win64-lgpl-shared-8.1";
pub fn executable(name: &str) -> PathBuf {
    #[cfg(test)]
    if let Some(dir) = option_env!("CARGO_MANIFEST_DIR") {
        let binary = Path::new(dir)
            .join("../.tools/ffmpeg-lgpl")
            .join(BUILD)
            .join("bin")
            .join(format!("{name}.exe"));
        if binary.is_file() {
            return binary;
        }
    }
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().unwrap_or(Path::new("."));
    let local = dir.join("ffmpeg/bin").join(format!("{name}.exe"));
    if local.is_file() {
        return local;
    }
    if dir
        .parent()
        .and_then(Path::file_name)
        .is_some_and(|s| s == "target")
    {
        let dev = dir
            .join("../../../.tools/ffmpeg-lgpl")
            .join(BUILD)
            .join("bin")
            .join(format!("{name}.exe"));
        if dev.is_file() {
            return dev;
        }
    }
    local
}
fn tool(name: &str) -> Command {
    let mut c = Command::new(executable(name));
    c.creation_flags(0x08000000).stdin(Stdio::null());
    c
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub type Imported = Vec<(String, Vec<u8>)>;
pub fn import(path: &Path) -> Result<Imported, String> {
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let mut out = Vec::new();
    if matches!(ext.as_str(), "pdf" | "pptx" | "ppsx" | "potx") {
        let dir = tempfile::tempdir().map_err(err)?;
        let ps = PathBuf::from(
            std::env::var_os("SystemRoot").ok_or(crate::i18n::t("Windows не найдена"))?,
        )
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let o = Command::new(ps)
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                include_str!("slides.ps1"),
            ])
            .env("REARENA_IMPORT_FILE", path.canonicalize().map_err(err)?)
            .env("REARENA_IMPORT_DIR", dir.path())
            .output()
            .map_err(err)?;
        if !o.status.success() {
            return Err(crate::fmt_ui!(
                "Не удалось прочитать презентацию. Попробуйте сохранить её в PDF. {}",
                "{}",
                String::from_utf8_lossy(&o.stderr)
                    .lines()
                    .next()
                    .unwrap_or("")
            ));
        }
        for i in 0..1000 {
            let page = dir.path().join(format!("{i:05}.png"));
            if !page.is_file() {
                break;
            }
            out.push(("image/png".into(), fs::read(page).map_err(err)?));
        }
        if out.is_empty() {
            return Err(crate::i18n::t("Документ не содержит доступных страниц").into());
        }
        return Ok(out);
    }
    let mime = match ext.as_str() {
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "png" => "image/png",
        "webp" => "image/webp",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "ogv" | "ogg" => "video/ogg",
        "mov" | "mkv" | "avi" | "wmv" | "mpg" | "mpeg" | "mxf" | "ts" | "mts" | "m2ts" | "flv"
        | "3gp" | "vob" => {
            // Preserve alpha while making legacy camera codecs playable by LAN browsers.
            let dir = tempfile::tempdir().map_err(err)?;
            let dst = dir.path().join("clip.webm");
            let status = tool("ffmpeg")
                .args([
                    "-v",
                    "error",
                    "-nostdin",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-i",
                ])
                .arg(path)
                .args([
                    "-an",
                    "-map",
                    "0:v:0",
                    "-fps_mode",
                    "passthrough",
                    "-c:v",
                    "libvpx-vp9",
                    "-deadline",
                    "realtime",
                    "-cpu-used",
                    "6",
                    "-row-mt",
                    "1",
                    "-pix_fmt",
                    "yuva420p",
                    "-b:v",
                    "0",
                    "-crf",
                    "23",
                ])
                .arg(&dst)
                .status()
                .map_err(err)?;
            if !status.success() {
                return Err(crate::i18n::t("Не удалось преобразовать ролик в WebM").into());
            }
            return Ok(vec![("video/webm".into(), fs::read(dst).map_err(err)?)]);
        }
        "txt" | "md" | "csv" | "log" => "text/plain",
        _ => {
            let mut reader = image::ImageReader::open(path)
                .map_err(err)?
                .with_guessed_format()
                .map_err(err)?;
            reader.limits(image::Limits::default());
            let img = reader.decode().map_err(|_| {
                crate::i18n::t("Неподдерживаемый тип. Сохраните как PNG, WebM, PDF или PPTX.")
            })?;
            let mut buf = io::Cursor::new(Vec::new());
            img.write_to(&mut buf, image::ImageFormat::Png)
                .map_err(err)?;
            return Ok(vec![("image/png".into(), buf.into_inner())]);
        }
    };
    let data = fs::read(path).map_err(err)?;
    if data.is_empty() {
        return Err(crate::i18n::t("Пустой файл").into());
    }
    if mime.starts_with("image/") {
        image::load_from_memory(&data).map_err(err)?;
    }
    if mime.starts_with("video/") {
        let info = probe(path)?;
        if info.codec.is_empty() {
            return Err(crate::i18n::t("В файле нет видеодорожки").into());
        }
    }
    Ok(vec![(mime.into(), data)])
}
pub fn cameras() -> Vec<String> {
    devices("(video)")
}
pub fn microphones() -> Vec<String> {
    devices("(audio)")
}
fn devices(kind: &str) -> Vec<String> {
    let Ok(output) = tool("ffmpeg")
        .args([
            "-hide_banner",
            "-list_devices",
            "true",
            "-f",
            "dshow",
            "-i",
            "dummy",
        ])
        .output()
    else {
        return vec![];
    };
    String::from_utf8_lossy(&output.stderr)
        .lines()
        .filter(|l| l.contains(kind))
        .filter_map(|line| line.split('"').nth(1).map(str::to_owned))
        .collect()
}
#[link(name = "user32")]
extern "system" {
    fn EnumWindows(cb: unsafe extern "system" fn(isize, isize) -> i32, lp: isize) -> i32;
    fn GetWindowTextW(hwnd: isize, buf: *mut u16, len: i32) -> i32;
    fn IsWindowVisible(hwnd: isize) -> i32;
}
pub fn windows() -> Vec<String> {
    unsafe extern "system" fn collect(hwnd: isize, data: isize) -> i32 {
        if IsWindowVisible(hwnd) != 0 {
            let mut buf = [0u16; 1024];
            let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if n > 0 {
                (*(data as *mut Vec<String>)).push(String::from_utf16_lossy(&buf[..n as usize]));
            }
        }
        1
    }
    let mut names = Vec::<String>::new();
    unsafe {
        EnumWindows(collect, (&mut names as *mut Vec<String>) as isize);
    }
    names.sort();
    names.dedup();
    names
}
struct Info {
    codec: String,
    duration: f32,
}
fn probe(path: &Path) -> Result<Info, String> {
    let o = tool("ffprobe")
        .args([
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name:format=duration",
            "-of",
            "json",
            "-i",
        ])
        .arg(path)
        .output()
        .map_err(|e| crate::fmt_ui!("FFprobe недоступен. {e}", "{e}"))?;
    if !o.status.success() {
        return Err(crate::i18n::t("Повреждённое или неподдерживаемое видео").into());
    }
    let v: Value = serde_json::from_slice(&o.stdout).map_err(err)?;
    let duration = v["format"]["duration"]
        .as_str()
        .and_then(|d| d.parse::<f32>().ok())
        .unwrap_or_default();
    Ok(Info {
        codec: v["streams"][0]["codec_name"]
            .as_str()
            .unwrap_or_default()
            .into(),
        duration,
    })
}

const MAX_SIDE: u32 = 16384;
const MAX_PIXELS: u64 = 33_554_432;
const MAX_VIDEO_BYTES: usize = 1024 * 1024 * 1024;
static VIDEO_BYTES: AtomicUsize = AtomicUsize::new(0);

struct Budget(usize);
impl Drop for Budget {
    fn drop(&mut self) {
        VIDEO_BYTES.fetch_sub(self.0, Relaxed);
    }
}
fn video_scale(side: u32) -> String {
    let side = side.clamp(1, MAX_SIDE);
    let f = format!(r"min(1\,min({side}/max(iw\,ih)\,sqrt({MAX_PIXELS}/(iw*ih))))");
    format!(r"scale=w=max(1\,floor(iw*{f})):h=max(1\,floor(ih*{f})):flags=lanczos")
}
struct Frame {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
    _budget: Option<Budget>,
}
struct Shared {
    child: Mutex<Option<Child>>,
    cancel: AtomicBool,
    target: AtomicU32,
    on_air: AtomicBool,
    latest: Mutex<Option<Arc<Frame>>>,
    error: Mutex<Option<String>>,
}
impl Shared {
    fn close_process(&self) {
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}
struct Decoder {
    state: Arc<Shared>,
    used: Instant,
    live: bool,
    public_id: String,
}
impl Drop for Decoder {
    fn drop(&mut self) {
        self.state.cancel.store(true, Relaxed);
        if self.live && self.state.on_air.swap(false, Relaxed) {
            crate::server::stop_live(&self.public_id)
        }
        // Wake a worker parked in Read immediately. It owns the wait and temp dir.
        if let Some(process) = self.state.child.lock().unwrap().as_mut() {
            let _ = process.kill();
        }
    }
}
struct Playback {
    mime: String,
    data: Arc<Vec<u8>>,
    id: String,
    device: String,
    capture: String,
    repeat: bool,
}
impl Playback {
    fn launch(self, ctx: Context, t: f32) -> Decoder {
        let state = Arc::new(Shared {
            child: Mutex::new(None),
            cancel: AtomicBool::new(false),
            target: AtomicU32::new(t.to_bits()),
            on_air: AtomicBool::new(false),
            latest: Mutex::new(None),
            error: Mutex::new(None),
        });
        let dec = Decoder {
            state: state.clone(),
            used: Instant::now(),
            live: self.mime == "video/live",
            public_id: self.id.clone(),
        };
        thread::spawn(move || {
            if let Err(reason) = self.decode(&ctx, &state) {
                if !state.cancel.load(Relaxed) {
                    *state.error.lock().unwrap() = Some(reason);
                    *state.latest.lock().unwrap() = None;
                    ctx.request_repaint()
                }
            }
            state.close_process();
        });
        dec
    }
    fn decode(&self, ctx: &Context, state: &Shared) -> Result<(), String> {
        let live = self.mime == "video/live";
        let animated_webp = self.mime == "image/webp"
            && self.data.get(12..16) == Some(b"VP8X")
            && self.data.get(20).is_some_and(|f| f & 2 != 0);
        if self.mime.starts_with("image/") && self.mime != "image/gif" && !animated_webp {
            let img = image::load_from_memory(&self.data)
                .map_err(err)?
                .into_rgba8();
            let (w, h) = img.dimensions();
            *state.latest.lock().unwrap() = Some(Arc::new(Frame {
                w,
                h,
                rgba: img.into_raw(),
                _budget: None,
            }));
            ctx.request_repaint();
            return Ok(());
        }
        let dir = tempfile::tempdir().map_err(err)?;
        let path = dir.path().join("media");
        let info = if live {
            Info {
                duration: 0.,
                codec: String::new(),
            }
        } else {
            fs::write(&path, &self.data[..]).map_err(err)?;
            probe(&path)?
        };
        // The muxer's time base preserves both fractional and variable rates.
        // A single pending frame provides lookahead without queuing a whole clip.
        let vf = video_scale(ctx.input(|i| i.max_texture_side as u32));
        let mut base = 0.0;
        let mut previous = 0.0;
        let mut stream = None;
        let mut stamps = None;
        let mut pending = None;
        let mut ended = false;
        while !state.cancel.load(Relaxed) {
            let mut target = f32::from_bits(state.target.load(Relaxed)).max(0.) as f64;
            if info.duration > 0. {
                target = if self.repeat {
                    target % info.duration as f64
                } else {
                    target.min(info.duration as f64)
                };
            }
            let seek = !live && (target < previous || target > previous + 0.5);
            previous = target;
            if stream.is_none() || seek {
                state.close_process();
                pending = None;
                ended = false;
                if state.cancel.load(Relaxed) {
                    break;
                }
                let mut ff = tool("ffmpeg");
                ff.args(["-v", "quiet", "-nostdin"]);
                if live {
                    if matches!(self.capture.as_str(), "camera" | "obs") {
                        if self.device.is_empty() {
                            return Err(crate::i18n::t("Выберите камеру").into());
                        }
                        ff.args(["-f", "dshow", "-i", &format!("video={}", self.device)]);
                    } else {
                        ff.args(["-f", "gdigrab", "-framerate", "60", "-draw_mouse", "1"]);
                        if self.capture == "display" {
                            ff.args(["-i", "desktop"]);
                        } else if self.device.is_empty() {
                            return Err(crate::i18n::t("Сначала выберите окно для захвата.").into());
                        } else {
                            ff.args(["-i", &format!("title={}", self.device)]);
                        }
                    }
                } else {
                    ff.args(["-protocol_whitelist", "file,pipe"]);
                    base = (target - 0.1).max(0.);
                    if base > 0. {
                        ff.args(["-ss", &format!("{base:.6}")]);
                    }
                    if info.codec == "vp9" {
                        ff.args(["-c:v", "libvpx-vp9"]);
                    }
                    if info.codec == "vp8" {
                        ff.args(["-c:v", "libvpx"]);
                    }
                    ff.arg("-i").arg(&path);
                    ff.args([
                        "-stats_mux_pre",
                        "pipe:2",
                        "-stats_mux_pre_fmt",
                        "{t}",
                        "-enc_time_base",
                        "filter",
                    ]);
                    ff.stderr(Stdio::piped());
                }
                let mut child = ff
                    .args([
                        "-map",
                        "0:v:0",
                        "-an",
                        "-vf",
                        &vf,
                        "-fps_mode",
                        "passthrough",
                        "-pix_fmt",
                        "rgba",
                        "-c:v",
                        "pam",
                        "-f",
                        "image2pipe",
                        "pipe:1",
                    ])
                    .stdout(Stdio::piped())
                    .spawn()
                    .map_err(err)?;
                let stdout = child
                    .stdout
                    .take()
                    .ok_or(crate::i18n::t("Нет канала декодера"))?;
                stream = Some(BufReader::new(stdout));
                stamps = child.stderr.take().map(BufReader::new);
                *state.child.lock().unwrap() = Some(child);
                if state.cancel.load(Relaxed) {
                    break;
                }
            }
            if ended {
                thread::sleep(Duration::from_millis(8));
                continue;
            }
            if pending.is_none() {
                let frame = match read_frame(stream.as_mut().unwrap()) {
                    Ok(f) => f,
                    Err(e) if e.kind() == io::ErrorKind::OutOfMemory => return Err(e.to_string()),
                    Err(e)
                        if e.kind() == io::ErrorKind::UnexpectedEof
                            && !live
                            && state.latest.lock().unwrap().is_some() =>
                    {
                        ended = true;
                        continue;
                    }
                    Err(_) => {
                        return Err(if live {
                            crate::i18n::t(
                                "Захват остановлен. Проверьте устройство и разрешения Windows.",
                            )
                        } else {
                            crate::i18n::t("Не удалось декодировать видеокадр.")
                        }
                        .into())
                    }
                };
                let pts = if let Some(reader) = stamps.as_mut() {
                    let mut line = String::new();
                    reader.read_line(&mut line).map_err(err)?;
                    base + line
                        .trim()
                        .parse::<f64>()
                        .map_err(|_| crate::i18n::t("Нет метки времени видеокадра"))?
                } else {
                    0.
                };
                pending = Some((pts, frame));
            }
            if pending.as_ref().unwrap().0 > target + 0.00001
                && state.latest.lock().unwrap().is_some()
            {
                thread::sleep(Duration::from_millis(2));
                continue;
            }
            let (_, frame) = pending.take().unwrap();
            if live && state.on_air.load(Relaxed) {
                crate::server::live_frame(&self.id, frame.w, frame.h, &frame.rgba);
                if state.cancel.load(Relaxed) || !state.on_air.load(Relaxed) {
                    crate::server::stop_live(&self.id)
                }
            }
            *state.latest.lock().unwrap() = Some(Arc::new(frame));
            ctx.request_repaint()
        }
        state.close_process();
        Ok(())
    }
}
fn read_frame(r: &mut impl BufRead) -> io::Result<Frame> {
    let mut header = String::new();
    let mut w = 0u32;
    let mut h = 0u32;
    for _ in 0..8 {
        header.clear();
        if r.read_line(&mut header)? == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if let Some(n) = header.strip_prefix("WIDTH ") {
            w = n.trim().parse().unwrap_or(0)
        }
        if let Some(n) = header.strip_prefix("HEIGHT ") {
            h = n.trim().parse().unwrap_or(0)
        }
        if header.trim() == "ENDHDR" {
            break;
        }
    }
    if header.trim() != "ENDHDR"
        || w == 0
        || h == 0
        || w > MAX_SIDE
        || h > MAX_SIDE
        || u64::from(w) * u64::from(h) > MAX_PIXELS
    {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let size = (w * h * 4) as usize;
    let budget = Budget(size);
    if VIDEO_BYTES.fetch_add(size, Relaxed) > MAX_VIDEO_BYTES - size {
        return Err(io::Error::new(
            io::ErrorKind::OutOfMemory,
            crate::i18n::t("Лимит видеобуферов 1 ГиБ. Уменьшите число одновременных видеослоёв."),
        ));
    }
    let mut rgba = vec![0; size];
    r.read_exact(&mut rgba)?;
    Ok(Frame {
        w,
        h,
        rgba,
        _budget: Some(budget),
    })
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pam_requires_complete_bounded_frame() {
        let mut bytes = &b"P7\nWIDTH 1\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n\xff\x00\xae\x80"[..];
        assert_eq!(read_frame(&mut bytes).unwrap().rgba, [255, 0, 174, 128]);
        assert!(read_frame(&mut &b"P7\nWIDTH 1\nHEIGHT 1\nENDHDR\n\xff"[..]).is_err());
        assert!(read_frame(&mut &b"P7\nWIDTH 16385\nHEIGHT 1\nENDHDR\n"[..]).is_err());
        assert!(read_frame(&mut &b"P7\nWIDTH 8192\nHEIGHT 4097\nENDHDR\n"[..]).is_err());
    }

    #[test]
    fn ultrawide_flash_preserves_the_second_of_sixty_frames() {
        if std::env::var_os("REARENA_FIXTURES").is_none() {
            return;
        }
        // A 30 Hz conversion would lose the one-frame flash at 1/60 s.
        let clip = tool("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=4096x8:r=60:d=0.1,drawbox=color=white:t=fill:enable='eq(n,1)'",
                "-c:v",
                "libvpx-vp9",
                "-lossless",
                "1",
                "-f",
                "webm",
                "pipe:1",
            ])
            .output()
            .unwrap();
        assert!(clip.status.success());
        let ctx = Context::default();
        let _ = ctx.run(
            egui::RawInput {
                max_texture_side: Some(8192),
                ..Default::default()
            },
            |_| {},
        );
        let decoder = Playback {
            mime: "video/webm".into(),
            data: Arc::new(clip.stdout),
            id: "60fps".into(),
            device: String::new(),
            capture: String::new(),
            repeat: false,
        }
        .launch(ctx, 0.);
        for (t, white) in [(0.0_f32, false), (0.019, true), (0.035, false)] {
            decoder.state.target.store(t.to_bits(), Relaxed);
            let start = Instant::now();
            loop {
                if let Some(frame) = decoder.state.latest.lock().unwrap().clone() {
                    assert_eq!((frame.w, frame.h), (4096, 8));
                    if (frame.rgba[0] > 128) == white {
                        break;
                    }
                }
                assert!(
                    start.elapsed() < Duration::from_secs(8),
                    "No flash frame at {t}s, error {:?}",
                    decoder.state.error.lock().unwrap()
                );
                thread::sleep(Duration::from_millis(5));
            }
        }
    }

    #[test]
    fn import_presentations_and_alpha_video() {
        let Some(dir) = std::env::var_os("REARENA_FIXTURES").map(PathBuf::from) else {
            return;
        };
        for (file, pages) in [("test.pdf", 2), ("test.pptx", 1)] {
            let slides = import(&dir.join(file)).unwrap();
            assert_eq!(slides.len(), pages);
            for (mime, bytes) in slides {
                assert_eq!(mime, "image/png");
                let img = image::load_from_memory(&bytes).unwrap().into_rgba8();
                if file.ends_with(".pptx") {
                    assert_eq!(img.dimensions(), (3840, 2160));
                    assert_eq!(img.get_pixel(2600, 1600).0, [51, 204, 238, 255]);
                } else {
                    assert_eq!(img.width().max(img.height()), 3840);
                }
            }
        }
        let file = dir.join("sample.webm");
        let info = probe(&file).unwrap();
        assert_eq!(info.codec, "vp9");
        assert!((info.duration - 1.0).abs() < 0.1);
        let (mime, bytes) = import(&file).unwrap().pop().unwrap();
        assert_eq!(mime, "video/webm");
        let decoder = Playback {
            mime,
            data: Arc::new(bytes),
            id: "test".into(),
            device: String::new(),
            capture: String::new(),
            repeat: true,
        }
        .launch(Context::default(), 0.1);
        let state = decoder.state.clone();
        let start = Instant::now();
        let mut prev = None;
        for t in [0.1_f32, 0.7] {
            state.target.store(t.to_bits(), Relaxed);
            loop {
                if let Some(frame) = state.latest.lock().unwrap().clone() {
                    if prev.as_ref().is_none_or(|old| !Arc::ptr_eq(old, &frame)) {
                        assert_eq!((frame.w, frame.h), (160, 90));
                        assert!((120..=140).contains(&frame.rgba[3]));
                        prev = Some(frame);
                        break;
                    }
                }
                assert!(
                    start.elapsed() < Duration::from_secs(8),
                    "No decoded frame at {t}s"
                );
                thread::sleep(Duration::from_millis(10));
            }
        }
        drop(decoder);
        while Arc::strong_count(&state) > 1 {
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "Decoder still running"
            );
            thread::sleep(Duration::from_millis(10));
        }
    }
}
struct Surface {
    used: Instant,
    texture: TextureHandle,
    last: Arc<Frame>,
    settings: String,
}
#[derive(Default)]
pub struct Media {
    decoders: HashMap<String, Decoder>,
    surfaces: HashMap<String, Surface>,
    error: Option<String>,
    air: std::collections::HashSet<String>,
}
impl Media {
    pub fn last_error(&self) -> Option<&str> {
        self.error.as_deref()
    }
    pub fn collect(&mut self) {
        self.decoders.retain(|_, d| {
            if d.live && !self.air.contains(&d.public_id) && d.state.on_air.swap(false, Relaxed) {
                crate::server::stop_live(&d.public_id)
            }
            d.used.elapsed() < Duration::from_secs(if d.live { 1 } else { 5 })
        });
        self.air.clear();
        self.surfaces
            .retain(|_, s| s.used.elapsed() < Duration::from_secs(5));
    }
    pub fn texture(
        &mut self,
        ctx: &Context,
        id: &str,
        mime: &str,
        data: &Arc<Vec<u8>>,
        time: f32,
        layer: &Value,
    ) -> Option<TextureId> {
        let live = mime == "video/live";
        let capture = layer["capture"].as_str().unwrap_or("camera");
        let device = layer["device"].as_str().unwrap_or("");
        let repeat = layer["loop"].as_bool().unwrap_or(true);
        let on_air = layer["_onAir"] == true;
        let slot = layer["_slot"]
            .as_str()
            .unwrap_or(if on_air { "live" } else { "preview" });
        let key = if live {
            format!("live/{id}/{capture}/{device}")
        } else if mime.starts_with("video/") || mime == "image/gif" || mime == "image/webp" {
            format!("{slot}/{id}/{repeat}")
        } else {
            id.into()
        };
        let dec = self.decoders.entry(key.clone()).or_insert_with(|| {
            Playback {
                mime: mime.into(),
                data: data.clone(),
                id: id.into(),
                device: device.into(),
                capture: capture.into(),
                repeat,
            }
            .launch(ctx.clone(), time)
        });
        dec.used = Instant::now();
        if live && on_air {
            self.air.insert(id.into());
            dec.state.on_air.store(true, Relaxed)
        }
        dec.state.target.store(time.to_bits(), Relaxed);
        if let Some(err) = dec.state.error.lock().unwrap().as_ref() {
            self.error = Some(err.clone());
        }
        let frame = dec.state.latest.lock().unwrap().clone()?;
        let ratio = if live {
            layer["w"].as_f64().unwrap_or(1.) / layer["h"].as_f64().unwrap_or(1.).max(1.)
        } else {
            0.
        };
        // Keep only one upload per layer/slot while the user scrubs tolerance
        // or resizes a live input. Allocating a GPU image per tick exhausts VRAM.
        let settings = if layer["chroma"] == true {
            format!(
                "{ratio}:{}:{}:{}:{}",
                layer["keyColor"], layer["tolerance"], layer["softness"], layer["spill"]
            )
        } else if live {
            ratio.to_string()
        } else {
            String::new()
        };
        let surface_key = if !settings.is_empty() {
            format!("{key}:{slot}:{}", layer["id"])
        } else {
            key
        };
        if let Some(surface) = self.surfaces.get_mut(&surface_key) {
            surface.used = Instant::now();
            if Arc::ptr_eq(&surface.last, &frame) && surface.settings == settings {
                return Some(surface.texture.id());
            }
        }
        let limit = ctx.input(|i| i.max_texture_side as u32);
        let (w, h) = (frame.w, frame.h);
        let clipped = live && (ratio - w as f64 / h as f64).abs() > 0.001;
        let image = if !clipped && layer["chroma"] != true && w <= limit && h <= limit {
            ColorImage::from_rgba_unmultiplied([w as usize, h as usize], &frame.rgba)
        } else {
            let mut img = image::RgbaImage::from_raw(w, h, frame.rgba.clone())?;
            if clipped {
                let sw = ((h as f64 * ratio).round() as u32).clamp(1, w);
                let sh = ((w as f64 / ratio).round() as u32).clamp(1, h);
                img =
                    image::imageops::crop_imm(&img, (w - sw) / 2, (h - sh) / 2, sw, sh).to_image();
            }
            if img.width() > limit || img.height() > limit {
                img = image::DynamicImage::ImageRgba8(img)
                    .thumbnail(limit, limit)
                    .into_rgba8();
            }
            if layer["chroma"] == true {
                crate::canvas::chroma(layer, img.as_mut())
            }
            ColorImage::from_rgba_unmultiplied(
                [img.width() as usize, img.height() as usize],
                img.as_raw(),
            )
        };
        let opts = TextureOptions::LINEAR;
        let entry = if let Some(surface) = self.surfaces.get_mut(&surface_key) {
            surface.texture.set(image, opts);
            surface.last = frame;
            surface.settings = settings;
            surface
        } else {
            let texture = ctx.load_texture(&surface_key, image, opts);
            self.surfaces.entry(surface_key).or_insert(Surface {
                texture,
                last: frame,
                settings,
                used: Instant::now(),
            })
        };
        Some(entry.texture.id())
    }
}
