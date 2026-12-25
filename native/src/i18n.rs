//! Project strings stay in logical order. Only egui labels need visual Arabic.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicUsize, Ordering::Relaxed},
        LazyLock,
    },
};
const CODES: [&str; 6] = ["ru", "en", "fr", "es", "zh", "ar"];
const NAMES: [&str; 6] = [
    "Русский",
    "English",
    "Français",
    "Español",
    "中文",
    "العربية",
];
static LANGUAGE: AtomicUsize = AtomicUsize::new(0);

fn visual(s: &str) -> String {
    thread_local! {static SHAPER:arabic_reshaper::ArabicReshaper<'static>=arabic_reshaper::ArabicReshaper::new();}
    let shaped = SHAPER.with(|shaper| shaper.reshape(s));
    let bidi = unicode_bidi::BidiInfo::new(&shaped, Some(unicode_bidi::Level::rtl()));
    bidi.paragraphs
        .iter()
        .map(|p| bidi.reorder_line(p, p.range.clone()))
        .collect::<String>()
}
static TABLE: LazyLock<HashMap<String, [String; 6]>> = LazyLock::new(|| {
    let mut result = HashMap::new();
    for source in [
        include_str!("../i18n/studio.json"),
        include_str!("../i18n/timeline.json"),
        include_str!("../i18n/sources.json"),
    ] {
        let rows: HashMap<String, [String; 5]> =
            serde_json::from_str(source).expect("Invalid locale table");
        for (k, [en, fr, es, zh, ar]) in rows {
            let display = visual(&ar);
            result.insert(k, [en, fr, es, zh, ar, display]);
        }
    }
    result
});
fn path() -> Option<std::path::PathBuf> {
    Some(
        std::path::PathBuf::from(std::env::var_os("APPDATA")?)
            .join("ReArena")
            .join("language.txt"),
    )
}
pub fn init() {
    let code = std::env::var("REARENA_LANG")
        .ok()
        .or_else(|| std::fs::read_to_string(path()?).ok())
        .unwrap_or_default();
    LANGUAGE.store(
        CODES.iter().position(|v| *v == code.trim()).unwrap_or(0),
        Relaxed,
    );
}
pub fn selector(ui: &mut egui::Ui) {
    let idx = LANGUAGE.load(Relaxed);
    ui.menu_button(CODES[idx].to_uppercase(), |ui| {
        for (i, label) in NAMES.iter().enumerate() {
            let name = if i == 5 {
                visual(label)
            } else {
                label.to_string()
            };
            if ui.selectable_label(idx == i, name).clicked() {
                LANGUAGE.store(i, Relaxed);
                if let Some(path) = path() {
                    let _ = std::fs::create_dir_all(path.parent().unwrap());
                    let _ = std::fs::write(path, CODES[i]);
                }
                ui.close_menu();
            }
        }
    });
}
fn lookup(s: &'static str, visual: bool) -> &'static str {
    let i = LANGUAGE.load(Relaxed);
    if i == 0 {
        return s;
    }
    TABLE
        .get(s)
        .map(|row| row[if i == 5 && visual { 5 } else { i - 1 }].as_str())
        .unwrap_or(s)
}
pub fn raw(s: &'static str) -> &'static str {
    lookup(s, false)
}
pub fn t(s: &'static str) -> &'static str {
    lookup(s, true)
}
pub fn render(key: &'static str, values: String) -> String {
    let mut out = String::new();
    let mut rest = raw(key);
    for v in values.split('\u{1f}') {
        let Some((before, after)) = rest.split_once('{') else {
            break;
        };
        let Some((_, tail)) = after.split_once('}') else {
            break;
        };
        out.push_str(before);
        out.push_str(v);
        rest = tail;
    }
    out.push_str(rest);
    if LANGUAGE.load(Relaxed) == 5 {
        visual(&out)
    } else {
        out
    }
}
#[macro_export]
macro_rules! fmt_ui {
 ($key:literal,$pattern:literal $($args:tt)*)=>{ $crate::i18n::render($key,format!($pattern $($args)*)) }
}
#[test]
fn translations_have_matching_slots() {
    for (key, values) in TABLE.iter() {
        for value in &values[..5] {
            assert_eq!(
                key.matches('{').count(),
                value.matches('{').count(),
                "{key} / {value}"
            );
            assert!(!value.is_empty(), "{key}");
        }
    }
    assert!(TABLE.len() > 300)
}

pub fn select(code: &str) {
    if let Some(idx) = CODES.iter().position(|v| *v == code) {
        LANGUAGE.store(idx, Relaxed);
        if let Some(f) = path() {
            let _ = std::fs::create_dir_all(f.parent().unwrap());
            let _ = std::fs::write(f, code);
        }
    }
}
pub fn locales() -> serde_json::Value {
    let mut map = serde_json::Map::new();
    for (key, row) in TABLE.iter() {
        map.insert(key.clone(), serde_json::json!(&row[..5]));
    }
    serde_json::Value::Object(map)
}

pub fn code() -> &'static str {
    CODES[LANGUAGE.load(Relaxed)]
}
