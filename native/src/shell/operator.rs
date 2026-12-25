use super::*;

fn slide(ui: &mut Ui, l: &mut Value) -> bool {
    let n = list(&l["items"]).len();
    if n == 0 {
        return false;
    }
    let mut i = l["slide"].as_u64().unwrap_or_default() as usize;
    let original = i;
    ui.horizontal(|ui| {
        if ui.add_enabled(i > 0, egui::Button::new("◀")).clicked() {
            i -= 1
        }
        ui.label(format!("{} / {}", i + 1, n));
        if ui.add_enabled(i + 1 < n, egui::Button::new("▶")).clicked() {
            i += 1
        }
    });
    if i != original {
        l["slide"] = json!(i);
        true
    } else {
        false
    }
}
fn step_fields(ui: &mut Ui, p: &mut Value, q: usize, prepared: &Value) -> (bool, Option<Target>) {
    let mut changed = false;
    let mut pick = None;
    let mut seen = HashSet::new();
    for (i, s) in list(&prepared["screens"]).iter().enumerate() {
        for (j, l) in list(&s["layers"]).iter().enumerate() {
            let id = l["linkId"].as_str().unwrap_or(text(&l["id"]));
            if !seen.insert(id)
                || !(l["dynamic"] == true || l["replaceable"] == true || l["slide"].is_number())
            {
                continue;
            }
            ui.push_id((i, j), |ui| {
                ui.horizontal(|ui| {
                    ui.add_sized(
                        [165., 24.],
                        egui::Label::new(format!("{}  /  {}", text(&s["name"]), text(&l["name"])))
                            .truncate(),
                    );
                    if l["replaceable"] == true
                        && ui.button(crate::i18n::t("Выбрать файл…")).clicked()
                    {
                        pick = Some(Target::Step(q, i, j))
                    }
                    let v = &mut p["cues"][q]["values"];
                    if l["slide"].is_number() {
                        let mut item = l.clone();
                        if slide(ui, &mut item) {
                            v[id]["source"] = item;
                            changed = true
                        }
                    }
                    if l["dynamic"] == true {
                        let mut c = l["color"].clone();
                        if color(ui, &mut c) {
                            v[id]["color"] = c;
                            changed = true
                        }
                        if l["kind"] == "text" {
                            let mut t = l["text"].clone();
                            if input(ui, &mut t) {
                                v[id]["text"] = t;
                                changed = true
                            }
                        }
                    }
                });
            });
        }
    }
    (changed, pick)
}
impl Studio {
    pub(super) fn take(&mut self, exit: bool) {
        let next = model::prepare(&self.p, self.qi);
        if next.is_null() {
            self.status = crate::i18n::t("Добавьте сцену в порядок показа").into();
            return;
        }
        self.outputs.stop_test();
        if exit {
            self.air.exit(next, &self.assets)
        } else {
            self.air.go(next, &self.assets)
        }
        if self.qi + 1 < list(&self.p["cues"]).len() {
            self.qi += 1
        }
        self.preload = true;
    }
    fn order(&mut self, ui: &mut Ui) {
        let mut change = false;
        ui.horizontal(|ui| {
            let mut switch = None;
            egui::ComboBox::from_id_salt("seq")
                .width(ui.available_width() - 42.)
                .selected_text(text(&self.p["sequenceName"]))
                .show_ui(ui, |ui| {
                    for (i, v) in list(&self.p["others"]).iter().enumerate() {
                        if ui.button(text(&v["name"])).clicked() {
                            switch = Some(i)
                        }
                    }
                });
            if ui
                .button("+")
                .on_hover_text(crate::i18n::t("Новый сценарий"))
                .clicked()
            {
                let index = list(&self.p["others"]).len();
                self.p["others"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!({"name":crate::fmt_ui!("Сценарий {}","{}",index+2),"cues":[]}));
                switch = Some(index)
            }
            if let Some(i) = switch {
                let old = json!({"name":self.p["sequenceName"],"cues":self.p["cues"]});
                let new = std::mem::replace(&mut self.p["others"][i], old);
                self.p["sequenceName"] = new["name"].clone();
                self.p["cues"] = new["cues"].clone();
                self.qi = 0;
                change = true
            }
        });
        ui.weak(crate::i18n::t("Сценарий"));
        change |= input(ui, &mut self.p["sequenceName"]);
        section(ui, crate::i18n::t("Порядок показа"));
        ui.add(
            egui::TextEdit::singleline(&mut self.search)
                .hint_text(crate::i18n::t("Поиск по названию и заметкам"))
                .desired_width(ui.available_width()),
        );
        let filter = self.search.to_lowercase();
        egui::ScrollArea::vertical()
            .id_salt("order")
            .max_height(ui.available_height() * 0.5)
            .show(ui, |ui| {
                for (i, c) in list(&self.p["cues"]).iter().enumerate() {
                    if let Some(sc) = list(&self.p["scenes"]).iter().find(|s| s["id"] == c["id"]) {
                        if !format!("{} {}", text(&sc["name"]), text(&c["notes"]))
                            .to_lowercase()
                            .contains(&filter)
                        {
                            continue;
                        }
                        if row(
                            ui,
                            &crate::fmt_ui!(
                                "{:02}    {}      {} с",
                                "{:02}\u{1f}{}\u{1f}{}",
                                i + 1,
                                text(&sc["name"]),
                                num(&sc["duration"])
                            ),
                            i == self.qi,
                        )
                        .clicked()
                        {
                            self.qi = i;
                            self.preload = true
                        }
                    }
                }
            });
        ui.horizontal(|ui| {
            let q = self.p["cues"].as_array_mut().unwrap();
            let i = self.qi;
            if ui.add_enabled(i > 0, egui::Button::new("↑")).clicked() {
                q.swap(i, i - 1);
                self.qi -= 1;
                change = true
            }
            if ui
                .add_enabled(i + 1 < q.len(), egui::Button::new("↓"))
                .clicked()
            {
                q.swap(i, i + 1);
                self.qi += 1;
                change = true
            }
            if ui
                .add_enabled(!q.is_empty(), egui::Button::new(crate::i18n::t("Убрать")))
                .clicked()
            {
                q.remove(i);
                self.qi = i.min(q.len().saturating_sub(1));
                change = true
            }
        });
        if !list(&self.p["cues"]).is_empty() {
            ui.weak(crate::i18n::t("Заметки оператора"));
            let mut note = text(&self.p["cues"][self.qi]["notes"]).to_string();
            if ui
                .add(
                    egui::TextEdit::multiline(&mut note)
                        .desired_width(ui.available_width())
                        .desired_rows(3),
                )
                .changed()
            {
                self.p["cues"][self.qi]["notes"] = json!(note);
                change = true
            }
        }
        section(ui, crate::i18n::t("Добавить сцену"));
        egui::ScrollArea::vertical()
            .id_salt("append")
            .show(ui, |ui| {
                let mut add = None;
                for sc in list(&self.p["scenes"]) {
                    if row(ui, &format!("+   {}", text(&sc["name"])), false).clicked() {
                        add = Some(sc["id"].clone())
                    }
                }
                if let Some(id) = add {
                    let q = self.p["cues"].as_array_mut().unwrap();
                    self.qi = q.len();
                    q.push(json!({"id":id,"values":{}}));
                    change = true
                }
            });
        if change {
            self.touch()
        }
    }
    pub(super) fn show(&mut self, ctx: &Context) {
        egui::SidePanel::left("sequence")
            .default_width(260.)
            .width_range(190.0..=450.)
            .show(ctx, |ui| self.order(ui));
        egui::CentralPanel::default()
            .frame(egui::Frame::new().fill(BG).inner_margin(10.))
            .show(ctx, |ui| {
                ui.horizontal_wrapped(|ui| {
                    if ui.button("←").clicked() {
                        self.command("prev")
                    }
                    if primary(ui, crate::i18n::t("В эфир  ·  Пробел"), GREEN) {
                        self.take(false)
                    }
                    if ui.button("→").clicked() {
                        self.command("next")
                    }
                    if ui
                        .button(crate::i18n::t("Выход → следующий"))
                        .on_hover_text(crate::i18n::t(
                            "Проиграть заключительную часть, затем запустить подготовку",
                        ))
                        .clicked()
                    {
                        self.take(true)
                    }
                    if ui.button(crate::i18n::t("Выход → чёрный")).clicked() {
                        self.air.exit(Value::Null, &self.assets)
                    }
                    if ui.button(crate::i18n::t("Затемнить")).clicked() {
                        self.command("black")
                    }
                    let n = self.num_outputs();
                    egui::ComboBox::from_id_salt("show-monitor")
                        .width(108.)
                        .selected_text(crate::fmt_ui!("Просмотр {}", "{}", self.oi + 1))
                        .show_ui(ui, |ui| {
                            for i in 0..n {
                                ui.selectable_value(
                                    &mut self.oi,
                                    i,
                                    crate::fmt_ui!("Выход {}", "{}", i + 1),
                                );
                            }
                        });
                });
                let clients = server::receivers();
                let msg = if self.air.next.is_some() {
                    crate::i18n::t("Идёт анимация выхода").into()
                } else if clients.is_empty() {
                    crate::fmt_ui!(
                        "Локальные окна  {}    /    Сетевых приёмников нет",
                        "{}",
                        self.outputs.count()
                    )
                } else {
                    clients.join("    ")
                };
                ui.add(egui::Label::new(R::new(msg).small().color(C::LIGHT_GRAY)).truncate());
                let prep = model::prepare(&self.p, self.qi);
                let live = self.air.current();
                let t = model::playback(live);
                let width = ui.available_width();
                let h = (ui.available_height() * 0.57).min(width * 0.36).max(145.);
                ui.horizontal_top(|ui| {
                    for (slot, sc, w, t, c, name) in [
                        ("live", live, width * 0.59, t, RED, crate::i18n::t("Эфир")),
                        (
                            "preview",
                            &prep,
                            width * 0.40,
                            1.5,
                            GREEN,
                            crate::i18n::t("Подготовка"),
                        ),
                    ] {
                        ui.allocate_ui_with_layout(
                            vec2(w, h + 32.),
                            egui::Layout::top_down(egui::Align::Min),
                            |ui| {
                                let (r, _) =
                                    ui.allocate_exact_size(vec2(w, 2.), egui::Sense::hover());
                                ui.painter().rect_filled(r, 0., c);
                                ui.horizontal(|ui| {
                                    ui.colored_label(
                                        c,
                                        format!(
                                            "{}  ·  {}",
                                            name,
                                            sc["name"].as_str().unwrap_or("—")
                                        ),
                                    );
                                    if slot == "live" {
                                        let f = (t * 25.) as usize;
                                        ui.monospace(format!(
                                            "{:02}:{:02}:{:02}",
                                            f / 1500,
                                            f / 25 % 60,
                                            f % 25
                                        ));
                                    }
                                });
                                let (r, _) =
                                    ui.allocate_exact_size(vec2(w, h), egui::Sense::hover());
                                preview(
                                    ui,
                                    r,
                                    &sc["screens"][self.oi],
                                    t,
                                    &texture(ctx, &self.media, &self.assets, &self.active, slot),
                                )
                            },
                        );
                    }
                });
                egui::ScrollArea::vertical()
                    .id_salt("fields")
                    .show(ui, |ui| {
                        section(ui, crate::i18n::t("Настройки следующего шага"));
                        let (changed, pick) = step_fields(ui, &mut self.p, self.qi, &prep);
                        if changed {
                            self.touch()
                        }
                        if let Some(target) = pick {
                            self.open_sources(target)
                        }
                        if self.air.live["screens"].get(self.oi).is_some() {
                            ui.separator();
                            ui.horizontal(|ui| {
                                ui.colored_label(RED, crate::i18n::t("В эфире"));
                                if ui.button(crate::i18n::t("+ Добавить источник")).clicked()
                                {
                                    self.open_sources(Target::Live(self.oi, None))
                                }
                                ui.weak(crate::i18n::t("Синхронно на всех назначенных выходах"));
                            });
                            let mut edit = None;
                            let mut modified = false;
                            let mut remove = None;
                            if let Some(layers) =
                                self.air.live["screens"][self.oi]["layers"].as_array_mut()
                            {
                                for (j, l) in layers.iter_mut().enumerate() {
                                    ui.push_id(("live", j), |ui| {
                                        ui.horizontal_wrapped(|ui| {
                                            ui.add_sized(
                                                [150., 24.],
                                                egui::Label::new(text(&l["name"])).truncate(),
                                            );
                                            if ui.button(crate::i18n::t("Заменить…")).clicked()
                                            {
                                                edit = Some(j)
                                            }
                                            if l["kind"] == "video" {
                                                modified |= transport::controls(ui, l, t)
                                            }
                                            if l["slide"].is_number() {
                                                modified |= slide(ui, l)
                                            }
                                            if ui.button(crate::i18n::t("Убрать")).clicked() {
                                                remove = Some(j)
                                            }
                                            if l["kind"] == "text" {
                                                modified |= input(ui, &mut l["text"])
                                            }
                                        })
                                    });
                                }
                                if let Some(j) = remove {
                                    layers.remove(j);
                                    modified = true
                                }
                            }
                            if modified {
                                model::sync(&mut self.air.live, self.oi);
                                self.air.update(&self.assets)
                            }
                            if let Some(j) = edit {
                                self.open_sources(Target::Live(self.oi, Some(j)))
                            }
                        }
                    });
            });
    }
}
