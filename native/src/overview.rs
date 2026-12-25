//! Native cross-screen arrangement. Logical positions are independent of display routing.
use crate::{animation, canvas, model};
use egui::{
    self, pos2, vec2, Align2, Color32, FontId, Pos2, Rect, Sense, Stroke, TextureId, Ui, Vec2,
};
use serde_json::{json, Value};
const BLUE: Color32 = Color32::from_rgb(89, 181, 255);
const GREEN: Color32 = Color32::from_rgb(74, 208, 147);
#[derive(Default)]
pub struct Overview {
    pub close: bool,
    zoom: f32,
    pan: Vec2,
    layout: bool,
    targets: Vec<bool>,
    scene_id: String,
    drag: Option<Drag>,
    press: Pos2,
    status: String,
}
#[derive(Clone, Copy)]
enum Drag {
    Pan(Vec2),
    Screen(usize),
    Layer(usize, usize),
}
fn dimensions(s: &Value) -> Vec2 {
    let dim = |p: &str| s[p].as_f64().unwrap_or(1.).max(1.) as f32;
    vec2(dim("w"), dim("h"))
}
fn layers(s: &Value) -> &[Value] {
    s["layers"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}
fn handle(l: &Value, origin: Pos2, t: f32) -> [Pos2; 4] {
    let [x, y, w, h, _, angle] = animation::pose(l, t);
    let c = origin + vec2(x + w / 2., y + h / 2.);
    let (sin, cos) = angle.to_radians().sin_cos();
    let a = vec2(cos, sin) * w / 2.;
    let b = vec2(-sin, cos) * h / 2.;
    [c - a - b, c + a - b, c + a + b, c - a + b]
}
fn touches(corners: [Pos2; 4], r: Rect) -> bool {
    if !Rect::from_points(&corners).intersects(r) {
        return false;
    }
    let center = r.center();
    for axis in [corners[1] - corners[0], corners[3] - corners[0]] {
        let radius = (axis.x.abs() * r.width() + axis.y.abs() * r.height()) * 0.5;
        if corners.iter().all(|p| (*p - center).dot(axis) >= radius)
            || corners.iter().all(|p| (*p - center).dot(axis) <= -radius)
        {
            return false;
        }
    }
    true
}
fn snapped(world: &[Rect], i: usize, d: Vec2, tolerance: f32) -> Vec2 {
    let r = world[i].translate(d);
    let mut result = d;
    for axis in 0..2 {
        let mut best = tolerance;
        for (j, target) in world.iter().enumerate() {
            if j == i {
                continue;
            }
            for a in [r.min[axis], r.max[axis]] {
                for b in [target.min[axis], target.max[axis]] {
                    if (a - b).abs() < best {
                        result[axis] = d[axis] + b - a;
                        best = (a - b).abs();
                    }
                }
            }
        }
        result[axis] = result[axis].round();
    }
    result
}
fn arrange(sc: &mut Value, world: &[Rect], index: usize, point: Pos2) {
    for (i, r) in world.iter().enumerate() {
        let p = if i == index { point } else { r.min };
        sc["screens"][i]["origin"] = json!([p.x.round(), p.y.round()]);
    }
    // A spanning layer retains its world pose across a screen rearrangement.
    // Prefer members on the unmoved screens as the source for projection.
    for i in 0..world.len() {
        if i != index {
            model::sync(sc, i)
        }
    }
}
impl Overview {
    fn fit(&mut self) {
        self.zoom = 1.;
        self.pan = Vec2::ZERO
    }
    fn zoom(&mut self, factor: f32, about: Vec2) {
        let zoom = (self.zoom * factor).clamp(0.25, 96.);
        self.pan = about - (about - self.pan) * (zoom / self.zoom);
        self.zoom = zoom;
    }
    pub fn ui(
        &mut self,
        ui: &mut Ui,
        scene: &mut Value,
        oi: &mut usize,
        li: &mut usize,
        time: f32,
        textures: &impl Fn(&Value, f32) -> Option<TextureId>,
    ) -> bool {
        let id = scene["id"].as_str().unwrap_or_default();
        let screens = scene["screens"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        if screens.is_empty() {
            return false;
        }
        if id != self.scene_id || screens.len() != self.targets.len() {
            self.scene_id = id.to_owned();
            self.targets = vec![true; screens.len()];
            self.drag = None;
            self.fit();
            self.status.clear();
        }
        *oi = (*oi).min(screens.len() - 1);
        let mut world: Vec<_> = screens
            .iter()
            .zip(model::origins(scene))
            .map(|(s, [x, y])| Rect::from_min_size(pos2(x, y), dimensions(s)))
            .collect();
        let total = world.iter().copied().reduce(|a, b| a.union(b)).unwrap();
        ui.horizontal_wrapped(|ui| {
            ui.strong(crate::i18n::t("Вся сцена"));
            ui.separator();
            ui.selectable_value(&mut self.layout, false, crate::i18n::t("Слои"));
            ui.selectable_value(&mut self.layout, true, crate::i18n::t("Расставить экраны"));
            ui.separator();
            if ui.small_button("−").clicked() {
                self.zoom(0.8, Vec2::ZERO)
            }
            ui.monospace(format!("{:.0}%", 100. * self.zoom));
            if ui.small_button("+").clicked() {
                self.zoom(1.25, Vec2::ZERO)
            }
            if ui.button(crate::i18n::t("Вписать")).clicked() {
                self.fit()
            }
            ui.separator();
            ui.label(crate::fmt_ui!("{time:.2} с", "{time:.2}"));
            if ui.button(crate::i18n::t("В редактор")).clicked() {
                self.close = true
            }
        });
        let available = ui.available_rect_before_wrap();
        let side = available
            .width()
            .min(233.)
            .min((available.width() * 0.43).max(100.));
        let view = Rect::from_min_max(
            available.min,
            pos2(
                (available.right() - side - 8.).max(available.left() + 10.),
                (available.bottom() - 34.).max(available.top() + 10.),
            ),
        );
        let controls = Rect::from_min_max(pos2(view.right() + 6., available.top()), available.max);
        let mut target_mode = None;
        let mut origin = None;
        let mut dest = *oi;
        let mut delta = vec2(0., 0.);
        let mut active_targets = Vec::new();
        ui.scope_builder(
            egui::UiBuilder::new()
                .max_rect(controls)
                .layout(egui::Layout::top_down(egui::Align::Min)),
            |ui| {
                ui.set_clip_rect(controls.intersect(ui.clip_rect()));
                egui::ScrollArea::vertical()
                    .id_salt("overview-controls")
                    .show(ui, |ui| {
                        ui.strong(crate::i18n::t("Экран"));
                        let title = |i: usize| {
                            format!(
                                "{} · {}",
                                i + 1,
                                screens[i]["name"]
                                    .as_str()
                                    .unwrap_or(crate::i18n::t("Экран"))
                            )
                        };
                        egui::ComboBox::from_id_salt("screen")
                            .width((side - 14.).max(80.))
                            .selected_text(title(*oi))
                            .show_ui(ui, |ui| {
                                for i in 0..screens.len() {
                                    if ui.selectable_value(oi, i, title(i)).changed() {
                                        *li = 0;
                                        self.status.clear()
                                    }
                                }
                            });
                        let r = world[*oi];
                        let mut pos = r.min;
                        ui.horizontal_wrapped(|ui| {
                            ui.label("X");
                            let x = animation::scrub(ui, &mut pos.x, -1e7, 1e7);
                            ui.label("Y");
                            let y = animation::scrub(ui, &mut pos.y, -1e7, 1e7);
                            if x || y {
                                origin = Some((*oi, pos))
                            }
                        });
                        ui.weak(format!("{} × {} px", r.width(), r.height()));
                        ui.separator();
                        ui.strong(crate::i18n::t("Слой"));
                        let stack = layers(&screens[*oi]);
                        *li = (*li).min(stack.len().saturating_sub(1));
                        if stack.is_empty() {
                            ui.weak(crate::i18n::t("Нет слоёв · Ctrl+V для вставки"));
                            return;
                        }
                        let caption =
                            |j: usize| stack[j]["name"].as_str().unwrap_or(crate::i18n::t("Слой"));
                        egui::ComboBox::from_id_salt("overview-layer")
                            .width((side - 14.).max(80.))
                            .selected_text(caption(*li))
                            .show_ui(ui, |ui| {
                                for j in (0..stack.len()).rev() {
                                    if ui.selectable_value(li, j, caption(j)).changed() {
                                        self.layout = false;
                                        self.status.clear()
                                    }
                                }
                            });
                        ui.weak(match stack[*li]["linkMode"].as_str() {
                            Some("mirror") => crate::i18n::t("Связанная копия"),
                            Some("span") => crate::i18n::t("Общее полотно"),
                            _ => crate::i18n::t("Независимый слой"),
                        });
                        ui.separator();
                        ui.strong(crate::i18n::t("Связать экраны"));
                        for i in 0..screens.len() {
                            if i == *oi {
                                self.targets[i] = true
                            }
                            ui.add_enabled(
                                i != *oi,
                                egui::Checkbox::new(&mut self.targets[i], title(i)),
                            );
                            if self.targets[i] {
                                active_targets.push(i)
                            }
                        }
                        for (mode, label) in [
                            ("spanFit", crate::i18n::t("Растянуть на экраны")),
                            ("mirror", crate::i18n::t("Дублировать со связью")),
                            ("unlink", crate::i18n::t("Разорвать связь")),
                        ] {
                            let enabled = if mode == "unlink" {
                                stack[*li]["linkId"].is_string()
                            } else {
                                active_targets.len() > 1
                            };
                            if ui
                                .add_enabled(
                                    enabled,
                                    egui::Button::new(label)
                                        .min_size(vec2((side - 16.).max(10.), 25.)),
                                )
                                .clicked()
                            {
                                target_mode = Some(mode);
                                dest = *oi;
                            }
                        }
                        ui.separator();
                        ui.weak(crate::i18n::t(
                            "Ctrl+C / Ctrl+X / Ctrl+V\nКопировать, вырезать, вставить",
                        ));
                    });
            },
        );

        let sense = ui.interact(
            view,
            ui.make_persistent_id("scene-viewport"),
            Sense::click_and_drag(),
        );
        let center = view.center();
        let pointer = ui.input(|i| i.pointer.interact_pos()).unwrap_or(center);
        if sense.hovered() && self.drag.is_none() {
            let wheel = ui.input(|i| i.raw_scroll_delta.y);
            if wheel != 0. {
                self.zoom((wheel * 0.003).exp(), pointer - center)
            }
        }
        let scale = (((view.width() - 48.).max(1.) / total.width())
            .min((view.height() - 48.).max(1.) / total.height())
            * self.zoom)
            .max(0.000001);
        let transform = |p: Pos2, pan: Vec2| center + pan + (p - total.center()) * scale;
        let pan = self.pan;
        let to_world = |p: Pos2| total.center() + (p - center - pan) / scale;
        let hit = |p: Pos2| world.iter().rposition(|r| r.contains(p));
        let press = ui.input(|i| i.pointer.press_origin()).unwrap_or(pointer);
        let modifiers = ui.input(|i| i.modifiers);
        if sense.drag_started() || sense.clicked() {
            self.press = press;
            let start = to_world(press);
            self.status.clear();
            self.drag = if sense.drag_started_by(egui::PointerButton::Middle) {
                Some(Drag::Pan(self.pan))
            } else if let Some(i) = hit(start) {
                *oi = i;
                *li = (*li).min(layers(&screens[i]).len().saturating_sub(1));
                if self.layout {
                    Some(Drag::Screen(i))
                } else if let Some(j) =
                    canvas::hit_layer(layers(&screens[i]), start - world[i].min.to_vec2(), time)
                {
                    *li = j;
                    Some(Drag::Layer(i, j))
                } else {
                    None
                }
            } else {
                Some(Drag::Pan(self.pan))
            };
            if sense.double_clicked() && !self.layout && hit(start).is_some() {
                self.close = true
            }
            if !sense.drag_started() {
                self.drag = None
            }
        }
        let mut outline = if !self.layout {
            layers(&screens[*oi])
                .get(*li)
                .map(|l| handle(l, world[*oi].min, time))
        } else {
            None
        };
        let mut highlight = Vec::new();
        if ui.input(|i| i.key_pressed(egui::Key::Escape)) {
            if let Some(Drag::Pan(pan)) = self.drag {
                self.pan = pan
            }
            if self.drag.is_none() {
                self.close = true
            }
            self.drag = None;
        }
        let release = sense.drag_stopped();
        if let Some(drag) = self.drag {
            let raw = pointer - self.press;
            delta = vec2((raw.x / scale).round(), (raw.y / scale).round());
            match drag {
                Drag::Pan(start) => self.pan = start + raw,
                Drag::Screen(i) => {
                    if !modifiers.alt {
                        delta = snapped(&world, i, delta, 6. / scale)
                    }
                    world[i] = world[i].translate(delta);
                    self.status = crate::fmt_ui!(
                        "Экран {} · X {:.0}   Y {:.0}",
                        "{}\u{1f}{:.0}\u{1f}{:.0}",
                        i + 1,
                        world[i].left(),
                        world[i].top()
                    );
                    if release {
                        origin = Some((i, world[i].min))
                    }
                }
                Drag::Layer(i, j) => {
                    if let Some(l) = layers(&screens[i]).get(j) {
                        let corners = handle(l, world[i].min + delta, time);
                        outline = Some(corners);
                        let hovered = hit(to_world(pointer));
                        let mode = if modifiers.shift {
                            "span"
                        } else if modifiers.command {
                            "copy"
                        } else {
                            "move"
                        };
                        if modifiers.shift {
                            highlight = world
                                .iter()
                                .enumerate()
                                .filter_map(|(k, r)| (i == k || touches(corners, *r)).then_some(k))
                                .collect();
                        } else if let Some(k) = hovered {
                            highlight.push(k)
                        }
                        self.status = format!(
                            "{} · ΔX {:.0}   ΔY {:.0}",
                            match mode {
                                "span" => crate::i18n::t("Общее полотно"),
                                "copy" => crate::i18n::t("Копия"),
                                _ => crate::i18n::t("Перенос"),
                            },
                            delta.x,
                            delta.y
                        );
                        if release {
                            if mode == "span" && highlight.len() > 1 {
                                target_mode = Some(mode);
                                active_targets = highlight.clone();
                                dest = hovered.filter(|n| highlight.contains(n)).unwrap_or(i);
                            } else if let Some(k) = hovered {
                                target_mode = Some(if mode == "span" { "move" } else { mode });
                                dest = k;
                            } else {
                                self.status =
                                    crate::i18n::t("Перенос отменён. Отпустите слой над экраном.")
                                        .into();
                            }
                        }
                    }
                }
            }
        }
        if release || !ui.input(|i| i.pointer.any_down()) {
            self.drag = None
        }
        let painter = ui.painter_at(view);
        painter.rect_filled(view, 0, Color32::from_rgb(22, 24, 28));
        let offset = self.pan;
        for i in 0..=(view.width() / 16.) as usize {
            for j in 0..=(view.height() / 16.) as usize {
                painter.circle_filled(
                    view.min + vec2((i * 16) as f32, (j * 16) as f32),
                    0.7,
                    Color32::from_gray(60),
                );
            }
        }
        ui.scope_builder(egui::UiBuilder::new().max_rect(view), |ui| {
            ui.set_clip_rect(view.intersect(ui.clip_rect()));
            for (i, s) in screens.iter().enumerate() {
                let r =
                    Rect::from_min_size(transform(world[i].min, offset), world[i].size() * scale);
                if !view.intersects(r) {
                    continue;
                }
                canvas::paint(ui, r, s, time, textures, true);
                let color = if highlight.contains(&i) {
                    GREEN
                } else if *oi == i {
                    BLUE
                } else {
                    Color32::from_gray(150)
                };
                painter.rect_stroke(
                    r,
                    0,
                    Stroke::new(if *oi == i { 2_f32 } else { 1_f32 }, color),
                    egui::StrokeKind::Inside,
                );
                let title = format!(
                    "{} · {}",
                    i + 1,
                    s["name"].as_str().unwrap_or(crate::i18n::t("Экран"))
                );
                let label = painter.with_clip_rect(r);
                let galley = label.layout_no_wrap(title, FontId::proportional(12.), Color32::WHITE);
                label.rect_filled(
                    Rect::from_min_size(r.min + vec2(1., 1.), galley.size() + vec2(12., 6.)),
                    0,
                    if *oi == i {
                        Color32::from_rgb(26, 98, 154)
                    } else {
                        Color32::from_black_alpha(180)
                    },
                );
                label.galley(r.min + vec2(7., 4.), galley, Color32::WHITE);
            }
        });
        if let Some(corners) = outline {
            let points = corners.map(|p| transform(p, offset));
            painter.add(egui::Shape::closed_line(
                points.to_vec(),
                Stroke::new(1.5_f32, BLUE),
            ));
            for p in points {
                painter.circle_filled(p, 3., BLUE);
            }
        }
        let message = if !self.status.is_empty() {
            self.status.as_str()
        } else if self.layout {
            crate::i18n::t("Перетащите экран · Alt отключает привязку")
        } else {
            crate::i18n::t(
                "Перенос мышью · Ctrl копирует · Shift объединяет · Колесо меняет масштаб",
            )
        };
        ui.painter_at(available).text(
            pos2(view.left() + 5., view.bottom() + 15.),
            Align2::LEFT_CENTER,
            message,
            FontId::proportional(12.),
            Color32::LIGHT_GRAY,
        );
        ui.allocate_rect(available, Sense::hover());
        if let Some((i, p)) = origin {
            arrange(scene, &world, i, p);
            return true;
        }
        if let Some(mode) = target_mode {
            if let Some((i, j)) = model::transfer(
                scene,
                *oi,
                *li,
                dest,
                mode,
                [delta.x, delta.y],
                &active_targets,
            ) {
                *oi = i;
                *li = j;
                self.status = match mode {
                    "mirror" => crate::i18n::t("Связанные копии созданы"),
                    "span" | "spanFit" => crate::i18n::t("Общее полотно создано"),
                    "copy" => crate::i18n::t("Копия добавлена"),
                    "unlink" => crate::i18n::t("Связь разорвана"),
                    _ => crate::i18n::t("Слой перемещён"),
                }
                .into();
                return true;
            } else {
                self.status =
                    crate::i18n::t("Не удалось перенести слой. Проверьте выбранные экраны.").into()
            }
        }
        false
    }
}
