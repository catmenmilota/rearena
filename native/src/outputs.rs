//! Native display routing. A route is bound to the Windows display name,
//! never to an index in the most recent enumeration.
use egui::{
    pos2, vec2, Align2, Color32 as Color, ComboBox, Context, DragValue, FontId, Key, Rect, Sense,
    TextureId, Ui, Vec2, ViewportBuilder, ViewportClass, ViewportCommand, ViewportId,
};
use serde_json::Value;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
struct Display {
    id: String,
    rect: Rect,
    primary: bool,
}
impl Display {
    fn label(&self, n: usize) -> String {
        format!(
            "{} · {} × {}",
            n + 1,
            self.rect.width() as i32,
            self.rect.height() as i32
        )
    }
}

#[cfg(windows)]
fn displays() -> Vec<Display> {
    #[repr(C)]
    #[derive(Default)]
    struct WinRect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct MonitorInfoEx {
        size: u32,
        monitor: WinRect,
        work: WinRect,
        flags: u32,
        device: [u16; 32],
    }
    #[link(name = "user32")]
    extern "system" {
        fn EnumDisplayMonitors(
            dc: isize,
            clip: *const WinRect,
            callback: unsafe extern "system" fn(isize, isize, *mut WinRect, isize) -> i32,
            data: isize,
        ) -> i32;
        fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfoEx) -> i32;
    }
    unsafe extern "system" fn probe(
        handle: isize,
        _dc: isize,
        _r: *mut WinRect,
        data: isize,
    ) -> i32 {
        let mut info = MonitorInfoEx {
            size: std::mem::size_of::<MonitorInfoEx>() as u32,
            ..Default::default()
        };
        // The callback is synchronous and the caller owns this vector for the full enumeration.
        if unsafe { GetMonitorInfoW(handle, &mut info) } != 0 {
            let end = info
                .device
                .iter()
                .position(|&x| x == 0)
                .unwrap_or(info.device.len());
            let id = String::from_utf16_lossy(&info.device[..end]);
            let r = info.monitor;
            let rect = Rect::from_min_max(
                pos2(r.left as f32, r.top as f32),
                pos2(r.right as f32, r.bottom as f32),
            );
            if !id.is_empty() && rect.is_positive() {
                unsafe { &mut *(data as *mut Vec<Display>) }.push(Display {
                    id,
                    rect,
                    primary: info.flags & 1 != 0,
                });
            }
        }
        1
    }
    let mut result: Vec<Display> = Vec::new();
    unsafe {
        EnumDisplayMonitors(
            0,
            std::ptr::null(),
            probe,
            std::ptr::addr_of_mut!(result) as isize,
        );
    }
    result.sort_by_key(|m| (!m.primary, m.rect.left() as i32, m.rect.top() as i32));
    result
}
#[cfg(not(windows))]
fn displays() -> Vec<Display> {
    Vec::new()
}

#[derive(Clone, Debug)]
struct Route {
    output: usize,
    target: Option<String>,
    cols: u16,
    rows: u16,
    part: u32,
    bezel: [u16; 2],
}
impl Route {
    fn new(output: usize) -> Self {
        Self {
            output,
            target: None,
            cols: 1,
            rows: 1,
            part: 1,
            bezel: [0, 0],
        }
    }
    fn address(&self, ip: &str, port: u16, key: &str) -> String {
        let mut link = format!("http://{ip}:{port}/?key={key}&out={}", self.output);
        if self.cols > 1 || self.rows > 1 {
            link.push_str(&format!("&tile={},{},{}", self.cols, self.rows, self.part));
            if self.bezel != [0, 0] {
                link.push_str(&format!("&bezel={},{}", self.bezel[0], self.bezel[1]));
            }
        }
        link
    }
    fn projection(&self, area: Rect, size: Vec2) -> (Rect, Rect) {
        let grid = vec2(self.cols as f32, self.rows as f32);
        // The source canvas includes the strips hidden behind physical bezels.
        // Keep at least one pixel per tile when a smaller scene goes live.
        let seams = grid - Vec2::splat(1.);
        let gap = vec2(self.bezel[0] as f32, self.bezel[1] as f32)
            .min(((size - grid) / seams.max(Vec2::splat(1.))).max(Vec2::ZERO));
        let tile = (size - gap * seams) / grid;
        let scale = (area.size() / tile).min_elem();
        let panel = Rect::from_center_size(area.center(), tile * scale);
        let n = self.part.saturating_sub(1);
        let shift = vec2((n % self.cols as u32) as f32, (n / self.cols as u32) as f32);
        (
            Rect::from_min_size(panel.min - (tile + gap) * scale * shift, size * scale),
            panel,
        )
    }
}
struct Output {
    route: Route,
    id: u64,
    hidden: bool,
}
#[derive(Default)]
pub struct Outputs {
    displays: Vec<Display>,
    checked: Option<Instant>,
    identify_until: Option<Instant>,
    addresses: Vec<String>,
    ip: String,
    routes: Vec<Route>,
    opened: Vec<Output>,
    serial: u64,
    active: usize,
    message: String,
    confirm: Vec<Route>,
    count: usize,
    calibration: u8,
    fps: f32,
    difference: i32,
    reveal_remote: bool,
}
fn operator(ctx: &Context, displays: &[Display]) -> Option<String> {
    let center = ctx.input(|i| {
        i.viewport()
            .outer_rect
            .map(|r| r.center() * i.pixels_per_point())
    });
    center
        .and_then(|point| displays.iter().find(|m| m.rect.contains(point)))
        .or_else(|| displays.iter().find(|m| m.primary))
        .map(|m| m.id.clone())
}
fn descriptor(m: &[Display], id: &Option<String>) -> String {
    let Some(id) = id else {
        return crate::i18n::t("В окне").into();
    };
    m.iter()
        .enumerate()
        .find(|(_, d)| &d.id == id)
        .map(|(i, d)| d.label(i))
        .unwrap_or_else(|| crate::i18n::t("Отключён").into())
}

impl Outputs {
    pub fn calibrating(&self) -> bool {
        self.calibration != 0
    }
    pub fn stop_test(&mut self) {
        self.calibration = 0;
        self.identify_until = None;
    }
    pub fn count(&self) -> usize {
        self.opened.len()
    }
    pub fn smoke(&mut self, index: usize) {
        self.serial += 1;
        self.opened.push(Output {
            route: Route::new(index),
            id: self.serial,
            hidden: true,
        })
    }
    fn refresh(&mut self) {
        self.checked = Some(Instant::now());
        self.displays = displays();
        let keep = |r: &Route| {
            r.target
                .as_ref()
                .is_none_or(|id| self.displays.iter().any(|m| m.id == *id))
        };
        let old = self.opened.len();
        self.opened.retain(|v| keep(&v.route));
        if self.opened.len() < old {
            self.message = crate::i18n::t("Дисплей отключён. Назначьте выход повторно.").into();
        }
        self.addresses = if_addrs::get_if_addrs()
            .unwrap_or_default()
            .into_iter()
            .map(|x| x.ip())
            .filter(|ip| ip.is_ipv4() && !ip.is_loopback())
            .map(|ip| ip.to_string())
            .collect();
        self.addresses.sort();
        self.addresses.dedup();
        if !self.addresses.contains(&self.ip) {
            self.ip = self.addresses.first().cloned().unwrap_or_default()
        }
    }
    fn refresh_if_needed(&mut self) {
        if self
            .checked
            .is_none_or(|last| last.elapsed() > Duration::from_secs(3))
        {
            self.refresh()
        }
    }
    fn open(&mut self, jobs: Vec<Route>, owner: Option<&str>, force: bool) {
        if jobs.is_empty() {
            self.message = crate::i18n::t("Сначала назначьте дисплеи").into();
            return;
        }
        let mut used = std::collections::HashSet::new();
        for v in &jobs {
            if let Some(id) = &v.target {
                if !self.displays.iter().any(|m| &m.id == id) {
                    self.message = crate::i18n::t("Монитор недоступен. Обновите список.").into();
                    return;
                }
                if !used.insert(id) {
                    self.message = crate::i18n::t("Выбран один монитор для разных выходов").into();
                    return;
                }
            }
        }
        if !force
            && jobs
                .iter()
                .any(|r| r.target.is_some() && r.target.as_deref() == owner)
        {
            self.confirm = jobs;
            return;
        }
        // Existing routes on other monitors and ordinary preview windows remain open.
        self.opened
            .retain(|v| v.route.target.as_ref().is_none_or(|id| !used.contains(id)));
        self.message = crate::fmt_ui!("Открыто окон — {}", "{}", jobs.len());
        for route in jobs {
            self.serial += 1;
            self.opened.push(Output {
                route,
                id: self.serial,
                hidden: false,
            })
        }
    }
    fn arrange(&mut self, owner: Option<&str>) {
        let mut free = self
            .displays
            .iter()
            .filter(|d| Some(d.id.as_str()) != owner);
        for route in &mut self.routes {
            route.target = free.next().map(|m| m.id.clone())
        }
    }
    fn map(&mut self, ui: &mut Ui, owner: Option<&str>) {
        let (area, _) =
            ui.allocate_exact_size(vec2(ui.available_width().max(200.), 145.), Sense::hover());
        let paint = ui.painter_at(area);
        paint.rect_filled(area, 2., Color::from_rgb(25, 27, 30));
        if self.displays.is_empty() {
            paint.text(
                area.center(),
                Align2::CENTER_CENTER,
                crate::i18n::t("Нет доступных дисплеев"),
                FontId::proportional(14.),
                Color::GRAY,
            );
            return;
        }
        let bounds = self
            .displays
            .iter()
            .fold(Rect::NOTHING, |all, m| all.union(m.rect));
        let scale = (area.shrink(8.).size() / bounds.size()).min_elem();
        for (i, d) in self.displays.iter().enumerate() {
            let r = Rect::from_center_size(
                area.center() + (d.rect.center() - bounds.center()) * scale,
                d.rect.size() * scale,
            )
            .shrink(1.);
            let click = ui
                .interact(r, ui.id().with(("monitor", i)), Sense::click())
                .on_hover_text(format!(
                    "{}    X {}  Y {}",
                    d.label(i),
                    d.rect.min.x,
                    d.rect.min.y
                ));
            if click.clicked() {
                if let Some(route) = self.routes.get_mut(self.active) {
                    route.target = Some(d.id.clone())
                }
            }
            let selected = self
                .routes
                .get(self.active)
                .is_some_and(|r| r.target.as_ref() == Some(&d.id));
            let fill = if selected {
                Color::from_rgb(31, 92, 147)
            } else if click.hovered() {
                Color::from_rgb(65, 75, 91)
            } else {
                Color::from_rgb(48, 52, 60)
            };
            let p = paint.with_clip_rect(r);
            p.rect_filled(r, 2., fill);
            p.text(
                r.center(),
                Align2::CENTER_CENTER,
                (i + 1).to_string(),
                FontId::proportional(23.),
                Color::WHITE,
            );
            let label = if Some(d.id.as_str()) == owner {
                crate::i18n::t("Пульт")
            } else if d.primary {
                crate::i18n::t("Основной")
            } else {
                ""
            };
            p.text(
                r.center_bottom() - vec2(0., 3.),
                Align2::CENTER_BOTTOM,
                label,
                FontId::proportional(11.),
                Color::LIGHT_GRAY,
            );
        }
    }
    pub fn ui(&mut self, ui: &mut Ui, count: usize, port: u16, lan: bool) {
        self.refresh_if_needed();
        let count = count.max(1);
        if count != self.count {
            self.routes.retain(|r| r.output < count);
            for i in 0..count {
                if !self.routes.iter().any(|r| r.output == i) {
                    self.routes.push(Route::new(i))
                }
            }
            self.active = self.active.min(self.routes.len() - 1);
            self.count = count;
        }
        let owner = operator(ui.ctx(), &self.displays);
        let owner = owner.as_deref();
        ui.horizontal_wrapped(|ui| {
            if ui.button(crate::i18n::t("Обновить")).clicked() {
                self.refresh()
            }
            if ui.button(crate::i18n::t("Показать номера")).clicked() {
                self.identify_until = Some(Instant::now() + Duration::from_secs(3))
            }
            if ui.button(crate::i18n::t("Распределить")).clicked() {
                self.arrange(owner)
            }
            if ui.button(crate::i18n::t("Запустить назначенные")).clicked() {
                self.open(
                    self.routes
                        .iter()
                        .filter(|r| r.target.is_some())
                        .cloned()
                        .collect(),
                    owner,
                    false,
                )
            }
        });
        self.map(ui, owner);
        ui.weak(crate::i18n::t("Выберите выход и щёлкните монитор на схеме. Esc в окне показа вернёт его в оконный режим."));
        let key = crate::server::key();
        let local = "127.0.0.1";
        if lan && !self.addresses.is_empty() {
            ui.horizontal(|ui| {
                ui.label(crate::i18n::t("Адрес для браузера"));
                ComboBox::from_id_salt("receiver address")
                    .selected_text(&self.ip)
                    .show_ui(ui, |ui| {
                        for a in &self.addresses {
                            ui.selectable_value(&mut self.ip, a.clone(), a);
                        }
                    });
                ui.weak(crate::i18n::t(
                    "Передавайте ссылку только в доверенной сети.",
                ));
            });
        } else if lan {
            ui.label(crate::i18n::t(
                "Нет сетевого адреса. Доступен только этот ПК.",
            ));
        } else {
            ui.weak(crate::i18n::t(
                "Локальный режим. Для других ПК запустите ReArena.exe с ключом --lan.",
            ));
        }
        let ip = if lan && !self.ip.is_empty() {
            self.ip.as_str()
        } else {
            local
        };
        if lan && !self.ip.is_empty() {
            let mut remote = format!("http://{ip}:{port}/remote#{}", crate::server::remote_key());
            ui.horizontal_wrapped(|ui| {
                ui.strong(crate::i18n::t("Пульт с телефона"));
                if ui
                    .button(crate::i18n::t("Скопировать адрес пульта"))
                    .clicked()
                {
                    ui.ctx().copy_text(remote.clone());
                    self.message = crate::i18n::t(
                        "Ссылка управления скопирована. Передайте только оператору.",
                    )
                    .into();
                }
                ui.checkbox(
                    &mut self.reveal_remote,
                    crate::i18n::t("Показать QR и адрес"),
                );
                ui.add(
                    egui::TextEdit::singleline(&mut remote)
                        .interactive(false)
                        .password(!self.reveal_remote)
                        .desired_width(310.),
                );
            });
            if self.reveal_remote {
                crate::qr::admin(ui, &remote, &ip.to_string());
            }
        }
        ui.separator();
        ui.horizontal_wrapped(|ui| {
            ui.strong(crate::i18n::t("Окна показа"));
            ui.selectable_value(&mut self.calibration, 0, crate::i18n::t("Эфир"));
            ui.selectable_value(&mut self.calibration, 1, crate::i18n::t("Тестовая сетка"));
            ui.selectable_value(&mut self.calibration, 2, crate::i18n::t("Замер задержки"));
        });
        if self.calibration != 0 {
            ui.colored_label(
                Color::LIGHT_RED,
                crate::i18n::t(
                    "Тест активен на всех локальных выходах. Для возврата выберите «Эфир».",
                ),
            );
        }
        if self.calibration == 2 {
            ui.weak(crate::i18n::t("Снимите обе полосы одной камерой. Укажите частоту съёмки и разницу номеров кадров начала импульса B − A."));
            if self.fps < 1. {
                self.fps = 240.
            }
            ui.horizontal_wrapped(|ui| {
                ui.label(crate::i18n::t("Камера, к/с"));
                ui.add(
                    DragValue::new(&mut self.fps)
                        .speed(1.)
                        .range(1.0..=100000.0),
                );
                ui.label(crate::i18n::t("Δ кадров"));
                ui.add(DragValue::new(&mut self.difference).range(-100000..=100000));
                ui.strong(crate::fmt_ui!(
                    "B − A = {:+.2} мс",
                    "{:+.2}",
                    self.difference as f32 * 1000. / self.fps
                ));
                ui.weak(crate::fmt_ui!("Шаг {:.2} мс", "{:.2}", 1000. / self.fps));
            });
        }
        let mut launch = None;
        let mut remove = None;
        for (i, r) in self.routes.iter_mut().enumerate() {
            ui.push_id(("output", i), |ui| {
                ui.horizontal_wrapped(|ui| {
                    if ui
                        .selectable_label(
                            i == self.active,
                            crate::fmt_ui!("Выход {}", "{}", r.output + 1),
                        )
                        .clicked()
                    {
                        self.active = i
                    }
                    ComboBox::from_id_salt("destination")
                        .width(185.)
                        .selected_text(descriptor(&self.displays, &r.target))
                        .show_ui(ui, |ui| {
                            ui.selectable_value(&mut r.target, None, crate::i18n::t("В окне"));
                            for (j, m) in self.displays.iter().enumerate() {
                                ui.selectable_value(&mut r.target, Some(m.id.clone()), m.label(j));
                            }
                        });
                    if ui
                        .button(if r.target.is_some() {
                            crate::i18n::t("На весь экран")
                        } else {
                            crate::i18n::t("Открыть окно")
                        })
                        .clicked()
                    {
                        launch = Some(r.clone())
                    }
                    if ui.button(crate::i18n::t("Скопировать ссылку")).clicked() {
                        ui.ctx().copy_text(r.address(ip, port, &key));
                        self.message =
                            crate::fmt_ui!("Ссылка выхода {} скопирована", "{}", r.output + 1)
                    }
                    if self.calibration != 0 && ui.button(crate::i18n::t("Ссылка теста")).clicked()
                    {
                        let mode = if self.calibration == 1 {
                            "grid"
                        } else {
                            "clock"
                        };
                        ui.ctx()
                            .copy_text(format!("{}&calibration={mode}", r.address(ip, port, &key)));
                        self.message = crate::i18n::t(
                            "Ссылка на тест скопирована. Пробел на приёмнике вернёт эфир.",
                        )
                        .into();
                    }
                    if i >= count && ui.button(crate::i18n::t("Убрать")).clicked() {
                        remove = Some(i)
                    }
                });
            });
        }
        if let Some(i) = remove {
            self.routes.remove(i);
            self.active = 0;
        }
        if let Some(route) = self.routes.get_mut(self.active) {
            ui.horizontal_wrapped(|ui| {
                ui.label(crate::fmt_ui!("Выход {} · сетка", "{}", route.output + 1));
                ui.add(DragValue::new(&mut route.cols).range(1..=256));
                ui.label("×");
                ui.add(DragValue::new(&mut route.rows).range(1..=256));
                let n = route.cols as u32 * route.rows as u32;
                route.part = route.part.clamp(1, n);
                ui.label(crate::i18n::t("Панель"));
                ui.add(DragValue::new(&mut route.part).range(1..=n));
            });
            if route.cols > 1 || route.rows > 1 {
                ui.horizontal_wrapped(|ui| {
                    ui.label(crate::i18n::t("Компенсация стыка, пиксели полотна"));
                    ui.label("X");
                    ui.add(DragValue::new(&mut route.bezel[0]).range(0..=8192));
                    ui.label("Y");
                    ui.add(DragValue::new(&mut route.bezel[1]).range(0..=8192));
                });
            }
            let current = route.clone();
            for other in self.routes.iter_mut().filter(|r| {
                r.output == current.output && r.cols == current.cols && r.rows == current.rows
            }) {
                other.bezel = current.bezel;
            }
            for o in self.opened.iter_mut().filter(|o| {
                o.route.output == current.output
                    && o.route.cols == current.cols
                    && o.route.rows == current.rows
            }) {
                o.route.bezel = current.bezel;
            }
        }
        if ui
            .button(crate::i18n::t("＋ Ещё панель этого выхода"))
            .clicked()
        {
            let mut duplicate = self.routes[self.active].clone();
            duplicate.target = None;
            duplicate.part = duplicate.part % (duplicate.cols as u32 * duplicate.rows as u32) + 1;
            self.active = self.routes.len();
            self.routes.push(duplicate)
        }
        if let Some(job) = launch {
            self.open(vec![job], owner, false)
        }
        if !self.confirm.is_empty() {
            ui.colored_label(
                Color::LIGHT_RED,
                crate::i18n::t("Показ перекроет монитор пульта. Продолжить?"),
            );
            ui.horizontal(|ui| {
                if ui.button(crate::i18n::t("Запустить на пульте")).clicked() {
                    let jobs = std::mem::take(&mut self.confirm);
                    self.open(jobs, owner, true)
                }
                if ui.button(crate::i18n::t("Отмена")).clicked() {
                    self.confirm.clear()
                }
            });
        }
        if !self.message.is_empty() {
            ui.label(&self.message);
        }
        ui.separator();
        ui.horizontal(|ui| {
            ui.strong(crate::i18n::t("Окна показа"));
            if !self.opened.is_empty() && ui.button(crate::i18n::t("Закрыть все")).clicked()
            {
                self.opened.clear()
            }
        });
        let mut close = None;
        for o in &mut self.opened {
            ui.horizontal_wrapped(|ui| {
                ui.label(crate::fmt_ui!(
                    "Выход {} · {} · панель {}",
                    "{}\u{1f}{}\u{1f}{}",
                    o.route.output + 1,
                    descriptor(&self.displays, &o.route.target),
                    o.route.part
                ));
                if o.route.target.is_some() && ui.button(crate::i18n::t("В окно")).clicked() {
                    o.route.target = None
                }
                if ui.button(crate::i18n::t("Закрыть")).clicked() {
                    close = Some(o.id)
                }
            });
        }
        if let Some(id) = close {
            self.opened.retain(|o| o.id != id)
        }
        let clients = crate::server::receivers();
        ui.strong(crate::fmt_ui!(
            "Браузерные приёмники · {}",
            "{}",
            clients.len()
        ));
        for label in clients {
            ui.label(label);
        }
    }
    pub fn render(
        &mut self,
        ctx: &Context,
        scene: &Value,
        time: f32,
        textures: &impl Fn(&Value, f32) -> Option<TextureId>,
    ) {
        if self.opened.is_empty() && self.identify_until.is_none() {
            return;
        }
        self.refresh_if_needed();
        let ppp = ctx.pixels_per_point();
        // Capture just one time for all physical displays in this render pass.
        let now = crate::server::now();
        let calibration = self.calibration;
        if calibration == 2 {
            ctx.request_repaint();
        }
        self.opened.retain_mut(|o| {
            let route = &o.route;
            let target = route
                .target
                .as_ref()
                .and_then(|id| self.displays.iter().find(|m| &m.id == id));
            let mut builder = ViewportBuilder::default()
                .with_title(crate::fmt_ui!("ReArena · Выход {}", "{}", route.output + 1))
                .with_active(false);
            if let Some(m) = target {
                builder = borderless(builder, m.rect, ppp);
            } else if o.hidden {
                builder = builder
                    .with_visible(true)
                    .with_taskbar(false)
                    .with_position(pos2(-30000., -30000.))
                    .with_inner_size(vec2(640., 360.));
            } else {
                builder = builder.with_inner_size(vec2(960., 540.));
            }
            let mut close = false;
            let mut windowed = false;
            let id = ViewportId::from_hash_of(("ReArena output", o.id, route.target.as_ref()));
            ctx.show_viewport_immediate(id, builder, |sub, class| {
                if class == ViewportClass::Embedded {
                    return;
                }
                close = sub.input(|i| i.viewport().close_requested());
                if let Some(m) = target {
                    ensure_position(sub, m.rect);
                    sub.send_viewport_cmd(ViewportCommand::CursorVisible(false));
                    windowed = sub.input(|i| i.key_pressed(Key::Escape));
                }
                egui::CentralPanel::default()
                    .frame(egui::Frame::NONE.fill(Color::BLACK))
                    .show(sub, |ui| {
                        let screen = &scene["screens"][route.output];
                        let grid = vec2(route.cols as f32, route.rows as f32);
                        let area = ui.max_rect();
                        let fallback = area.size() * sub.pixels_per_point() * grid
                            + vec2(route.bezel[0] as f32, route.bezel[1] as f32)
                                * (grid - Vec2::splat(1.));
                        let size = vec2(
                            screen["w"].as_f64().map(|n| n as f32).unwrap_or(fallback.x),
                            screen["h"].as_f64().map(|n| n as f32).unwrap_or(fallback.y),
                        )
                        .max(Vec2::splat(1.));
                        let (rect, panel) = route.projection(area, size);
                        ui.set_clip_rect(ui.clip_rect().intersect(panel));
                        if calibration != 0 {
                            pattern(ui, route, rect, panel, size, calibration, now);
                        } else if screen.is_object() {
                            crate::canvas::paint(ui, rect, screen, time, textures, false);
                        }
                    });
            });
            if windowed {
                o.route.target = None
            }
            !close
        });
        if let Some(until) = self.identify_until {
            if Instant::now() >= until {
                self.identify_until = None;
                return;
            }
            ctx.request_repaint_after(until.saturating_duration_since(Instant::now()));
            for (i, m) in self.displays.iter().enumerate() {
                let rect = Rect::from_center_size(m.rect.center(), vec2(300., 180.) * ppp);
                let id = ViewportId::from_hash_of(("ReArena display badge", &m.id));
                let badge = borderless(
                    ViewportBuilder::default()
                        .with_title(crate::i18n::t("ReArena · Дисплей"))
                        .with_mouse_passthrough(true),
                    rect,
                    ppp,
                );
                ctx.show_viewport_immediate(id, badge, |sub, class| {
                    if class == ViewportClass::Embedded {
                        return;
                    }
                    ensure_position(sub, rect);
                    egui::CentralPanel::default()
                        .frame(egui::Frame::NONE.fill(Color::from_rgb(28, 64, 96)))
                        .show(sub, |ui| {
                            let c = ui.max_rect().center();
                            ui.painter().text(
                                c - vec2(0., 14.),
                                Align2::CENTER_CENTER,
                                (i + 1).to_string(),
                                FontId::proportional(76.),
                                Color::WHITE,
                            );
                            ui.painter().text(
                                c + vec2(0., 46.),
                                Align2::CENTER_CENTER,
                                m.label(i),
                                FontId::proportional(17.),
                                Color::LIGHT_GRAY,
                            );
                        });
                });
            }
        }
    }
}
fn pattern(ui: &Ui, route: &Route, wall: Rect, panel: Rect, size: Vec2, mode: u8, ms: u64) {
    let p = ui.painter_at(panel);
    let cyan = Color::from_rgb(72, 215, 253);
    let c = panel.center();
    let font = (panel.width() / 18.)
        .min(panel.height() / 7.)
        .clamp(9., 100.);
    p.rect_filled(panel, 0., Color::from_rgb(18, 23, 32));
    if mode == 1 {
        // Grid lines stay in source-space across seams. Increasing compensation
        // removes strips rather than sliding a second local grid underneath.
        let pitch = 100. * wall.width() / size.x;
        if pitch > 0.0 {
            for a in 0..2 {
                let first = ((panel.min[a] - wall.min[a]) / pitch).ceil() as i32;
                let last = ((panel.max[a] - wall.min[a]) / pitch).floor() as i32;
                for n in first..=last {
                    let mut start = panel.min;
                    let mut end = panel.max;
                    start[a] = wall.min[a] + n as f32 * pitch;
                    end[a] = start[a];
                    p.line_segment(
                        [start, end],
                        (
                            1.,
                            if n % 5 == 0 {
                                cyan
                            } else {
                                Color::from_rgb(65, 84, 108)
                            },
                        ),
                    );
                }
            }
        }
        p.line_segment(
            [wall.left_top(), wall.right_bottom()],
            (2., Color::LIGHT_RED),
        );
        p.line_segment(
            [wall.right_top(), wall.left_bottom()],
            (2., Color::LIGHT_RED),
        );
        p.circle_stroke(
            wall.center(),
            wall.size().min_elem() * 0.4,
            (2., Color::WHITE),
        );
        p.rect_stroke(
            panel.shrink(1.),
            0.,
            (2., Color::LIGHT_GREEN),
            egui::StrokeKind::Inside,
        );
        p.text(
            c,
            Align2::CENTER_CENTER,
            format!("{}  /  {}", route.output + 1, route.part),
            FontId::proportional(font),
            Color::WHITE,
        );
        p.text(
            c + vec2(0., font),
            Align2::CENTER_CENTER,
            format!(
                "{} × {}     X {}  Y {}",
                size.x.round(),
                size.y.round(),
                route.bezel[0],
                route.bezel[1]
            ),
            FontId::monospace(font * 0.42),
            cyan,
        );
    } else {
        let s = ms / 1000;
        let label = format!(
            "{:02}:{:02}:{:02}.{:03}",
            s / 3600 % 24,
            s / 60 % 60,
            s % 60,
            ms % 1000
        );
        let active = ms % 1000 < 120;
        let bar = Rect::from_center_size(c, vec2(panel.width() * 0.8, panel.height() * 0.085));
        p.rect_filled(
            bar,
            0.,
            if active {
                Color::WHITE
            } else {
                Color::from_gray(46)
            },
        );
        p.text(
            c - vec2(0., font * 1.35),
            Align2::CENTER_CENTER,
            label,
            FontId::monospace(font),
            Color::WHITE,
        );
        p.text(
            c + vec2(0., font * 1.35),
            Align2::CENTER_CENTER,
            crate::fmt_ui!(
                "UTC    /    Выход {}    /    Панель {}",
                "{}\u{1f}{}",
                route.output + 1,
                route.part
            ),
            FontId::proportional(font * 0.46),
            cyan,
        );
    }
}
fn borderless(builder: ViewportBuilder, r: Rect, ppp: f32) -> ViewportBuilder {
    builder
        .with_decorations(false)
        .with_active(false)
        .with_taskbar(false)
        .with_always_on_top()
        .with_resizable(false)
        .with_clamp_size_to_monitor_size(false)
        .with_position(r.min / ppp)
        .with_inner_size(r.size() / ppp)
}
// Winit guesses an initial DPI before there is an HWND. Once a viewport exists,
// correct its physical bounds using its own current monitor DPI, not the editor's.
fn ensure_position(ctx: &Context, physical: Rect) {
    let ppp = ctx.pixels_per_point();
    let actual = ctx.input(|i| i.viewport().inner_rect);
    let desired = Rect::from_min_size(physical.min / ppp, physical.size() / ppp);
    if actual.is_none_or(|r| r.min.distance(desired.min) * ppp >= 1.) {
        ctx.send_viewport_cmd(ViewportCommand::OuterPosition(desired.min));
    }
    if actual.is_none_or(|r| (r.size() - desired.size()).length() * ppp >= 1.) {
        ctx.send_viewport_cmd(ViewportCommand::InnerSize(desired.size()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tile_projection_and_url_agree() {
        let mut route = Route::new(2);
        route.rows = 2;
        route.cols = 2;
        route.part = 4;
        let stage = Rect::from_min_size(egui::Pos2::ZERO, vec2(1920., 1080.));
        let (rendered, _) = route.projection(stage, vec2(3840., 2160.));
        assert_eq!(rendered.min, pos2(-1920., -1080.));
        assert_eq!(rendered.max, stage.max);
        assert_eq!(
            route.address("192.0.2.3", 8123, "test"),
            "http://192.0.2.3:8123/?key=test&out=2&tile=2,2,4"
        );
        route.bezel = [20, 14];
        let (wall, panel) = route.projection(stage, vec2(3860., 2174.));
        assert_eq!(panel, stage);
        assert_eq!(wall.min, pos2(-1940., -1094.));
        assert_eq!(wall.max, stage.max);
        assert!(route
            .address("192.0.2.3", 8123, "test")
            .ends_with("&bezel=20,14"));
    }

    #[test]
    fn assignment_protects_operator_and_avoids_overlapping_outputs() {
        let mut out = Outputs::default();
        for (i, id) in ["operator", "wall"].iter().enumerate() {
            out.displays.push(Display {
                id: id.to_string(),
                primary: i == 0,
                rect: Rect::from_min_size(pos2(i as f32 * -1920., 0.), vec2(1920., 1080.)),
            });
            out.routes.push(Route::new(i));
        }
        out.arrange(Some("operator"));
        assert_eq!(out.routes[0].target.as_deref(), Some("wall"));
        assert!(out.routes[1].target.is_none());
        out.open(
            vec![out.routes[0].clone(), out.routes[0].clone()],
            Some("operator"),
            false,
        );
        assert_eq!(out.count(), 0);
        out.routes[1].target = Some("operator".into());
        out.open(out.routes.clone(), Some("operator"), false);
        assert_eq!(out.count(), 0);
        assert_eq!(out.confirm.len(), 2);
        out.open(out.routes.clone(), Some("operator"), true);
        assert_eq!(out.count(), 2);
    }
}
