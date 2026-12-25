//! Embedded HTTP server. A new process gets independent operator and viewer
//! capabilities. Only the local IPv4 loopback endpoint can act as operator.
use axum::{
    body::{to_bytes, Body, Bytes},
    extract::{ConnectInfo, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::TryStreamExt;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    convert::Infallible,
    future::Future,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tempfile::{NamedTempFile, TempDir, TempPath};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufWriter},
    net::TcpListener,
    sync::watch,
};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

const SCENE_LIMIT: usize = 8_000_000;
const FRAME_LIMIT: usize = 512_000;
const FEED_LIMIT: usize = 1_048_576;
const FEED_TTL: Duration = Duration::from_secs(2);
type Params = HashMap<String, String>;
type ResultHttp = Result<Response, StatusCode>;
type Updates = watch::Sender<Arc<str>>;

static HOST: std::sync::OnceLock<std::sync::Weak<App>> = std::sync::OnceLock::new();
struct App {
    admin: String,
    key: String,
    lan: bool,
    tmp: TempDir,
    files: Mutex<HashMap<Uuid, Arc<Media>>>,
    feeds: Mutex<HashMap<Uuid, FeedFrame>>,
    studio: Mutex<Studio>,
    stopping: watch::Receiver<bool>,
}

// Unlike project media, live capture never touches disk. A slow viewer
// reads only the latest JPEG and never queues a backlog of old frames.
struct FeedFrame {
    jpeg: Bytes,
    revision: String,
    received: Instant,
}

async fn feed(app: &App, id: Uuid, q: &Params, req: Request, operator: bool) -> ResultHttp {
    match *req.method() {
        Method::GET => {
            let feeds = lock(&app.feeds);
            let Some(frame) = feeds.get(&id).filter(|f| f.received.elapsed() < FEED_TTL) else {
                return Ok(StatusCode::NO_CONTENT.into_response());
            };
            if q.get("since") == Some(&frame.revision) {
                return Ok(StatusCode::NOT_MODIFIED.into_response());
            }
            Ok((
                [
                    ("content-type", "image/jpeg"),
                    ("x-feed-revision", frame.revision.as_str()),
                ],
                frame.jpeg.clone(),
            )
                .into_response())
        }
        Method::POST | Method::DELETE if !operator => Err(StatusCode::FORBIDDEN),
        Method::DELETE => {
            lock(&app.feeds).remove(&id);
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        Method::POST => {
            if req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                != Some("image/jpeg")
            {
                return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
            }
            let jpeg = to_bytes(req.into_body(), FEED_LIMIT)
                .await
                .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
            if !jpeg.starts_with(&[0xff, 0xd8, 0xff]) || !jpeg.ends_with(&[0xff, 0xd9]) {
                return Err(StatusCode::BAD_REQUEST);
            }
            let mut feeds = lock(&app.feeds);
            if feeds.len() >= 32 && !feeds.contains_key(&id) {
                return Err(StatusCode::TOO_MANY_REQUESTS);
            }
            feeds.insert(
                id,
                FeedFrame {
                    jpeg,
                    revision: Uuid::new_v4().to_string(),
                    received: Instant::now(),
                },
            );
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        _ => Err(StatusCode::METHOD_NOT_ALLOWED),
    }
}

struct Media {
    path: Option<TempPath>,
    ram: Option<Bytes>,
    mime: HeaderValue,
    size: u64,
}

#[derive(Default)]
struct Studio {
    clients: Vec<Client>,
    live: Value,
    preload: Value,
}

// Keep only the most recent update of each kind per receiver. A slow wall
// panel must neither accumulate stale JPEGs nor drop a scene change.
struct Client {
    id: String,
    operator: bool,
    label: String,
    out: usize,
    stage: &'static str,
    play: &'static str,
    engine: &'static str,
    sync: Option<SyncReport>,
    live: Updates,
    // Viewer receives preloads, operator receives receiver status.
    control: Updates,
    frame: Updates,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn now() -> u64 {
    static CLOCK: std::sync::OnceLock<(Instant, u64)> = std::sync::OnceLock::new();
    let (origin, epoch) = CLOCK.get_or_init(|| {
        (
            Instant::now(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
        )
    });
    *epoch + origin.elapsed().as_millis() as u64
}

struct SyncReport {
    received: u64,
    activation: Option<u64>,
    skew: u64,
    rtt: u64,
    late: u64,
    drift: u64,
}

impl SyncReport {
    fn parse(q: &Params) -> Option<Self> {
        let ms = |key: &str| q.get(key)?.parse::<u64>().ok().map(|n| n.min(86_400_000));
        Some(Self {
            received: now(),
            activation: q.get("activation").and_then(|v| v.parse().ok()),
            skew: ms("skew")?,
            rtt: ms("rtt")?,
            late: ms("late")?,
            drift: ms("drift")?,
        })
    }
}

impl Studio {
    fn status(&self) {
        let viewers: Vec<Value> = self.clients.iter().filter(|c| !c.operator).map(|c| {
            json!({"label":c.label,"out":c.out,"stage":c.stage,"play":c.play,"engine":c.engine})
        }).collect();
        let data: Arc<str> = json!({
            "clients":viewers,"revision":self.preload.get("revision")
        })
        .to_string()
        .into();
        for c in self.clients.iter().filter(|c| c.operator) {
            c.control.send_replace(data.clone());
        }
    }

    fn publish(&mut self, mut scene: Value, prepare: bool) {
        if prepare {
            let stage = if scene.is_null() { "idle" } else { "loading" };
            let data: Arc<str> = format!(r#"{{"preload":{scene}}}"#).into();
            self.preload = scene;
            for c in self.clients.iter_mut().filter(|c| !c.operator) {
                c.stage = stage;
                c.control.send_replace(data.clone());
            }
        } else {
            let time = now();
            if !scene.is_null() {
                if !scene["start"].is_number() {
                    scene["start"] = (time + 250).into();
                }
            }
            let data: Arc<str> = format!(r#"{{"live":{scene},"now":{time}}}"#).into();
            self.live = scene;
            for c in &mut self.clients {
                c.play = "idle";
                c.live.send_replace(data.clone());
            }
        }
        self.status();
    }

    fn report(&mut self, q: &Params) -> ResultHttp {
        let id = q.get("client").ok_or(StatusCode::NOT_FOUND)?;
        let c = self
            .clients
            .iter_mut()
            .find(|c| !c.operator && &c.id == id)
            .ok_or(StatusCode::NOT_FOUND)?;
        let pick = |name: &str, values: &[&'static str]| {
            values
                .iter()
                .copied()
                .find(|&v| Some(v) == q.get(name).map(String::as_str))
        };
        if let Some(engine) = pick("engine", &["canvas", "webgpu", "webgl"]) {
            c.engine = engine;
        }
        c.sync = SyncReport::parse(q);
        if self
            .preload
            .get("revision")
            .and_then(Value::as_str)
            .is_some_and(|r| Some(r) == q.get("revision").map(String::as_str))
        {
            if let Some(stage) = pick("stage", &["ready", "loading", "error", "blank"]) {
                c.stage = stage;
            }
        }
        // A report from a previous scene must not redirect the current feed.
        let start = self
            .live
            .get("start")
            .and_then(Value::as_u64)
            .map(|n| n.to_string())
            .unwrap_or_else(|| "undefined".into());
        if q.get("start") == Some(&start) {
            if let Some(play) = pick("play", &["local", "relay", "error", "blank"]) {
                c.play = play;
            }
        }
        self.status();
        Ok(StatusCode::OK.into_response())
    }

    fn current(&self, out: usize, start: u64) -> bool {
        self.live.get("start").and_then(Value::as_u64) == Some(start)
            && self.live.get("screens").and_then(|v| v.get(out)).is_some()
    }
}

struct Connection(Arc<App>, String);
impl Drop for Connection {
    fn drop(&mut self) {
        let mut studio = lock(&self.0.studio);
        studio.clients.retain(|c| c.id != self.1);
        studio.status();
    }
}

fn events(app: Arc<App>, peer: SocketAddr, q: &Params, operator: bool) -> Response {
    let id = Uuid::new_v4().to_string();
    let (live, mut scenes) = watch::channel(Arc::<str>::from(""));
    let (control, mut controls) = watch::channel(Arc::<str>::from(""));
    let (frame, mut frames) = watch::channel(Arc::<str>::from(""));
    let mut stopping = app.stopping.clone();
    let initial = {
        let mut studio = lock(&app.studio);
        let label: String = q
            .get("label")
            .map(String::as_str)
            .unwrap_or_default()
            .chars()
            .take(80)
            .collect();
        studio.clients.push(Client {
            id: id.clone(),
            operator,
            label: format!("{} · {label}", peer.ip()),
            out: q.get("out").and_then(|s| s.parse().ok()).unwrap_or(0),
            stage: "idle",
            play: "idle",
            engine: "",
            sync: None,
            live,
            control,
            frame,
        });
        studio.status();
        json!({"client":id,"live":studio.live,"preload":studio.preload,"now":now()}).to_string()
    };
    let connection = Connection(app, id);
    let stream = async_stream::stream! {
        let _connection = connection;
        yield Ok::<_, Infallible>(Event::default().data(initial));
        loop {
            if *stopping.borrow() { break; }
            let data = tokio::select! {
                biased;
                _ = stopping.changed() => break,
                _ = scenes.changed() => scenes.borrow_and_update().clone(),
                _ = controls.changed() => controls.borrow_and_update().clone(),
                _ = frames.changed() => frames.borrow_and_update().clone(),
            };
            yield Ok(Event::default().data(data.as_ref()));
        }
    };
    Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
        .into_response()
}

async fn relay(app: &App, q: &Params, body: Body) -> ResultHttp {
    let out = q
        .get("out")
        .and_then(|x| x.parse().ok())
        .ok_or(StatusCode::CONFLICT)?;
    let start = q
        .get("start")
        .and_then(|x| x.parse().ok())
        .ok_or(StatusCode::CONFLICT)?;
    if !lock(&app.studio).current(out, start) {
        return Err(StatusCode::CONFLICT);
    }
    let raw = to_bytes(body, FRAME_LIMIT)
        .await
        .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    let data: Arc<str> =
        format!(r#"{{"frame":"{}","start":{start}}}"#, STANDARD.encode(raw)).into();
    let studio = lock(&app.studio);
    if studio.current(out, start) {
        for c in &studio.clients {
            if !c.operator && c.out == out && matches!(c.play, "relay" | "error") {
                c.frame.send_replace(data.clone());
            }
        }
    }
    Ok(StatusCode::OK.into_response())
}

async fn upload(app: &App, id: Uuid, req: Request) -> ResultHttp {
    let mime = req
        .headers()
        .get(header::CONTENT_TYPE)
        .cloned()
        .ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    if !matches!(
        mime.to_str().unwrap_or_default(),
        "image/png"
            | "image/jpeg"
            | "image/webp"
            | "image/gif"
            | "video/mp4"
            | "video/webm"
            | "video/ogg"
    ) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    if lock(&app.files).contains_key(&id) {
        return Err(StatusCode::CONFLICT);
    }
    // Requests can contain multi-gigabyte videos. Never aggregate the body
    // and only expose a completed file. TempPath removes interrupted uploads.
    let (file, path) = NamedTempFile::new_in(app.tmp.path())
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .into_parts();
    let mut writer = BufWriter::with_capacity(256 * 1024, File::from_std(file));
    let mut data = req.into_body().into_data_stream();
    let mut size = 0u64;
    while let Some(bytes) = data.try_next().await.map_err(|_| StatusCode::BAD_REQUEST)? {
        writer
            .write_all(&bytes)
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        size += bytes.len() as u64;
    }
    if size == 0 {
        return Err(StatusCode::BAD_REQUEST);
    }
    writer
        .flush()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    drop(writer);
    let mut files = lock(&app.files);
    if files.contains_key(&id) {
        return Err(StatusCode::CONFLICT);
    }
    files.insert(
        id,
        Arc::new(Media {
            path: Some(path),
            ram: None,
            mime,
            size,
        }),
    );
    Ok(StatusCode::OK.into_response())
}

fn byte_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (left, right) = range.strip_prefix("bytes=")?.split_once('-')?;
    let last = size.checked_sub(1)?;
    if left.is_empty() {
        let suffix: u64 = right.parse().ok()?;
        return (suffix > 0).then_some((size.saturating_sub(suffix), last));
    }
    let start: u64 = left.parse().ok()?;
    let end = if right.is_empty() {
        last
    } else {
        right.parse::<u64>().ok()?.min(last)
    };
    (start <= end).then_some((start, end))
}

async fn download(app: &App, id: Uuid, headers: &HeaderMap, head: bool) -> ResultHttp {
    let media = lock(&app.files)
        .get(&id)
        .cloned()
        .ok_or(StatusCode::NOT_FOUND)?;
    let size = media.size;
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, &media.mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "private, max-age=86400");
    let (start, end) = if let Some(range) = headers.get(header::RANGE) {
        let Some((a, b)) = range.to_str().ok().and_then(|s| byte_range(s, size)) else {
            return Ok(Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Body::empty())
                .unwrap());
        };
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {a}-{b}/{size}"));
        (a, b)
    } else {
        (0, size - 1)
    };
    let len = end - start + 1;
    let body = if head {
        Body::empty()
    } else if let Some(b) = &media.ram {
        Body::from(b.slice(start as usize..=end as usize))
    } else {
        let mut f = File::open(media.path.as_ref().unwrap())
            .await
            .map_err(|_| StatusCode::NOT_FOUND)?;
        if start != 0 {
            f.seek(io::SeekFrom::Start(start))
                .await
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        Body::from_stream(ReaderStream::with_capacity(f.take(len), 128 * 1024))
    };
    Ok(response
        .header(header::CONTENT_LENGTH, len)
        .body(body)
        .unwrap())
}

fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    const JS: &str = "text/javascript; charset=utf-8";
    const HTML: &str = "text/html; charset=utf-8";
    Some(match path {
        "/" => (HTML, include_bytes!("../../viewer.html")),
        "/app.js" => (JS, include_bytes!("../../app.js")),
        "/studio.js" => (JS, include_bytes!("../../studio.js")),
        "/guides.js" => (JS, include_bytes!("../../guides.js")),
        "/overview.js" => (JS, include_bytes!("../../overview.js")),
        "/capture.js" => (JS, include_bytes!("../../capture.js")),
        "/inputs.js" => (JS, include_bytes!("../../inputs.js")),
        "/commands.js" => (JS, include_bytes!("../../commands.js")),
        "/links.js" => (JS, include_bytes!("../../links.js")),
        "/playlist.js" => (JS, include_bytes!("../../playlist.js")),
        "/audio.js" => (JS, include_bytes!("../../audio.js")),
        "/timeline.js" => (JS, include_bytes!("../../timeline.js")),
        "/screens.js" => (JS, include_bytes!("../../screens.js")),
        "/live-controls.js" => (JS, include_bytes!("../../live-controls.js")),
        "/classic-locale.js" => (JS, include_bytes!("../../classic-locale.js")),
        "/style.css" => ("text/css; charset=utf-8", include_bytes!("../../style.css")),
        "/studio.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../studio.css"),
        ),
        "/timeline.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../timeline.css"),
        ),
        "/transform.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../transform.css"),
        ),
        "/theme.css" => ("text/css; charset=utf-8", include_bytes!("../../theme.css")),
        "/classic-locale.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../classic-locale.css"),
        ),
        "/viewer.js" => (JS, include_bytes!("../../viewer.js")),
        "/animation.js" => (JS, include_bytes!("../../animation.js")),
        "/feeds.js" => (JS, include_bytes!("../../feeds.js")),
        "/chroma.js" => (JS, include_bytes!("../../chroma.js")),
        "/compositor.js" => (JS, include_bytes!("../../compositor.js")),
        "/gpu/rearena.js" => (JS, include_bytes!("../../gpu/rearena.js")),
        "/gpu/rearena_bg.wasm" => (
            "application/wasm",
            include_bytes!("../../gpu/rearena_bg.wasm"),
        ),
        _ => return None,
    })
}

async fn dispatch(app: Arc<App>, peer: SocketAddr, q: Params, req: Request) -> ResultHttp {
    let path = req.uri().path();
    if path == "/remote" || path.starts_with("/remote/") {
        return Ok(crate::remote::dispatch(req).await);
    }
    if path == "/favicon.ico" {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let operator = peer.ip().is_loopback() && q.get("admin") == Some(&app.admin);
    if path == "/" && operator {
        return Ok(axum::response::Html(include_str!("../../index.html")).into_response());
    }
    if let Some((mime, data)) = asset(path) {
        return Ok(([(header::CONTENT_TYPE, mime)], data).into_response());
    }
    if !operator
        && (q.get("key") != Some(&app.key)
            || matches!(
                path,
                "/info" | "/publish" | "/preload" | "/frame" | "/project-open" | "/project-save"
            ))
    {
        return Err(StatusCode::FORBIDDEN);
    }
    if operator {
        match (req.method(), path) {
            (&Method::GET, "/project-open") => return Ok(crate::projects::open().await),
            (&Method::POST, "/project-save") => {
                return Ok(crate::projects::save(req.into_body()).await)
            }
            (&Method::GET, "/locales.json") => {
                return Ok(Json(crate::i18n::locales()).into_response())
            }
            (&Method::POST, "/operator-state") => {
                let body = to_bytes(req.into_body(), 1_048_576)
                    .await
                    .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
                let state: Value =
                    serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_REQUEST)?;
                crate::remote::state(state);
                let health = sync_health();
                return Ok(
                    Json(json!({"commands":crate::remote::drain(),"health":health}))
                        .into_response(),
                );
            }
            (&Method::GET, "/operator-qr") if app.lan => {
                let ip = q.get("ip").cloned().ok_or(StatusCode::BAD_REQUEST)?;
                if !if_addrs::get_if_addrs()
                    .unwrap_or_default()
                    .iter()
                    .any(|a| a.ip().is_ipv4() && !a.ip().is_loopback() && a.ip().to_string() == ip)
                {
                    return Err(StatusCode::BAD_REQUEST);
                }
                let port = q
                    .get("port")
                    .and_then(|s| s.parse::<u16>().ok())
                    .ok_or(StatusCode::BAD_REQUEST)?;
                let url = format!("http://{ip}:{port}/remote#{}", remote_key());
                let code =
                    qrcode::QrCode::new(&url).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
                let name=tokio::task::spawn_blocking(move||{
             use std::os::windows::process::CommandExt;
             let label=std::process::Command::new("powershell.exe").creation_flags(0x08000000).env("REARENA_BIND",ip).args(["-NoProfile","-NonInteractive","-Command","[Console]::OutputEncoding=[Text.Encoding]::UTF8;$a=Get-NetIPAddress -IPAddress $env:REARENA_BIND -ErrorAction Stop|Select-Object -First 1;$p=Get-NetConnectionProfile -InterfaceIndex $a.InterfaceIndex|Select-Object -First 1;Write-Output ($p.Name+' / '+$a.InterfaceAlias)"]).output();
             label.ok().map(|o|String::from_utf8_lossy(&o.stdout).trim().to_owned()).unwrap_or_default()
           }).await.unwrap_or_default();
                return Ok(Json(json!({"url":url,"network":name,"size":code.width(),"dots":code.to_colors().iter().map(|c|*c==qrcode::Color::Dark).collect::<Vec<_>>()})).into_response());
            }
            (&Method::POST, "/document") => {
                let ext = q
                    .get("ext")
                    .filter(|e| matches!(e.as_str(), "pdf" | "pptx" | "ppsx" | "potx"))
                    .ok_or(StatusCode::BAD_REQUEST)?
                    .clone();
                let input = to_bytes(req.into_body(), 256 * 1024 * 1024)
                    .await
                    .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
                let pages = tokio::task::spawn_blocking(move || -> Result<Vec<String>, String> {
                    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
                    let path = dir.path().join(format!("slides.{ext}"));
                    std::fs::write(&path, input).map_err(|e| e.to_string())?;
                    Ok(crate::media::import(&path)?
                        .into_iter()
                        .map(|(_, data)| STANDARD.encode(data))
                        .collect())
                })
                .await
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
                .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
                return Ok(Json(pages).into_response());
            }
            _ => {}
        }
    }
    if let Some(raw) = path.strip_prefix("/feed/") {
        let id = Uuid::parse_str(raw).map_err(|_| StatusCode::BAD_REQUEST)?;
        return feed(&app, id, &q, req, operator).await;
    }
    match (req.method(), path) {
        (&Method::GET, "/info") => {
            let addresses: Vec<_> = if app.lan {
                if_addrs::get_if_addrs()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|i| i.ip())
                    .filter(|ip| ip.is_ipv4() && !ip.is_loopback())
                    .collect()
            } else {
                vec![]
            };
            Ok(Json(json!({"key":app.key,"addresses":addresses,"lan":app.lan})).into_response())
        }
        (&Method::GET, "/time") => Ok(now().to_string().into_response()),
        (&Method::GET, "/events") => Ok(events(app, peer, &q, operator)),
        (&Method::POST, "/report") => lock(&app.studio).report(&q),
        (&Method::POST, "/frame") => relay(&app, &q, req.into_body()).await,
        (&Method::POST, "/preload" | "/publish") => {
            let prepare = path == "/preload";
            let body = to_bytes(req.into_body(), SCENE_LIMIT)
                .await
                .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
            let scene: Value =
                serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_REQUEST)?;
            if !scene.is_null() && !scene.get("screens").is_some_and(Value::is_array) {
                return Err(StatusCode::BAD_REQUEST);
            }
            lock(&app.studio).publish(scene, prepare);
            Ok(StatusCode::OK.into_response())
        }
        _ => {
            let id = path
                .strip_prefix('/')
                .filter(|x| x.len() == 36)
                .and_then(|s| Uuid::parse_str(s).ok())
                .ok_or(StatusCode::NOT_FOUND)?;
            match *req.method() {
                Method::POST if operator => upload(&app, id, req).await,
                Method::POST => Err(StatusCode::FORBIDDEN),
                Method::GET | Method::HEAD => {
                    download(&app, id, req.headers(), *req.method() == Method::HEAD).await
                }
                _ => Err(StatusCode::METHOD_NOT_ALLOWED),
            }
        }
    }
}

async fn handle(
    State(app): State<Arc<App>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(q): Query<Params>,
    req: Request,
) -> Response {
    let mut response = dispatch(app, peer, q, req).await.into_response();
    let headers = response.headers_mut();
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    response
}

pub async fn run(
    lan: bool,
    port: u16,
    ready: impl FnOnce(String) + Send + 'static,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> io::Result<()> {
    let address = if lan {
        Ipv4Addr::UNSPECIFIED
    } else {
        Ipv4Addr::LOCALHOST
    };
    let listener = TcpListener::bind((address, port)).await?;
    let actual_port = listener.local_addr()?.port();
    let (stop, mut closing) = watch::channel(false);
    let app = Arc::new(App {
        key: Uuid::new_v4().to_string(),
        admin: Uuid::new_v4().to_string(),
        lan,
        tmp: tempfile::Builder::new().prefix("rearena-").tempdir()?,
        files: Mutex::default(),
        feeds: Mutex::default(),
        studio: Mutex::default(),
        stopping: closing.clone(),
    });
    let url = format!("http://127.0.0.1:{actual_port}/?admin={}", app.admin);
    let weak = Arc::downgrade(&app);
    let _ = HOST.set(weak.clone());
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let Some(app) = weak.upgrade() else { break };
            lock(&app.feeds).retain(|_, f| f.received.elapsed() < FEED_TTL);
        }
    });
    let router = Router::new().fallback(handle).with_state(app);
    ready(url);
    let serving = axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        shutdown.await;
        stop.send_replace(true);
    });
    tokio::select! {
        result = serving => result,
        _ = async move {
            let _ = closing.changed().await;
            tokio::time::sleep(Duration::from_secs(2)).await;
        } => Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_ranges() {
        assert_eq!(byte_range("bytes=0-0", 10), Some((0, 0)));
        assert_eq!(byte_range("bytes=5-", 10), Some((5, 9)));
        assert_eq!(byte_range("bytes=8-20", 10), Some((8, 9)));
        assert_eq!(byte_range("bytes=-2", 10), Some((8, 9)));
        assert_eq!(byte_range("bytes=-20", 10), Some((0, 9)));
        for value in [
            "bytes=-0",
            "bytes=10-",
            "bytes=9-3",
            "bytes=0-1,4-5",
            "bytes=a-b",
        ] {
            assert_eq!(byte_range(value, 10), None);
        }
    }
}

fn host() -> Option<Arc<App>> {
    HOST.get()?.upgrade()
}
pub fn remote_key() -> String {
    crate::remote::key()
}
pub fn key() -> String {
    host().map(|a| a.key.clone()).unwrap_or_default()
}
pub fn sync_health() -> (bool, String) {
    let Some(app) = host() else {
        return (false, crate::i18n::t("Сервер недоступен").into());
    };
    let studio = lock(&app.studio);
    let activation = studio.live["activateAt"]
        .as_u64()
        .or_else(|| studio.live["start"].as_u64());
    let current = now();
    let mut total = 0;
    let mut missing = 0;
    let (mut worst, mut second, mut rtt, mut late) = (0, 0, 0, 0);
    for client in studio.clients.iter().filter(|c| !c.operator) {
        total += 1;
        let Some(s) = client
            .sync
            .as_ref()
            .filter(|s| current.saturating_sub(s.received) < 3000)
        else {
            missing += 1;
            continue;
        };
        if activation != s.activation && activation.is_some_and(|t| current > t.saturating_add(100))
        {
            missing += 1;
            continue;
        }
        rtt = rtt.max(s.rtt);
        late = late.max(s.late);
        let error = s.skew + s.drift.max(s.late);
        second = second.max(worst.min(error));
        worst = worst.max(error);
    }
    if total == 0 {
        return (true, crate::i18n::t("Нет сетевых экранов").into());
    }
    let estimate = worst + second;
    let mut status = crate::fmt_ui!(
        "Оценка ≈ {estimate} мс · RTT {rtt} мс · опоздание {late} мс",
        "{estimate}\u{1f}{rtt}\u{1f}{late}"
    );
    if missing > 0 {
        status = crate::fmt_ui!(
            "Нет данных {missing}/{total} · {status}",
            "{missing}\u{1f}{total}\u{1f}{status}"
        );
    }
    (missing == 0 && estimate <= 100 && rtt <= 100, status)
}
pub fn receivers() -> Vec<String> {
    let Some(a) = host() else { return vec![] };
    let studio = lock(&a.studio);
    studio
        .clients
        .iter()
        .filter(|c| !c.operator)
        .map(|c| format!("{} · {} / {}", c.label, c.play, c.stage))
        .collect()
}
struct Shared(Arc<Vec<u8>>);
impl AsRef<[u8]> for Shared {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}
pub fn send(scene: &Value, assets: &crate::project::Assets, prepare: bool) {
    if host().is_none() {
        return;
    }
    type Job = (Value, crate::project::Assets);
    static PENDING: Mutex<[Option<Job>; 2]> = Mutex::new([None, None]);
    static WAKE: std::sync::OnceLock<std::sync::mpsc::SyncSender<()>> = std::sync::OnceLock::new();
    let tx = WAKE.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let mut previous = Value::Null;
            while rx.recv().is_ok() {
                loop {
                    let Some((index, (mut scene, mut assets))) = lock(&PENDING)
                        .iter_mut()
                        .enumerate()
                        .find_map(|(i, j)| j.take().map(|job| (i, job)))
                    else {
                        break;
                    };
                    let Some(a) = host() else { return };
                    assets.extend(crate::canvas::text_assets(&mut scene));
                    if lock(&PENDING)[index].is_some() {
                        continue;
                    }
                    let prepare = index == 1;
                    let mut ids = std::collections::HashSet::new();
                    crate::project::references(&scene, &mut ids);
                    let mut files = lock(&a.files);
                    for id in ids {
                        if let (Ok(uuid), Some((mime, data))) =
                            (Uuid::parse_str(&id), assets.get(&id))
                        {
                            if let Ok(mime) = HeaderValue::from_str(mime) {
                                if !data.is_empty() {
                                    files.entry(uuid).or_insert_with(|| {
                                        Arc::new(Media {
                                            path: None,
                                            ram: Some(Bytes::from_owner(Shared(data.clone()))),
                                            mime,
                                            size: data.len() as u64,
                                        })
                                    });
                                }
                            }
                        }
                    }
                    drop(files);
                    let mut retained = std::collections::HashSet::new();
                    {
                        let mut studio = lock(&a.studio);
                        if !prepare {
                            previous = studio.live.take()
                        }
                        studio.publish(scene, prepare);
                        for s in [&studio.live, &studio.preload, &previous] {
                            crate::project::references(s, &mut retained)
                        }
                    }
                    lock(&a.files)
                        .retain(|k, v| v.ram.is_none() || retained.contains(&k.to_string()));
                }
            }
        });
        tx
    });
    lock(&PENDING)[prepare as usize] = Some((scene.clone(), assets.clone()));
    let _ = tx.try_send(());
}
pub fn stop_live(id: &str) {
    if let (Some(a), Ok(id)) = (host(), Uuid::parse_str(id)) {
        lock(&a.feeds).remove(&id);
    }
}
pub fn live_frame(id: &str, width: u32, height: u32, rgba: &[u8]) {
    let (Some(a), Ok(id)) = (host(), Uuid::parse_str(id)) else {
        return;
    };
    if !lock(&a.studio).clients.iter().any(|c| !c.operator) {
        return;
    }
    if lock(&a.feeds)
        .get(&id)
        .is_some_and(|f| f.received.elapsed() < Duration::from_millis(40))
    {
        return;
    }
    let Some(img) = image::RgbaImage::from_raw(width, height, rgba.to_vec()) else {
        return;
    };
    let mut img = image::DynamicImage::ImageRgba8(img);
    if width > 1280 || height > 720 {
        img = img.thumbnail(1280, 720)
    }
    let mut buf = Vec::new();
    if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 80)
        .encode_image(&img.to_rgb8())
        .is_ok()
    {
        lock(&a.feeds).insert(
            id,
            FeedFrame {
                jpeg: buf.into(),
                revision: Uuid::new_v4().to_string(),
                received: Instant::now(),
            },
        );
    }
}
