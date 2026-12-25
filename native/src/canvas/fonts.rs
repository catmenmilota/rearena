//! Native layer text is independent of egui's UI atlas. Windows shapes each
//! line once, then every viewport shares the tintable coverage texture.
use egui::{Color32, ColorImage, Context, Id, TextureHandle, TextureOptions};
use serde_json::Value;
use std::{collections::VecDeque, ffi::c_void, ptr::null_mut, sync::OnceLock};

#[repr(C)]
#[derive(Default)]
struct LogFont {
    height: i32,
    width: i32,
    escapement: i32,
    orientation: i32,
    weight: i32,
    italic: u8,
    underline: u8,
    strikeout: u8,
    charset: u8,
    precision: u8,
    clip: u8,
    quality: u8,
    pitch: u8,
    face: [u16; 32],
}
#[repr(C)]
#[derive(Default)]
struct BitmapHeader {
    size: u32,
    width: i32,
    height: i32,
    planes: u16,
    depth: u16,
    reserved: [u32; 6],
}
type Handle = *mut c_void;
#[link(name = "gdi32")]
extern "system" {
    fn CreateCompatibleDC(src: Handle) -> Handle;
    fn DeleteDC(dc: Handle) -> i32;
    fn DeleteObject(obj: Handle) -> i32;
    fn SelectObject(dc: Handle, obj: Handle) -> Handle;
    fn CreateFontIndirectW(font: *const LogFont) -> Handle;
    fn EnumFontFamiliesExW(
        dc: Handle,
        font: *mut LogFont,
        callback: unsafe extern "system" fn(*const LogFont, Handle, u32, isize) -> i32,
        data: isize,
        flags: u32,
    ) -> i32;
    fn CreateDIBSection(
        dc: Handle,
        info: *const BitmapHeader,
        usage: u32,
        data: *mut *mut u32,
        section: Handle,
        offset: u32,
    ) -> Handle;
    fn SetTextColor(dc: Handle, rgb: u32) -> u32;
    fn SetBkMode(dc: Handle, mode: i32) -> i32;
    fn SetTextAlign(dc: Handle, mode: u32) -> u32;
    fn GetTextExtentPoint32W(dc: Handle, s: *const u16, n: i32, sz: *mut [i32; 2]) -> i32;
    fn SetGraphicsMode(dc: Handle, mode: i32) -> i32;
    fn SetWorldTransform(dc: Handle, matrix: *const [f32; 6]) -> i32;
    fn TextOutW(dc: Handle, x: i32, y: i32, s: *const u16, n: i32) -> i32;
    fn GdiFlush() -> i32;
}

unsafe extern "system" fn collect(
    face: *const LogFont,
    _metrics: Handle,
    kind: u32,
    data: isize,
) -> i32 {
    if kind & 1 == 0 {
        // skip bitmap fonts
        let chars = &(*face).face;
        let name = String::from_utf16_lossy(
            &chars[..chars.iter().position(|&x| x == 0).unwrap_or(chars.len())],
        );
        if !name.is_empty() && !name.starts_with('@') {
            (*(data as *mut Vec<String>)).push(name);
        }
    }
    1
}
pub fn font_families() -> &'static [String] {
    static FAMILIES: OnceLock<Vec<String>> = OnceLock::new();
    FAMILIES.get_or_init(|| unsafe {
        let mut names = vec![String::from("Segoe UI")];
        let dc = CreateCompatibleDC(null_mut());
        if !dc.is_null() {
            let mut query = LogFont {
                charset: 1,
                ..Default::default()
            };
            EnumFontFamiliesExW(
                dc,
                &mut query,
                collect,
                (&mut names as *mut Vec<String>) as isize,
                0,
            );
            DeleteDC(dc);
        }
        names.sort_by_cached_key(|s| s.to_lowercase());
        names.dedup();
        names
    })
}

struct Surface {
    dc: Handle,
    font: Handle,
    bitmap: Handle,
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            // Release selections before deleting the owned bitmap and face.
            if !self.dc.is_null() {
                DeleteDC(self.dc);
            }
            if !self.font.is_null() {
                DeleteObject(self.font);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
        }
    }
}

fn raster(
    text: &str,
    family: &str,
    weight: i32,
    italic: bool,
    target: usize,
    limit: usize,
) -> Option<(ColorImage, f32)> {
    let lines: Vec<Vec<u16>> = text
        .split('\n')
        .map(|s| s.trim_end_matches('\r').encode_utf16().collect())
        .collect();
    if lines.iter().any(|line| line.len() > 8192) {
        return None;
    }
    // Measure in a fixed coordinate system to avoid jumps in width as the
    // animation or zoom switches between cached texture resolutions.
    let row = 1024;
    let mut font = LogFont {
        height: -870,
        weight,
        italic: italic as u8,
        charset: 1,
        quality: 4,
        ..Default::default()
    };
    for (dst, src) in font.face[..31].iter_mut().zip(family.encode_utf16()) {
        *dst = src;
    }
    unsafe {
        let mut surf = Surface {
            dc: CreateCompatibleDC(null_mut()),
            font: CreateFontIndirectW(&font),
            bitmap: null_mut(),
        };
        let dc = surf.dc;
        if dc.is_null() || surf.font.is_null() || SelectObject(dc, surf.font).is_null() {
            return None;
        }
        let mut widest = 0;
        let mut line_height = 0;
        for line in &lines {
            if line.is_empty() {
                continue;
            }
            let mut size = [0, 0];
            if GetTextExtentPoint32W(dc, line.as_ptr(), line.len() as i32, &mut size) == 0 {
                return None;
            }
            widest = widest.max(size[0]);
            line_height = line_height.max(size[1]);
        }
        if widest <= 0 {
            return None;
        }
        // Room for italic overhang on either side of the advance box.
        let width = widest + if italic { row / 3 } else { 0 };
        let height = row * lines.len() as i32;
        let aspect = width as f32 / height as f32;
        let w = ((target as f32 * aspect).ceil() as usize).clamp(1, limit);
        let h = target.min(limit).min(8_388_608 / w).max(1);
        let info = BitmapHeader {
            size: 40,
            width: w as i32,
            height: -(h as i32),
            planes: 1,
            depth: 32,
            ..Default::default()
        };
        let mut data = null_mut();
        surf.bitmap = CreateDIBSection(dc, &info, 0, &mut data, null_mut(), 0);
        if surf.bitmap.is_null() || data.is_null() || SelectObject(dc, surf.bitmap).is_null() {
            return None;
        }
        data.write_bytes(0, w * h);
        SetTextColor(dc, 0xffffff);
        SetTextAlign(dc, 6); // TA_CENTER | TA_TOP
        SetBkMode(dc, 1);
        let matrix = [
            w as f32 / width as f32,
            0.,
            0.,
            h as f32 / height as f32,
            0.,
            0.,
        ];
        if SetGraphicsMode(dc, 2) == 0 || SetWorldTransform(dc, &matrix) == 0 {
            return None;
        }
        for (i, line) in lines.iter().enumerate() {
            let y = i as i32 * row + (row - line_height) / 2;
            if !line.is_empty() && TextOutW(dc, width / 2, y, line.as_ptr(), line.len() as i32) == 0
            {
                return None;
            }
        }
        GdiFlush();
        let pixels = std::slice::from_raw_parts(data, w * h)
            .iter()
            .map(|&px| Color32::from_white_alpha((px >> 8) as u8))
            .collect();
        Some((
            ColorImage {
                size: [w, h],
                pixels,
            },
            aspect,
        ))
    }
}

#[derive(Clone, Default)]
struct Cache {
    entries: VecDeque<(Id, TextureHandle, f32)>,
    pixels: usize,
}
fn style(layer: &Value) -> Option<(&str, &str, i32, bool)> {
    let text = layer["text"].as_str()?;
    let family = layer["fontFamily"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Segoe UI");
    let weight = layer["fontWeight"].as_i64().unwrap_or(800).clamp(100, 900) as i32;
    let italic = layer["italic"] == true;
    Some((text, family, weight, italic))
}

fn resolution(height: f32, zoom: f32, limit: usize) -> usize {
    ((height * zoom.max(2.)).clamp(128., 4096.) as usize)
        .next_power_of_two()
        .min(limit)
}

pub(super) fn texture(
    ctx: &Context,
    layer: &Value,
    h: f32,
    zoom: f32,
) -> Option<(TextureHandle, f32)> {
    let (text, family, weight, italic) = style(layer)?;
    let limit = ctx.input(|i| i.max_texture_side).clamp(1, 8192);
    let target = resolution(h, zoom * ctx.pixels_per_point(), limit);
    let key = Id::new((text, family, weight, italic, target, limit));
    let namespace = Id::new("stage text");
    let hit = ctx.data_mut(|d| {
        let cache = d.get_temp_mut_or_default::<Cache>(namespace);
        let index = cache.entries.iter().position(|e| e.0 == key)?;
        let entry = cache.entries.remove(index)?;
        let result = (entry.1.clone(), entry.2);
        cache.entries.push_front(entry);
        Some(result)
    });
    if hit.is_some() {
        return hit;
    }
    let (image, aspect) = raster(text, family, weight, italic, target, limit)?;
    let pixels = image.pixels.len();
    let texture = ctx.load_texture("stage text", image, TextureOptions::LINEAR);
    ctx.data_mut(|d| {
        let cache = d.get_temp_mut_or_default::<Cache>(namespace);
        cache.entries.push_front((key, texture.clone(), aspect));
        cache.pixels += pixels;
        while cache.pixels > 32 * 1024 * 1024 || cache.entries.len() > 128 {
            if let Some((_, old, _)) = cache.entries.pop_back() {
                cache.pixels -= old.size()[0] * old.size()[1];
            }
        }
    });
    Some((texture, aspect))
}

#[derive(Clone)]
struct Label {
    key: Id,
    asset: String,
    ratio: f32,
    png: std::sync::Arc<Vec<u8>>,
}

fn prepare(layer: &Value) -> Option<Label> {
    use image::{
        codecs::png::{CompressionType, FilterType, PngEncoder},
        ImageEncoder,
    };
    use std::sync::Mutex;
    static LABELS: Mutex<VecDeque<Label>> = Mutex::new(VecDeque::new());
    let (text, family, weight, italic) = style(layer)?;
    if text.trim().is_empty() {
        return None;
    }
    let mut height = super::number(&layer["h"]);
    let keys = if layer["tracks"].is_object() {
        &layer["tracks"]["h"]
    } else {
        &layer["keys"]
    };
    let mut prev: Option<(&Value, f32)> = None;
    for k in super::list(keys) {
        let value = super::number(k.get("v").unwrap_or(&k["h"]));
        if let Some((a, start)) = prev {
            if a["mode"] == "bezier" {
                for y in [&a["out"][1], &k["in"][1]] {
                    height = height.max(start + (value - start) * super::number(y));
                }
            }
        }
        height = height.max(value);
        prev = Some((k, value));
    }
    let target = resolution(height, 2., 4096);
    let key = Id::new((text, family, weight, italic, target));
    {
        let mut labels = LABELS.lock().ok()?;
        if let Some(i) = labels.iter().position(|v| v.key == key) {
            let hit = labels.remove(i)?;
            labels.push_front(hit.clone());
            return Some(hit);
        }
    }
    let (image, ratio) = raster(text, family, weight, italic, target, 8192)?;
    let [w, h] = image.size;
    let mut mask = Vec::with_capacity(w * h * 2);
    for px in image.pixels {
        mask.extend([255, px.a()]);
    }
    let mut png = Vec::new();
    PngEncoder::new_with_quality(&mut png, CompressionType::Fast, FilterType::NoFilter)
        .write_image(&mask, w as u32, h as u32, image::ExtendedColorType::La8)
        .ok()?;
    let label = Label {
        key,
        asset: uuid::Uuid::new_v4().to_string(),
        ratio,
        png: png.into(),
    };
    let mut labels = LABELS.lock().ok()?;
    labels.push_front(label.clone());
    let mut bytes = labels.iter().map(|l| l.png.len()).sum::<usize>();
    while bytes > 32 * 1024 * 1024 || labels.len() > 128 {
        bytes -= labels.pop_back()?.png.len();
    }
    Some(label)
}

/// Run on a worker against a *copy* of a broadcast, never the editable project.
/// Only alpha masks travel over the network. The font itself stays on the PC.
pub fn text_assets(scene: &mut Value) -> crate::project::Assets {
    let mut assets = crate::project::Assets::new();
    for screen in scene
        .get_mut("screens")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        for layer in screen
            .get_mut("layers")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            if layer["kind"] != "text" {
                continue;
            }
            if let Some(obj) = layer.as_object_mut() {
                obj.remove("asset");
                obj.remove("textRatio");
            }
            if layer["visible"] == false || layer["editorOnly"] == true {
                continue;
            }
            if let Some(label) = prepare(layer) {
                layer["asset"] = Value::String(label.asset.clone());
                layer["textRatio"] = Value::from(label.ratio);
                assets.insert(label.asset, ("image/png".into(), label.png));
            }
        }
    }
    assets
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn receiver_assets_are_tintable_shared_and_exclude_notes() {
        let mut sc = serde_json::json!({"screens":[{"layers":[
            {"kind":"text","text":"АБ","h":30,"color":"#ff0000","tracks":{"h":[{"v":210}]}},
            {"kind":"text","text":"АБ","h":210,"color":"#ffffff"},
            {"kind":"text","editorOnly":true,"text":"Скрыто","h":120}
        ]}]});
        let assets = text_assets(&mut sc);
        assert_eq!(assets.len(), 1);
        let a = &sc["screens"][0]["layers"];
        assert_eq!(a[0]["asset"], a[1]["asset"]);
        assert!(a[2]["asset"].is_null());
        let id = a[0]["asset"].as_str().unwrap().to_string();
        let img = image::load_from_memory(&assets[&id].1).unwrap();
        assert_eq!(img.height(), 512);
        assert_eq!(img.color(), image::ColorType::La8);
        assert!(text_assets(&mut sc).contains_key(&id));
    }
    #[test]
    fn styles_and_multiline_are_rasterized() {
        assert!(font_families().len() > 1);
        let render = |s, w, i| raster(s, "Segoe UI", w, i, 512, 8192).unwrap();
        let (normal, aspect) = render("Титры", 400, false);
        let (heavy, _) = render("Титры", 800, false);
        let (slanted, _) = render("Титры", 400, true);
        let (multi, ratio) = render("Титры\nТитры", 400, false);
        assert!(normal.pixels.iter().any(|p| p.a() == 255));
        assert!(normal.pixels.iter().any(|p| p.a() == 0));
        assert_ne!(normal.pixels, heavy.pixels);
        assert_ne!(normal.pixels, slanted.pixels);
        assert_eq!(ratio, aspect / 2.);
        assert!(multi
            .pixels
            .chunks(multi.pixels.len() / 2)
            .all(|row| row.iter().any(|p| p.a() > 0)));
    }
}
