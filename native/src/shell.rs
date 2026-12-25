mod transport;
use crate::{
    animation::{self, Timeline},
    canvas::{self, Canvas},
    media::{self, Media},
    menus,
    model::{self, Air},
    outputs::Outputs,
    overview::Overview,
    project::*,
    server,
};
use egui::{self, vec2, Color32 as C, Context, Key, RichText as R, TextureId, Ui};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::HashSet,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::{mpsc, Arc},
    time::Duration,
};
const BLUE: C = C::from_rgb(99, 184, 255);
const PANEL: C = C::from_rgb(39, 41, 45);
const BG: C = C::from_rgb(27, 29, 32);
const GREEN: C = C::from_rgb(115, 219, 168);
const RED: C = C::from_rgb(255, 118, 100);
#[derive(Default, Clone, Copy, PartialEq)]
enum Mode {
    #[default]
    Home,
    Edit,
    Show,
}
#[derive(Clone, Copy, PartialEq)]
enum Target {
    Add,
    Replace,
    Step(usize, usize, usize),
    Live(usize, Option<usize>),
    Library,
}
enum Job {
    Open(PathBuf, Result<(Value, Assets), String>),
    Save(Result<(), String>, u64),
    Import(
        Target,
        Result<Vec<(String, Vec<(String, Vec<u8>)>, bool)>, String>,
    ),
    Devices(Vec<String>, Vec<String>),
}
#[derive(Default)]
struct History {
    base: Value,
    undo: Vec<Value>,
    redo: Vec<Value>,
    pending: bool,
}
struct MonitorAudio {
    child: Child,
    title: String,
}
impl Drop for MonitorAudio {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
struct Studio {
    search: String,
    p: Value,
    assets: Assets,
    si: usize,
    oi: usize,
    li: usize,
    qi: usize,
    mode: Mode,
    history: History,
    clipboard: Option<Value>,
    dirty: bool,
    revision: u64,
    air: Air,
    media: RefCell<Media>,
    canvas: Canvas,
    tl: Timeline,
    outputs: Outputs,
    overview: Overview,
    all: bool,
    ports: bool,
    lan: bool,
    port: u16,
    playing: bool,
    time: f32,
    import_guard: Option<Value>,
    status: String,
    tx: mpsc::Sender<Job>,
    rx: mpsc::Receiver<Job>,
    busy: bool,
    source: Option<Target>,
    library: Vec<Value>,
    devices: (Vec<String>, Vec<String>),
    active: HashSet<String>,
    audio: Vec<MonitorAudio>,
    smoke: bool,
    frame: usize,
    closing: bool,
    confirm: Option<String>,
    preload: bool,
    shots: Option<PathBuf>,
    shot: usize,
}
fn style(ctx: &Context) {
    let mut style = egui::Style::default();
    let mut v = egui::Visuals::dark();
    v.panel_fill = PANEL;
    v.window_fill = PANEL;
    v.faint_bg_color = BG;
    v.extreme_bg_color = C::from_rgb(28, 30, 34);
    v.selection.bg_fill = C::from_rgb(40, 79, 115);
    v.selection.stroke = egui::Stroke::new(1_f32, BLUE);
    v.override_text_color = Some(C::from_rgb(226, 229, 234));
    v.window_corner_radius = egui::CornerRadius::same(4);
    v.widgets.inactive.bg_fill = C::from_rgb(54, 57, 62);
    v.widgets.inactive.weak_bg_fill = v.widgets.inactive.bg_fill;
    v.widgets.hovered.weak_bg_fill = C::from_rgb(66, 83, 100);
    v.widgets.active.weak_bg_fill = C::from_rgb(44, 95, 142);
    for state in [
        &mut v.widgets.inactive,
        &mut v.widgets.hovered,
        &mut v.widgets.active,
    ] {
        state.corner_radius = egui::CornerRadius::same(2);
    }
    style.visuals = v;
    style.spacing.item_spacing = vec2(5., 5.);
    style.spacing.button_padding = vec2(8., 5.);
    style.spacing.interact_size.y = 24.;
    style.spacing.text_edit_width = 140.;
    ctx.set_theme(egui::Theme::Dark);
    ctx.set_style_of(egui::Theme::Light, style.clone());
    ctx.set_style_of(egui::Theme::Dark, style);
    let mut fonts = egui::FontDefinitions::default();
    if let Ok(bytes) = std::fs::read("C:/Windows/Fonts/segoeui.ttf") {
        fonts
            .font_data
            .insert("Segoe".into(), egui::FontData::from_owned(bytes).into());
        fonts
            .families
            .get_mut(&egui::FontFamily::Proportional)
            .unwrap()
            .insert(0, "Segoe".into());
        if let Ok(bytes) = std::fs::read("C:/Windows/Fonts/seguisym.ttf") {
            fonts
                .font_data
                .insert("Symbols".into(), egui::FontData::from_owned(bytes).into());
            for family in fonts.families.values_mut() {
                family.push("Symbols".into());
            }
        }
        for (name, path) in [("CJK", "msyh.ttc"), ("Arabic", "arial.ttf")] {
            if let Ok(bytes) = std::fs::read(format!("C:/Windows/Fonts/{path}")) {
                fonts
                    .font_data
                    .insert(name.into(), egui::FontData::from_owned(bytes).into());
                for family in fonts.families.values_mut() {
                    family.push(name.into());
                }
            }
        }
        ctx.set_fonts(fonts)
    }
}
pub fn run(url: String, lan: bool, path: Option<PathBuf>, smoke: bool) -> crate::Result<()> {
    let port = url::Url::parse(&url)?.port().unwrap_or(80);
    let shots = if smoke {
        std::env::var_os("REARENA_SHOTS").map(PathBuf::from)
    } else {
        None
    };
    let mut view = egui::ViewportBuilder::default()
        .with_inner_size([1440., 900.])
        .with_min_inner_size([1024., 680.])
        .with_maximized(!smoke);
    if smoke {
        view = view.with_position([-12000., -12000.]).with_active(false)
    }
    if let Ok(icon) = eframe::icon_data::from_png_bytes(include_bytes!("../../native/rearena.ico"))
    {
        view = view.with_icon(icon)
    }
    let mut options = eframe::NativeOptions {
        renderer: eframe::Renderer::Wgpu,
        viewport: view,
        persist_window: false,
        ..Default::default()
    };
    let (tx, rx) = mpsc::channel();
    let (p, assets) = if let Some(path) = &path {
        load(path)?
    } else {
        (demo(), Assets::new())
    };
    let mode = if path.is_some() || smoke {
        Mode::Edit
    } else {
        Mode::Home
    };
    let mut app = Studio {
        search: String::new(),
        history: History {
            base: p.clone(),
            ..Default::default()
        },
        p,
        assets,
        mode,
        si: 0,
        li: 1,
        oi: 0,
        qi: 0,
        air: Air::default(),
        media: Default::default(),
        canvas: Default::default(),
        tl: Default::default(),
        outputs: Default::default(),
        overview: Default::default(),
        all: false,
        ports: false,
        lan,
        port,
        playing: false,
        time: 1.2,
        import_guard: None,
        status: String::new(),
        tx,
        rx,
        busy: false,
        source: None,
        library: vec![],
        devices: Default::default(),
        active: Default::default(),
        audio: vec![],
        smoke,
        frame: 0,
        closing: false,
        confirm: None,
        preload: false,
        shots,
        shot: 0,
        clipboard: None,
        dirty: false,
        revision: 0,
    };
    app.clamp();
    if smoke {
        let tmp = tempfile::tempdir()?;
        let test = tmp.path().join("test.arena");
        save(&test, &app.p, &app.assets)?;
        let (check, _) = load(&test)?;
        if check != app.p {
            return Err(crate::i18n::t("Ошибка сериализации").into());
        }
    }
    if let eframe::egui_wgpu::WgpuSetup::CreateNew(setup) = &mut options.wgpu_options.wgpu_setup {
        let default = setup.device_descriptor.clone();
        setup.device_descriptor = Arc::new(move |adapter| {
            let mut device = default(adapter);
            device.required_limits.max_texture_dimension_2d =
                adapter.limits().max_texture_dimension_2d.min(16384);
            device
        });
    }
    eframe::run_native(
        "ReArena Studio",
        options,
        Box::new(move |cc| {
            let state = cc
                .wgpu_render_state
                .as_ref()
                .ok_or(crate::i18n::t("wgpu недоступен"))?;
            if smoke {
                println!("Native GPU: {:?}", state.adapter.get_info().backend)
            }
            style(&cc.egui_ctx);
            Ok(Box::new(app))
        }),
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
fn texture<'a>(
    ctx: &'a Context,
    media: &'a RefCell<Media>,
    assets: &'a Assets,
    active: &'a HashSet<String>,
    slot: &'static str,
) -> impl Fn(&Value, f32) -> Option<TextureId> + 'a {
    move |layer, t| {
        let kind = text(&layer["kind"]);
        let mut time = if kind == "video" && slot == "live" {
            transport::clock(layer, t, server::now()).0
        } else {
            t
        };
        let id = match kind {
            "live" => text(&layer["feedId"]),
            "playlist" => {
                let items = list(&layer["items"]);
                let mut item = items.first()?;
                if let Some(idx) = layer["slide"].as_u64() {
                    item = items.get(idx as usize)?;
                    time = 0.;
                } else {
                    let total: f32 = items.iter().map(|x| num(&x["duration"])).sum();
                    if layer["loop"] == true && total > 0. {
                        time %= total
                    }
                    for i in items {
                        item = i;
                        let d = num(&i["duration"]);
                        if time < d {
                            break;
                        }
                        if !std::ptr::eq(i, items.last()?) {
                            time -= d
                        }
                    }
                }
                text(&item["asset"])
            }
            _ => text(&layer["asset"]),
        };
        if id.is_empty() {
            return None;
        }
        let mut m = media.borrow_mut();
        let empty = Arc::new(vec![]);
        let (mime, data) = if kind == "live" {
            if !active.contains(id) {
                return None;
            }
            ("video/live", &empty)
        } else {
            let (mime, data) = assets.get(id)?;
            (mime.as_str(), data)
        };
        if mime.starts_with("video/") {
            let mut desc = layer.clone();
            desc["_slot"] = json!(format!(
                "{slot}/{}",
                layer["linkId"].as_str().unwrap_or(text(&layer["id"]))
            ));
            desc["_onAir"] = json!(slot == "live");
            m.texture(ctx, id, mime, data, time, &desc)
        } else {
            m.texture(ctx, id, mime, data, time, layer)
        }
    }
}
fn preview(
    ui: &mut Ui,
    area: egui::Rect,
    s: &Value,
    t: f32,
    tex: &impl Fn(&Value, f32) -> Option<TextureId>,
) {
    ui.painter().rect_filled(area, 0., C::BLACK);
    if !s.is_object() {
        return;
    }
    let size = vec2(num(&s["w"]), num(&s["h"]));
    let k = (area.size() / size).min_elem();
    canvas::paint(
        ui,
        egui::Rect::from_center_size(area.center(), size * k),
        s,
        t,
        tex,
        false,
    )
}
fn input(ui: &mut Ui, v: &mut Value) -> bool {
    let mut value = text(v).to_owned();
    let change = ui
        .add(egui::TextEdit::singleline(&mut value).desired_width(ui.available_width()))
        .changed();
    if change {
        *v = json!(value)
    }
    change
}
fn check(ui: &mut Ui, v: &mut Value, label: &str) -> bool {
    let mut b = *v == true;
    let change = ui.checkbox(&mut b, label).changed();
    if change {
        *v = json!(b)
    }
    change
}
fn color(ui: &mut Ui, v: &mut Value) -> bool {
    let mut rgb = u32::from_str_radix(text(v).trim_start_matches('#'), 16)
        .unwrap_or(0xffffff)
        .to_be_bytes();
    let mut c = [rgb[1], rgb[2], rgb[3]];
    let change = ui.color_edit_button_srgb(&mut c).changed();
    if change {
        rgb[1..].copy_from_slice(&c);
        *v = json!(format!("#{:06x}", u32::from_be_bytes(rgb)))
    }
    change
}
fn section(ui: &mut Ui, title: &str) {
    ui.add_space(3.);
    ui.label(R::new(title).strong().color(C::WHITE));
    ui.separator();
}
fn button(ui: &mut Ui, label: &str, active: bool) -> egui::Response {
    ui.add(egui::Button::new(label).selected(active))
}
fn row(ui: &mut Ui, label: &str, active: bool) -> egui::Response {
    ui.add_sized(
        [ui.available_width(), 29.],
        egui::Button::new(label).selected(active).truncate(),
    )
}
fn primary(ui: &mut Ui, label: &str, c: C) -> bool {
    ui.add(egui::Button::new(R::new(label).strong().color(BG)).fill(c))
        .clicked()
}
impl Studio {
    fn clamp(&mut self) {
        self.si = self.si.min(list(&self.p["scenes"]).len().saturating_sub(1));
        self.oi = self.oi.min(
            list(&self.p["scenes"][self.si]["screens"])
                .len()
                .saturating_sub(1),
        );
        self.li = self
            .li
            .min(list(&self.screen()["layers"]).len().saturating_sub(1));
        self.qi = self.qi.min(list(&self.p["cues"]).len().saturating_sub(1));
        self.time = self.time.min(num(&self.p["scenes"][self.si]["duration"]));
    }
    fn screen(&self) -> &Value {
        &self.p["scenes"][self.si]["screens"][self.oi]
    }
    fn layer(&self) -> &Value {
        &self.screen()["layers"][self.li]
    }
    fn touch(&mut self) {
        self.dirty = true;
        self.history.pending = true;
        self.revision += 1;
        self.preload = true
    }
    fn commit(&mut self) {
        if !self.history.pending {
            return;
        }
        self.history.pending = false;
        if self.history.base == self.p {
            return;
        }
        self.history
            .undo
            .push(std::mem::replace(&mut self.history.base, self.p.clone()));
        if self.history.undo.len() > 60 {
            self.history.undo.remove(0);
        }
        self.history.redo.clear()
    }
    fn undo(&mut self, redo: bool) {
        self.commit();
        let h = &mut self.history;
        let (from, to) = if redo {
            (&mut h.redo, &mut h.undo)
        } else {
            (&mut h.undo, &mut h.redo)
        };
        if let Some(p) = from.pop() {
            to.push(std::mem::replace(&mut self.p, p));
            h.base = self.p.clone();
            self.clamp();
            self.dirty = true;
            self.preload = true;
            self.revision += 1;
        }
    }
    fn enter(&mut self, p: Value, assets: Assets) {
        self.air.go(Value::Null, &self.assets);
        self.air.stage(Value::Null, &self.assets);
        self.import_guard = None;
        self.p = p;
        self.assets = assets;
        self.history = History {
            base: self.p.clone(),
            ..Default::default()
        };
        self.dirty = false;
        self.library.clear();
        self.active.clear();
        self.audio.clear();
        self.clipboard = None;
        self.si = 0;
        self.oi = 0;
        self.li = 0;
        self.qi = 0;
        self.time = 0.;
        self.playing = false;
        self.all = false;
        self.mode = Mode::Edit;
        self.canvas = Canvas::default();
        self.tl = Timeline::default();
        self.media = Default::default();
    }
}
mod editor;
mod operator;
mod sources;

impl Studio {
    fn num_outputs(&self) -> usize {
        list(&self.p["scenes"])
            .iter()
            .map(|sc| list(&sc["screens"]).len())
            .max()
            .unwrap_or(1)
            .max(list(&self.air.live["screens"]).len())
    }
    fn open_sources(&mut self, target: Target) {
        self.source = Some(target);
        self.devices()
    }
    fn command(&mut self, a: &str) {
        if a.is_empty() {
            return;
        }
        if matches!(a, "open" | "new" | "demo" | "quit") && self.dirty {
            self.confirm = Some(a.into());
            return;
        }
        match a {
            "quit" => self.closing = true,
            "new" => self.enter(new(), Assets::new()),
            "demo" => {
                self.enter(demo(), Assets::new());
                self.li = 1;
                self.time = 1.2
            }
            "open" if !self.busy => {
                self.busy = true;
                let tx = self.tx.clone();
                std::thread::spawn(move || {
                    let path = rfd::FileDialog::new()
                        .add_filter(crate::i18n::t("Проект ReArena"), &["arena"])
                        .pick_file();
                    let result = if let Some(path) = path {
                        let p = load(&path);
                        Job::Open(path, p)
                    } else {
                        Job::Open(
                            PathBuf::new(),
                            Err(crate::i18n::t("Открытие отменено").into()),
                        )
                    };
                    let _ = tx.send(result);
                });
            }
            "save" if !self.busy => {
                self.busy = true;
                let tx = self.tx.clone();
                let p = self.p.clone();
                let assets = self.assets.clone();
                let revision = self.revision;
                std::thread::spawn(move || {
                    let path = rfd::FileDialog::new()
                        .set_title(crate::i18n::t("Сохранить проект"))
                        .set_file_name(crate::i18n::t("Проект.arena"))
                        .add_filter(crate::i18n::t("Проект ReArena"), &["arena"])
                        .save_file();
                    let result = path
                        .ok_or_else(|| crate::i18n::t("Сохранение отменено").to_owned())
                        .and_then(|path| save(&path, &p, &assets));
                    let _ = tx.send(Job::Save(result, revision));
                });
            }
            "open" | "save" => self.status = crate::i18n::t("Дождитесь завершения операции").into(),
            "help" => {
                if let Ok(exe) = std::env::current_exe() {
                    let path = exe.with_file_name("Guide.html");
                    if path.exists() {
                        let _ = Command::new("explorer.exe").arg(path).spawn();
                    } else {
                        self.status =
                            crate::i18n::t("Поместите Guide.html рядом с программой").into()
                    }
                }
            }
            "home" => {
                self.mode = Mode::Home;
                self.playing = false
            }
            "edit" => {
                self.mode = Mode::Edit;
                self.clamp()
            }
            "show" => {
                self.mode = Mode::Show;
                self.playing = false;
                self.preload = true
            }
            "outputs" => self.ports = !self.ports,
            "sceneLive" => {
                self.outputs.stop_test();
                let sc = model::clean(self.p["scenes"][self.si].clone());
                self.status = crate::fmt_ui!(
                    "В эфире · {} · экранов {}",
                    "{}\u{1f}{}",
                    text(&sc["name"]),
                    list(&sc["screens"]).len()
                );
                self.air.go(sc, &self.assets);
                if self.outputs.count() == 0 && server::receivers().is_empty() {
                    self.ports = true
                }
            }
            "go" => self.take(false),
            "exit" => self.take(true),
            "black" => {
                self.outputs.stop_test();
                self.air.go(Value::Null, &self.assets)
            }
            "prev" => {
                self.qi = self.qi.saturating_sub(1);
                self.preload = true
            }
            "next" => {
                self.qi = (self.qi + 1).min(list(&self.p["cues"]).len().saturating_sub(1));
                self.preload = true
            }
            "slide-prev" | "slide-next" => {
                let mut changed = false;
                if let Some(screens) = self.air.live["screens"].as_array_mut() {
                    for s in screens {
                        for l in s["layers"].as_array_mut().unwrap() {
                            if let Some(i) = l["slide"].as_u64() {
                                let last = list(&l["items"]).len().saturating_sub(1) as u64;
                                l["slide"] = json!(if a == "slide-next" {
                                    (i + 1).min(last)
                                } else {
                                    i.saturating_sub(1)
                                });
                                changed = true
                            }
                        }
                    }
                }
                if changed {
                    self.air.update(&self.assets)
                }
            }
            "undo" | "redo" => self.undo(a == "redo"),
            "sources" => self.open_sources(Target::Add),
            "replace" => self.open_sources(Target::Replace),
            "media" => self.pick(Target::Add),
            "overview" => {
                self.playing = false;
                self.all = !self.all;
                self.overview.close = false;
                self.clamp()
            }
            "guides" => self.canvas.guides = !self.canvas.guides,
            "guideClear" => {
                self.p["scenes"][self.si]["screens"][self.oi]["guides"] = json!([]);
                self.canvas = Canvas::default();
                self.touch()
            }
            "comment" => self.canvas.comment = !self.canvas.comment,
            "transform" => {
                self.playing = false;
                self.canvas.transform()
            }
            "moveTool" | "handTool" => self.canvas.hand = a == "handTool",
            "zoomIn" => self.canvas.zoom_by(1.25),
            "zoomOut" => self.canvas.zoom_by(0.8),
            "fit" => self.canvas.fit(),
            "actualSize" => self.canvas.actual(),
            "play" => {
                if self.time >= num(&self.p["scenes"][self.si]["duration"]) {
                    self.time = 0.
                }
                self.playing = !self.playing
            }
            "addScene" | "duplicate" | "delScene" => {
                let idx = self.si;
                let n = list(&self.p["scenes"]).len();
                if a == "delScene" {
                    if n <= 1 {
                        return;
                    }
                    let id = self.p["scenes"].as_array_mut().unwrap().remove(idx)["id"].clone();
                    self.p["cues"]
                        .as_array_mut()
                        .unwrap()
                        .retain(|q| q["id"] != id);
                    for seq in self.p["others"].as_array_mut().unwrap() {
                        if let Some(q) = seq["cues"].as_array_mut() {
                            q.retain(|v| v["id"] != id)
                        }
                    }
                } else {
                    let mut sc = self.p["scenes"][idx].clone();
                    sc["id"] = json!(uid());
                    if a == "duplicate" {
                        sc["name"] = json!(crate::fmt_ui!("{} · копия", "{}", text(&sc["name"])))
                    } else {
                        sc["name"] = json!(crate::fmt_ui!("Сцена {}", "{}", n + 1));
                        for s in sc["screens"].as_array_mut().unwrap() {
                            s["layers"] = json!([]);
                            s["comments"] = json!([])
                        }
                    }
                    self.si = n;
                    self.p["scenes"].as_array_mut().unwrap().push(sc)
                }
                self.oi = 0;
                self.li = 0;
                self.time = 0.;
                self.clamp();
                self.touch()
            }
            "addScreen" | "delScreen" => {
                let s = self.p["scenes"][self.si]["screens"].as_array_mut().unwrap();
                if a == "addScreen" {
                    self.oi = s.len();
                    s.push(screen(self.oi + 1))
                } else if s.len() > 1 {
                    s.remove(self.oi);
                    self.oi = 0
                } else {
                    return;
                }
                self.li = 0;
                self.touch();
                self.canvas = Canvas::default();
            }
            _ => {
                let li = self.li;
                let t = self.time;
                let ls = self.p["scenes"][self.si]["screens"][self.oi]["layers"]
                    .as_array_mut()
                    .unwrap();
                if li >= ls.len() && !matches!(a, "pasteLayer" | "rect" | "text") {
                    return;
                }
                match a {
                    "rect" | "text" => {
                        ls.push(layer(
                            a,
                            if a == "rect" {
                                crate::i18n::t("Фигура")
                            } else {
                                crate::i18n::t("Ваш текст")
                            },
                        ));
                        self.li = ls.len() - 1
                    }
                    "copyLayer" => {
                        self.clipboard = Some(ls[li].clone());
                        self.status = crate::i18n::t("Слой скопирован").into();
                        return;
                    }
                    "pasteLayer" => {
                        if let Some(l) = &self.clipboard {
                            ls.push(model::independent(l.clone()));
                            self.li = ls.len() - 1
                        } else {
                            return;
                        }
                    }
                    "duplicateLayer" => {
                        let l = model::independent(ls[li].clone());
                        ls.insert(li + 1, l);
                        self.li += 1
                    }
                    "delete" | "cutLayer" => {
                        let l = ls.remove(li);
                        if a == "cutLayer" {
                            self.clipboard = Some(l)
                        }
                        self.li = li.saturating_sub(1)
                    }
                    "up" if li + 1 < ls.len() => {
                        ls.swap(li, li + 1);
                        self.li += 1
                    }
                    "down" if li > 0 => {
                        ls.swap(li, li - 1);
                        self.li -= 1
                    }
                    "hide" => ls[li]["visible"] = json!(ls[li]["visible"] == false),
                    "key" => animation::key(&mut ls[li], t),
                    "unkey" => animation::unkey(&mut ls[li], t),
                    _ => return,
                }
                self.link_edit()
            }
        }
    }
    fn shortcuts(&mut self, ctx: &Context) {
        if ctx.wants_keyboard_input() || self.source.is_some() || self.confirm.is_some() {
            return;
        }
        let key = |key| ctx.input(|i| i.key_pressed(key));
        let m = ctx.input(|i| i.modifiers);
        if key(Key::F1) {
            self.command("help")
        }
        if key(Key::Escape) {
            self.ports = false;
            self.all = false
        }
        if m.command && key(Key::O) {
            self.command("open")
        }
        if m.command && key(Key::N) {
            self.command("new")
        }
        if self.mode == Mode::Home {
            return;
        }
        if m.command && key(Key::S) {
            self.command("save")
        }
        if self.mode == Mode::Show {
            for (k, a) in [
                (Key::ArrowRight, "next"),
                (Key::ArrowLeft, "prev"),
                (Key::Space, "go"),
                (Key::PageDown, "slide-next"),
                (Key::PageUp, "slide-prev"),
            ] {
                if key(k) {
                    self.command(a)
                }
            }
            return;
        }
        if m.command {
            for (k, a) in [
                (Key::Z, if m.shift { "redo" } else { "undo" }),
                (Key::Y, "redo"),
                (Key::J, "duplicateLayer"),
                (Key::T, "transform"),
                (Key::C, "copyLayer"),
                (Key::X, "cutLayer"),
                (Key::V, "pasteLayer"),
                (Key::Semicolon, "guides"),
                (Key::Num0, "fit"),
                (Key::Num1, "actualSize"),
                (Key::Equals, "zoomIn"),
                (Key::Minus, "zoomOut"),
            ] {
                if key(k) {
                    self.command(a)
                }
            }
            if ctx.input(|i| i.events.iter().any(|e| matches!(e, egui::Event::Copy)))
                && !key(Key::C)
            {
                self.command("copyLayer")
            }
            if ctx.input(|i| i.events.iter().any(|e| matches!(e, egui::Event::Cut))) && !key(Key::X)
            {
                self.command("cutLayer")
            }
            if ctx.input(|i| i.events.iter().any(|e| matches!(e, egui::Event::Paste(_))))
                && !key(Key::V)
            {
                self.command("pasteLayer")
            }
            return;
        }
        if key(Key::Space) {
            self.command("play")
        }
        if self.tl.focused() && !self.all {
            return;
        }
        for (k, a) in [
            (Key::Delete, "delete"),
            (Key::Backspace, "delete"),
            (Key::V, "moveTool"),
            (Key::H, "handTool"),
            (Key::F, "transform"),
        ] {
            if key(k) {
                self.command(a)
            }
        }
        for (k, p, d) in [
            (Key::ArrowLeft, "x", -1.),
            (Key::ArrowRight, "x", 1.),
            (Key::ArrowUp, "y", -1.),
            (Key::ArrowDown, "y", 1.),
        ] {
            if key(k) && !self.layer().is_null() {
                let l = &mut self.p["scenes"][self.si]["screens"][self.oi]["layers"][self.li];
                let value = animation::pose(l, self.time)[usize::from(p == "y")]
                    + d * if m.shift { 10. } else { 1. };
                animation::set(l, p, self.time, value);
                self.link_edit()
            }
        }
    }
    fn jobs(&mut self) {
        while let Ok(job) = self.rx.try_recv() {
            if !matches!(job, Job::Devices(..)) {
                self.busy = false
            }
            match job {
                Job::Open(path, Ok((p, a))) => {
                    self.enter(p, a);
                    self.status = crate::fmt_ui!("Открыт {}", "{}", path.display())
                }
                Job::Devices(a, b) => self.devices = (a, b),
                Job::Import(t, Ok(files)) => self.imported(t, files),
                Job::Save(Ok(()), revision) => {
                    if self.revision == revision {
                        self.dirty = false
                    }
                    self.status = crate::i18n::t("Проект сохранён").into()
                }
                Job::Save(Err(e), _) | Job::Open(_, Err(e)) | Job::Import(_, Err(e)) => {
                    self.status = e
                }
            }
        }
    }
    fn phone(&mut self) {
        for cmd in crate::remote::drain() {
            if let Some(action) = cmd.strip_prefix("media ") {
                if transport::remote(&mut self.air.live, action) {
                    self.air.update(&self.assets)
                }
                continue;
            }
            if self.mode == Mode::Home && self.air.live.is_null() {
                continue;
            }
            if let Some(i) = cmd
                .strip_prefix("cue ")
                .and_then(|s| s.parse::<usize>().ok())
            {
                if i < list(&self.p["cues"]).len() {
                    self.qi = i;
                    self.preload = true
                }
            } else {
                self.command(&cmd)
            }
        }
        if self.frame % 6 != 1 {
            return;
        }
        let cues: Vec<_> = list(&self.p["cues"])
            .iter()
            .map(|q| {
                list(&self.p["scenes"])
                    .iter()
                    .find(|s| s["id"] == q["id"])
                    .map(|s| text(&s["name"]))
                    .unwrap_or("—")
            })
            .collect();
        crate::remote::state(
            json!({"videos":transport::videos(&self.air.live),"live":text(&self.air.current()["name"]),"prepared":cues.get(self.qi).copied().unwrap_or(""),"cues":cues,"index":self.qi,"viewer":format!("/?key={}&out=0",server::key()),"outputs":self.num_outputs(),"notes":text(&self.p["cues"][self.qi]["notes"])}),
        )
    }
}
impl Studio {
    fn top(&mut self, ctx: &Context) {
        let mode = match self.mode {
            Mode::Home => "home",
            Mode::Edit => "edit",
            Mode::Show => "show",
        };
        let selected = self.layer().is_object();
        let mut cmd = "";
        egui::TopBottomPanel::top("chrome")
            .frame(
                egui::Frame::new()
                    .fill(C::from_rgb(32, 34, 38))
                    .inner_margin(5.),
            )
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(R::new("///").color(BLUE).strong().size(21.));
                    ui.label(R::new("ReArena").color(C::WHITE).strong().size(16.));
                    ui.separator();
                    crate::i18n::selector(ui);
                    for &(label, items) in menus::BAR {
                        ui.menu_button(crate::i18n::t(label).replace('&', ""), |ui| {
                            ui.set_min_width(220.);
                            for &(a, title) in items {
                                if a.is_empty() {
                                    ui.separator();
                                    continue;
                                }
                                if ui
                                    .add_enabled(
                                        menus::enabled(a, mode, selected),
                                        egui::Button::new(
                                            crate::i18n::t(title).replace('\t', "     "),
                                        )
                                        .frame(false),
                                    )
                                    .clicked()
                                {
                                    cmd = a;
                                    ui.close_menu()
                                }
                            }
                        });
                    }
                    if self.mode != Mode::Home {
                        if self.mode == Mode::Edit {
                            if ui
                                .add_enabled(!self.history.undo.is_empty(), egui::Button::new("↶"))
                                .on_hover_text(crate::i18n::t("Отменить"))
                                .clicked()
                            {
                                cmd = "undo"
                            }
                            if ui
                                .add_enabled(!self.history.redo.is_empty(), egui::Button::new("↷"))
                                .on_hover_text(crate::i18n::t("Повторить"))
                                .clicked()
                            {
                                cmd = "redo"
                            }
                        }
                        let mut name = text(&self.p["name"]).to_string();
                        if ui
                            .add(
                                egui::TextEdit::singleline(&mut name)
                                    .desired_width((ui.available_width() - 620.).clamp(75., 255.)),
                            )
                            .changed()
                        {
                            self.p["name"] = json!(name);
                            self.touch()
                        }
                        if self.dirty {
                            ui.colored_label(BLUE, "●");
                        }
                    }
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        if self.mode == Mode::Home {
                            ui.weak("STUDIO   /   0.4.0");
                            return;
                        }
                        if primary(ui, crate::i18n::t("Сохранить"), BLUE) {
                            cmd = "save"
                        }
                        if ui
                            .button(crate::fmt_ui!(
                                "Экраны · {}",
                                "{}",
                                self.outputs.count() + server::receivers().len()
                            ))
                            .clicked()
                        {
                            cmd = "outputs"
                        }
                        if button(ui, crate::i18n::t("Сценарий"), self.mode == Mode::Show).clicked()
                        {
                            cmd = "show"
                        }
                        if button(ui, crate::i18n::t("Редактор"), self.mode == Mode::Edit).clicked()
                        {
                            cmd = "edit"
                        }
                        if self.mode == Mode::Edit
                            && ui
                                .button(crate::i18n::t("Вся сцена в эфир"))
                                .on_hover_text(crate::i18n::t(
                                    "Запустить все экраны текущей сцены на назначенных выходах",
                                ))
                                .clicked()
                        {
                            cmd = "sceneLive"
                        }
                        if ui.button(crate::i18n::t("Проекты")).clicked() {
                            cmd = "home"
                        }
                    });
                });
            });
        self.command(cmd);
        egui::TopBottomPanel::bottom("status")
            .exact_height(27.)
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    if self.outputs.calibrating()
                        && primary(ui, crate::i18n::t("Отключить тест"), RED)
                    {
                        self.outputs.stop_test()
                    }
                    ui.colored_label(
                        BLUE,
                        if self.lan {
                            "LAN"
                        } else {
                            crate::i18n::t("Локально")
                        },
                    );
                    ui.separator();
                    if self.lan && !server::receivers().is_empty() {
                        let (ok, msg) = server::sync_health();
                        ui.colored_label(if ok { GREEN } else { RED }, msg);
                        ui.separator();
                    }
                    if self.busy {
                        ui.spinner();
                    }
                    if let Some(msg) = self.media.borrow().last_error() {
                        ui.add(egui::Label::new(R::new(msg).color(RED)).truncate());
                    } else {
                        ui.add(
                            egui::Label::new(if self.status.is_empty() {
                                "ReArena Studio   /   Rust + wgpu"
                            } else {
                                &self.status
                            })
                            .truncate(),
                        );
                    }
                });
            });
    }
    fn home(&mut self, ctx: &Context) {
        let mut cmd = "";
        egui::CentralPanel::default()
            .frame(egui::Frame::new().fill(BG).inner_margin(30.))
            .show(ctx, |ui| {
                ui.add_space(ui.available_height() * 0.13);
                ui.horizontal_top(|ui| {
                    ui.allocate_ui_with_layout(
                        vec2(300., 400.),
                        egui::Layout::top_down(egui::Align::Min),
                        |ui| {
                            ui.heading(R::new(crate::i18n::t("Проекты")).size(30.).strong());
                            ui.add_space(16.);
                            for (a, t) in [
                                ("new", crate::i18n::t("+   Новый проект")),
                                ("open", crate::i18n::t("Открыть файл .arena…")),
                                ("demo", crate::i18n::t("Демонстрация · Орбита")),
                                ("edit", crate::i18n::t("Вернуться в редактор")),
                                ("help", crate::i18n::t("Руководство   F1")),
                            ] {
                                if ui
                                    .add_sized(
                                        [265., 37.],
                                        egui::Button::new(t).selected(a == "new"),
                                    )
                                    .clicked()
                                {
                                    cmd = a
                                }
                            }
                            ui.add_space(12.);
                            ui.weak(crate::i18n::t(
                                "Для пульта на телефоне запустите ReArena в режиме локальной сети.",
                            ));
                        },
                    );
                    let w = ui.available_width().min(900.);
                    ui.vertical(|ui| {
                        ui.heading(text(&self.p["name"]));
                        let (r, _) =
                            ui.allocate_exact_size(vec2(w, w * 0.5625), egui::Sense::hover());
                        preview(
                            ui,
                            r,
                            &self.p["scenes"][0]["screens"][0],
                            1.5,
                            &texture(ctx, &self.media, &self.assets, &self.active, "home"),
                        );
                    });
                });
                if ui.input(|i| i.pointer.secondary_clicked()) {
                    cmd = menus::popup("project", false).unwrap_or("")
                }
            });
        self.command(cmd);
    }
    fn dialogs(&mut self, ctx: &Context) {
        if self.ports {
            let mut open = true;
            let n = self.num_outputs();
            egui::Window::new(crate::i18n::t("Экраны и сеть"))
                .open(&mut open)
                .default_width(795.)
                .default_height(590.)
                .show(ctx, |ui| {
                    egui::ScrollArea::vertical()
                        .show(ui, |ui| self.outputs.ui(ui, n, self.port, self.lan));
                });
            self.ports = open
        }
        self.source_panel(ctx);
        if let Some(action) = self.confirm.clone() {
            egui::Modal::new(egui::Id::new("confirm")).show(ctx, |ui| {
                ui.heading(crate::i18n::t("Есть несохранённые изменения"));
                ui.label(crate::i18n::t("Продолжить без сохранения проекта?"));
                ui.horizontal(|ui| {
                    if ui.button(crate::i18n::t("Отмена")).clicked() {
                        self.confirm = None
                    }
                    if ui.button(crate::i18n::t("Сохранить…")).clicked() {
                        self.confirm = None;
                        self.command("save")
                    }
                    if primary(ui, crate::i18n::t("Продолжить без сохранения"), RED)
                    {
                        self.confirm = None;
                        self.dirty = false;
                        self.command(&action);
                        if action == "open" {
                            self.dirty = true
                        }
                    }
                });
            });
        }
    }
    fn smoke_step(&mut self, ctx: &Context) {
        let names = ["editor", "show", "scene", "sources", "home"];
        if self.frame == 2 {
            for i in 0..self.num_outputs().min(2) {
                self.outputs.smoke(i)
            }
        }
        if self.frame > 540 {
            eprintln!("Native smoke timeout");
            std::process::exit(2)
        }
        if self.frame < 6 {
            return;
        }
        if let Some(dir) = &self.shots {
            let shot = ctx.input(|i| {
                i.events.iter().find_map(|e| {
                    if let egui::Event::Screenshot { image, .. } = e {
                        Some(image.clone())
                    } else {
                        None
                    }
                })
            });
            if let Some(img) = shot {
                if self.shot >= names.len() {
                    return;
                }
                let pixels: Vec<u8> = img.pixels.iter().flat_map(|p| p.to_array()).collect();
                image::save_buffer(
                    dir.join(format!("{}.png", names[self.shot])),
                    &pixels,
                    img.size[0] as u32,
                    img.size[1] as u32,
                    image::ColorType::Rgba8,
                )
                .unwrap();
                self.shot += 1;
                match self.shot {
                    1 => {
                        self.mode = Mode::Show;
                        self.take(false)
                    }
                    2 => {
                        self.mode = Mode::Edit;
                        self.all = true
                    }
                    3 => {
                        self.all = false;
                        self.source = Some(Target::Add)
                    }
                    4 => {
                        self.source = None;
                        self.mode = Mode::Home
                    }
                    _ => self.closing = true,
                }
            }
            if self.shot == 1
                && !self.air.live.is_null()
                && model::playback(self.air.current()) < 1.3
                && self.frame < 150
            {
                return;
            }
            if self.frame % 30 == 8 {
                ctx.send_viewport_cmd(egui::ViewportCommand::Screenshot(Default::default()))
            }
        } else {
            match self.frame {
                6 => {
                    self.mode = Mode::Show;
                    self.take(false)
                }
                36 => {
                    self.mode = Mode::Edit;
                    self.all = true
                }
                40 => {
                    self.all = false;
                    self.ports = true
                }
                45 => {
                    self.ports = false;
                    self.closing = true
                }
                _ => {}
            }
        }
        if self.closing {
            println!("Native ReArena OK · editor, project, program, output, overview")
        }
    }
}
impl eframe::App for Studio {
    fn update(&mut self, ctx: &Context, _: &mut eframe::Frame) {
        self.frame += 1;
        // Reserve a large glyph before the first nested viewport can consume a partial atlas update.
        if self.frame == 1 {
            ctx.fonts(|f| {
                f.glyph_width(&egui::FontId::proportional(240.), 'W');
            });
        }
        if ctx.input(|i| i.viewport().close_requested()) && !self.closing && self.dirty {
            ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
            self.command("quit")
        }
        self.jobs();
        self.air.tick(&self.assets);
        self.phone();
        self.shortcuts(ctx);
        if self.preload {
            self.air
                .stage(model::prepare(&self.p, self.qi), &self.assets);
            self.preload = false
        }
        if self.playing {
            let sc = &self.p["scenes"][self.si];
            let end = num(&sc["duration"]);
            let t = self.time + ctx.input(|i| i.unstable_dt);
            if sc["phases"]["enabled"] == true && self.time >= end - num(&sc["phases"]["exit"]) {
                self.time = t.min(end);
                if t >= end {
                    self.playing = false
                }
            } else {
                self.time = animation::clock(sc, t, None);
                if sc["phases"]["enabled"] != true && sc["loop"] != true && t >= end {
                    self.playing = false
                }
            }
        }
        self.top(ctx);
        match self.mode {
            Mode::Edit => self.editor(ctx),
            Mode::Show => self.show(ctx),
            Mode::Home => self.home(ctx),
        }
        self.dialogs(ctx);
        if self.history.pending
            && !ctx.input(|i| i.pointer.any_down())
            && !ctx.wants_keyboard_input()
        {
            self.commit()
        }
        if self.smoke {
            self.smoke_step(ctx)
        }
        let live = self.air.current();
        let t = model::playback(live);
        let tex = texture(ctx, &self.media, &self.assets, &self.active, "live");
        if self.lan {
            for s in list(&live["screens"]) {
                for l in list(&s["layers"]) {
                    if l["visible"] != false && l["kind"] == "live" {
                        tex(l, t);
                    }
                }
            }
        }
        self.outputs.render(ctx, live, t, &tex);
        self.media.borrow_mut().collect();
        if self.closing {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close)
        }
        if self.smoke
            || self.playing
            || self.outputs.count() > 0
            || !self.air.live.is_null()
            || !self.active.is_empty()
        {
            ctx.request_repaint()
        } else {
            ctx.request_repaint_after(Duration::from_millis(40))
        }
    }
}
