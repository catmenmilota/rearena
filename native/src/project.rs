use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{BufReader, BufWriter, Read, Write},
    path::Path,
    sync::Arc,
};
use uuid::Uuid;
pub type Assets = HashMap<String, (String, Arc<Vec<u8>>)>;
pub fn uid() -> String {
    Uuid::new_v4().to_string()
}
pub fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn num(v: &Value) -> f32 {
    v.as_f64().unwrap_or_default() as f32
}
pub fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
pub fn layer(kind: &str, name: &str) -> Value {
    json!({"id":uid(),"name":name,"kind":kind,"x":180,"y":330,"w":1560,"h":300,"opacity":100,"rotation":0,"visible":true,"text":name,"color":"#ffffff","mask":"none","loop":true,"dynamic":kind=="text","keys":[],"tracks":{}})
}
pub fn screen(n: usize) -> Value {
    json!({"name":crate::fmt_ui!("Экран {n}","{n}"),"w":1920,"h":1080,"bg":"#14122e","layers":[]})
}
pub fn scene(n: usize) -> Value {
    json!({"id":uid(),"name":crate::fmt_ui!("Сцена {n}","{n}"),"screens":[screen(1)],"duration":10,"loop":true})
}
pub fn new() -> Value {
    json!({"name":crate::i18n::t("Новый проект"),"scenes":[scene(1)],"cues":[],"sequenceName":crate::i18n::t("Основной"),"others":[]})
}
pub fn demo() -> Value {
    let mut p = new();
    p["name"] = json!(crate::i18n::t("Орбита"));
    p["scenes"] = json!([]);
    for (name, title, sub, color) in [
        (
            crate::i18n::t("Открытие"),
            crate::i18n::raw("ОРБИТА"),
            crate::i18n::raw("ФЕСТИВАЛЬ СВЕТА"),
            "#ffc190",
        ),
        (
            crate::i18n::t("Выступление"),
            crate::i18n::raw("СИГНАЛ"),
            crate::i18n::raw("ГЛАВНАЯ СЦЕНА"),
            "#acffcf",
        ),
        (
            crate::i18n::t("Финал"),
            crate::i18n::raw("ДО ВСТРЕЧИ"),
            crate::i18n::raw("СПАСИБО ЗА ВНИМАНИЕ"),
            "#ffcadd",
        ),
    ] {
        let mut sc = scene(1);
        sc["name"] = json!(name);
        let mut bg = layer("art", crate::i18n::t("Горизонт"));
        bg["x"] = json!(0);
        bg["y"] = json!(0);
        bg["w"] = json!(1920);
        bg["h"] = json!(1080);
        bg["dynamic"] = json!(true);
        bg["color"] = json!(color);
        let mut label = layer("text", title);
        label["tracks"] = json!({"y":[{"t":0,"v":460,"mode":"bezier"},{"t":1.2,"v":390},{"t":9,"v":390,"mode":"bezier"},{"t":10,"v":310}],"opacity":[{"t":0,"v":0},{"t":1,"v":100},{"t":9,"v":100},{"t":10,"v":0}]});
        let mut tag = layer("text", sub);
        tag["h"] = json!(52);
        tag["y"] = json!(700);
        for l in [&mut bg, &mut label, &mut tag] {
            crate::animation::migrate(l)
        }
        sc["screens"][0]["layers"] = json!([bg, label, tag]);
        sc["phases"] = json!({"enabled":true,"entry":1.2,"idleLoop":true,"exit":1});
        p["cues"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":sc["id"],"values":{}}));
        p["scenes"].as_array_mut().unwrap().push(sc);
    }
    p
}
pub fn references(p: &Value, ids: &mut HashSet<String>) {
    match p {
        Value::Array(a) => {
            for item in a {
                references(item, ids)
            }
        }
        Value::Object(o) => {
            for (k, v) in o {
                if k == "asset" {
                    if let Some(id) = v.as_str() {
                        ids.insert(id.into());
                    }
                } else {
                    references(v, ids)
                }
            }
        }
        _ => {}
    }
}
pub fn save(path: &Path, p: &Value, assets: &Assets) -> Result<(), String> {
    let mut ids = HashSet::new();
    references(p, &mut ids);
    let mut ids: Vec<_> = ids.into_iter().collect();
    ids.sort();
    let mut files = vec![];
    for id in &ids {
        let (mime, b) = assets
            .get(id)
            .ok_or(crate::i18n::t("Нет данных источника"))?;
        files.push(json!({"id":id,"type":mime,"size":b.len()}));
    }
    let meta = serde_json::to_vec(&json!({"version":3,"project":p,"files":files}))
        .map_err(|e| e.to_string())?;
    if meta.len() > 32_000_000 {
        return Err(crate::i18n::t("Метаданные больше 32 МБ").into());
    }
    let write = || -> std::io::Result<()> {
        let mut f = tempfile::NamedTempFile::new_in(path.parent().unwrap_or(Path::new(".")))?;
        {
            let mut out = BufWriter::new(&mut f);
            out.write_all(&(meta.len() as u32).to_be_bytes())?;
            out.write_all(&meta)?;
            for id in ids {
                out.write_all(&assets[&id].1)?
            }
            out.flush()?;
        }
        f.as_file().sync_all()?;
        f.persist(path).map_err(|e| e.error)?;
        Ok(())
    };
    write().map_err(|e| e.to_string())
}
pub fn load(path: &Path) -> Result<(Value, Assets), String> {
    let mut f = BufReader::new(std::fs::File::open(path).map_err(|e| e.to_string())?);
    let len = f.get_ref().metadata().map_err(|e| e.to_string())?.len();
    let mut n = [0; 4];
    f.read_exact(&mut n)
        .map_err(|_| crate::i18n::t("Файл пуст"))?;
    let size = u32::from_be_bytes(n) as usize;
    if size > 32_000_000 {
        return Err(crate::i18n::t("Неверный размер проекта").into());
    }
    let mut bytes = vec![0; size];
    f.read_exact(&mut bytes)
        .map_err(|_| crate::i18n::t("Повреждены метаданные"))?;
    let mut m: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let mut p = m["project"].take();
    if !matches!(m["version"].as_u64(), Some(1..=3))
        || list(&p["scenes"]).is_empty()
        || !p["cues"].is_array()
    {
        return Err(crate::i18n::t("Неверный формат проекта").into());
    }
    if !p["others"].is_array() {
        p["others"] = json!([])
    }
    if !p["sequenceName"].is_string() {
        p["sequenceName"] = json!(crate::i18n::t("Основной"))
    }
    for sc in p["scenes"].as_array_mut().unwrap() {
        if list(&sc["screens"]).is_empty() || num(&sc["duration"]) <= 0. {
            return Err(crate::i18n::t("Некорректная сцена").into());
        }
        for s in sc["screens"].as_array_mut().unwrap() {
            if !["w", "h"]
                .iter()
                .all(|k| (1.0..=16384.).contains(&num(&s[*k])))
            {
                return Err(crate::i18n::t("Недопустимый размер экрана").into());
            }
            for l in s["layers"]
                .as_array_mut()
                .ok_or(crate::i18n::t("Нет слоёв"))?
            {
                if !l.is_object()
                    || !l["id"].is_string()
                    || num(&l["w"]) <= 0.
                    || num(&l["h"]) <= 0.
                {
                    return Err(crate::i18n::t("Некорректный слой").into());
                }
                crate::animation::migrate(l);
            }
        }
    }
    for q in list(&p["cues"])
        .iter()
        .chain(list(&p["others"]).iter().flat_map(|seq| list(&seq["cues"])))
    {
        if !list(&p["scenes"]).iter().any(|sc| sc["id"] == q["id"]) || !q["values"].is_object() {
            return Err(crate::i18n::t("Некорректный шаг").into());
        }
    }
    let mut assets = Assets::new();
    let mut offset = 4 + size as u64;
    for entry in list(&m["files"]) {
        let id = text(&entry["id"]);
        let mime = text(&entry["type"]);
        let size = entry["size"]
            .as_u64()
            .ok_or(crate::i18n::t("Размер файла"))?;
        if Uuid::parse_str(id).is_err()
            || size == 0
            || size > len - offset
            || !matches!(
                mime,
                "image/png"
                    | "image/jpeg"
                    | "image/gif"
                    | "image/webp"
                    | "image/bmp"
                    | "image/tiff"
                    | "video/webm"
                    | "video/mp4"
                    | "video/ogg"
            )
        {
            return Err(crate::i18n::t("Некорректный медиафайл").into());
        }
        let mut data = Vec::new();
        data.try_reserve_exact(size as usize)
            .map_err(|_| crate::i18n::t("Недостаточно памяти"))?;
        data.resize(size as usize, 0);
        f.read_exact(&mut data)
            .map_err(|_| crate::i18n::t("Файл не полностью прочитан"))?;
        offset += size;
        assets.insert(id.into(), (mime.into(), Arc::new(data)));
    }
    let mut ids = HashSet::new();
    references(&p, &mut ids);
    if !ids.iter().all(|id| assets.contains_key(id)) {
        return Err(crate::i18n::t("Отсутствуют исходные файлы").into());
    }
    Ok((p, assets))
}
