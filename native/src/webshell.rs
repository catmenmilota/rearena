//! One Win32 operator, one WebView2 instance per physical output. Window
//! ownership, menu commands and all monitor geometry stay on the UI thread.
use crate::{menus, Result};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::BTreeMap,
    path::PathBuf,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget},
    monitor::MonitorHandle,
    platform::{run_return::EventLoopExtRunReturn, windows::WindowExtWindows},
    window::{Fullscreen, Window, WindowBuilder},
};
use url::Url;
use wry::{NewWindowResponse, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};

enum Action {
    Checked(std::result::Result<Option<crate::update::Update>, ()>),
    Ipc(u64, Value),
    Command(&'static str),
}
type Proxy = EventLoopProxy<Action>;
type Target = EventLoopWindowTarget<Action>;
thread_local!(static COMMANDS: RefCell<Option<Proxy>> = const {RefCell::new(None)});
type Subclass = unsafe extern "system" fn(isize, u32, usize, isize, usize, usize) -> isize;
#[link(name = "comctl32")]
extern "system" {
    fn SetWindowSubclass(hwnd: isize, callback: Subclass, id: usize, data: usize) -> i32;
    fn RemoveWindowSubclass(hwnd: isize, callback: Subclass, id: usize) -> i32;
    fn DefSubclassProc(hwnd: isize, msg: u32, wp: usize, lp: isize) -> isize;
}
unsafe extern "system" fn menu_message(
    hwnd: isize,
    msg: u32,
    wp: usize,
    lp: isize,
    _: usize,
    _: usize,
) -> isize {
    if msg == 0x111 && lp == 0 {
        // WM_COMMAND sent directly by a native menu.
        if let Some(cmd) = menus::bar_command(wp & 0xffff) {
            COMMANDS.with(|cell| {
                if let Some(proxy) = cell.borrow().as_ref() {
                    let _ = proxy.send_event(Action::Command(cmd));
                }
            });
            return 0;
        }
    }
    DefSubclassProc(hwnd, msg, wp, lp)
}

fn monitor_id(m: &MonitorHandle) -> String {
    m.name()
        .unwrap_or_else(|| format!("{},{}", m.position().x, m.position().y))
}
fn monitors(w: &Window) -> Vec<MonitorHandle> {
    let mut list: Vec<_> = w.available_monitors().collect();
    let primary = w.primary_monitor().as_ref().map(monitor_id);
    list.sort_by_key(|m| {
        (
            Some(monitor_id(m)) != primary,
            m.position().x,
            m.position().y,
        )
    });
    list
}
struct Page {
    web: WebView, // drop WebView before its host window
    window: Window,
    route: String,
    monitor: Option<String>,
}
impl Page {
    fn script(&self, js: &str) {
        let _ = self.web.evaluate_script(js);
    }
    fn presentation(&self) {
        self.script(&format!(
            "window.setPresentation?.({})",
            self.monitor.is_some()
        ));
    }
    fn assign(&mut self, monitor: Option<MonitorHandle>) {
        self.monitor = monitor.as_ref().map(monitor_id);
        if self.window.fullscreen().is_some() {
            self.window.set_fullscreen(None)
        }
        if let Some(m) = monitor {
            self.window
                .set_fullscreen(Some(Fullscreen::Borderless(Some(m))));
        }
        self.presentation();
    }
}

struct Browser {
    context: WebContext,
    proxy: Proxy,
    smoke: bool,
}
impl Browser {
    fn page(
        &mut self,
        target: &Target,
        id: u64,
        url: Url,
        display: Option<MonitorHandle>,
    ) -> Result<Page> {
        let operator = id == 0;
        let window = WindowBuilder::new()
            .with_title(if operator {
                "ReArena Studio"
            } else {
                "ReArena · Output"
            })
            .with_inner_size(if operator {
                LogicalSize::new(1450., 900.)
            } else {
                LogicalSize::new(960., 540.)
            })
            .with_maximized(operator && !self.smoke)
            .with_visible(false)
            .with_focused(!self.smoke)
            .build(target)?;
        let native_menu = operator
            && unsafe { SetWindowSubclass(window.hwnd(), menu_message, 1, 0) != 0 }
            && menus::attach(window.hwnd());
        let initial = operator
            && crate::projects::SETTINGS
                .get()
                .and_then(|s| s.initial.as_ref())
                .is_some_and(|p| p.is_file());
        let config = json!({"operator":operator,"nativeMenu":native_menu,"initial":initial,"lang":crate::i18n::code()});
        let script = format!(
            "if(window===window.top){{window.rearena={config};\n{}\n{}\n}}",
            include_str!("../../desktop.js"),
            if self.smoke {
                include_str!("smoke.js")
            } else {
                ""
            }
        );
        let proxy = self.proxy.clone();
        let authority = url[url::Position::BeforeHost..url::Position::AfterPort].to_owned();
        let page_url = url.to_string();
        let web=WebViewBuilder::new_with_web_context(&mut self.context)
            .with_background_color(if operator{(25,27,30,255)}else{(0,0,0,255)})
            .with_autoplay(true)
            .with_hotkeys_zoom(false)
            .with_browser_accelerator_keys(false)
            .with_default_context_menus(false)
            .with_additional_browser_args("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --autoplay-policy=no-user-gesture-required")
            .with_initialization_script(script)
            .with_navigation_handler(move |href|href==page_url)
            .with_new_window_req_handler(|_,_|NewWindowResponse::Deny)
            .with_ipc_handler(move|req|{
                if req.uri().authority().map(|a|a.as_str())!=Some(authority.as_str())||req.body().len()>65536{return}
                if let Ok(msg)=serde_json::from_str::<Value>(req.body()){
                    let _=proxy.send_event(Action::Ipc(id,msg));
                }
            })
            .with_url(url.as_str())
            .build(&window)?;
        let route = url
            .query_pairs()
            .filter(|(k, _)| matches!(k.as_ref(), "out" | "tile" | "engine" | "bezel"))
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        let mut page = Page {
            web,
            window,
            route,
            monitor: None,
        };
        if display.is_some() {
            page.assign(display)
        }
        if !self.smoke {
            page.window.set_visible(true)
        }
        Ok(page)
    }
}

fn output_url(base: &Url, input: &str) -> Result<Url> {
    let url = Url::parse(input)?;
    let key = crate::server::key();
    if key.is_empty()
        || url.origin() != base.origin()
        || url.path() != "/"
        || url.query_pairs().any(|(k, _)| k == "admin")
        || !url.query_pairs().any(|(k, v)| k == "key" && v == key)
    {
        return Err("Invalid output address".into());
    }
    Ok(url)
}

struct Host {
    editor: Page,
    pages: BTreeMap<u64, Page>,
    browser: Browser,
    next: u64,
    url: Url,
    badges: Vec<Badge>,
    identify_until: Option<Instant>,
    editor_ok: bool,
    viewer_ok: bool,
    mode: String,
    selected: bool,
}
impl Host {
    fn refresh(&mut self, warning: &str) {
        let screens = monitors(&self.editor.window);
        let owner = self
            .editor
            .window
            .current_monitor()
            .as_ref()
            .map(monitor_id);
        self.pages.retain(|_, p| {
            p.monitor
                .as_ref()
                .is_none_or(|id| screens.iter().any(|m| monitor_id(m) == *id))
        });
        let screens:Vec<_>=screens.iter().enumerate().map(|(i,m)|{
            let id=monitor_id(m);
            json!({"id":id,"operator":owner.as_ref()==Some(&id),"label":format!("{} · {}",i+1,id.trim_start_matches(r"\\.\")),
                "left":m.position().x,"top":m.position().y,"width":m.size().width,"height":m.size().height})
        }).collect();
        let windows:Vec<_>=self.pages.iter().map(|(id,p)|{
            json!({"id":id,"monitor":p.monitor.clone().or_else(||p.window.current_monitor().as_ref().map(monitor_id)),
                "route":p.route,"full":p.monitor.is_some()})
        }).collect();
        let snapshot = json!({"screens":screens,"windows":windows,"warning":warning});
        self.editor
            .script(&format!("window.setDisplays?.({snapshot})"));
    }
    fn target(&self, id: u64, requested: Option<&str>) -> Result<Option<MonitorHandle>> {
        let Some(name) = requested.filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        if self
            .pages
            .iter()
            .any(|(&n, p)| n != id && p.monitor.as_deref() == Some(name))
        {
            return Err("Этот монитор уже занят".into());
        }
        let m = monitors(&self.editor.window)
            .into_iter()
            .find(|m| monitor_id(m) == name)
            .ok_or("Монитор отключён")?;
        Ok(Some(m))
    }
    fn command(&self, cmd: &str) {
        if cmd == "help" {
            if let Some(path) = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|p| p.join("Guide.html")))
                .filter(|p| p.is_file())
            {
                let _ = std::process::Command::new("explorer.exe").arg(path).spawn();
            } else {
                rfd::MessageDialog::new()
                    .set_title("ReArena")
                    .set_description(crate::i18n::raw("Поместите Guide.html рядом с программой"))
                    .show();
            }
        } else {
            self.editor
                .script(&format!("window.rearenaCommand?.({})", json!(cmd)));
        }
    }
    fn ipc(&mut self, id: u64, msg: Value, target: &Target) -> Result<bool> {
        let kind = msg["type"].as_str().unwrap_or("");
        if self.browser.smoke {
            match kind {
                "failure" => {
                    return Err(msg["reason"]
                        .as_str()
                        .unwrap_or("Smoke failed")
                        .to_owned()
                        .into())
                }
                "editor-ok" if id == 0 => {
                    self.editor_ok = true;
                    println!("editor-ok {}", msg["engine"]);
                }
                "viewer-ok" if id > 0 => {
                    self.viewer_ok = true;
                    println!("viewer-ok {}", msg["engine"]);
                }
                _ => {}
            }
            if self.editor_ok && self.viewer_ok {
                return Ok(true);
            }
        }
        if id != 0 {
            let Some(p) = self.pages.get(&id) else {
                return Ok(false);
            };
            match kind {
                "ready" => p.presentation(),
                "fullscreen" | "windowed" => {
                    let requested = if kind == "fullscreen" {
                        p.window.current_monitor().as_ref().map(monitor_id)
                    } else {
                        None
                    };
                    let m = self.target(id, requested.as_deref())?;
                    if let Some(p) = self.pages.get_mut(&id) {
                        p.assign(m)
                    }
                    self.refresh("");
                }
                _ => {}
            }
            return Ok(false);
        }
        let n = msg["id"].as_u64().unwrap_or(0);
        match kind {
            "close" => return Ok(true),
            "confirm-close" => {
                let answer = rfd::MessageDialog::new()
                    .set_title("ReArena Studio")
                    .set_description(crate::i18n::raw("Продолжить без сохранения проекта?"))
                    .set_buttons(rfd::MessageButtons::YesNo)
                    .set_parent(&self.editor.window)
                    .show();
                return Ok(answer == rfd::MessageDialogResult::Yes);
            }
            "menu-state" => {
                self.mode = msg["mode"].as_str().unwrap_or("home").to_owned();
                self.selected = msg["selected"] == true;
                menus::update(self.editor.window.hwnd(), &self.mode, self.selected);
            }
            "language" => {
                if let Some(code) = msg["lang"]
                    .as_str()
                    .filter(|s| matches!(*s, "ru" | "en" | "fr" | "es" | "zh" | "ar"))
                {
                    crate::i18n::select(code);
                    if menus::attach(self.editor.window.hwnd()) {
                        menus::update(self.editor.window.hwnd(), &self.mode, self.selected);
                    }
                }
            }
            "context" => {
                if let Some(cmd) = menus::popup(
                    msg["target"].as_str().unwrap_or(""),
                    msg["selected"] == true,
                ) {
                    self.command(cmd)
                }
            }
            "help" => self.command("help"),
            "identify" => {
                self.badges = monitors(&self.editor.window)
                    .iter()
                    .enumerate()
                    .filter_map(|(i, m)| Badge::new(i + 1, m))
                    .collect();
                self.identify_until = Some(Instant::now() + Duration::from_secs(3));
            }
            "open" => {
                let url = output_url(&self.url, msg["url"].as_str().unwrap_or(""))?;
                let monitor = self.target(self.next, msg["monitor"].as_str())?;
                let page = self.browser.page(target, self.next, url, monitor)?;
                self.pages.insert(self.next, page);
                self.next += 1;
                self.refresh("");
            }
            "dismiss" => {
                self.pages.remove(&n);
                self.refresh("");
            }
            "move" => {
                let monitor = self.target(n, msg["monitor"].as_str())?;
                if let Some(p) = self.pages.get_mut(&n) {
                    p.assign(monitor)
                }
                self.refresh("");
            }
            "calibration" => {
                if let Some(mode) = msg["mode"]
                    .as_str()
                    .filter(|v| matches!(*v, "" | "grid" | "clock"))
                {
                    let js = format!("window.setCalibration?.({})", json!(mode));
                    for page in self.pages.values() {
                        page.script(&js)
                    }
                }
            }
            "displays" => self.refresh(""),
            _ => {}
        }
        Ok(false)
    }
}

pub fn run(url: String, smoke: bool) -> Result<()> {
    let url = Url::parse(&url)?;
    let mut event_loop = EventLoopBuilder::<Action>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    COMMANDS.with(|cell| *cell.borrow_mut() = Some(proxy.clone()));
    let directory = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("ReArena")
        .join("WebView2");
    std::fs::create_dir_all(&directory)?;
    let mut browser = Browser {
        context: WebContext::new(Some(directory)),
        proxy,
        smoke,
    };
    let editor = browser.page(&event_loop, 0, url.clone(), None)?;
    let mut host = Host {
        editor,
        pages: BTreeMap::new(),
        browser,
        url,
        next: 1,
        badges: vec![],
        identify_until: None,
        editor_ok: false,
        viewer_ok: false,
        mode: "home".into(),
        selected: false,
    };
    let mut failure = None;
    let mut updater = if smoke { None } else { crate::update::Updater::new() };
    let deadline = Instant::now() + Duration::from_secs(60);
    let mut refresh = Instant::now() + Duration::from_secs(3);
    event_loop.run_return(|event,target,flow|{
        if matches!(*flow,ControlFlow::ExitWithCode(_)){return}
        let mut quit=false;
        let mut notify=false;
        match event{
            Event::UserEvent(Action::Checked(result))=>{
                if let Some(u)=&mut updater {
                    u.busy=false;
                    u.status=match result {
                        Ok(Some(update))=>{u.ready=Some(update);"ready"},
                        Ok(None)=>"current",
                        Err(())=>"error"
                    };
                    notify=true;
                }
            }
            Event::UserEvent(Action::Ipc(0,msg)) if msg["type"]=="updates"=>{
                if let Some(u)=&mut updater {
                    if let Some(enabled)=msg["enabled"].as_bool(){u.toggle(enabled)}
                    if msg["check"]==true || (msg["init"]==true && u.status=="idle") {
                        let proxy=host.browser.proxy.clone();
                        u.check(move|result|{let _=proxy.send_event(Action::Checked(result));});
                    }
                    notify=true;
                }
            }
            Event::UserEvent(Action::Command(cmd))=>host.command(cmd),
            Event::UserEvent(Action::Ipc(id,msg))=>{
              let normal_close=id==0 && msg["type"]=="close";
              match host.ipc(id,msg,target){
                Ok(stop)=>{
                    quit=stop;
                    if stop && normal_close {
                        if let Some(u)=&updater {u.install_on_exit()}
                    }
                },
                Err(err) if smoke=>{failure=Some(err);quit=true}
                Err(err)=>host.refresh(&err.to_string())
              }
            },
            Event::WindowEvent{event:WindowEvent::CloseRequested,window_id,..}=>{
                if window_id==host.editor.window.id(){
                    let js="if(window.requestStudioClose){window.requestStudioClose()}else{window.ipc.postMessage(JSON.stringify({type:'close'}))}";
                    if host.editor.web.evaluate_script(js).is_err(){quit=true}
                }else{
                    host.pages.retain(|_,p|p.window.id()!=window_id);
                    host.refresh("");
                }
            }
            _=>{}
        }
        if notify {
            if let Some(u)=&updater {
                let state=json!({"enabled":u.enabled,"status":u.status,"version":u.ready.as_ref().map(|r|&r.version)});
                host.editor.script(&format!("window.rearenaUpdate?.({state})"));
            }
        }
        let now=Instant::now();
        if smoke&&now>=deadline{
            failure=Some("WebView smoke timeout".into());
            quit=true;
        }
        if host.identify_until.is_some_and(|time|time<=now){
            host.badges.clear();host.identify_until=None;
        }
        if now>=refresh{
            if !host.pages.is_empty(){host.refresh("")}
            refresh=now+Duration::from_secs(3);
        }
        if quit{*flow=ControlFlow::Exit}else{
            *flow=ControlFlow::WaitUntil(host.identify_until.unwrap_or(refresh).min(refresh));
        }
    });
    unsafe {
        RemoveWindowSubclass(host.editor.window.hwnd(), menu_message, 1);
    }
    COMMANDS.with(|cell| *cell.borrow_mut() = None);
    if let Some(err) = failure {
        return Err(err);
    }
    Ok(())
}

// Short-lived, non-activating top-level labels avoid a second browser process
// for identification. Physical positions include monitors left of the origin.
#[link(name = "user32")]
extern "system" {
    fn CreateWindowExW(
        ex: u32,
        class: *const u16,
        name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        parent: isize,
        menu: isize,
        instance: isize,
        param: usize,
    ) -> isize;
    fn SendMessageW(w: isize, msg: u32, wp: usize, lp: isize) -> isize;
    fn DestroyWindow(w: isize) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateFontW(
        height: i32,
        width: i32,
        angle: i32,
        orient: i32,
        weight: i32,
        italic: u32,
        line: u32,
        strike: u32,
        charset: u32,
        precision: u32,
        clip: u32,
        quality: u32,
        pitch: u32,
        name: *const u16,
    ) -> isize;
    fn DeleteObject(handle: *mut std::ffi::c_void) -> i32;
}
struct Badge(isize, isize);
impl Badge {
    fn new(index: usize, m: &MonitorHandle) -> Option<Self> {
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
        let w = m.size().width as i32;
        let h = m.size().height as i32;
        let edge = (w.min(h) / 4).clamp(96, 520);
        unsafe {
            let hwnd = CreateWindowExW(
                0x08000088,
                wide("STATIC").as_ptr(),
                wide(&index.to_string()).as_ptr(),
                0x90000201,
                m.position().x + (w - edge) / 2,
                m.position().y + (h - edge) / 2,
                edge,
                edge,
                0,
                0,
                0,
                0,
            );
            if hwnd == 0 {
                return None;
            }
            let font = CreateFontW(
                -edge / 2,
                0,
                0,
                0,
                800,
                0,
                0,
                0,
                1,
                0,
                0,
                4,
                0,
                wide("Segoe UI").as_ptr(),
            );
            SendMessageW(hwnd, 0x30, font as usize, 1);
            Some(Self(hwnd, font))
        }
    }
}
impl Drop for Badge {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
            DeleteObject(self.1 as *mut std::ffi::c_void);
        }
    }
}
