use crate::{animation, project::*, server};
use serde_json::{json, Value};
use std::collections::HashSet;
pub fn origins(sc: &Value) -> Vec<[f32; 2]> {
    let mut x = 0.;
    list(&sc["screens"])
        .iter()
        .map(|s| {
            let o = if list(&s["origin"]).len() == 2 {
                [num(&s["origin"][0]), num(&s["origin"][1])]
            } else {
                [x, 0.]
            };
            x += num(&s["w"]);
            o
        })
        .collect()
}
fn detach(l: &mut Value) {
    if let Some(obj) = l.as_object_mut() {
        obj.remove("linkId");
        obj.remove("linkMode");
    }
}
pub fn independent(mut l: Value) -> Value {
    detach(&mut l);
    l["id"] = json!(uid());
    l
}
pub fn translate(l: &mut Value, d: [f32; 2], scale: [f32; 2]) {
    animation::migrate(l);
    for (i, p) in ["x", "y", "w", "h"].iter().enumerate() {
        let v = num(&l[*p]);
        let k = scale[i % 2];
        let shift = if i < 2 { d[i] + v * (1. - k) } else { 0. };
        l[*p] = json!(k * v + shift);
        for key in l["tracks"][*p].as_array_mut().unwrap() {
            key["v"] = json!(k * num(&key["v"]) + shift)
        }
    }
}
pub fn sync(sc: &mut Value, from: usize) {
    let origins = origins(sc);
    let linked: Vec<_> = list(&sc["screens"][from]["layers"])
        .iter()
        .filter(|l| l["linkId"].is_string())
        .cloned()
        .collect();
    for (i, o) in origins.iter().enumerate() {
        if i == from {
            continue;
        }
        for l in sc["screens"][i]["layers"].as_array_mut().unwrap() {
            if let Some(master) = linked.iter().find(|m| m["linkId"] == l["linkId"]) {
                let id = l["id"].take();
                *l = master.clone();
                l["id"] = id;
                if l["linkMode"] == "span" {
                    translate(
                        l,
                        [origins[from][0] - o[0], origins[from][1] - o[1]],
                        [1., 1.],
                    )
                }
            }
        }
    }
}
pub fn transfer(
    sc: &mut Value,
    from: usize,
    layer: usize,
    to: usize,
    mode: &str,
    delta: [f32; 2],
    targets: &[usize],
) -> Option<(usize, usize)> {
    let origins = origins(sc);
    let src = *origins.get(from)?;
    let dst = *origins.get(to)?;
    let mut l = list(&sc["screens"][from]["layers"]).get(layer)?.clone();
    let screens = sc["screens"].as_array_mut()?;
    if mode == "unlink" {
        detach(&mut screens[from]["layers"][layer]);
        return Some((from, layer));
    }
    if mode == "move" || mode == "copy" {
        translate(
            &mut l,
            [src[0] - dst[0] + delta[0], src[1] - dst[1] + delta[1]],
            [1., 1.],
        );
        if mode == "move" && from == to {
            screens[from]["layers"][layer] = l;
            sync(sc, from);
            return Some((from, layer));
        }
        if mode == "copy" {
            l = independent(l)
        } else {
            screens[from]["layers"].as_array_mut()?.remove(layer);
            detach(&mut l)
        }
        let dest = screens[to]["layers"].as_array_mut()?;
        dest.push(l);
        return Some((to, dest.len() - 1));
    }
    let mut group: HashSet<_> = targets
        .iter()
        .copied()
        .filter(|i| *i < screens.len())
        .collect();
    group.insert(from);
    if group.len() < 2 {
        return None;
    }
    if mode == "spanFit" {
        let mut min = [f32::INFINITY; 2];
        let mut max = [f32::NEG_INFINITY; 2];
        for &i in &group {
            for d in 0..2 {
                min[d] = min[d].min(origins[i][d]);
                max[d] = max[d].max(origins[i][d] + num(&screens[i][["w", "h"][d]]))
            }
        }
        let shift = [
            min[0] - src[0] - num(&l["x"]),
            min[1] - src[1] - num(&l["y"]),
        ];
        let scale = [
            (max[0] - min[0]) / num(&l["w"]).max(1.),
            (max[1] - min[1]) / num(&l["h"]).max(1.),
        ];
        translate(&mut l, shift, scale)
    } else {
        translate(&mut l, delta, [1., 1.])
    }
    if !l["linkId"].is_string() {
        l["linkId"] = json!(uid())
    }
    l["linkMode"] = json!(if mode == "mirror" { "mirror" } else { "span" });
    screens[from]["layers"][layer] = l.clone();
    let mut selected = (from, layer);
    for (i, s) in screens.iter_mut().enumerate() {
        if i == from {
            continue;
        }
        let ls = s["layers"].as_array_mut()?;
        let j = ls.iter().position(|v| v["linkId"] == l["linkId"]);
        if group.contains(&i) {
            let idx = j.unwrap_or_else(|| {
                let mut next = l.clone();
                next["id"] = json!(uid());
                ls.push(next);
                ls.len() - 1
            });
            if i == to {
                selected = (to, idx)
            }
        } else if let Some(j) = j {
            detach(&mut ls[j]);
        }
    }
    sync(sc, from);
    Some(selected)
}
pub fn clean(mut scene: Value) -> Value {
    if let Some(screens) = scene["screens"].as_array_mut() {
        for s in screens {
            for p in ["origin", "guides", "comments"] {
                s.as_object_mut().unwrap().remove(p);
            }
            s["layers"]
                .as_array_mut()
                .unwrap()
                .retain(|l| l["editorOnly"] != true);
        }
    }
    scene
}
pub fn prepare(project: &Value, index: usize) -> Value {
    let cue = &project["cues"][index];
    let Some(scene) = list(&project["scenes"])
        .iter()
        .find(|s| s["id"] == cue["id"])
    else {
        return Value::Null;
    };
    let mut sc = clean(scene.clone());
    for s in sc["screens"].as_array_mut().unwrap() {
        for l in s["layers"].as_array_mut().unwrap() {
            let id = l["linkId"].as_str().unwrap_or(text(&l["id"]));
            let v = cue["values"][id].clone();
            if l["dynamic"] == true {
                for k in ["text", "color"] {
                    if v[k].is_string() {
                        l[k] = v[k].clone()
                    }
                }
            }
            if l["replaceable"] == true && v["source"].is_object() {
                replace(l, &v["source"])
            }
        }
    }
    sc
}
pub fn replace(l: &mut Value, source: &Value) {
    if let Some(fields) = l.as_object_mut() {
        fields.remove("transport");
    }
    for k in [
        "kind", "name", "asset", "items", "slide", "capture", "feedId", "device", "document",
        "text",
    ] {
        if source.get(k).is_some() {
            l[k] = source[k].clone()
        } else {
            l.as_object_mut().unwrap().remove(k);
        }
    }
}
const LEAD_MS: u64 = 250;

pub fn playback(sc: &Value) -> f32 {
    playback_at(sc, server::now())
}

fn playback_at(sc: &Value, now: u64) -> f32 {
    let elapsed = |at| now.saturating_sub(at) as f32 / 1000.;
    let exit = sc["exitAt"].as_u64().filter(|&t| now >= t).map(elapsed);
    animation::clock(sc, elapsed(sc["start"].as_u64().unwrap_or(now)), exit)
}

fn activation(sc: &Value) -> u64 {
    sc["activateAt"]
        .as_u64()
        .or_else(|| sc["start"].as_u64())
        .unwrap_or_default()
}

#[derive(Default)]
pub struct Air {
    // The operator edits live in place. Keep the last published revision
    // immutable so edits never leak into a local window before activation.
    pub live: Value,
    pub next: Option<Value>,
    pub staged: Value,
    published: Value,
    previous: Option<Value>,
}

impl Air {
    pub fn current(&self) -> &Value {
        self.current_at(server::now())
    }

    fn current_at(&self, now: u64) -> &Value {
        if now < activation(&self.published) {
            if let Some(old) = &self.previous {
                return old;
            }
        }
        &self.published
    }

    pub fn stage(&mut self, mut sc: Value, assets: &Assets) {
        if !sc.is_null() {
            sc["revision"] = json!(uid());
        }
        server::send(&sc, assets, true);
        self.staged = sc;
    }

    fn publish_at(&mut self, now: u64, target: u64, assets: &Assets) {
        // Superseding a pending command keeps the scene actually on screen,
        // never the abandoned intermediate command.
        if now >= activation(&self.published) || self.previous.is_none() {
            self.previous = Some(self.published.take());
        }
        self.live["activateAt"] = json!(target);
        for screen in self.live["screens"].as_array_mut().into_iter().flatten() {
            for layer in screen["layers"].as_array_mut().into_iter().flatten() {
                if layer["transport"]["at"].as_u64() == Some(0) {
                    layer["transport"]["at"] = json!(target);
                }
            }
        }
        self.published = self.live.clone();
        server::send(&self.published, assets, false);
    }

    pub fn go(&mut self, sc: Value, assets: &Assets) {
        let now = server::now();
        self.take_at(sc, now, now + LEAD_MS, assets);
    }

    fn take_at(&mut self, mut sc: Value, now: u64, target: u64, assets: &Assets) {
        self.next = None;
        if sc.is_null() {
            sc = json!({"screens":[],"black":true});
        } else if let Some(fields) = sc.as_object_mut() {
            fields.remove("exitAt");
        }
        sc["start"] = json!(target);
        self.live = sc;
        self.publish_at(now, target, assets);
    }

    pub fn update(&mut self, assets: &Assets) {
        self.update_at(server::now(), assets);
    }

    fn update_at(&mut self, now: u64, assets: &Assets) {
        if self.live.is_null() {
            return;
        }
        // Merge a burst of edits into the already scheduled frame. Retain
        // the media epoch, including when a slide is replaced mid-playback.
        let pending = activation(&self.published);
        let target = if pending > now {
            pending
        } else {
            now + LEAD_MS
        };
        self.publish_at(now, target, assets);
    }

    pub fn exit(&mut self, next: Value, assets: &Assets) {
        self.exit_at(next, server::now(), assets);
    }

    fn exit_at(&mut self, next: Value, now: u64, assets: &Assets) {
        let target = now + LEAD_MS;
        let current = self.current_at(now);
        if current["phases"]["enabled"] == true && num(&current["phases"]["exit"]) > 0. {
            self.live = current.clone();
            self.live["exitAt"] = json!(target);
            self.next = Some(next);
            self.publish_at(now, target, assets);
        } else {
            self.take_at(next, now, target, assets);
        }
    }

    pub fn tick(&mut self, assets: &Assets) {
        self.tick_at(server::now(), assets);
    }

    fn tick_at(&mut self, now: u64, assets: &Assets) {
        if now < activation(&self.published) {
            return;
        }
        self.previous = None;
        if self.published["black"] == true {
            self.live = Value::Null;
            self.published = Value::Null;
            return;
        }
        if self.next.is_none() {
            return;
        }
        let Some(exit) = self.live["exitAt"].as_u64() else {
            return;
        };
        // Announce the next scene before the end of the tail, avoiding
        // an extra 250 ms freeze at the last key.
        let end = exit + animation::exit_duration(&self.live);
        if now + LEAD_MS >= end {
            let next = self.next.take().unwrap();
            self.take_at(next, now, end, assets);
        }
    }
}

#[cfg(test)]
mod air_tests {
    use super::*;

    #[test]
    fn rapid_go_and_black_keep_only_the_visible_revision() {
        let mut air = Air::default();
        let assets = Assets::new();
        air.take_at(scene(1), 0, 250, &assets);
        assert!(air.current_at(249).is_null());
        let shown = air.current_at(250).clone();
        air.take_at(scene(2), 300, 550, &assets);
        air.take_at(scene(3), 400, 650, &assets);
        assert_eq!(air.current_at(600), &shown);
        assert_eq!(air.current_at(650)["name"], "Сцена 3");
        air.take_at(Value::Null, 700, 950, &assets);
        assert_eq!(air.current_at(949)["name"], "Сцена 3");
        assert_eq!(air.current_at(950)["black"], true);
        air.tick_at(950, &assets);
        assert!(air.current().is_null());
    }

    #[test]
    fn hot_updates_are_atomic_across_outputs_without_new_media_epoch() {
        let mut air = Air::default();
        let assets = Assets::new();
        let mut sc = scene(1);
        sc["screens"] = json!([screen(1), screen(2)]);
        air.take_at(sc, 0, 250, &assets);
        air.live["screens"][0]["bg"] = json!("#000000");
        air.live["screens"][0]["layers"] = json!([{"transport":{"at":0,"pos":3,"playing":true}}]);
        air.update_at(1000, &assets);
        air.live["screens"][1]["bg"] = json!("#ffffff");
        air.update_at(1100, &assets);
        assert_ne!(air.current_at(1249)["screens"][0]["bg"], "#000000");
        assert_eq!(air.current_at(1250)["screens"][0]["bg"], "#000000");
        assert_eq!(air.current_at(1250)["screens"][1]["bg"], "#ffffff");
        let l = &mut air.live["screens"][0]["layers"][0];
        assert_eq!(l["transport"]["at"], 1250);
        replace(l, &json!({"kind":"image"}));
        assert!(l.get("transport").is_none());
        assert_eq!(playback_at(air.current_at(1250), 1250), 1.);
    }

    #[test]
    fn exit_is_scheduled_and_followed_without_extra_hold() {
        let mut air = Air::default();
        let assets = Assets::new();
        let mut sc = scene(1);
        sc["phases"] = json!({"enabled":true,"entry":1,"exit":1,"idleLoop":true});
        air.take_at(sc, 0, 250, &assets);
        air.exit_at(scene(2), 2000, &assets);
        assert!(playback_at(&air.live, 2249) < 2.);
        assert_eq!(playback_at(air.current_at(2250), 2250), 9.);
        air.tick_at(3001, &assets);
        assert_eq!(air.current_at(3249)["name"], "Сцена 1");
        assert_eq!(air.current_at(3250)["name"], "Сцена 2");
        assert_eq!(air.current_at(3250)["start"], 3250);
    }
}
