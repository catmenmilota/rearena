//! The stage and external windows use the same GPU mesh path. Editor adornments
//! are deliberately painted only after the presentation pass.
use crate::animation::{pose, set};
use egui::{
    epaint::{Mesh, Vertex},
    pos2, vec2, Align2, Color32 as Color, CursorIcon, FontId, Key, Modifiers, Painter,
    PointerButton, Pos2, Rect, Sense, Shape, Stroke, TextureId, Ui, Vec2,
};
use serde_json::{json, Value};
use std::f32::consts::{FRAC_PI_2, TAU};

#[cfg(windows)]
#[path = "canvas/fonts.rs"]
mod fonts;
#[cfg(windows)]
pub use fonts::{font_families, text_assets};
#[cfg(not(windows))]
pub fn text_assets(_: &mut Value) -> crate::project::Assets {
    Default::default()
}
#[cfg(not(windows))]
pub fn font_families() -> &'static [String] {
    &[]
}

const BLUE: Color = Color::from_rgb(90, 183, 255);
const GOLD: Color = Color::from_rgb(255, 195, 84);
const CYAN: Color = Color::from_rgb(39, 225, 249);
const GRAY: Color = Color::from_rgb(156, 161, 171);
const HANDLES: [(i8, i8); 8] = [
    (-1, -1),
    (0, -1),
    (1, -1),
    (1, 0),
    (1, 1),
    (0, 1),
    (-1, 1),
    (-1, 0),
];
const PROPS: [&str; 6] = ["x", "y", "w", "h", "opacity", "rotation"];
type Pose = [f32; 6];

fn number(v: &Value) -> f32 {
    v.as_f64().unwrap_or_default() as f32
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn list_mut(v: &mut Value) -> &mut Vec<Value> {
    if !v.is_array() {
        *v = json!([])
    }
    v.as_array_mut().unwrap()
}
fn rgb(v: &Value, default: [u8; 3]) -> [u8; 3] {
    v.as_str()
        .and_then(|s| s.strip_prefix('#'))
        .filter(|s| s.len() == 6)
        .and_then(|s| u32::from_str_radix(s, 16).ok())
        .map(|n| [(n >> 16) as u8, (n >> 8) as u8, n as u8])
        .unwrap_or(default)
}
fn color(v: &Value, default: [u8; 3]) -> Color {
    let [r, g, b] = rgb(v, default);
    Color::from_rgb(r, g, b)
}

/// Input is straight sRGB. Match the WebGPU shader's smooth matte and
/// spill correction before egui premultiplies the remaining alpha.
pub fn chroma(layer: &Value, rgba: &mut [u8]) {
    if layer["chroma"] != true {
        return;
    }
    let [r, g, b] = rgb(&layer["keyColor"], [0, 255, 0]).map(f32::from);
    let mean = (r + g + b) / 3.;
    let h = [r - mean, g - mean, b - mean];
    let percent =
        |field: &str, f: f64| layer[field].as_f64().unwrap_or(f).clamp(0., 100.) as f32 / 100.;
    let threshold = percent("tolerance", 20.);
    let width = percent("softness", 10.).max(1e-6);
    let spill = percent("spill", 35.) / (h[0] * h[0] + h[1] * h[1] + h[2] * h[2]).max(0.065025);
    for pix in rgba.chunks_exact_mut(4) {
        let c = [pix[0] as f32, pix[1] as f32, pix[2] as f32];
        let d = ((c[0] - r).powi(2) + (c[1] - g).powi(2) + (c[2] - b).powi(2)).sqrt()
            / (255. * 3f32.sqrt());
        let z = ((d - threshold) / width).clamp(0., 1.);
        pix[3] = (pix[3] as f32 * z * z * (3. - 2. * z)).round() as u8;
        let p = (c[0] * h[0] + c[1] * h[1] + c[2] * h[2]).max(0.) * spill;
        for i in 0..3 {
            pix[i] = (c[i] - p * h[i]).round() as u8
        }
    }
}

fn rotate(v: Vec2, angle: f32) -> Vec2 {
    let (s, c) = angle.to_radians().sin_cos();
    vec2(v.x * c - v.y * s, v.y * c + v.x * s)
}
fn dimensions(s: &Value) -> Vec2 {
    vec2(number(&s["w"]).max(1.), number(&s["h"]).max(1.))
}
fn center(p: Pose) -> Pos2 {
    pos2(p[0] + p[2] / 2., p[1] + p[3] / 2.)
}
fn size(p: Pose) -> Vec2 {
    vec2(p[2].max(1.), p[3].max(1.))
}
fn local(p: Pose, v: Pos2) -> Vec2 {
    rotate(v - center(p), -p[5]) / size(p) + Vec2::splat(0.5)
}
fn unit(p: Vec2) -> bool {
    (0.0..=1.0).contains(&p.x) && (0.0..=1.0).contains(&p.y)
}
fn xy(v: &Value) -> Vec2 {
    vec2(number(&v["x"]), number(&v["y"]))
}
fn axis(g: &Value) -> usize {
    if g["axis"] == "y" {
        1
    } else {
        0
    }
}
fn offset(p: Pose, uv: Pos2) -> Pos2 {
    center(p) + rotate((uv - pos2(0.5, 0.5)) * size(p), p[5])
}
fn polygon(l: &Value) -> Vec<Pos2> {
    list(&l["points"])
        .iter()
        .take(64)
        .map(|p| pos2(number(&p[0]).clamp(0., 1.), number(&p[1]).clamp(0., 1.)))
        .collect()
}
fn shape(l: &Value, p: Pose) -> Vec<Pos2> {
    match l["mask"].as_str() {
        Some("ellipse") => (0..96)
            .map(|i| pos2(0.5, 0.5) + Vec2::angled(i as f32 * TAU / 96.) * 0.5)
            .collect(),
        Some("round") => {
            let r = 0.15 * p[2].min(p[3]);
            let d = Vec2::splat(r) / size(p);
            let mut out = Vec::new();
            for (i, c) in [
                pos2(1. - d.x, 1. - d.y),
                pos2(d.x, 1. - d.y),
                pos2(d.x, d.y),
                pos2(1. - d.x, d.y),
            ]
            .into_iter()
            .enumerate()
            {
                for j in 0..=12 {
                    out.push(c + Vec2::angled((i as f32 + j as f32 / 12.) * FRAC_PI_2) * d)
                }
            }
            out
        }
        Some("polygon") if list(&l["points"]).len() >= 3 => polygon(l),
        _ => vec![pos2(0., 0.), pos2(1., 0.), pos2(1., 1.), pos2(0., 1.)],
    }
}
fn cross(a: Vec2, b: Vec2) -> f32 {
    a.x * b.y - a.y * b.x
}
fn edges(v: &[Pos2]) -> impl Iterator<Item = (Pos2, Pos2)> + '_ {
    v.iter().copied().zip(v.iter().copied().cycle().skip(1))
}
// Scan between vertices and edge crossings. Every band yields non-overlapping
// trapezoids, including for concave and self-intersecting masks.
fn strips(path: &[Pos2]) -> Vec<Vec<Pos2>> {
    let mut ys: Vec<_> = path.iter().map(|p| p.y).collect();
    for (i, (a, b)) in edges(path).enumerate() {
        for (c, d) in edges(path).skip(i + 1) {
            let det = cross(b - a, d - c);
            if det.abs() < 1e-7 {
                continue;
            }
            let u = cross(c - a, d - c) / det;
            let v = cross(c - a, b - a) / det;
            if u > 0. && u < 1. && v > 0. && v < 1. {
                ys.push(a.y + (b.y - a.y) * u)
            }
        }
    }
    ys.sort_by(f32::total_cmp);
    ys.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
    let mut out = Vec::new();
    for pair in ys.windows(2) {
        let (top, bot) = (pair[0], pair[1]);
        let mid = (top + bot) / 2.;
        let mut lines: Vec<_> = edges(path)
            .filter(|(a, b)| (a.y > mid) != (b.y > mid))
            .map(|(a, b)| {
                let x = |y| a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y);
                (x(mid), x(top), x(bot))
            })
            .collect();
        lines.sort_by(|a, b| a.0.total_cmp(&b.0));
        for pair in lines.chunks_exact(2) {
            let (a, b) = (pair[0], pair[1]);
            out.push(vec![
                pos2(a.1, top),
                pos2(b.1, top),
                pos2(b.2, bot),
                pos2(a.2, bot),
            ])
        }
    }
    out
}
fn fan(mesh: &mut Mesh, verts: &[Vertex]) {
    if verts.len() < 3 {
        return;
    }
    let start = mesh.vertices.len() as u32;
    mesh.vertices.extend_from_slice(verts);
    for i in 2..verts.len() as u32 {
        mesh.add_triangle(start, start + i - 1, start + i)
    }
}
fn intersect(a: Vertex, b: Vertex, t: f32) -> Vertex {
    let mut c = [0; 4];
    let av = a.color.to_array();
    let bv = b.color.to_array();
    for i in 0..4 {
        c[i] = (av[i] as f32 + (bv[i] as f32 - av[i] as f32) * t).round() as u8
    }
    Vertex {
        pos: a.pos + (b.pos - a.pos) * t,
        uv: a.uv + (b.uv - a.uv) * t,
        color: Color::from_rgba_premultiplied(c[0], c[1], c[2], c[3]),
    }
}
fn clipped(mesh: &Mesh, masks: &[Vec<Pos2>]) -> Mesh {
    let mut result = Mesh::with_texture(mesh.texture_id);
    let mut front = Vec::with_capacity(8);
    let mut back = Vec::with_capacity(8);
    for polygon in masks {
        for tri in mesh.indices.chunks_exact(3) {
            front.clear();
            front.extend(tri.iter().map(|i| mesh.vertices[*i as usize]));
            for (a, b) in edges(polygon) {
                if front.len() < 3 {
                    break;
                }
                back.clear();
                let mut prev = *front.last().unwrap();
                let mut distance = cross(b - a, prev.pos - a);
                for &v in &front {
                    let d = cross(b - a, v.pos - a);
                    if (d >= 0.) != (distance >= 0.) {
                        back.push(intersect(prev, v, distance / (distance - d)))
                    }
                    if d >= 0. {
                        back.push(v)
                    }
                    prev = v;
                    distance = d;
                }
                std::mem::swap(&mut front, &mut back);
            }
            fan(&mut result, &front)
        }
    }
    result
}

fn quad(mesh: &mut Mesh, corners: [Pos2; 4], colors: [Color; 4]) {
    let start = mesh.vertices.len() as u32;
    for (p, c) in corners.into_iter().zip(colors) {
        mesh.colored_vertex(p, c)
    }
    mesh.add_triangle(start, start + 1, start + 2);
    mesh.add_triangle(start, start + 2, start + 3)
}
fn horizon(p: Pose, t: f32, color: Color) -> Mesh {
    let mut m = Mesh::default();
    let stops = [
        (0., Color::from_rgb(22, 20, 52)),
        (0.36, Color::from_rgb(98, 59, 176)),
        (0.69, color),
        (1., Color::from_rgb(37, 24, 69)),
    ];
    for pair in stops.windows(2) {
        let ((a, c), (b, d)) = (pair[0], pair[1]);
        quad(
            &mut m,
            [pos2(0., a), pos2(1., a), pos2(1., b), pos2(0., b)],
            [c, c, d, d],
        );
    }
    let sun: Vec<_> = (0..100)
        .map(|i| Vertex {
            pos: pos2(0.71, 0.40)
                + Vec2::angled(i as f32 * TAU / 100.) * vec2(0.235 * p[3] / p[2].max(1.), 0.235),
            color,
            uv: Pos2::ZERO,
        })
        .collect();
    fan(&mut m, &sun);
    for (i, c) in [
        [152, 79, 162],
        [115, 59, 160],
        [81, 44, 135],
        [52, 36, 98],
        [33, 25, 68],
        [19, 19, 46],
    ]
    .into_iter()
    .enumerate()
    {
        let j = i as f32;
        let clr = Color::from_rgb(c[0], c[1], c[2]);
        let mut last = Pos2::ZERO;
        for n in 0..=160 {
            let x = n as f32 / 160.;
            let y = 0.50
                + j * 0.076
                + 0.09 * (x * 6. + j + t * 0.13).sin()
                + 0.03 * (x * 19. + j * 3.).sin()
                + 0.009 * (x * 52. + j).cos();
            let next = pos2(x, y.min(1.));
            if n > 0 {
                quad(
                    &mut m,
                    [last, next, pos2(x, 1.), pos2(last.x, 1.)],
                    [clr; 4],
                )
            }
            last = next;
        }
    }
    m
}

#[derive(Clone, Copy)]
struct Board {
    rect: Rect,
    scale: Vec2,
}
impl Board {
    fn point(self, q: Pos2) -> Pos2 {
        self.rect.min + q.to_vec2() * self.scale
    }
    fn world(self, q: Pos2) -> Pos2 {
        ((q - self.rect.min) / self.scale).to_pos2()
    }
    fn map(self, p: Pose, uv: Pos2) -> Pos2 {
        self.point(offset(p, uv))
    }
    fn handle(self, p: Pose, x: i8, y: i8) -> Pos2 {
        self.map(p, pos2(0.5 + x as f32 / 2., 0.5 + y as f32 / 2.))
    }
    fn pivot(self, p: Pose) -> Pos2 {
        self.handle(p, 0, -1) + rotate(vec2(0., -24.), p[5])
    }
}

fn masks(l: &Value, path: &[Pos2]) -> Vec<Vec<Pos2>> {
    if l["mask"] == "polygon" {
        strips(path)
    } else {
        vec![path.to_vec()]
    }
}
fn draw_text(painter: &Painter, l: &Value, p: Pose, b: Board, path: &[Pos2], color: Color) {
    let text = l["text"].as_str().unwrap_or_default();
    if text.is_empty() {
        return;
    }
    #[cfg(windows)]
    if let Some((texture, aspect)) = fonts::texture(painter.ctx(), l, p[3], b.scale.max_elem()) {
        let w = (aspect * p[3] / p[2]).min(1.);
        let mut mesh = Mesh::with_texture(texture.id());
        mesh.add_rect_with_uv(
            Rect::from_center_size(pos2(0.5, 0.5), vec2(w, 1.)),
            Rect::from_min_max(Pos2::ZERO, pos2(1., 1.)),
            color,
        );
        if l["mask"] != "none" {
            mesh = clipped(&mesh, &masks(l, path));
        }
        for v in &mut mesh.vertices {
            v.pos = b.map(p, v.pos);
        }
        painter.add(Shape::mesh(mesh));
        return;
    }
    // Keep glyph resolution stable through keyframes. Vertices are placed in
    // board space, while UVs stay in font-atlas pixels until the final egui pass.
    let mut galley = painter.layout_no_wrap(text.to_owned(), FontId::proportional(96.), color);
    let g = std::sync::Arc::make_mut(&mut galley);
    let size = g.size().max(Vec2::splat(1.));
    let ratio = vec2((size.x / size.y * p[3] / p[2]).min(1.), 1.) / size;
    let parts = masks(l, path);
    g.mesh_bounds = Rect::NOTHING;
    g.num_vertices = 0;
    g.num_indices = 0;
    for row in &mut g.rows {
        let mesh = &mut row.visuals.mesh;
        for v in &mut mesh.vertices {
            v.pos = pos2(0.5, 0.5) + (v.pos - size.to_pos2() * 0.5) * ratio;
        }
        if l["mask"] != "none" {
            *mesh = clipped(mesh, &parts)
        }
        for v in &mut mesh.vertices {
            v.pos = b.map(p, v.pos)
        }
        row.visuals.mesh_bounds = mesh.calc_bounds();
        g.mesh_bounds = g.mesh_bounds.union(row.visuals.mesh_bounds);
        g.num_vertices += mesh.vertices.len();
        g.num_indices += mesh.indices.len();
    }
    painter.galley(Pos2::ZERO, galley, color);
}

pub fn paint(
    ui: &mut Ui,
    rect: Rect,
    screen: &Value,
    t: f32,
    textures: &impl Fn(&Value, f32) -> Option<TextureId>,
    editor: bool,
) {
    if !rect.is_positive() || !ui.is_rect_visible(rect) {
        return;
    }
    let painter = ui.painter_at(rect);
    let b = Board {
        rect,
        scale: rect.size() / dimensions(screen),
    };
    painter.rect_filled(rect, 0., color(&screen["bg"], [0, 0, 0]));
    for layer in list(&screen["layers"]) {
        if layer["visible"] == false || (!editor && layer["editorOnly"] == true) {
            continue;
        }
        let p = pose(layer, t);
        let alpha = (p[4] / 100.).clamp(0., 1.);
        if alpha <= 0. || p[2] <= 0. || p[3] <= 0. {
            continue;
        }
        let bounds = Rect::from_points(&[
            b.handle(p, -1, -1),
            b.handle(p, 1, -1),
            b.handle(p, 1, 1),
            b.handle(p, -1, 1),
        ]);
        if !bounds.intersects(painter.clip_rect()) {
            continue;
        }
        let tint = color(&layer["color"], [255; 3]);
        let path = shape(layer, p);
        let kind = layer["kind"].as_str().unwrap_or("");
        if kind == "text" {
            draw_text(&painter, layer, p, b, &path, tint.gamma_multiply(alpha));
            continue;
        }
        let mut mesh = if kind == "art" {
            let m = horizon(p, t, tint);
            if layer["mask"] != "none" || p[2] < p[3] {
                clipped(&m, &masks(layer, &path))
            } else {
                m
            }
        } else {
            let image = kind != "rect";
            let mut m = if image {
                let Some(id) = textures(layer, t) else {
                    continue;
                };
                Mesh::with_texture(id)
            } else {
                Mesh::default()
            };
            for poly in masks(layer, &path) {
                let vertices: Vec<_> = poly
                    .into_iter()
                    .map(|pos| Vertex {
                        pos,
                        uv: if !image {
                            Pos2::ZERO
                        } else if layer["mirror"] == true {
                            pos2(1. - pos.x, pos.y)
                        } else {
                            pos
                        },
                        color: if image { Color::WHITE } else { tint },
                    })
                    .collect();
                fan(&mut m, &vertices)
            }
            m
        };
        for v in &mut mesh.vertices {
            v.pos = b.map(p, v.pos);
            if alpha < 1. {
                v.color = v.color.gamma_multiply(alpha)
            }
        }
        painter.add(Shape::mesh(mesh));
        let border = number(&layer["border"]).clamp(0., 35.) / 100.;
        if border > 0. {
            let pts = path.iter().map(|v| b.map(p, *v)).collect();
            let w = size(p) * b.scale;
            painter.add(Shape::closed_line(
                pts,
                Stroke::new(border * w.x.min(w.y), tint.gamma_multiply(alpha)),
            ));
        }
    }
}

#[derive(Clone, Copy, Debug)]
enum Tool {
    Pan,
    Move,
    Rotate,
    Resize(i8, i8),
    Point(usize),
    Guide(usize, Option<usize>),
    Note(usize),
}
#[derive(Clone)]
struct Drag {
    origin: Pos2,
    index: usize,
    original: Value,
    tool: Tool,
    start: Pose,
    pan: Vec2,
    angle: f32,
    rotation: f32,
    t: f32,
    moved: bool,
}
struct Note {
    index: Option<usize>,
    position: Vec2,
    text: String,
}

pub struct Canvas {
    pub hand: bool,
    pub guides: bool,
    pub comment: bool,
    pub context: Option<&'static str>,
    pub command: Option<&'static str>,
    zoom: f32,
    pan: Vec2,
    base: f32,
    drag: Option<Drag>,
    note: Option<Note>,
    arming: bool,
    session: Option<(usize, Value)>,
}
impl Default for Canvas {
    fn default() -> Self {
        Self {
            hand: false,
            guides: true,
            comment: false,
            context: None,
            command: None,
            zoom: 1.,
            pan: Vec2::ZERO,
            base: 1.,
            drag: None,
            note: None,
            arming: false,
            session: None,
        }
    }
}

fn snap(point: &mut Pose, guides: &[Value], b: Board) {
    let radius = size(*point) * 0.5;
    let (s, c) = point[5].to_radians().sin_cos();
    let half = vec2(
        radius.x * c.abs() + radius.y * s.abs(),
        radius.x * s.abs() + radius.y * c.abs(),
    );
    for a in 0..2 {
        let mid = point[a] + radius[a];
        let mut best = 6. / b.scale[a];
        let mut delta = 0.;
        for g in guides.iter().filter(|g| axis(g) == a) {
            for edge in [mid, mid - half[a], mid + half[a]] {
                let d = number(&g["position"]) - edge;
                if d.abs() < best {
                    best = d.abs();
                    delta = d
                }
            }
        }
        point[a] += delta
    }
}

fn transformed(
    start: Pose,
    delta: Vec2,
    tool: Tool,
    mods: Modifiers,
    guides: &[Value],
    b: Board,
) -> Pose {
    let mut p = start;
    if let Tool::Resize(ax, ay) = tool {
        let (x, y) = (ax as f32, ay as f32);
        let d = rotate(delta, -p[5]) * if mods.alt { 2. } else { 1. };
        let original = size(start);
        let resized = if mods.shift {
            let diagonal = vec2(x, y) * original;
            let ratio = 1. + d.dot(diagonal) / diagonal.length_sq().max(0.001);
            original
                * ratio
                    .min(16384. / original.x.max(original.y))
                    .max(1. / original.x.min(original.y))
        } else {
            (original + vec2(x, y) * d)
                .max(Vec2::splat(1.))
                .min(Vec2::splat(16384.))
        };
        let half = (resized - original) * 0.5;
        let shift = if mods.alt {
            Vec2::ZERO
        } else {
            rotate(half * vec2(x, y), p[5])
        };
        p[0] += shift.x - half.x;
        p[1] += shift.y - half.y;
        p[2] = resized.x;
        p[3] = resized.y;
    } else {
        p[0] += delta.x;
        p[1] += delta.y;
        if !mods.alt {
            snap(&mut p, guides, b)
        }
        if mods.shift {
            let lock = usize::from(delta.x.abs() >= delta.y.abs());
            p[lock] = start[lock]
        }
    }
    p
}

fn control_hit(layer: &Value, p: Pose, b: Board, pos: Pos2) -> Option<Tool> {
    if b.pivot(p).distance(pos) < 9. {
        return Some(Tool::Rotate);
    }
    if layer["mask"] == "polygon" {
        for (i, q) in polygon(layer).into_iter().enumerate() {
            if b.map(p, q).distance(pos) < 6. {
                return Some(Tool::Point(i));
            }
        }
    }
    HANDLES
        .into_iter()
        .filter_map(|(x, y)| {
            let d = b.handle(p, x, y).distance(pos);
            (d < 8.).then_some((d, Tool::Resize(x, y)))
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(_, tool)| tool)
}

fn selection(painter: &Painter, l: &Value, b: Board, t: f32) {
    if l["visible"] == false {
        return;
    }
    let p = pose(l, t);
    let mut corners = Vec::new();
    for (x, y) in HANDLES {
        let center = b.handle(p, x, y);
        if x != 0 && y != 0 {
            corners.push(center)
        }
    }
    painter.add(Shape::closed_line(corners, Stroke::new(1.25_f32, BLUE)));
    painter.line_segment([b.handle(p, 0, -1), b.pivot(p)], (1., BLUE));
    painter.circle(b.pivot(p), 4.5, BLUE, (1., Color::BLACK));
    for (x, y) in HANDLES {
        let pos = b.handle(p, x, y);
        painter.rect_filled(Rect::from_center_size(pos, Vec2::splat(8.)), 0., BLUE);
        painter.rect_filled(
            Rect::from_center_size(pos, Vec2::splat(5.)),
            0.,
            Color::WHITE,
        );
    }
    let center = b.handle(p, 0, 0);
    for d in [vec2(5., 0.), vec2(0., 5.)] {
        painter.line_segment([center - d, center + d], (1., BLUE));
    }
    if l["mask"] == "polygon" {
        let poly: Vec<_> = polygon(l).into_iter().map(|pos| b.map(p, pos)).collect();
        if poly.len() >= 3 {
            painter.add(Shape::closed_line(poly.clone(), Stroke::new(1_f32, GOLD)));
            for pos in poly {
                painter.circle(pos, 4., GOLD, (1., Color::BLACK));
            }
        }
    }
}
fn rulers(p: &Painter, stage: Rect, view: Rect, b: Board) {
    let bg = Color::from_rgb(34, 36, 41);
    p.rect_filled(Rect::from_min_max(stage.min, view.left_bottom()), 0., bg);
    p.rect_filled(Rect::from_min_max(stage.min, view.right_top()), 0., bg);
    for a in 0..2 {
        let step = 10f32.powf((65. / b.scale[a]).log10().floor());
        let spacing = [1., 2., 5., 10.]
            .into_iter()
            .map(|n| step * n)
            .find(|u| u * b.scale[a] >= 60.)
            .unwrap_or(100.);
        let tick = spacing * b.scale[a] / 5.;
        let first = ((view.min[a] - b.rect.min[a]) / tick).floor() as i32;
        let count = (view.size()[a] / tick).ceil() as i32;
        for i in first..=first + count + 1 {
            let v = b.rect.min[a] + i as f32 * tick;
            if v < view.min[a] || v > view.max[a] {
                continue;
            }
            let large = i % 5 == 0;
            let mut pos = view.min;
            pos[a] = v;
            let mut end = pos;
            end[1 - a] -= if large { 6. } else { 3. };
            p.line_segment(
                [pos, end],
                (1., if large { GRAY } else { Color::from_gray(88) }),
            );
            if large {
                let label = if a == 0 {
                    pos2(v + 2., stage.top() + 1.)
                } else {
                    pos2(stage.left() + 1., v + 2.)
                };
                p.text(
                    label,
                    Align2::LEFT_TOP,
                    format!("{:.0}", i as f32 * spacing / 5.),
                    FontId::monospace(9.),
                    GRAY,
                );
            }
        }
    }
}

fn guide_line(p: &Painter, r: Rect, a: usize, pos: f32, color: Color) {
    let mut begin = r.min;
    let mut end = r.max;
    begin[a] = pos;
    end[a] = pos;
    p.line_segment([begin, end], (1., color));
}

pub(crate) fn hit_layer(layers: &[Value], point: Pos2, t: f32) -> Option<usize> {
    layers
        .iter()
        .rposition(|l| l["visible"] != false && unit(local(pose(l, t), point)))
}

impl Canvas {
    pub fn fit(&mut self) {
        self.zoom = 1.;
        self.pan = Vec2::ZERO
    }
    pub fn actual(&mut self) {
        self.zoom = 1. / self.base.max(0.001);
        self.pan = Vec2::ZERO
    }
    pub fn zoom_by(&mut self, factor: f32) {
        self.zoom = (self.zoom * factor).clamp(0.05, 256.)
    }
    pub fn transform(&mut self) {
        if self.session.is_some() {
            self.session = None
        } else {
            self.hand = false;
            self.arming = true
        }
    }
    pub fn scale(&self) -> f32 {
        self.zoom * self.base
    }
    pub fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    fn hit(
        &self,
        s: &Value,
        t: f32,
        i: usize,
        pos: Pos2,
        b: Board,
        view: Rect,
        mods: Modifiers,
    ) -> Option<(usize, Tool)> {
        if pos.x < view.min.x {
            return Some((i, Tool::Guide(0, None)));
        }
        if pos.y < view.min.y {
            return Some((i, Tool::Guide(1, None)));
        }
        if self.hand {
            return Some((i, Tool::Pan));
        }
        let layers = list(&s["layers"]);
        let world = b.world(pos);
        if let Some((j, _)) = list(&s["comments"])
            .iter()
            .enumerate()
            .find(|(_, note)| b.point(xy(note).to_pos2()).distance(pos) < 10.)
        {
            return Some((i, Tool::Note(j)));
        }
        if let Some(l) = layers.get(i).filter(|l| l["visible"] != false) {
            let p = pose(l, t);
            if let Some(tool) = control_hit(l, p, b, pos) {
                return Some((i, tool));
            }
            if self.session.is_some() && unit(local(p, world)) {
                return Some((i, Tool::Move));
            }
        }
        if self.guides && !mods.alt {
            for (j, g) in list(&s["guides"]).iter().enumerate() {
                let a = axis(g);
                if ((world[a] - number(&g["position"])) * b.scale[a]).abs() < 4. {
                    return Some((i, Tool::Guide(a, Some(j))));
                }
            }
        }
        hit_layer(layers, world, t).map(|j| (j, Tool::Move))
    }
    fn drag_to(
        &mut self,
        s: &mut Value,
        b: Board,
        pos: Pos2,
        mods: Modifiers,
        released: bool,
    ) -> bool {
        let Some(g) = self.drag.as_mut() else {
            return false;
        };
        let delta = (pos - g.origin) / b.scale;
        let world = b.world(pos);
        if pos.distance(g.origin) >= 1. {
            g.moved = true
        }
        if let Tool::Note(j) = g.tool {
            if !released {
                return false;
            }
            if g.moved {
                let loc = world.to_vec2().max(Vec2::ZERO).min(dimensions(s));
                if let Some(v) = s["comments"].get_mut(j) {
                    v["x"] = json!(loc.x.round());
                    v["y"] = json!(loc.y.round());
                    return true;
                }
            } else if let Some(note) = s["comments"].get(j) {
                self.note = Some(Note {
                    index: Some(j),
                    position: xy(note),
                    text: note["text"].as_str().unwrap_or("").into(),
                })
            }
            return false;
        }
        if !g.moved {
            return false;
        }
        match g.tool {
            Tool::Pan => {
                self.pan = g.pan + pos.to_vec2() - g.origin.to_vec2();
                false
            }
            Tool::Guide(a, j) => {
                if !released {
                    return false;
                }
                let max = dimensions(s)[a];
                let row = list_mut(&mut s["guides"]);
                if world[a] < 0. || world[a] > max {
                    if let Some(n) = j.filter(|n| *n < row.len()) {
                        row.remove(n);
                        return true;
                    }
                    return false;
                }
                let value = json!({"axis":if a==0{"x"}else{"y"},"position":world[a].round()});
                if let Some(n) = j.filter(|n| *n < row.len()) {
                    row[n] = value
                } else {
                    row.push(value)
                }
                self.guides = true;
                true
            }
            Tool::Point(i) => {
                let a = local(g.start, world).max(Vec2::ZERO).min(Vec2::splat(1.));
                if let Some(v) = s["layers"]
                    .get_mut(g.index)
                    .and_then(|l| l["points"].get_mut(i))
                {
                    *v = json!([a.x, a.y]);
                    true
                } else {
                    false
                }
            }
            Tool::Move | Tool::Rotate | Tool::Resize(..) => {
                let mut p = g.start;
                if matches!(g.tool, Tool::Rotate) {
                    let curr = (world - center(p)).angle();
                    let d = curr - g.angle;
                    g.rotation += d.sin().atan2(d.cos()).to_degrees();
                    g.angle = curr;
                    p[5] = if mods.shift {
                        (g.rotation / 15.).round() * 15.
                    } else {
                        g.rotation
                    };
                } else {
                    let guides = if self.guides { list(&s["guides"]) } else { &[] };
                    p = transformed(g.start, delta, g.tool, mods, guides, b)
                }
                if let Some(v) = s["layers"].get_mut(g.index) {
                    if v["id"] != g.original["id"] {
                        return false;
                    }
                    // Rebase at the gesture start so changing Shift half-way through
                    // a drag does not leave extra animation keys in the unused axis.
                    *v = g.original.clone();
                    for i in 0..6 {
                        if (p[i] - g.start[i]).abs() > 0.0001 {
                            set(v, PROPS[i], g.t, p[i])
                        }
                    }
                    true
                } else {
                    false
                }
            }
            Tool::Note(_) => false,
        }
    }

    fn note_editor(&mut self, ui: &mut Ui, s: &mut Value) -> bool {
        let Some(note) = self.note.as_mut() else {
            return false;
        };
        let mut close = false;
        let mut save = false;
        let mut delete = false;
        egui::Window::new(crate::i18n::t("Комментарий"))
            .id(ui.make_persistent_id("edit-note"))
            .collapsible(false)
            .resizable(true)
            .default_width(300.)
            .show(ui.ctx(), |ui| {
                ui.weak(crate::i18n::t("Виден только в редакторе"));
                let edit = ui.add(
                    egui::TextEdit::multiline(&mut note.text)
                        .char_limit(4000)
                        .desired_rows(5)
                        .desired_width(f32::INFINITY),
                );
                if edit.gained_focus() {
                    ui.ctx().request_repaint()
                }
                close = ui.input(|i| i.key_pressed(Key::Escape));
                ui.horizontal(|ui| {
                    save = ui
                        .add_enabled(
                            !note.text.trim().is_empty(),
                            egui::Button::new(crate::i18n::t("Сохранить")),
                        )
                        .clicked();
                    close |= ui.button(crate::i18n::t("Отмена")).clicked();
                    if note.index.is_some() {
                        delete = ui.button(crate::i18n::t("Удалить")).clicked()
                    }
                });
            });
        let mut changed = false;
        if save || delete {
            let notes = list_mut(&mut s["comments"]);
            let value = json!({"text":note.text.trim(),"x":note.position.x.round(),"y":note.position.y.round()});
            if let Some(n) = note.index {
                if n < notes.len() {
                    if delete {
                        notes.remove(n);
                    } else {
                        notes[n] = value
                    }
                    changed = true
                }
            } else if save {
                notes.push(value);
                changed = true
            }
        }
        if save || delete || close {
            self.note = None
        }
        changed
    }
    pub fn edit(
        &mut self,
        ui: &mut Ui,
        s: &mut Value,
        t: f32,
        selected: &mut usize,
        textures: &impl Fn(&Value, f32) -> Option<TextureId>,
    ) -> bool {
        let available = ui.available_size();
        let (stage, response) = ui.allocate_exact_size(available, Sense::click_and_drag());
        if stage.width() < 45. || stage.height() < 35. {
            return false;
        }
        let view = Rect::from_min_max(stage.min + vec2(33., 18.), stage.max);
        let dims = dimensions(s);
        let fit = (view.size() - vec2(44., 60.)).max(Vec2::splat(1.)) / dims;
        self.base = fit.x.min(fit.y);
        let mut changed = false;
        let mods = ui.input(|i| i.modifiers);
        let cursor = ui.input(|i| i.pointer.interact_pos());
        let hovered = response.hovered() || response.contains_pointer();
        let keys = !ui.ctx().wants_keyboard_input() && self.note.is_none();
        let space = keys && ui.input(|i| i.key_down(Key::Space));
        if self.arming {
            self.session = s["layers"].get(*selected).map(|l| (*selected, l.clone()));
            self.arming = false;
        }
        if self
            .session
            .as_ref()
            .is_some_and(|(i, l)| *i != *selected || s["layers"][*i]["id"] != l["id"])
        {
            self.session = None
        }
        if keys && ui.input(|i| i.key_pressed(Key::Escape)) {
            self.comment = false;
            if let Some(g) = self.drag.take() {
                if matches!(g.tool, Tool::Pan) {
                    self.pan = g.pan
                } else if matches!(
                    g.tool,
                    Tool::Rotate | Tool::Point(_) | Tool::Move | Tool::Resize(..)
                ) && s["layers"][g.index]["id"] == g.original["id"]
                {
                    s["layers"][g.index] = g.original;
                    changed = true
                }
            }
            if let Some((i, original)) = self.session.take() {
                s["layers"][i] = original;
                changed = true
            }
        }
        if keys && ui.input(|i| i.key_pressed(Key::Enter)) {
            self.session = None
        }
        if let Some(pos) = cursor.filter(|_| hovered && self.drag.is_none()) {
            let delta = ui.input(|i| i.smooth_scroll_delta.y);
            if delta.abs() > 0.01 {
                let start = self.zoom;
                self.zoom_by((delta / 220.).exp());
                self.pan += (pos - view.center() - self.pan) * (1. - self.zoom / start)
            }
        }
        let mut b = Board {
            rect: Rect::from_center_size(view.center() + self.pan, dims * self.scale()),
            scale: Vec2::splat(self.scale()),
        };
        if let Some(pos) = cursor.filter(|_| hovered && self.drag.is_none() && self.note.is_none())
        {
            let point = b.world(pos);
            let middle = ui.input(|i| i.pointer.button_pressed(PointerButton::Middle));
            let primary = ui.input(|i| i.pointer.primary_pressed());
            let hit = if space || middle {
                Some((*selected, Tool::Pan))
            } else {
                self.hit(s, t, *selected, pos, b, view, mods)
            };
            if self.comment {
                ui.ctx().set_cursor_icon(CursorIcon::Crosshair)
            } else if let Some((_, tool)) = hit {
                ui.ctx().set_cursor_icon(match tool {
                    Tool::Pan => CursorIcon::Grab,
                    Tool::Rotate | Tool::Point(_) => CursorIcon::Crosshair,
                    Tool::Guide(0, _) | Tool::Resize(_, 0) => CursorIcon::ResizeHorizontal,
                    Tool::Guide(..) | Tool::Resize(0, _) => CursorIcon::ResizeVertical,
                    Tool::Resize(x, y) if x == y => CursorIcon::ResizeNwSe,
                    Tool::Resize(..) => CursorIcon::ResizeNeSw,
                    Tool::Note(_) => CursorIcon::PointingHand,
                    Tool::Move => CursorIcon::Move,
                })
            }
            if response.secondary_clicked() {
                self.context = Some(if let Some(j) = hit_layer(list(&s["layers"]), point, t) {
                    *selected = j;
                    "layer"
                } else {
                    "canvas"
                });
            }
            if primary && self.comment && b.rect.contains(pos) {
                self.note = Some(Note {
                    index: None,
                    position: point.to_vec2(),
                    text: String::new(),
                });
                self.comment = false;
            } else if primary || middle {
                if let Some((index, tool)) = hit {
                    if *selected != index {
                        self.session = None
                    }
                    *selected = index;
                    let original = s["layers"][index].clone();
                    let start = if original.is_object() {
                        pose(&original, t)
                    } else {
                        [0.; 6]
                    };
                    self.drag = Some(Drag {
                        origin: pos,
                        index,
                        original,
                        tool,
                        start,
                        pan: self.pan,
                        angle: (point - center(start)).angle(),
                        rotation: start[5],
                        t,
                        moved: false,
                    })
                } else {
                    self.session = None
                }
            }
        }
        if self.drag.is_some() {
            let released = ui.input(|i| {
                !i.pointer.primary_down() && !i.pointer.button_down(PointerButton::Middle)
            });
            if let Some(pos) = cursor {
                changed |= self.drag_to(s, b, pos, mods, released);
                b.rect = Rect::from_center_size(view.center() + self.pan, dims * self.scale())
            }
            if released {
                self.drag = None
            }
        }

        let chrome = ui.painter_at(stage);
        let p = ui.painter_at(view);
        p.rect_filled(view, 0., Color::from_rgb(25, 27, 30));
        p.rect_filled(b.rect.expand(3.), 0., Color::from_black_alpha(65));
        let saved_clip = ui.clip_rect();
        ui.set_clip_rect(saved_clip.intersect(view));
        paint(ui, b.rect, s, t, textures, true);
        ui.set_clip_rect(saved_clip);
        if let Some(l) = s["layers"].get(*selected) {
            selection(&p, l, b, t)
        }
        if self.guides {
            for (j, g) in list(&s["guides"]).iter().enumerate() {
                if matches!(self.drag.as_ref().map(|d|d.tool),Some(Tool::Guide(_,Some(i))) if i==j)
                {
                    continue;
                }
                let a = axis(g);
                guide_line(
                    &p,
                    view,
                    a,
                    b.rect.min[a] + number(&g["position"]) * b.scale[a],
                    CYAN,
                )
            }
        }
        for (j, n) in list(&s["comments"]).iter().enumerate() {
            let fixed = b.point(xy(n).to_pos2());
            let dragging = matches!(self.drag.as_ref().map(|d|d.tool),Some(Tool::Note(i)) if i==j);
            let pos = if dragging {
                cursor.unwrap_or(fixed)
            } else {
                fixed
            };
            p.circle(pos, 9., GOLD, (1., Color::BLACK));
            p.text(
                pos,
                Align2::CENTER_CENTER,
                (j + 1).to_string(),
                FontId::proportional(11.),
                Color::BLACK,
            );
            if hovered && cursor.is_some_and(|q| q.distance(pos) <= 10.) {
                response
                    .clone()
                    .on_hover_text(n["text"].as_str().unwrap_or(""));
            }
        }
        if let (Some(Tool::Guide(a, _)), Some(pos)) = (self.drag.as_ref().map(|d| d.tool), cursor) {
            let value = b.world(pos)[a];
            guide_line(&p, view, a, pos[a], GOLD);
            let label = if value < 0. || value > dims[a] {
                crate::i18n::t("Убрать").into()
            } else {
                format!("{}  {:.0}", if a == 0 { "X" } else { "Y" }, value)
            };
            p.text(
                pos + vec2(8., 8.),
                Align2::LEFT_TOP,
                label,
                FontId::monospace(12.),
                GOLD,
            );
        }
        rulers(&chrome, stage, view, b);
        if self.session.is_some() || self.comment {
            let status = if self.comment {
                crate::i18n::t("Щёлкните для заметки  ·  Esc — отмена")
            } else {
                crate::i18n::t("Enter — применить  ·  Esc — отменить")
            };
            let mid = view.center_bottom() - vec2(0., 15.);
            p.rect_filled(
                Rect::from_center_size(mid, vec2(268., 22.)),
                3.,
                Color::from_black_alpha(195),
            );
            p.text(
                mid,
                Align2::CENTER_CENTER,
                status,
                FontId::proportional(12.),
                Color::WHITE,
            );
        }
        changed |= self.note_editor(ui, s);
        changed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn board() -> Board {
        Board {
            rect: Rect::from_min_size(Pos2::ZERO, vec2(640., 360.)),
            scale: Vec2::splat(1.),
        }
    }

    #[test]
    fn resize_keeps_opposite_handle_fixed_in_world_space() {
        let b = board();
        let initial = [112., 55., 240., 120., 100., 31.];
        for (x, y) in HANDLES {
            let p = transformed(
                initial,
                vec2(26., -13.),
                Tool::Resize(x, y),
                Modifiers::default(),
                &[],
                b,
            );
            assert!(b.handle(initial, -x, -y).distance(b.handle(p, -x, -y)) < 0.0001);
            let p = transformed(
                initial,
                vec2(12., 24.),
                Tool::Resize(x, y),
                Modifiers {
                    alt: true,
                    shift: true,
                    ..Default::default()
                },
                &[],
                b,
            );
            assert!((p[2] / p[3] - 2.).abs() < 0.0001);
            assert!(center(initial).distance(center(p)) < 0.0001);
        }
    }

    #[test]
    fn concave_and_crossed_masks_preserve_area() {
        let area = |points: &[Pos2]| -> f32 {
            strips(points)
                .iter()
                .map(|strip| {
                    edges(strip)
                        .map(|(a, b)| cross(a.to_vec2(), b.to_vec2()))
                        .sum::<f32>()
                        .abs()
                        * 0.5
                })
                .sum()
        };
        assert_eq!(
            area(&[pos2(0., 0.), pos2(1., 1.), pos2(0., 1.), pos2(1., 0.)]),
            0.5
        );
        assert_eq!(
            area(&[
                pos2(0., 0.),
                pos2(1., 0.),
                pos2(1., 1.),
                pos2(0.5, 0.5),
                pos2(0., 1.)
            ]),
            0.75
        );
    }

    #[test]
    fn keying_cannot_raise_alpha() {
        let mut pixels = [0, 255, 0, 255, 255, 0, 0, 88, 0, 0, 0, 0];
        chroma(&json!({"chroma":true}), &mut pixels);
        assert_eq!([pixels[3], pixels[7], pixels[11]], [0, 88, 0]);
    }

    #[test]
    fn guide_snap_bypass_and_shift_lock() {
        let initial = [10., 10., 40., 20., 100., 0.];
        let lines = [
            json!({"axis":"x","position":55}),
            json!({"axis":"y","position":15}),
        ];
        let moved = transformed(
            initial,
            vec2(4., 3.),
            Tool::Move,
            Modifiers::SHIFT,
            &lines,
            board(),
        );
        assert_eq!(&moved[..2], &[15., 10.]);
        let moved = transformed(
            initial,
            vec2(4., 3.),
            Tool::Move,
            Modifiers::ALT,
            &lines,
            board(),
        );
        assert_eq!(&moved[..2], &[14., 13.]);
    }

    #[test]
    fn operator_only_layers_never_request_media_in_live_paint() {
        let ctx = egui::Context::default();
        let count = std::cell::Cell::new(0);
        let textures = |_: &Value, _: f32| {
            count.set(count.get() + 1);
            Some(TextureId::User(12))
        };
        let s = json!({"w":640,"h":360,"layers":[
          {"kind":"image","x":0,"y":0,"w":300,"h":200,"opacity":100,"mask":"round"},
          {"kind":"video","x":0,"y":0,"w":180,"h":120,"opacity":100,"editorOnly":true},
          {"kind":"text","x":0,"y":0,"w":180,"h":120,"opacity":100,"rotation":33,"text":"Показ","mask":"ellipse"},
          {"kind":"art","x":210,"y":12,"w":290,"h":154,"opacity":82,"color":"#f0aa00"}
        ]});
        for (editor, expected) in [(false, 1), (true, 2)] {
            let output = ctx.run(egui::RawInput::default(), |ctx| {
                egui::CentralPanel::default().show(ctx, |ui| {
                    count.set(0);
                    paint(ui, board().rect, &s, 0., &textures, editor);
                });
            });
            let primitives = ctx.tessellate(output.shapes, output.pixels_per_point);
            assert!(!primitives.is_empty());
            assert_eq!(count.get(), expected);
        }
    }
}
