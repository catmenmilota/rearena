use super::*;
fn number(ui: &mut Ui, v: &mut Value, label: &str, min: f32, max: f32) -> bool {
    let mut value = num(v);
    let changed = ui
        .horizontal(|ui| {
            ui.label(label);
            animation::scrub(ui, &mut value, min, max)
        })
        .inner;
    if changed {
        *v = json!(value.round())
    }
    changed
}
impl Studio {
    fn library_panel(&mut self, ui: &mut Ui) {
        let mut changed = false;
        let mut cmd = "";
        ui.horizontal(|ui| {
            ui.strong(crate::i18n::t("Сцены"));
            for (id, name) in [
                ("addScene", "+"),
                ("duplicate", crate::i18n::t("Копия")),
                ("delScene", "−"),
            ] {
                if ui.small_button(name).clicked() {
                    cmd = id
                }
            }
        });
        ui.separator();
        egui::ScrollArea::vertical()
            .id_salt("scenes")
            .max_height(ui.available_height() * 0.43)
            .show(ui, |ui| {
                for (i, s) in list(&self.p["scenes"]).iter().enumerate() {
                    let r = row(
                        ui,
                        &format!("{:02}    {}", i + 1, text(&s["name"])),
                        self.si == i,
                    );
                    if r.clicked() || r.secondary_clicked() {
                        self.si = i;
                        self.oi = 0;
                        self.li = 0;
                        self.time = 0.;
                        self.playing = false;
                        self.canvas = Canvas::default()
                    }
                    if r.secondary_clicked() {
                        cmd = menus::popup("scene", list(&self.p["scenes"]).len() > 1).unwrap_or("")
                    }
                }
            });
        ui.separator();
        egui::ScrollArea::vertical()
            .id_salt("scene-props")
            .show(ui, |ui| {
                let sc = &mut self.p["scenes"][self.si];
                section(ui, crate::i18n::t("Параметры сцены"));
                changed |= input(ui, &mut sc["name"]);
                let mut d = num(&sc["duration"]);
                ui.horizontal(|ui| {
                    ui.label(crate::i18n::t("Время, с"));
                    if animation::scrub(ui, &mut d, 0.1, 86400.) {
                        sc["duration"] = json!(d);
                        changed = true
                    }
                });
                if sc["phases"]["enabled"] != true {
                    changed |= check(ui, &mut sc["loop"], crate::i18n::t("Повтор"))
                }
                section(ui, crate::i18n::t("Экран"));
                let s = &mut sc["screens"][self.oi];
                changed |= input(ui, &mut s["name"]);
                changed |= number(ui, &mut s["w"], crate::i18n::t("Ширина"), 1., 16384.);
                changed |= number(ui, &mut s["h"], crate::i18n::t("Высота"), 1., 16384.);
                ui.horizontal(|ui| {
                    ui.label(crate::i18n::t("Фон"));
                    changed |= color(ui, &mut s["bg"]);
                });
                if ui.button(crate::i18n::t("Удалить экран")).clicked() {
                    cmd = "delScreen"
                }
            });
        if changed {
            self.clamp();
            model::sync(&mut self.p["scenes"][self.si], self.oi);
            self.touch()
        }
        self.command(cmd)
    }
    fn inspector(&mut self, ui: &mut Ui) {
        let mut cmd = "";
        let mut changed = false;
        ui.horizontal(|ui| {
            ui.strong(crate::i18n::t("Слои"));
            if ui.button(crate::i18n::t("+ Источник")).clicked() {
                cmd = "sources"
            }
        });
        ui.separator();
        egui::ScrollArea::vertical()
            .id_salt("layers")
            .max_height((ui.available_height() * 0.33).max(85.))
            .show(ui, |ui| {
                let layers = list(&self.p["scenes"][self.si]["screens"][self.oi]["layers"]);
                for (i, l) in layers.iter().enumerate().rev() {
                    let r = row(
                        ui,
                        &format!(
                            "{}  {}{}{}",
                            if l["visible"] == false { "○" } else { "●" },
                            if l["editorOnly"] == true {
                                crate::i18n::t("[Э] ")
                            } else {
                                ""
                            },
                            if l["linkId"].is_string() { "↔ " } else { "" },
                            text(&l["name"])
                        ),
                        self.li == i,
                    );
                    if r.clicked() || r.secondary_clicked() {
                        self.li = i
                    }
                    if r.secondary_clicked() {
                        cmd = menus::popup("layer", true).unwrap_or("")
                    }
                }
            });
        if self.layer().is_null() {
            ui.weak(crate::i18n::t(
                "Добавьте источник или перетащите файл на холст.",
            ));
            self.command(cmd);
            return;
        }
        ui.horizontal_wrapped(|ui| {
            for (id, name) in [
                ("up", "↑"),
                ("down", "↓"),
                ("hide", crate::i18n::t("Видимость")),
                ("duplicateLayer", crate::i18n::t("Копия")),
                ("delete", "×"),
            ] {
                if ui.button(name).clicked() {
                    cmd = id
                }
            }
        });
        section(ui, crate::i18n::t("Свойства"));
        let l = &mut self.p["scenes"][self.si]["screens"][self.oi]["layers"][self.li];
        egui::ScrollArea::vertical()
            .id_salt("props")
            .show(ui, |ui| {
                changed |= input(ui, &mut l["name"]);
                changed |= check(
                    ui,
                    &mut l["editorOnly"],
                    crate::i18n::t("Только в редакторе"),
                );
                if l["kind"] == "video" {
                    changed |= check(
                        ui,
                        &mut l["manualStart"],
                        crate::i18n::t("Ждать запуска в эфире"),
                    );
                }
                if l["kind"] == "text" {
                    ui.weak(crate::i18n::t("Текст"));
                    let family = l["fontFamily"].as_str().unwrap_or("Segoe UI").to_owned();
                    egui::ComboBox::from_id_salt("family")
                        .width(ui.available_width() - 12.)
                        .selected_text(&family)
                        .show_ui(ui, |ui| {
                            for name in canvas::font_families() {
                                if ui.selectable_label(*name == family, name).clicked() {
                                    l["fontFamily"] = json!(name);
                                    changed = true
                                }
                            }
                        });
                    ui.horizontal(|ui| {
                        let mut w = l["fontWeight"].as_u64().unwrap_or(800);
                        egui::ComboBox::from_id_salt("weight")
                            .selected_text(format!("{w}"))
                            .show_ui(ui, |ui| {
                                for (i, title) in [
                                    "Thin",
                                    "Extra Light",
                                    "Light",
                                    "Regular",
                                    "Medium",
                                    "Semi Bold",
                                    "Bold",
                                    "Extra Bold",
                                    "Black",
                                ]
                                .iter()
                                .enumerate()
                                {
                                    let n = (i as u64 + 1) * 100;
                                    if ui
                                        .selectable_value(&mut w, n, format!("{n}  {title}"))
                                        .changed()
                                    {
                                        l["fontWeight"] = json!(n);
                                        changed = true
                                    }
                                }
                            });
                        changed |= check(ui, &mut l["italic"], crate::i18n::t("Курсив"));
                    });
                    let mut t = text(&l["text"]).to_owned();
                    if ui
                        .add(
                            egui::TextEdit::multiline(&mut t)
                                .desired_rows(2)
                                .desired_width(ui.available_width()),
                        )
                        .changed()
                    {
                        l["text"] = json!(t);
                        changed = true
                    }
                }
                if matches!(text(&l["kind"]), "art" | "rect" | "text" | "live") {
                    ui.horizontal(|ui| {
                        changed |= color(ui, &mut l["color"]);
                        changed |= check(ui, &mut l["dynamic"], crate::i18n::t("В сценарии"))
                    });
                }
                let pose = animation::pose(l, self.time);
                egui::Grid::new("pose")
                    .num_columns(4)
                    .spacing(vec2(5., 3.))
                    .show(ui, |ui| {
                        for (i, (key, label, min, max)) in [
                            ("x", "X", -99999., 99999.),
                            ("y", "Y", -99999., 99999.),
                            ("w", crate::i18n::t("Ш"), 1., 65536.),
                            ("h", crate::i18n::t("В"), 1., 65536.),
                            ("opacity", "%", 0., 100.),
                            ("rotation", "°", -9999., 9999.),
                        ]
                        .into_iter()
                        .enumerate()
                        {
                            ui.label(label);
                            let mut v = pose[i];
                            if animation::scrub(ui, &mut v, min, max) {
                                animation::set(l, key, self.time, v);
                                changed = true;
                                self.playing = false
                            }
                            if i % 2 == 1 {
                                ui.end_row()
                            }
                        }
                    });
                let masks = [
                    ("none", crate::i18n::t("Прямоугольник")),
                    ("round", crate::i18n::t("Скругление")),
                    ("ellipse", crate::i18n::t("Эллипс")),
                    ("polygon", crate::i18n::t("Контур")),
                ];
                egui::ComboBox::from_label(crate::i18n::t("Маска"))
                    .selected_text(
                        masks
                            .iter()
                            .find(|(k, _)| l["mask"] == *k)
                            .map(|p| p.1)
                            .unwrap_or(crate::i18n::t("Нет")),
                    )
                    .show_ui(ui, |ui| {
                        for (k, title) in masks {
                            if ui.selectable_label(l["mask"] == k, title).clicked() {
                                l["mask"] = json!(k);
                                if k == "polygon" && list(&l["points"]).len() != 8 {
                                    l["points"] = json!([
                                        [0.1, 0.1],
                                        [0.5, 0.1],
                                        [0.9, 0.1],
                                        [0.9, 0.5],
                                        [0.9, 0.9],
                                        [0.5, 0.9],
                                        [0.1, 0.9],
                                        [0.1, 0.5]
                                    ])
                                }
                                changed = true
                            }
                        }
                    });
                changed |= check(
                    ui,
                    &mut l["replaceable"],
                    crate::i18n::t("Выбор источника в сценарии"),
                );
                if ui.button(crate::i18n::t("Заменить источник…")).clicked() {
                    cmd = "replace"
                }
                if l["kind"] == "live" {
                    let id = text(&l["feedId"]).to_owned();
                    if self.active.contains(&id)
                        && ui.button(crate::i18n::t("Отключить захват")).clicked()
                    {
                        self.active.remove(&id);
                        server::stop_live(&id)
                    }
                    changed |= check(ui, &mut l["mirror"], crate::i18n::t("Отразить"));
                    changed |= number(ui, &mut l["border"], crate::i18n::t("Рамка, %"), 0., 35.);
                }
                if matches!(text(&l["kind"]), "video" | "playlist") {
                    changed |= check(ui, &mut l["loop"], crate::i18n::t("Зациклить"))
                }
                if l["kind"] == "playlist" {
                    let n = list(&l["items"]).len();
                    let mut manual = l["slide"].is_number();
                    if ui
                        .checkbox(&mut manual, crate::i18n::t("Переключать вручную"))
                        .changed()
                    {
                        l["slide"] = if manual { json!(0) } else { Value::Null };
                        changed = true
                    }
                    if manual && n > 0 {
                        let mut page = l["slide"].as_u64().unwrap_or_default() + 1;
                        if ui
                            .add(
                                egui::DragValue::new(&mut page)
                                    .range(1..=n as u64)
                                    .prefix(crate::i18n::t("Слайд ")),
                            )
                            .changed()
                        {
                            l["slide"] = json!(page - 1);
                            changed = true
                        }
                    }
                    if !manual {
                        ui.collapsing(crate::i18n::t("Длительности"), |ui| {
                            for i in 0..n {
                                ui.push_id(i, |ui| {
                                    changed |= number(
                                        ui,
                                        &mut l["items"][i]["duration"],
                                        &crate::fmt_ui!("{} · с", "{}", i + 1),
                                        1.,
                                        86400.,
                                    )
                                });
                            }
                        });
                    }
                }
                if matches!(text(&l["kind"]), "image" | "video" | "live" | "playlist") {
                    changed |= check(ui, &mut l["chroma"], crate::i18n::t("Хромакей"));
                    if l["chroma"] == true {
                        if !l["keyColor"].is_string() {
                            l["keyColor"] = json!("#00ff00")
                        }
                        changed |= color(ui, &mut l["keyColor"]);
                        for (k, label, v) in [
                            ("tolerance", crate::i18n::t("Допуск"), 20),
                            ("softness", crate::i18n::t("Мягкость"), 10),
                            ("spill", crate::i18n::t("Рефлекс"), 35),
                        ] {
                            if !l[k].is_number() {
                                l[k] = json!(v)
                            }
                            changed |= number(ui, &mut l[k], label, 0., 100.)
                        }
                    }
                }
            });
        if changed {
            self.link_edit()
        }
        self.command(cmd)
    }
    pub(super) fn link_edit(&mut self) {
        model::sync(&mut self.p["scenes"][self.si], self.oi);
        self.touch()
    }
    pub(super) fn editor(&mut self, ctx: &Context) {
        if self.all {
            let mut changed = false;
            egui::CentralPanel::default().show(ctx, |ui| {
                changed = self.overview.ui(
                    ui,
                    &mut self.p["scenes"][self.si],
                    &mut self.oi,
                    &mut self.li,
                    self.time,
                    &texture(ctx, &self.media, &self.assets, &self.active, "editor"),
                )
            });
            if changed {
                self.touch()
            }
            if self.overview.close {
                self.all = false;
                self.canvas = Canvas::default()
            }
            return;
        }
        egui::SidePanel::left("tools")
            .exact_width(43.)
            .resizable(false)
            .show(ctx, |ui| {
                for (a, g, h) in [
                    ("moveTool", "↕", crate::i18n::t("Перемещение · V")),
                    ("transform", "⛶", crate::i18n::t("Трансформация · Ctrl+T")),
                    ("handTool", "✋", crate::i18n::t("Рука · H")),
                    ("sources", "+", crate::i18n::t("Источники")),
                    ("media", "▣", crate::i18n::t("Импорт")),
                    ("text", "T", crate::i18n::t("Текст")),
                    ("rect", "□", crate::i18n::t("Фигура")),
                    ("comment", "✎", crate::i18n::t("Комментарий")),
                    ("zoomIn", "+", crate::i18n::t("Увеличить")),
                    ("zoomOut", "−", crate::i18n::t("Уменьшить")),
                    ("fit", "↔", crate::i18n::t("Вписать")),
                ] {
                    if ui
                        .add_sized(
                            [31., 30.],
                            egui::Button::new(R::new(g).size(18.)).selected(
                                (a == "handTool" && self.canvas.hand)
                                    || (a == "comment" && self.canvas.comment),
                            ),
                        )
                        .on_hover_text(h)
                        .clicked()
                    {
                        self.command(a)
                    }
                    if matches!(a, "handTool" | "comment") {
                        ui.separator();
                    }
                }
            });
        egui::SidePanel::left("library")
            .default_width(199.)
            .width_range(158.0..=355.)
            .show(ctx, |ui| self.library_panel(ui));
        egui::SidePanel::right("inspect")
            .default_width(263.)
            .width_range(218.0..=430.)
            .show(ctx, |ui| self.inspector(ui));
        egui::TopBottomPanel::bottom("animation")
            .resizable(true)
            .default_height(255.)
            .height_range(155.0..=ctx.screen_rect().height() * 0.62)
            .show(ctx, |ui| {
                if self.tl.ui(
                    ui,
                    &mut self.p["scenes"][self.si],
                    self.oi,
                    &mut self.li,
                    &mut self.time,
                    &mut self.playing,
                ) {
                    self.link_edit()
                }
            });
        egui::CentralPanel::default()
            .frame(egui::Frame::new().fill(BG))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    if ui.button(crate::i18n::t("▤  Вся сцена")).clicked() {
                        self.command("overview")
                    }
                    if ui
                        .button("+")
                        .on_hover_text(crate::i18n::t("Добавить экран"))
                        .clicked()
                    {
                        self.command("addScreen")
                    }
                    let mut cmd = "";
                    egui::ScrollArea::horizontal()
                        .id_salt("tabs")
                        .max_height(30.)
                        .show(ui, |ui| {
                            ui.horizontal(|ui| {
                                let screens = list(&self.p["scenes"][self.si]["screens"]);
                                for (i, s) in screens.iter().enumerate() {
                                    let r = button(ui, text(&s["name"]), i == self.oi);
                                    if r.clicked() || r.secondary_clicked() {
                                        self.oi = i;
                                        self.li = 0;
                                        self.canvas = Default::default()
                                    }
                                    if r.secondary_clicked() {
                                        cmd =
                                            menus::popup("screen", screens.len() > 1).unwrap_or("")
                                    }
                                }
                            })
                        });
                    self.command(cmd)
                });
                let s = self.screen();
                ui.horizontal(|ui| {
                    ui.weak(format!(
                        "{:.1}%     {} × {}     •     Rust + wgpu",
                        self.canvas.scale() * 100.,
                        s["w"],
                        s["h"]
                    ));
                });
                if self.canvas.edit(
                    ui,
                    &mut self.p["scenes"][self.si]["screens"][self.oi],
                    self.time,
                    &mut self.li,
                    &texture(ctx, &self.media, &self.assets, &self.active, "editor"),
                ) {
                    self.link_edit()
                }
                if let Some(target) = self.canvas.context.take() {
                    if let Some(cmd) = menus::popup(target, !self.layer().is_null()) {
                        self.command(cmd)
                    }
                }
            });
    }
}
