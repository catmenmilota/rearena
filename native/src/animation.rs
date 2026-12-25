//! Scene-local seconds, six independent curves and an optional three-part clock.
//! All serialized fields use the same units as the browser receiver.
use eframe::egui::{
    self, pos2, vec2, Align2, Color32, FontId, Key, Pos2, Rect, Sense, Shape, Stroke, Ui,
};
use serde_json::{json, Value};
use std::collections::HashSet;

const PROPS: [&str; 6] = ["x", "y", "w", "h", "opacity", "rotation"];
const NAMES: [&str; 6] = [
    "Позиция X",
    "Позиция Y",
    "Ширина",
    "Высота",
    "Непрозр.",
    "Поворот",
];
const EPS: f32 = 0.005;
const FPS: f32 = 25.;
fn number(v: &Value, default: f32) -> f32 {
    v.as_f64()
        .map(|n| n as f32)
        .filter(|n| n.is_finite())
        .unwrap_or(default)
}
fn duration(scene: &Value) -> f32 {
    number(&scene["duration"], 10.).max(0.01)
}
fn sections(scene: &Value) -> Option<(f32, f32, bool)> {
    let p = &scene["phases"];
    if p["enabled"] != true {
        return None;
    }
    let end = duration(scene);
    let intro = number(&p["entry"], 0.).clamp(0., end);
    let out = number(&p["exit"], 0.).clamp(0., end - intro);
    Some((intro, (end - out).max(intro), p["idleLoop"] == true))
}
/// `exit` measures wall time since the operator requested an exit, independent
/// of the number of cycles already played.
pub fn clock(scene: &Value, elapsed: f32, exit: Option<f32>) -> f32 {
    let end = duration(scene);
    let elapsed = elapsed.max(0.);
    if let Some((first, last, repeat)) = sections(scene) {
        if let Some(dt) = exit {
            return (last + dt.max(0.)).min(end);
        }
        if elapsed < first {
            return elapsed;
        }
        if repeat && last > first {
            return first + (elapsed - first) % (last - first);
        }
        return elapsed.min(last);
    }
    if scene["loop"] == true {
        elapsed % end
    } else {
        elapsed.min(end)
    }
}
pub fn exit_duration(scene: &Value) -> u64 {
    sections(scene).map_or(0, |(_, last, _)| {
        ((duration(scene) - last) * 1000.).round() as u64
    })
}
pub fn finished(scene: &Value, _elapsed: f32, exit: Option<f32>) -> bool {
    exit.is_some_and(|dt| {
        sections(scene).is_none_or(|(_, last, _)| dt >= duration(scene) - last - 0.00001)
    })
}
fn limit(p: &str, v: f32) -> f32 {
    match p {
        "w" | "h" => v.max(1.),
        "opacity" => v.clamp(0., 100.),
        _ => v,
    }
}
fn when(k: &Value) -> f32 {
    number(&k["t"], 0.)
}
fn track<'a>(l: &'a Value, p: &str) -> &'a [Value] {
    let list = if l["tracks"].is_object() {
        &l["tracks"][p]
    } else {
        &l["keys"]
    };
    list.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn val(k: &Value, p: &str) -> f32 {
    number(&k["v"], number(&k[p], 0.))
}
fn handle(k: &Value, incoming: bool) -> [f32; 2] {
    let h = &k[if incoming { "in" } else { "out" }];
    [
        number(&h[0], if incoming { 2. / 3. } else { 1. / 3. }).clamp(0., 1.),
        number(&h[1], if incoming { 1. } else { 0. }),
    ]
}
fn cubic(t: f64, a: f64, b: f64) -> f64 {
    let u = 1. - t;
    3. * u * u * t * a + 3. * u * t * t * b + t * t * t
}
fn interpolate(a: &Value, b: &Value, p: &str, t: f32) -> f32 {
    let (x, y) = (val(a, p), val(b, p));
    if a["mode"] == "hold" {
        return x;
    }
    let mut f = ((t - when(a)) / (when(b) - when(a))).clamp(0., 1.);
    if a["mode"] == "bezier" {
        let ([u, v], [w, z]) = (handle(a, false), handle(b, true));
        // The graph is parametric. Invert x before evaluating y.
        let (mut lo, mut hi) = (0., 1.);
        for _ in 0..24 {
            let m = (lo + hi) * 0.5;
            if cubic(m, u.into(), w.into()) < f as f64 {
                lo = m
            } else {
                hi = m
            }
        }
        f = cubic((lo + hi) * 0.5, v.into(), z.into()) as f32;
    }
    x + (y - x) * f
}
fn sample(l: &Value, p: &str, t: f32) -> f32 {
    let keys = track(l, p);
    let i = keys.partition_point(|k| when(k) < t);
    let value = match (keys.get(i.wrapping_sub(1)), keys.get(i)) {
        (_, Some(b)) if when(b) == t => val(b, p),
        (Some(a), Some(b)) => interpolate(a, b, p, t),
        (Some(a), None) | (None, Some(a)) => val(a, p),
        _ => number(&l[p], if p == "opacity" { 100. } else { 0. }),
    };
    limit(p, value)
}
pub fn pose(layer: &Value, t: f32) -> [f32; 6] {
    PROPS.map(|p| sample(layer, p, t))
}
pub fn migrate(l: &mut Value) {
    if !l.is_object() {
        return;
    }
    if !l["tracks"].is_object() {
        let mut tracks = json!({});
        for p in PROPS {
            let mut a: Vec<_> = track(l, p)
                .iter()
                .map(|k| json!({"t":when(k),"v":val(k,p)}))
                .collect();
            a.sort_by(|x, y| when(x).total_cmp(&when(y)));
            tracks[p] = Value::Array(a);
        }
        l["tracks"] = tracks;
    }
    for p in PROPS {
        if !l["tracks"][p].is_array() {
            l["tracks"][p] = json!([])
        }
    }
    l["keys"] = json!([]);
}
fn editing<'a>(l: &'a mut Value, p: &str) -> &'a mut Vec<Value> {
    if !l["tracks"][p].is_array() {
        migrate(l)
    }
    l["tracks"][p].as_array_mut().expect("animation track")
}
fn index(keys: &[Value], t: f32) -> Option<usize> {
    let i = keys.partition_point(|k| when(k) < t - EPS);
    keys.get(i)
        .filter(|k| (when(k) - t).abs() <= EPS)
        .map(|_| i)
}
fn rounded(t: f32) -> f32 {
    (t * 100.).round() / 100.
}
fn put(l: &mut Value, p: &str, t: f32, v: f32) {
    let keys = editing(l, p);
    let value = limit(p, v);
    let t = rounded(t.max(0.));
    if let Some(i) = index(keys, t) {
        keys[i]["v"] = json!(value)
    } else {
        let i = keys.partition_point(|k| when(k) < t);
        keys.insert(i, json!({"t":t,"v":value}));
    }
}
pub fn set(l: &mut Value, p: &str, t: f32, v: f32) {
    if !v.is_finite() || !PROPS.contains(&p) {
        return;
    }
    if track(l, p).is_empty() {
        l[p] = json!(limit(p, v))
    } else {
        put(l, p, t, v)
    }
}
fn remove(l: &mut Value, p: &str, t: f32) -> bool {
    if let Some(i) = index(track(l, p), t) {
        let keys = editing(l, p);
        let old = keys.remove(i);
        if keys.is_empty() {
            l[p] = old["v"].clone()
        }
        true
    } else {
        false
    }
}
pub fn key(l: &mut Value, t: f32) {
    for (p, v) in PROPS.into_iter().zip(pose(l, t)) {
        put(l, p, t, v)
    }
}
pub fn unkey(l: &mut Value, t: f32) {
    for p in PROPS {
        remove(l, p, t);
    }
}
fn times(l: &Value) -> Vec<f32> {
    let mut all: Vec<_> = PROPS
        .iter()
        .flat_map(|p| track(l, p).iter().map(when))
        .collect();
    all.sort_by(f32::total_cmp);
    all.dedup();
    all
}

const ACCENT: Color32 = Color32::from_rgb(83, 188, 253);
const MUTED: Color32 = Color32::from_rgb(161, 170, 182);
const TEXT: Color32 = Color32::from_rgb(221, 226, 235);
const GRID: Color32 = Color32::from_rgb(55, 58, 65);
const FRAME: Color32 = Color32::from_rgb(28, 30, 34);

/// Keep the same sensitivity in the inspector and in the timeline.
pub fn scrub(ui: &mut Ui, v: &mut f32, min: f32, max: f32) -> bool {
    let old = *v;
    let id = ui.next_auto_id();
    let speed = ui.input(|i| {
        if i.modifiers.alt {
            0.1
        } else if i.modifiers.shift_only() {
            100.
        } else if i.modifiers.shift {
            10.
        } else {
            1.
        }
    });
    // egui divides speed by ten during Shift-only drags.
    let response = ui.add(
        egui::DragValue::new(v)
            .speed(speed)
            .range(min..=max)
            .clamp_existing_to_range(false)
            .max_decimals(3)
            .update_while_editing(true),
    );
    if response.drag_started() || response.clicked() || response.gained_focus() {
        ui.data_mut(|d| {
            if !response.gained_focus() || d.get_temp::<f32>(id).is_none() {
                d.insert_temp(id, old)
            }
        });
    }
    if (response.dragged() || response.has_focus() || response.lost_focus())
        && ui.input(|i| i.key_pressed(Key::Escape))
    {
        if let Some(base) = ui.data(|d| d.get_temp::<f32>(id)) {
            *v = base
        }
        response.surrender_focus();
        ui.ctx().stop_dragging();
    }
    if !v.is_finite() {
        *v = old
    }
    response.on_hover_text(crate::i18n::t(
        "Тянуть влево / вправо · Shift ×10 · Alt ×0,1 · Щелчок для ввода",
    ));
    old != *v
}

#[derive(Clone, Copy)]
struct Scale {
    start: f32,
    span: f32,
}
impl Scale {
    fn x(self, r: Rect, t: f32) -> f32 {
        r.left() + (t - self.start) * r.width() / self.span
    }
    fn t(self, r: Rect, x: f32) -> f32 {
        self.start + self.span * (x - r.left()) / r.width().max(1.)
    }
}
#[derive(Clone, Copy)]
struct Axis {
    min: f32,
    max: f32,
}
impl Axis {
    fn new(keys: &[Value], p: &str) -> Self {
        let (mut min, mut max) = (f32::INFINITY, f32::NEG_INFINITY);
        let mut include = |v: f32| {
            min = min.min(v);
            max = max.max(v)
        };
        for k in keys {
            include(val(k, p))
        }
        for pair in keys.windows(2) {
            if pair[0]["mode"] == "bezier" {
                let start = val(&pair[0], p);
                let delta = val(&pair[1], p) - start;
                include(start + delta * handle(&pair[0], false)[1]);
                include(start + delta * handle(&pair[1], true)[1]);
            }
        }
        if keys.is_empty() {
            return Self { min: 0., max: 100. };
        }
        if max - min < 0.001 {
            let radius = (min.abs() * 0.2).max(10.);
            min -= radius;
            max += radius;
        }
        Self { min, max }
    }
    fn y(self, r: Rect, v: f32) -> f32 {
        r.bottom() - (v - self.min) * r.height() / (self.max - self.min)
    }
    fn dy(self, r: Rect, delta: f32) -> f32 {
        -delta * (self.max - self.min) / r.height().max(1.)
    }
}
#[derive(Clone, Copy)]
enum Hit {
    Scrub,
    Key(f32),
    Handle(usize, bool),
}
struct Drag {
    row: egui::Id,
    hit: Hit,
    original: Value,
    press: Pos2,
    axis: Axis,
    before: f32,
}
type Marker = (usize, usize, usize); // layer, property and ordinal on a sorted track
#[derive(Default)]
struct Selection {
    scope: (String, usize),
    keys: HashSet<Marker>,
    base: Vec<(Marker, f32, f32)>,
    // Apply edits after iterating rows so linked selections can span layers.
    motion: Option<(f32, f32, Option<usize>, f32)>,
    delete: bool,
    interpolation: Option<&'static str>,
}
impl Selection {
    fn select(
        &mut self,
        l: &Value,
        i: usize,
        p: Option<usize>,
        t: f32,
        multi: bool,
        clicked: bool,
    ) {
        let hits: Vec<_> = PROPS
            .iter()
            .enumerate()
            .filter(|(n, _)| p.is_none_or(|v| v == *n))
            .filter_map(|(n, axis)| index(track(l, axis), t).map(|k| (i, n, k)))
            .collect();
        let included = hits.iter().all(|id| self.keys.contains(id));
        if included && multi && clicked {
            for id in hits {
                self.keys.remove(&id);
            }
        } else if !included || (!multi && clicked) {
            if !multi {
                self.keys.clear()
            }
            self.keys.extend(hits);
        }
        self.base.clear();
    }
    fn apply(&mut self, layers: &mut [Value], end: f32, time: &mut f32) -> bool {
        if self.keys.is_empty() {
            self.motion = None;
            self.delete = false;
            self.interpolation = None;
            return false;
        }
        if self.delete {
            let mut keys: Vec<_> = self.keys.drain().collect();
            keys.sort_unstable();
            for (i, n, k) in keys.into_iter().rev() {
                let p = PROPS[n];
                let row = editing(&mut layers[i], p);
                let key = row.remove(k);
                if row.is_empty() {
                    layers[i][p] = key["v"].clone()
                }
            }
            self.delete = false;
            self.motion = None;
            self.base.clear();
            return true;
        }
        if let Some(mode) = self.interpolation.take() {
            let mut changed = false;
            for &(i, n, k) in &self.keys {
                let row = editing(&mut layers[i], PROPS[n]);
                if k + 1 < row.len() {
                    row[k]["mode"] = json!(mode);
                    changed = true
                }
            }
            return changed;
        }
        let Some((dt, dv, axis, t)) = self.motion.take() else {
            return false;
        };
        if self.base.is_empty() {
            for &(i, n, k) in &self.keys {
                let p = PROPS[n];
                let key = &track(&layers[i], p)[k];
                self.base.push(((i, n, k), when(key), val(key, p)));
            }
        }
        let (mut lo, mut hi) = (-end, end);
        for &((i, n, k), base, _) in &self.base {
            let keys = track(&layers[i], PROPS[n]);
            lo = lo.max(-base);
            hi = hi.min(end - base);
            if k > 0 && !self.keys.contains(&(i, n, k - 1)) {
                lo = lo.max(when(&keys[k - 1]) + 0.01 - base)
            }
            if k + 1 < keys.len() && !self.keys.contains(&(i, n, k + 1)) {
                hi = hi.min(when(&keys[k + 1]) - 0.01 - base)
            }
        }
        let shift = if lo <= hi { dt.clamp(lo, hi) } else { 0. };
        *time = (t + shift).clamp(0., end);
        for &((i, n, k), base, v) in &self.base {
            let p = PROPS[n];
            let point = &mut editing(&mut layers[i], p)[k];
            point["t"] = json!(base + shift);
            if Some(n) == axis {
                point["v"] = json!(if dv == 0. {
                    v
                } else {
                    limit(p, rounded(v + dv))
                })
            }
        }
        true
    }
}
#[derive(Default)]
pub struct Timeline {
    expanded: HashSet<String>,
    graphs: HashSet<(String, usize)>,
    zoom: f32,
    start: f32,
    focus: bool,
    property: Option<usize>,
    drag: Option<Drag>,
    group: Selection,
    preset: Option<std::sync::mpsc::Receiver<Result<Option<Value>, String>>>,
    preset_target: String,
    message: String,
}
fn text(p: &egui::Painter, x: f32, y: f32, s: &str, c: Color32) {
    p.text(
        pos2(x, y),
        Align2::LEFT_CENTER,
        s,
        FontId::proportional(11.),
        c,
    );
}
fn diamond(p: &egui::Painter, pt: Pos2, size: f32, c: Color32) {
    p.add(Shape::convex_polygon(
        vec![
            pt + vec2(0., -size),
            pt + vec2(size, 0.),
            pt + vec2(0., size),
            pt + vec2(-size, 0.),
        ],
        c,
        Stroke::new(1_f32, FRAME),
    ));
}
fn clip_color(l: &Value) -> Color32 {
    match l["kind"].as_str() {
        Some("text") => Color32::from_rgb(216, 128, 172),
        Some("image" | "playlist" | "document") => Color32::from_rgb(164, 139, 227),
        Some("rect") => Color32::from_rgb(225, 160, 91),
        Some("art") => Color32::from_rgb(75, 186, 172),
        _ => Color32::from_rgb(80, 153, 224),
    }
}
fn timestamp(t: f32) -> String {
    let frame = (t * FPS + 0.0001).floor() as u64;
    format!(
        "{:02}:{:02}:{:02}:{:02}",
        frame / 90000,
        frame / 1500 % 60,
        frame / 25 % 60,
        frame % 25
    )
}
fn toggle<T: Eq + std::hash::Hash>(set: &mut HashSet<T>, id: T) {
    if !set.remove(&id) {
        set.insert(id);
    }
}
fn locate(time: &mut f32, playing: &mut bool, t: f32, end: f32) {
    *time = rounded(t).clamp(0., end);
    *playing = false
}
fn next(ts: impl Iterator<Item = f32>, time: f32, right: bool, end: f32) -> f32 {
    if right {
        ts.filter(|t| *t > time + EPS)
            .find(|t| *t <= end)
            .unwrap_or(end)
    } else {
        ts.filter(|t| *t < time - EPS).last().unwrap_or(0.)
    }
}
fn icon(ui: &mut Ui, area: Rect, label: &str, tip: &str, on: bool) -> bool {
    let id = ui.auto_id_with(("anim_control", label, tip));
    let resp = ui.interact(area, id, Sense::click());
    if resp.hovered() {
        ui.painter().rect_filled(area, 2, GRID);
    }
    ui.painter().text(
        area.center(),
        Align2::CENTER_CENTER,
        label,
        FontId::proportional(13.),
        if on { ACCENT } else { TEXT },
    );
    resp.on_hover_text(tip).clicked()
}
fn phases(ui: &mut Ui, scene: &mut Value, time: &mut f32, playing: &mut bool) -> bool {
    let end = duration(scene);
    let current = sections(scene);
    let mut enabled = current.is_some();
    let (mut intro, tail, mut repeat) =
        current.unwrap_or((1f32.min(end / 3.), end - 1f32.min(end / 3.), true));
    let mut outro = end - tail;
    let mut changed = false;
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = 5.;
        changed |= ui
            .checkbox(&mut enabled, crate::i18n::t("Фазы"))
            .on_hover_text(crate::i18n::t(
                "Вход один раз, ожидание команды, затем выход",
            ))
            .changed();
        if enabled {
            if ui.small_button(crate::i18n::t("Вход")).clicked() {
                locate(time, playing, 0., end)
            }
            changed |= ui
                .add(
                    egui::DragValue::new(&mut intro)
                        .speed(0.04)
                        .range(0.0..=(end - outro).max(0.))
                        .suffix(crate::i18n::t(" с")),
                )
                .changed();
            if ui.small_button(crate::i18n::t("Простой")).clicked() {
                locate(time, playing, intro, end)
            }
            ui.weak(crate::fmt_ui!(
                "{:.2} с",
                "{:.2}",
                (end - intro - outro).max(0.)
            ));
            changed |= ui
                .checkbox(&mut repeat, crate::i18n::t("Цикл"))
                .on_hover_text(crate::i18n::t(
                    "Отключите для однократного проигрывания и удержания последнего кадра",
                ))
                .changed();
            if ui.small_button(crate::i18n::t("Выход")).clicked() {
                locate(time, playing, end - outro, end)
            }
            changed |= ui
                .add(
                    egui::DragValue::new(&mut outro)
                        .speed(0.04)
                        .range(0.0..=(end - intro).max(0.))
                        .suffix(crate::i18n::t(" с")),
                )
                .changed();
        }
    });
    if changed {
        scene["phases"] = json!({"enabled":enabled,"entry":intro,"exit":outro,"idleLoop":repeat})
    }
    changed
}

fn preset_tracks(data: &Value) -> Result<Value, String> {
    if data["format"] != "ReArena.motion" || data["version"] != 1 {
        return Err(crate::i18n::t("Неизвестный формат шаблона").into());
    }
    let mut tracks = json!({});
    for p in PROPS {
        let Some(keys) = data["tracks"][p].as_array() else {
            continue;
        };
        let mut previous = -1.;
        for key in keys {
            let t = number(&key["t"], -1.);
            if t < 0.
                || t <= previous
                || !number(&key["v"], f32::NAN).is_finite()
                || !matches!(
                    key["mode"].as_str(),
                    None | Some("linear" | "hold" | "bezier")
                )
            {
                return Err(crate::fmt_ui!("Повреждены ключи {p}", "{p}"));
            }
            for h in ["in", "out"] {
                if key.get(h).is_some() {
                    let a = &key[h];
                    if a.as_array().is_none_or(|v| v.len() != 2)
                        || !(0.0..=1.0).contains(&number(&a[0], -1.))
                        || !number(&a[1], f32::NAN).is_finite()
                    {
                        return Err(crate::fmt_ui!("Повреждены ручки {p}", "{p}"));
                    }
                }
            }
            previous = t;
        }
        if !keys.is_empty() {
            tracks[p] = Value::Array(keys.clone())
        }
    }
    if tracks.as_object().unwrap().is_empty() {
        return Err(crate::i18n::t("Нет анимации для сохранения").into());
    }
    Ok(tracks)
}

fn preset_file(data: Option<Value>) -> Result<Option<Value>, String> {
    use std::io::{Read, Write};
    let picker = rfd::FileDialog::new().add_filter(crate::i18n::t("Движение ReArena"), &["json"]);
    let fail = |e: std::io::Error| crate::fmt_ui!("Ошибка файла шаблона · {e}", "{e}");
    if let Some(data) = data {
        preset_tracks(&data)?;
        let Some(path) = picker
            .set_title(crate::i18n::t("Сохранить движение"))
            .set_file_name(crate::i18n::t("Движение.motion.json"))
            .save_file()
        else {
            return Ok(None);
        };
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        {
            return Err(crate::i18n::t("Сохраните шаблон с расширением .json").into());
        }
        let mut temp =
            tempfile::NamedTempFile::new_in(path.parent().ok_or(crate::i18n::t("Нет папки"))?)
                .map_err(fail)?;
        serde_json::to_writer_pretty(&mut temp, &data).map_err(|e| e.to_string())?;
        temp.flush().map_err(fail)?;
        temp.persist(&path).map_err(|e| fail(e.error))?;
        Ok(Some(Value::Null))
    } else {
        let Some(path) = picker
            .set_title(crate::i18n::t("Применить движение"))
            .pick_file()
        else {
            return Ok(None);
        };
        let reader = std::fs::File::open(path).map_err(fail)?;
        if reader.metadata().map_err(fail)?.len() > 8_388_608 {
            return Err(crate::i18n::t("Размер шаблона превышает 8 МБ").into());
        }
        let data = serde_json::from_reader(reader.take(8_388_608))
            .map_err(|_| crate::i18n::t("Ошибка чтения шаблона"))?;
        Ok(Some(preset_tracks(&data)?))
    }
}
impl Timeline {
    fn presets(&mut self, ui: &mut Ui, l: &mut Value) -> bool {
        let mut changed = false;
        if let Some(job) = &self.preset {
            if let Ok(result) = job.try_recv() {
                self.preset = None;
                self.message = match result {
                    Ok(None) => String::new(),
                    Err(msg) => msg,
                    Ok(Some(Value::Null)) => crate::i18n::t("Шаблон сохранён").into(),
                    Ok(Some(tracks)) if l["id"].as_str() == Some(self.preset_target.as_str()) => {
                        migrate(l);
                        for p in PROPS {
                            if tracks[p].is_array() {
                                l["tracks"][p] = tracks[p].clone()
                            }
                        }
                        changed = true;
                        self.group.keys.clear();
                        crate::i18n::t("Движение применено").into()
                    }
                    _ => crate::i18n::t("Выбор слоя изменился. Откройте шаблон снова").into(),
                };
            } else {
                ui.ctx()
                    .request_repaint_after(std::time::Duration::from_millis(100));
            }
        }
        ui.menu_button(crate::i18n::t("Движение"), |ui| {
            for (save, label) in [
                (true, crate::i18n::t("Сохранить шаблон…")),
                (false, crate::i18n::t("Применить шаблон…")),
            ] {
                if ui
                    .add_enabled(self.preset.is_none(), egui::Button::new(label))
                    .clicked()
                {
                    let data = save.then(|| {
                        let mut copy = l.clone();
                        migrate(&mut copy);
                        json!({"format":"ReArena.motion","version":1,"tracks":copy["tracks"]})
                    });
                    self.preset_target = l["id"].as_str().unwrap_or_default().into();
                    let (tx, rx) = std::sync::mpsc::channel();
                    self.preset = Some(rx);
                    self.message.clear();
                    let ctx = ui.ctx().clone();
                    std::thread::spawn(move || {
                        let _ = tx.send(preset_file(data));
                        ctx.request_repaint();
                    });
                    ui.close_menu();
                }
            }
        });
        if !self.message.is_empty() && ui.small_button("ⓘ").on_hover_text(&self.message).clicked()
        {
            self.message.clear()
        }
        changed
    }
    pub fn focused(&self) -> bool {
        self.focus
    }
    pub fn ui(
        &mut self,
        ui: &mut Ui,
        scene: &mut Value,
        output: usize,
        selected: &mut usize,
        time: &mut f32,
        playing: &mut bool,
    ) -> bool {
        let end = duration(scene);
        let clip = ui.max_rect();
        let scope = (scene["id"].as_str().unwrap_or_default().to_owned(), output);
        if self.group.scope != scope {
            self.group = Selection {
                scope,
                ..Selection::default()
            };
            self.drag = None;
        }
        let layers = &scene["screens"][output]["layers"];
        self.group
            .keys
            .retain(|&(i, n, k)| track(&layers[i], PROPS[n]).get(k).is_some());
        if self.group.keys.len() != self.group.base.len() {
            self.group.base.clear()
        }
        if self.drag.is_none() && ui.input(|i| i.key_pressed(Key::Escape)) {
            self.group.keys.clear()
        }
        if let Some(pt) = ui.input(|i| i.pointer.press_origin().filter(|_| i.pointer.any_pressed()))
        {
            self.focus = clip.contains(pt);
            if !self.focus && !ui.memory(|m| m.any_popup_open()) {
                self.property = None;
                self.group.keys.clear();
            }
        }
        self.zoom = self.zoom.clamp(1., 64.);
        if !time.is_finite() {
            *time = 0.
        }
        *time = time.clamp(0., end);
        let old_zoom = self.zoom;
        let mut changed = false;
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing = vec2(4., 2.);
            ui.label(
                egui::RichText::new(timestamp(*time))
                    .monospace()
                    .strong()
                    .color(ACCENT),
            );
            let mut seek = None;
            if ui
                .small_button("|<")
                .on_hover_text(crate::i18n::t("В начало"))
                .clicked()
            {
                seek = Some(0.)
            }
            if ui
                .small_button("<")
                .on_hover_text(crate::i18n::t("Назад на кадр"))
                .clicked()
            {
                seek = Some(((*time * FPS - 0.0001).ceil() - 1.) / FPS)
            }
            if ui
                .button(if *playing { "Ⅱ" } else { "▶" })
                .on_hover_text(crate::i18n::t("Пуск / пауза · Пробел"))
                .clicked()
            {
                if *time >= end && !*playing {
                    *time = 0.
                }
                *playing = !*playing;
            }
            if ui
                .small_button(">")
                .on_hover_text(crate::i18n::t("Вперёд на кадр"))
                .clicked()
            {
                seek = Some(((*time * FPS + 0.0001).floor() + 1.) / FPS)
            }
            if ui
                .small_button(">|")
                .on_hover_text(crate::i18n::t("В конец"))
                .clicked()
            {
                seek = Some(end)
            }
            if let Some(l) = scene["screens"][output]["layers"]
                .as_array_mut()
                .and_then(|a| a.get_mut(*selected))
            {
                ui.separator();
                let ts = times(l);
                if ui
                    .small_button("‹")
                    .on_hover_text(crate::i18n::t("Предыдущий ключ"))
                    .clicked()
                {
                    seek = Some(next(ts.iter().copied(), *time, false, end))
                }
                if ui
                    .small_button(crate::i18n::t("◇ Ключ"))
                    .on_hover_text(crate::i18n::t("Записать все параметры слоя"))
                    .clicked()
                {
                    key(l, *time);
                    self.group.keys.clear();
                    changed = true;
                    *playing = false;
                }
                if ui
                    .add_enabled(
                        !self.group.keys.is_empty() || ts.iter().any(|t| (*t - *time).abs() <= EPS),
                        egui::Button::new("−").small(),
                    )
                    .on_hover_text(crate::i18n::t(
                        "Удалить выделение или совпадающие ключи слоя",
                    ))
                    .clicked()
                {
                    if self.group.keys.is_empty() {
                        unkey(l, *time)
                    } else {
                        self.group.delete = true
                    }
                    changed = true;
                    *playing = false;
                }
                if ui
                    .small_button("›")
                    .on_hover_text(crate::i18n::t("Следующий ключ"))
                    .clicked()
                {
                    seek = Some(next(ts.iter().copied(), *time, true, end))
                }
                if self.presets(ui, l) {
                    changed = true;
                    *playing = false
                }
                if !self.group.keys.is_empty() {
                    ui.menu_button(format!("◆ {}", self.group.keys.len()), |ui| {
                        ui.weak(crate::i18n::t("Интерполяция после выбранных ключей"));
                        for (mode, label) in [
                            ("linear", crate::i18n::t("Линейная")),
                            ("hold", crate::i18n::t("Удержание")),
                            ("bezier", crate::i18n::t("Безье")),
                        ] {
                            if ui.button(label).clicked() {
                                self.group.interpolation = Some(mode);
                                ui.close_menu()
                            }
                        }
                        if ui.button(crate::i18n::t("Удалить ключи")).clicked() {
                            self.group.delete = true;
                            ui.close_menu()
                        }
                        if ui.button(crate::i18n::t("Снять выделение")).clicked() {
                            self.group.keys.clear();
                            ui.close_menu()
                        }
                    });
                }
                if self.focus && !ui.ctx().wants_keyboard_input() {
                    let step = if ui.input(|i| i.modifiers.shift) {
                        1.
                    } else {
                        1. / FPS
                    };
                    for (button, t) in [
                        (Key::Home, 0.),
                        (Key::End, end),
                        (Key::ArrowLeft, *time - step),
                        (Key::ArrowRight, *time + step),
                    ] {
                        if ui.input(|i| i.key_pressed(button)) {
                            seek = Some(t)
                        }
                    }
                    if ui.input(|i| i.key_pressed(Key::Delete) || i.key_pressed(Key::Backspace)) {
                        if !self.group.keys.is_empty() {
                            self.group.delete = true
                        } else if let Some(n) = self.property {
                            changed |= remove(l, PROPS[n], *time)
                        } else if ts.iter().any(|t| (*t - *time).abs() <= EPS) {
                            unkey(l, *time);
                            changed = true;
                        }
                    }
                }
            }
            if let Some(t) = seek {
                self.group.keys.clear();
                locate(time, playing, t, end)
            }
            ui.separator();
            if ui
                .small_button("−")
                .on_hover_text(crate::i18n::t("Уменьшить масштаб"))
                .clicked()
            {
                self.zoom = (self.zoom / 2.).max(1.)
            }
            if ui
                .small_button(format!("×{:.0}", self.zoom))
                .on_hover_text(crate::i18n::t("Вписать шкалу"))
                .clicked()
            {
                self.zoom = 1.
            }
            if ui
                .small_button("+")
                .on_hover_text(crate::i18n::t("Увеличить масштаб"))
                .clicked()
            {
                self.zoom = (self.zoom * 2.).min(64.)
            }
            if self.zoom > 1. {
                ui.add(
                    egui::Slider::new(&mut self.start, 0.0..=(end - end / self.zoom))
                        .show_value(false),
                )
                .on_hover_text(crate::i18n::t("Прокрутить время"));
            }
        });
        changed |= phases(ui, scene, time, playing);
        let phase = sections(scene);
        let span = end / self.zoom;
        if old_zoom != self.zoom {
            self.start = *time - span * 0.4
        }
        if *playing && (*time < self.start || *time > self.start + span) {
            self.start = *time - span * 0.1
        }
        self.start = self.start.clamp(0., (end - span).max(0.));
        let scale = Scale {
            start: self.start,
            span,
        };
        let width = (ui.available_width() - 13.).max(50.);
        let left = (width * 0.49).clamp(170., 267.).min(width - 32.);
        let (r, _) = ui.allocate_exact_size(
            vec2(width, if phase.is_some() { 35. } else { 22. }),
            Sense::hover(),
        );
        let ruler = Rect::from_min_max(pos2(r.left() + left, r.top()), r.max);
        let ruler_p = ui.painter().with_clip_rect(ruler);
        ruler_p.rect_filled(ruler, 0, FRAME);
        text(
            ui.painter(),
            r.left() + 6.,
            r.center().y,
            crate::i18n::t("Дорожки  /  25 к/с"),
            MUTED,
        );
        let step = span * 64. / ruler.width().max(1.);
        let step = [
            0.04, 0.08, 0.2, 0.4, 1., 2., 5., 10., 20., 30., 60., 120., 300., 600.,
        ]
        .into_iter()
        .find(|s| *s >= step)
        .unwrap_or(step)
        .max(0.01);
        let first = (scale.start / step).floor();
        let ticks = (span / step).ceil() as usize + 2;
        for i in 0..ticks.min(500) {
            let t = (first + i as f32) * step;
            let x = scale.x(ruler, t);
            ruler_p.line_segment(
                [pos2(x, r.top()), pos2(x, r.top() + 18.)],
                Stroke::new(1_f32, GRID),
            );
            text(&ruler_p, x + 3., r.top() + 9., &timestamp(t)[3..], MUTED);
        }
        if let Some((a, b, repeat)) = phase {
            for (t0, t1, name, c) in [
                (
                    0.,
                    a,
                    crate::i18n::t("Вход"),
                    Color32::from_rgb(50, 103, 145),
                ),
                (
                    a,
                    b,
                    if repeat {
                        crate::i18n::t("Простой · цикл")
                    } else {
                        crate::i18n::t("Простой")
                    },
                    Color32::from_rgb(41, 104, 89),
                ),
                (
                    b,
                    end,
                    crate::i18n::t("Выход"),
                    Color32::from_rgb(147, 72, 80),
                ),
            ] {
                let part = Rect::from_min_max(
                    pos2(scale.x(ruler, t0), r.top() + 19.),
                    pos2(scale.x(ruler, t1), r.bottom()),
                )
                .intersect(ruler);
                if part.width() > 0. {
                    ruler_p.rect_filled(part, 0, c);
                    text(
                        &ruler_p.with_clip_rect(part),
                        part.left() + 4.,
                        part.center().y,
                        name,
                        TEXT,
                    );
                }
            }
        }
        let ruler_resp = ui.interact(
            ruler,
            ui.make_persistent_id("time_seek"),
            Sense::click_and_drag(),
        );
        if ruler_resp.clicked() || ruler_resp.dragged() {
            self.group.keys.clear();
            if let Some(pt) = ruler_resp.interact_pointer_pos() {
                locate(time, playing, scale.t(ruler, pt.x), end)
            }
        }
        let Some(layers) = scene["screens"][output]["layers"].as_array_mut() else {
            return changed;
        };
        if layers.is_empty() {
            ui.weak(crate::i18n::t("Добавьте слой для анимации"));
            return changed;
        }
        let show = egui::ScrollArea::vertical()
            .id_salt(("tracks", output))
            .drag_to_scroll(false)
            .auto_shrink([false, false])
            .show(ui, |ui| {
                ui.spacing_mut().item_spacing = vec2(1., 1.);
                for (i, l) in layers.iter_mut().enumerate().rev() {
                    let id = l["id"].as_str().unwrap_or_default().to_owned();
                    ui.push_id(("layer", i), |ui| {
                        changed |= self.row(
                            ui, width, left, l, i, None, &id, selected, time, playing, end, scale,
                        );
                        if self.expanded.contains(&id) {
                            for n in 0..PROPS.len() {
                                ui.push_id(("property", n), |ui| {
                                    changed |= self.row(
                                        ui,
                                        width,
                                        left,
                                        l,
                                        i,
                                        Some(n),
                                        &id,
                                        selected,
                                        time,
                                        playing,
                                        end,
                                        scale,
                                    );
                                });
                            }
                        }
                    });
                }
            });
        self.group
            .keys
            .retain(|&(i, n, k)| track(&layers[i], PROPS[n]).get(k).is_some());
        if self.group.keys.len() != self.group.base.len() {
            self.group.base.clear()
        }
        if self.group.apply(layers, end, time) {
            changed = true;
            *playing = false
        }
        let x = scale.x(ruler, *time);
        if x >= ruler.left() - 0.25 && x <= ruler.right() + 0.25 {
            let p = ui.painter();
            p.line_segment(
                [pos2(x, r.top()), pos2(x, show.inner_rect.bottom())],
                Stroke::new(1.3_f32, ACCENT),
            );
            p.add(Shape::convex_polygon(
                vec![
                    pos2(x - 5., r.top()),
                    pos2(x + 5., r.top()),
                    pos2(x + 5., r.top() + 8.),
                    pos2(x, r.top() + 13.),
                    pos2(x - 5., r.top() + 8.),
                ],
                ACCENT,
                Stroke::NONE,
            ));
        }
        if ui.input(|i| !i.pointer.primary_down()) {
            self.drag = None
        }
        changed
    }

    #[allow(clippy::too_many_arguments)]
    fn row(
        &mut self,
        ui: &mut Ui,
        width: f32,
        left: f32,
        l: &mut Value,
        i: usize,
        prop: Option<usize>,
        id: &str,
        selected: &mut usize,
        time: &mut f32,
        playing: &mut bool,
        end: f32,
        scale: Scale,
    ) -> bool {
        let graph = prop.is_some_and(|p| self.graphs.contains(&(id.to_owned(), p)));
        let h = if graph {
            142.
        } else if prop.is_some() {
            26.
        } else {
            29.
        };
        let (row, _) = ui.allocate_exact_size(vec2(width, h), Sense::hover());
        let lane = Rect::from_min_max(pos2(row.left() + left, row.top()), row.max);
        let title = Rect::from_min_max(row.min, pos2(lane.left() - 1., row.top() + 25.));
        let selected_row = i == *selected;
        let c = clip_color(l);
        let mut changed = false;
        ui.painter().rect_filled(
            Rect::from_min_max(row.min, pos2(title.right(), row.bottom())),
            0,
            if selected_row {
                Color32::from_rgb(50, 56, 66)
            } else {
                Color32::from_rgb(35, 38, 43)
            },
        );
        let area = |x: f32, w: f32| {
            Rect::from_min_size(pos2(row.left() + x, row.top() + 1.), vec2(w, 23.))
        };
        let mut select = false;
        if let Some(n) = prop {
            let p = PROPS[n];
            let has = !track(l, p).is_empty();
            let mark = index(track(l, p), *time).is_some();
            let val = sample(l, p, *time);
            if icon(
                ui,
                area(0., 18.),
                if graph { "⌄" } else { "›" },
                crate::i18n::t("График и интерполяция"),
                graph,
            ) {
                toggle(&mut self.graphs, (id.to_owned(), n));
                select = true;
            }
            if icon(
                ui,
                area(18., 18.),
                if has { "●" } else { "○" },
                if has {
                    crate::i18n::t("Выключить анимацию и сохранить текущее значение")
                } else {
                    crate::i18n::t("Включить анимацию")
                },
                has,
            ) {
                if has {
                    editing(l, p).clear();
                    l[p] = json!(val)
                } else {
                    put(l, p, *time, val)
                }
                select = true;
                changed = true;
            }
            let start = (left - 129.).max(40.);
            let caption = if start > 103. {
                crate::i18n::t(NAMES[n])
            } else {
                p
            };
            text(
                ui.painter(),
                row.left() + 37.,
                title.center().y,
                caption,
                TEXT,
            );
            let mut v = val;
            let range = match p {
                "w" | "h" => (1., 16384.),
                "opacity" => (0., 100.),
                _ => (-1e7, 1e7),
            };
            let value_rect = area(start, 66.);
            let result = ui.scope_builder(
                egui::UiBuilder::new().max_rect(value_rect).layout(
                    egui::Layout::centered_and_justified(egui::Direction::LeftToRight),
                ),
                |ui| {
                    ui.style_mut().visuals.override_text_color = Some(ACCENT);
                    ui.spacing_mut().interact_size = vec2(54., 21.);
                    scrub(ui, &mut v, range.0, range.1)
                },
            );
            if result.inner {
                set(l, p, *time, v);
                changed = true;
                select = true
            }
            if icon(
                ui,
                area(left - 60., 19.),
                "‹",
                crate::i18n::t("Предыдущий ключ"),
                false,
            ) {
                *time = next(track(l, p).iter().map(when), *time, false, end);
                select = true;
            }
            if icon(
                ui,
                area(left - 41., 20.),
                if mark { "◆" } else { "◇" },
                crate::i18n::t("Добавить / удалить ключ"),
                mark,
            ) {
                if !remove(l, p, *time) {
                    put(l, p, *time, val)
                }
                changed = true;
                select = true;
            }
            if icon(
                ui,
                area(left - 21., 19.),
                "›",
                crate::i18n::t("Следующий ключ"),
                false,
            ) {
                *time = next(track(l, p).iter().map(when), *time, true, end);
                select = true;
            }
            if graph {
                let controls = Rect::from_min_max(
                    pos2(row.left() + 10., title.bottom() + 6.),
                    pos2(title.right() - 6., row.bottom() - 2.),
                );
                ui.scope_builder(
                    egui::UiBuilder::new()
                        .max_rect(controls)
                        .layout(egui::Layout::top_down(egui::Align::Min)),
                    |ui| {
                        ui.spacing_mut().item_spacing = vec2(3., 4.);
                        let keys = track(l, p);
                        if keys.len() < 2 {
                            ui.weak(crate::i18n::t("Для кривой нужны два ключа"));
                            return;
                        }
                        let idx = keys
                            .partition_point(|k| when(k) <= *time + EPS)
                            .saturating_sub(1)
                            .min(keys.len() - 2);
                        let mut mode = keys[idx]["mode"].as_str().unwrap_or("linear").to_owned();
                        ui.weak(crate::fmt_ui!(
                            "{:.2}  →  {:.2} с",
                            "{:.2}\u{1f}{:.2}",
                            when(&keys[idx]),
                            when(&keys[idx + 1])
                        ));
                        let name = |s: &str| match s {
                            "hold" => crate::i18n::t("Удержание"),
                            "bezier" => crate::i18n::t("Безье"),
                            _ => crate::i18n::t("Линейная"),
                        };
                        egui::ComboBox::from_id_salt("interp")
                            .width(controls.width() - 6.)
                            .selected_text(name(&mode))
                            .show_ui(ui, |ui| {
                                for s in ["linear", "bezier", "hold"] {
                                    if ui
                                        .selectable_value(&mut mode, s.to_owned(), name(s))
                                        .changed()
                                    {
                                        editing(l, p)[idx]["mode"] = json!(s);
                                        changed = true;
                                        select = true;
                                    }
                                }
                            });
                        if mode == "bezier"
                            && ui.small_button(crate::i18n::t("Сбросить ручки")).clicked()
                        {
                            let keys = editing(l, p);
                            keys[idx]["out"] = json!([1. / 3., 0.]);
                            keys[idx + 1]["in"] = json!([2. / 3., 1.]);
                            select = true;
                            changed = true;
                        }
                    },
                );
            }
        } else {
            let open = self.expanded.contains(id);
            if icon(
                ui,
                area(0., 20.),
                if open { "⌄" } else { "›" },
                crate::i18n::t("Параметры слоя"),
                open,
            ) {
                toggle(&mut self.expanded, id.to_owned());
            }
            let visible = l["visible"] != false;
            if icon(
                ui,
                area(left - 25., 22.),
                if visible { "◉" } else { "○" },
                crate::i18n::t("Показать / скрыть"),
                visible,
            ) {
                l["visible"] = json!(!visible);
                changed = true;
                select = true;
            }
            let label = area(20., (left - 46.).max(1.));
            let p = ui.painter().with_clip_rect(label);
            p.rect_filled(area(20., 3.), 0, c);
            text(
                &p,
                label.left() + 7.,
                label.center().y,
                &format!(
                    "V{}   {}",
                    i + 1,
                    l["name"].as_str().unwrap_or(crate::i18n::t("Слой"))
                ),
                if visible { TEXT } else { MUTED },
            );
            if ui
                .interact(label, ui.make_persistent_id("select"), Sense::click())
                .clicked()
            {
                select = true
            }
        }
        let rid = ui.make_persistent_id("curve");
        let lane_response = ui.interact(lane, rid, Sense::click_and_drag());
        let press = ui
            .input(|i| i.pointer.press_origin())
            .or(lane_response.interact_pointer_pos())
            .unwrap_or_default();
        let active = self.drag.as_ref().filter(|g| g.row == rid);
        let axis = active.map(|g| g.axis).unwrap_or_else(|| {
            prop.map(|n| Axis::new(track(l, PROPS[n]), PROPS[n]))
                .unwrap_or(Axis { min: 0., max: 1. })
        });
        let r = lane.shrink2(vec2(0., if graph { 18. } else { 7. }));
        let painter = ui.painter().with_clip_rect(lane.expand2(vec2(4., 0.)));
        painter.rect_filled(lane, 0, FRAME);
        let mut hit = Hit::Scrub;
        let mut dist = 9.;
        let mut mark = |pt: Pos2, h: Hit| {
            let d = pt.distance(press);
            if d < dist {
                dist = d;
                hit = h
            }
        };
        if let Some(n) = prop {
            let p = PROPS[n];
            let keys = track(l, p);
            let point = |k: &Value| pos2(scale.x(r, when(k)), axis.y(r, val(k, p)));
            let stroke = Stroke::new(1.5_f32, c);
            for f in [0., 0.5, 1.] {
                let y = r.top() + f * r.height();
                painter.line_segment(
                    [pos2(r.left(), y), pos2(r.right(), y)],
                    Stroke::new(0.5_f32, GRID),
                );
            }
            if let (Some(first), Some(last)) = (keys.first(), keys.last()) {
                let a = point(first);
                let b = point(last);
                painter.line_segment([pos2(r.left(), a.y), a], stroke);
                painter.line_segment([b, pos2(r.right(), b.y)], stroke);
            }
            for (k, pair) in keys.windows(2).enumerate() {
                let (a, b) = (point(&pair[0]), point(&pair[1]));
                if b.x < lane.left() || a.x > lane.right() {
                    continue;
                }
                match pair[0]["mode"].as_str() {
                    Some("bezier") => {
                        let control =
                            |h: [f32; 2]| a + vec2((b.x - a.x) * h[0], (b.y - a.y) * h[1]);
                        let u = control(handle(&pair[0], false));
                        let v = control(handle(&pair[1], true));
                        let points = (0..=32)
                            .map(|i| {
                                let t = i as f32 / 32.;
                                let q = 1. - t;
                                a + ((u - a) * (3. * q * q * t)
                                    + (v - a) * (3. * q * t * t)
                                    + (b - a) * (t * t * t))
                            })
                            .collect();
                        painter.add(Shape::line(points, stroke));
                        if graph {
                            for (start, pt, incoming) in [(a, u, false), (b, v, true)] {
                                painter.line_segment([start, pt], Stroke::new(1_f32, ACCENT));
                                painter.circle(pt, 4., GRID, Stroke::new(1_f32, ACCENT));
                                mark(pt, Hit::Handle(k, incoming));
                            }
                        }
                    }
                    Some("hold") => {
                        painter.add(Shape::line(vec![a, pos2(b.x, a.y), b], stroke));
                    }
                    _ => {
                        painter.line_segment([a, b], stroke);
                    }
                }
            }
            for (k, key) in keys.iter().enumerate() {
                let pt = point(key);
                diamond(
                    &painter,
                    pt,
                    5.,
                    if self.group.keys.contains(&(i, n, k)) {
                        Color32::from_rgb(255, 196, 74)
                    } else if (when(key) - *time).abs() <= EPS {
                        ACCENT
                    } else {
                        c
                    },
                );
                mark(pt, Hit::Key(when(key)));
            }
        } else {
            painter.rect_filled(
                lane.shrink2(vec2(0., 2.)),
                2,
                c.gamma_multiply(if selected_row { 0.7 } else { 0.45 }),
            );
            text(
                &painter,
                lane.left() + 8.,
                lane.center().y,
                l["name"].as_str().unwrap_or(crate::i18n::t("Слой")),
                TEXT,
            );
            for t in times(l) {
                let pt = pos2(scale.x(lane, t), lane.center().y);
                diamond(
                    &painter,
                    pt,
                    6.,
                    if !self.group.keys.is_empty()
                        && PROPS.iter().enumerate().any(|(n, p)| {
                            index(track(l, p), t)
                                .is_some_and(|k| self.group.keys.contains(&(i, n, k)))
                        })
                    {
                        Color32::from_rgb(255, 196, 74)
                    } else if (t - *time).abs() <= EPS {
                        ACCENT
                    } else {
                        Color32::WHITE
                    },
                );
                mark(pt, Hit::Key(t));
            }
        }
        if lane_response.clicked()
            || lane_response.drag_started()
            || lane_response.secondary_clicked()
        {
            select = true;
            if lane_response.drag_started() {
                self.drag = Some(Drag {
                    row: rid,
                    hit,
                    press,
                    axis,
                    original: l.clone(),
                    before: *time,
                });
            }
            match hit {
                Hit::Scrub => {
                    self.group.keys.clear();
                    locate(time, playing, scale.t(lane, press.x), end);
                    if lane_response.double_clicked() {
                        if let Some(n) = prop {
                            let p = PROPS[n];
                            put(l, p, *time, sample(l, p, *time))
                        } else {
                            key(l, *time)
                        }
                        changed = true;
                    }
                }
                Hit::Key(t) => {
                    self.group.select(
                        l,
                        i,
                        prop,
                        t,
                        ui.input(|i| i.modifiers.command),
                        lane_response.clicked(),
                    );
                    *time = t.clamp(0., end)
                }
                Hit::Handle(_, _) => self.group.keys.clear(),
            }
        }
        if let Some(g) = self.drag.as_ref().filter(|g| g.row == rid) {
            if ui.input(|i| i.key_pressed(Key::Escape)) {
                if let Hit::Key(_) = g.hit {
                    self.group.motion = Some((0., 0., prop, g.before));
                }
                *l = g.original.clone();
                *time = g.before;
                changed = true;
                self.drag = None;
                ui.ctx().stop_dragging();
            } else if let Some(mouse) = lane_response.interact_pointer_pos() {
                let delta = mouse - g.press;
                let snap = |t: f32| {
                    if ui.input(|i| i.modifiers.shift) {
                        (t * FPS).round() / FPS
                    } else {
                        rounded(t)
                    }
                };
                match g.hit {
                    Hit::Scrub => locate(time, playing, snap(scale.t(lane, mouse.x)), end),
                    Hit::Handle(k, incoming) => {
                        if let Some(n) = prop {
                            let p = PROPS[n];
                            let keys = track(&g.original, p);
                            let (a, b) = (&keys[k], &keys[k + 1]);
                            let v = val(b, p) - val(a, p);
                            let x = scale.x(r, when(b)) - scale.x(r, when(a));
                            let [u, w] = handle(if incoming { b } else { a }, incoming);
                            let (min, max) = if incoming {
                                (handle(a, false)[0], 1.)
                            } else {
                                (0., handle(b, true)[0])
                            };
                            let dx = (u + delta.x / x.max(0.001)).clamp(min, max);
                            let dy = if v.abs() < 0.00001 {
                                w
                            } else {
                                (w + axis.dy(r, delta.y) / v).clamp(-4., 5.)
                            };
                            let keys = editing(l, p);
                            if let Some(owner) = keys.get_mut(k + incoming as usize) {
                                owner[if incoming { "in" } else { "out" }] = json!([dx, dy]);
                                changed = true;
                            }
                        }
                    }
                    Hit::Key(t) => {
                        let dt = snap(t + delta.x * scale.span / r.width().max(1.)) - t;
                        let dv = if graph { axis.dy(r, delta.y) } else { 0. };
                        self.group.motion = Some((dt, dv, prop, t));
                    }
                }
            }
        }
        lane_response.context_menu(|ui| {
            if ui.button(crate::i18n::t("Добавить ключ")).clicked() {
                if let Some(n) = prop {
                    let p = PROPS[n];
                    put(l, p, *time, sample(l, p, *time))
                } else {
                    key(l, *time)
                }
                changed = true;
                ui.close_menu();
            }
            if ui.button(crate::i18n::t("Удалить ключ")).clicked() {
                if !self.group.keys.is_empty() {
                    self.group.delete = true
                } else if let Some(n) = prop {
                    changed |= remove(l, PROPS[n], *time)
                } else {
                    unkey(l, *time);
                    changed = true
                }
                ui.close_menu();
            }
        });
        if select || changed {
            *selected = i;
            *playing = false;
            self.focus = true;
            self.property = prop
        }
        changed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_moves_between_neighbours_then_deletes_across_layers() {
        let mut layers = [
            json!({"tracks":{"x":[{"t":1,"v":10},{"t":2,"v":20}]}}),
            json!({"tracks":{"y":[{"t":0,"v":5}]}}),
        ];
        let mut sel = Selection::default();
        let mut time = 0.;
        sel.select(&layers[0], 0, Some(0), 1., false, true);
        sel.select(&layers[1], 1, Some(1), 0., true, true);
        sel.motion = Some((2., 4., Some(0), 1.));
        assert!(sel.apply(&mut layers, 10., &mut time));
        assert!((time - 1.99).abs() < 0.001);
        assert!((when(&track(&layers[1], "y")[0]) - 0.99).abs() < 0.001);
        assert_eq!(val(&track(&layers[0], "x")[0], "x"), 14.);
        sel.delete = true;
        assert!(sel.apply(&mut layers, 10., &mut time));
        assert_eq!(track(&layers[0], "x").len(), 1);
        assert!(track(&layers[1], "y").is_empty());
        assert_eq!(layers[1]["y"], 5);
    }

    #[test]
    fn presets_validate_key_order_and_handles() {
        let mut data = json!({"format":"ReArena.motion","version":1,"tracks":{
            "x":[{"t":0,"v":10,"out":[0.4,1.3]},{"t":2,"v":20}]
        }});
        assert_eq!(preset_tracks(&data).unwrap(), data["tracks"]);
        data["tracks"]["x"][1]["t"] = json!(0);
        assert!(preset_tracks(&data).is_err());
        data["tracks"]["x"][1]["t"] = json!(2);
        data["tracks"]["x"][0]["out"] = json!([2, 0]);
        assert!(preset_tracks(&data).is_err());
    }

    #[test]
    fn old_pose_is_preserved_when_editing_one_track() {
        let mut layer = json!({
            "keys": [
                {"t":0,"x":1,"y":3,"w":8,"h":10,"opacity":0,"rotation":0},
                {"t":2,"x":3,"y":5,"w":8,"h":10,"opacity":100,"rotation":90}
            ]
        });
        let old = pose(&layer, 1.);
        assert_eq!(old, [2., 4., 8., 10., 50., 45.]);
        migrate(&mut layer);
        assert_eq!(old, pose(&layer, 1.));
        set(&mut layer, "x", 1., 42.);
        assert_eq!(track(&layer, "x").len(), 3);
        assert_eq!(track(&layer, "y").len(), 2);
        assert_eq!(pose(&layer, 1.), [42., 4., 8., 10., 50., 45.]);
        unkey(&mut layer, 1.);
        assert_eq!(old, pose(&layer, 1.));
    }

    #[test]
    fn cubic_time_coordinate_and_exact_hold_boundary() {
        let l = json!({"tracks":{
            "x":[{"t":0,"v":0,"mode":"bezier","out":[0,0]},
                 {"t":1,"v":100,"in":[0,1]}],
            "opacity":[{"t":0,"v":0,"mode":"hold"},{"t":1,"v":100}]
        }});
        assert!((pose(&l, 0.125)[0] - 50.).abs() < 0.001);
        assert_eq!(pose(&l, 0.999)[4], 0.);
        assert_eq!(pose(&l, 1.)[4], 100.);
    }

    #[test]
    fn repeat_idle_only_and_exit_on_request() {
        let mut sc =
            json!({"duration":6,"phases":{"enabled":true,"entry":1,"exit":1,"idleLoop":true}});
        assert_eq!(clock(&sc, 0.5, None), 0.5);
        assert_eq!(clock(&sc, 5., None), 1.);
        assert_eq!(clock(&sc, 17.5, None), 1.5);
        sc["phases"]["idleLoop"] = json!(false);
        assert_eq!(clock(&sc, 17.5, None), 5.);
        assert_eq!(clock(&sc, 0.5, Some(0.25)), 5.25);
        assert!(!finished(&sc, 17., None));
        assert!(!finished(&sc, 17., Some(0.9)));
        assert!(finished(&sc, 0., Some(1.)));
        sc["phases"]["entry"] = json!(6);
        assert_eq!(clock(&sc, 100., None), 6.);
        assert!(finished(&sc, 0., Some(0.)));
    }
}
