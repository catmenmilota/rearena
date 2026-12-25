use super::*;

pub(super) fn clock(l: &Value, scene_time: f32, now: u64) -> (f32, bool) {
    let v = &l["transport"];
    if !v.is_object() {
        return if l["manualStart"] == true {
            (0., false)
        } else {
            (scene_time, true)
        };
    }
    let running = v["playing"] == true;
    let elapsed = if running {
        now.saturating_sub(v["at"].as_u64().unwrap_or(now)) as f32 / 1000.
    } else {
        0.
    };
    (num(&v["pos"]) + elapsed, running)
}
fn apply(l: &mut Value, action: &str, scene_time: f32) {
    let (pos, _) = clock(l, scene_time, server::now());
    let position = match action {
        "restart" | "stop" => 0.,
        "back" => (pos - 5.).max(0.),
        "ahead" => pos + 5.,
        _ => pos,
    };
    let play = match action {
        "restart" | "play" => true,
        "pause" | "stop" => false,
        _ => clock(l, scene_time, server::now()).1,
    };
    l["transport"] = json!({"pos":position,"playing":play,"at":0});
}
pub(super) fn controls(ui: &mut Ui, l: &mut Value, t: f32) -> bool {
    let (p, running) = clock(l, t, server::now());
    ui.monospace(format!("{:02}:{:02}", p as u32 / 60, p as u32 % 60));
    for (a, title) in [
        if running {
            ("pause", crate::i18n::t("Пауза"))
        } else {
            ("play", crate::i18n::t("Пуск"))
        },
        ("restart", crate::i18n::t("С начала")),
        ("stop", crate::i18n::t("Стоп")),
        ("back", crate::i18n::t("−5 с")),
        ("ahead", crate::i18n::t("+5 с")),
    ] {
        if ui.button(title).clicked() {
            apply(l, a, t);
            return true;
        }
    }
    false
}
pub(super) fn videos(sc: &Value) -> Vec<Value> {
    let mut rows = vec![];
    let mut seen = HashSet::new();
    for (i, s) in list(&sc["screens"]).iter().enumerate() {
        for (j, l) in list(&s["layers"]).iter().enumerate() {
            if l["kind"] != "video" || !seen.insert(l["linkId"].as_str().unwrap_or(text(&l["id"])))
            {
                continue;
            }
            rows.push(json!({"token":format!("{}-{}-{}-{}",sc["start"],i,j,text(&l["id"])),"name":format!("{} · {}",text(&s["name"]),text(&l["name"])),"playing":clock(l,0.,0).1}));
        }
    }
    rows
}
pub(super) fn remote(sc: &mut Value, cmd: &str) -> bool {
    let Some((action, token)) = cmd.split_once(' ') else {
        return false;
    };
    if !videos(sc).iter().any(|v| v["token"] == token) {
        return false;
    }
    let mut parts = token
        .split('-')
        .skip(1)
        .take(2)
        .filter_map(|s| s.parse::<usize>().ok());
    let (Some(i), Some(j)) = (parts.next(), parts.next()) else {
        return false;
    };
    let t = model::playback(sc);
    apply(&mut sc["screens"][i]["layers"][j], action, t);
    model::sync(sc, i);
    true
}
#[test]
fn video_clock() {
    let mut l = json!({"manualStart":true});
    assert_eq!(clock(&l, 13., 8000), (0., false));
    apply(&mut l, "play", 13.);
    l["transport"]["at"] = json!(9000);
    assert_eq!(clock(&l, 1., 12000), (3., true));
    apply(&mut l, "stop", 13.);
    assert_eq!(clock(&l, 13., 11000), (0., false));
}
