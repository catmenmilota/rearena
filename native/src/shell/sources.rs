use super::*;

const MEDIA: &[&str] = &[
    "png", "gif", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "ico", "mp4", "m4v", "webm", "ogv",
    "ogg", "mov", "mkv", "avi", "wmv", "mpg", "mpeg", "mxf", "ts", "mts", "m2ts", "flv", "3gp",
    "vob", "pdf", "pptx", "ppsx", "potx", "txt", "csv", "md", "log",
];

fn title(target: Target) -> &'static str {
    match target {
        Target::Add => crate::i18n::t("Добавить слой"),
        Target::Library => crate::i18n::t("Пополнить библиотеку"),
        Target::Replace => crate::i18n::t("Заменить источник слоя"),
        Target::Step(..) => crate::i18n::t("Источник шага · подготовка"),
        Target::Live(_, Some(_)) => crate::i18n::t("Заменить источник в эфире"),
        Target::Live(_, None) => crate::i18n::t("Добавить в эфир"),
    }
}
fn source(kind: &str, name: &str) -> Value {
    let mut l = layer(kind, name);
    l["replaceable"] = json!(true);
    if !matches!(kind, "rect" | "text") {
        l["x"] = json!(0);
        l["y"] = json!(0);
        l["w"] = json!(1920);
        l["h"] = json!(1080);
    }
    l
}
fn size_for_screen(l: &mut Value, s: &Value, assets: &Assets) {
    let width = num(&s["w"]);
    let height = num(&s["h"]);
    let (mut w, mut h) = (width, height);
    let id = l["asset"]
        .as_str()
        .or_else(|| l["items"][0]["asset"].as_str())
        .unwrap_or_default();
    if l["mask"] == "ellipse" && l["kind"] == "live" {
        w = height.min(width) * 0.6;
        h = w;
    } else if l["kind"] == "text" || l["kind"] == "rect" {
        w *= 0.75;
        h *= 0.25
    } else if let Some((mime, data)) = assets.get(id) {
        if mime.starts_with("image/") {
            if let Ok(reader) =
                image::ImageReader::new(std::io::Cursor::new(data.as_slice())).with_guessed_format()
            {
                if let Ok((x, y)) = reader.into_dimensions() {
                    let scale = (width / x.max(1) as f32).min(height / y.max(1) as f32);
                    w = x as f32 * scale;
                    h = y as f32 * scale;
                }
            }
        }
    }
    l["w"] = json!(w.max(1.));
    l["h"] = json!(h.max(1.));
    l["x"] = json!((width - w) / 2.);
    l["y"] = json!((height - h) / 2.);
}

impl Studio {
    fn import_identity(&self, target: Target) -> Value {
        let sc = &self.p["scenes"][self.si];
        match target {
            Target::Add => json!([sc["id"], self.oi, self.screen()["name"]]),
            Target::Replace => json!([sc["id"], self.oi, self.layer()["id"]]),
            Target::Step(i, o, l) => json!([
                i,
                self.p["cues"][i],
                model::prepare(&self.p, i)["screens"][o]["layers"][l]["id"]
            ]),
            Target::Live(i, j) => json!([
                self.air.live["start"],
                self.air.live["id"],
                i,
                j.map(|n| self.air.live["screens"][i]["layers"][n]["id"].clone())
            ]),
            Target::Library => Value::Null,
        }
    }
    pub(super) fn pick(&mut self, target: Target) {
        if self.busy {
            return;
        }
        self.source = None;
        self.busy = true;
        self.import_guard = Some(self.import_identity(target));
        self.status = crate::i18n::t("Импорт файлов…").into();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let result = (|| {
                let files = rfd::FileDialog::new()
                    .set_title(crate::i18n::t(
                        "Импорт источников · несколько файлов создают плейлист",
                    ))
                    .add_filter(crate::i18n::t("Все поддерживаемые источники"), MEDIA)
                    .add_filter(
                        crate::i18n::t("Презентации"),
                        &["pdf", "pptx", "ppsx", "potx"],
                    )
                    .add_filter(crate::i18n::t("Все файлы"), &["*"])
                    .pick_files()
                    .unwrap_or_default();
                let mut result = Vec::new();
                for file in files {
                    let name = file
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string();
                    let ext = file
                        .extension()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_ascii_lowercase();
                    let doc = matches!(ext.as_str(), "pdf" | "pptx" | "ppsx" | "potx");
                    let items =
                        media::import(&file).map_err(|reason| format!("{name} · {reason}"))?;
                    result.push((name, items, doc));
                }
                Ok(result)
            })();
            let _ = tx.send(Job::Import(target, result));
        });
    }

    pub(super) fn devices(&self) {
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(Job::Devices(media::cameras(), media::windows()));
        });
    }

    pub(super) fn imported(&mut self, target: Target, files: Vec<(String, media::Imported, bool)>) {
        if files.is_empty() {
            self.import_guard = None;
            self.status = crate::i18n::t("Импорт отменён").into();
            return;
        }
        let switched = self
            .import_guard
            .take()
            .is_some_and(|guard| guard != self.import_identity(target));
        let mut layers = Vec::new();
        for (name, items, doc) in files {
            let mut pages = Vec::new();
            for (mime, bytes) in items {
                if mime == "text/plain" {
                    let mut l = source("text", &name);
                    let value = String::from_utf8_lossy(&bytes);
                    l["text"] = json!(value
                        .trim_start_matches('\u{feff}')
                        .chars()
                        .take(65536)
                        .collect::<String>());
                    layers.push(l);
                    continue;
                }
                let id = uid();
                let video = mime.starts_with("video/");
                self.assets.insert(id.clone(), (mime, Arc::new(bytes)));
                pages.push(
                    json!({"asset":id,"video":video,"duration":if video{10.}else{5.},"name":name}),
                );
            }
            if pages.is_empty() {
                continue;
            }
            let mut l = if doc || pages.len() > 1 {
                let mut l = source("playlist", &name);
                l["items"] = Value::Array(pages);
                if doc {
                    l["document"] = json!(true);
                    l["slide"] = json!(0);
                }
                l
            } else {
                let item = &pages[0];
                let mut l = source(
                    if item["video"] == true {
                        "video"
                    } else {
                        "image"
                    },
                    &name,
                );
                l["asset"] = item["asset"].clone();
                l
            };
            l["replaceable"] = json!(true);
            layers.push(l);
        }
        if layers.is_empty() {
            self.status = crate::i18n::t("Нет доступных источников").into();
            return;
        }
        let plain = layers.iter().all(|l| l["asset"].is_string());
        let mut choices = layers.clone();
        if layers.len() > 1 && plain {
            let mut l = source("playlist", crate::i18n::t("Плейлист"));
            l["items"]=Value::Array(layers.iter().map(|item|json!({
    "asset":item["asset"],"video":item["kind"]=="video","duration":if item["kind"]=="video"{10.}else{5.},"name":item["name"]
   })).collect());
            choices.push(l.clone());
            layers = vec![l]
        }
        if !self.p["library"].is_array() {
            self.p["library"] = json!([])
        }
        self.p["library"].as_array_mut().unwrap().extend(choices);
        self.touch();
        if switched || target == Target::Library {
            self.status = if switched {
                crate::i18n::t("Назначение изменилось. Файлы доступны в библиотеке, эфир сохранён.")
            } else {
                crate::i18n::t("Источники добавлены в библиотеку")
            }
            .into();
            return;
        }
        for l in layers {
            self.apply_source(target, l);
            if !matches!(target, Target::Add | Target::Live(_, None)) {
                break;
            }
        }
    }
    pub(super) fn apply_source(&mut self, target: Target, mut l: Value) {
        self.source = None;
        if l["kind"] == "live" {
            let mut id = text(&l["feedId"]).to_owned();
            if id.is_empty() {
                id = uid();
                l["feedId"] = json!(id)
            }
            self.active.insert(id);
        }
        match target {
            Target::Library => {
                if !self.p["library"].is_array() {
                    self.p["library"] = json!([])
                }
                self.p["library"].as_array_mut().unwrap().push(l);
                self.touch();
            }
            Target::Add => {
                size_for_screen(&mut l, self.screen(), &self.assets);
                let Some(layers) =
                    self.p["scenes"][self.si]["screens"][self.oi]["layers"].as_array_mut()
                else {
                    return;
                };
                self.li = layers.len();
                layers.push(model::independent(l));
                self.touch();
            }
            Target::Replace => {
                if !self.layer().is_object() {
                    self.status = crate::i18n::t("Выберите слой").into();
                    return;
                }
                let sc = &mut self.p["scenes"][self.si];
                model::replace(&mut sc["screens"][self.oi]["layers"][self.li], &l);
                model::sync(sc, self.oi);
                self.touch();
            }
            Target::Step(q, o, n) => {
                let sc = model::prepare(&self.p, q);
                let old = &sc["screens"][o]["layers"][n];
                if old["replaceable"] != true {
                    self.status =
                        crate::i18n::t("Смена источника не разрешена для этого слоя").into();
                    return;
                }
                let key = old["linkId"].as_str().unwrap_or(text(&old["id"]));
                self.p["cues"][q]["values"][key]["source"] = l;
                self.touch();
            }
            Target::Live(o, j) => {
                let sc = &mut self.air.live;
                if !sc["screens"][o]["layers"].is_array() {
                    self.status = crate::i18n::t("Сначала запустите сцену").into();
                    return;
                }
                if let Some(n) = j {
                    if !sc["screens"][o]["layers"][n].is_object() {
                        return;
                    }
                    model::replace(&mut sc["screens"][o]["layers"][n], &l);
                    model::sync(sc, o);
                } else {
                    let s = &mut sc["screens"][o];
                    size_for_screen(&mut l, s, &self.assets);
                    s["layers"]
                        .as_array_mut()
                        .unwrap()
                        .push(model::independent(l));
                }
                self.air.update(&self.assets);
            }
        }
        self.status = if matches!(target, Target::Live(..)) {
            crate::i18n::t("Эфир обновлён без перезапуска сцены")
        } else {
            crate::i18n::t("Источник готов")
        }
        .into();
    }

    fn monitor(&mut self, title: String, options: &[&str], file: Option<&Path>, volume: u32) {
        let mut command = Command::new(media::executable("ffplay"));
        command
            .creation_flags(0x08000000)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nodisp",
                "-autoexit",
                "-volume",
                &volume.to_string(),
            ])
            .args(options);
        if let Some(p) = file {
            command.arg(p);
        }
        match command.spawn() {
            Ok(child) => self.audio.push(MonitorAudio { child, title }),
            Err(e) => self.status = crate::fmt_ui!("Не удалось открыть аудиовыход · {e}", "{e}"),
        }
    }

    pub(super) fn source_panel(&mut self, ctx: &Context) {
        let Some(target) = self.source else { return };
        let mut open = true;
        let mut selected = None;
        let mut pick = false;
        let mut import_target = target;
        let mut library = list(&self.p["library"]).to_vec();
        for scene in list(&self.p["scenes"]) {
            for screen in list(&scene["screens"]) {
                for item in list(&screen["layers"]) {
                    if !matches!(text(&item["kind"]), "image" | "video" | "playlist") {
                        continue;
                    }
                    if library.iter().any(|entry| {
                        entry["asset"] == item["asset"] && entry["items"] == item["items"]
                    }) {
                        continue;
                    }
                    library.push(model::independent(item.clone()));
                }
            }
        }
        self.library = library;
        let key = egui::Id::new("source-settings");
        let mut ring = ctx.data_mut(|d| d.get_temp::<bool>(key)).unwrap_or(false);
        let mut volume = ctx.data_mut(|d| d.get_temp::<u32>(key)).unwrap_or(35);
        let mut mics = ctx
            .data_mut(|d| d.get_temp::<Vec<String>>(key))
            .unwrap_or_default();
        egui::Window::new(title(target)).open(&mut open).default_width(525.).resizable(true).collapsible(false).show(ctx,|ui|{
   egui::ScrollArea::vertical().max_height((ctx.screen_rect().height()-145.).max(250.)).show(ui,|ui|{
    if matches!(target,Target::Live(..)){ui.colored_label(RED,crate::i18n::t("Только текущий эфир · при выборе сразу обновится изображение"));}
    ui.horizontal_wrapped(|ui|{
     if primary(ui,crate::i18n::t("Открыть файл…"),BLUE){pick=true}
     if ui.button(crate::i18n::t("Слайд-шоу / плейлист…")).clicked(){pick=true}
     if ui.button(crate::i18n::t("+ В библиотеку…")).clicked(){pick=true;import_target=Target::Library;}
     if ui.button(crate::i18n::t("Текст")).clicked(){selected=Some(source("text",crate::i18n::t("Ваш текст")))}
     if ui.button(crate::i18n::t("Фигура")).clicked(){selected=Some(source("rect",crate::i18n::t("Фигура")))}
    });
    ui.small(crate::i18n::t("PDF и PPTX — по страницам. Для точной вёрстки сохраните PPTX в PDF. Выберите несколько изображений и видео для плейлиста."));
    if !self.library.is_empty(){
     section(ui,crate::i18n::t("Библиотека проекта"));
     egui::ScrollArea::vertical().id_salt("library").max_height(145.).show(ui,|ui|{
      for l in &self.library{
       let suffix=if l["document"]==true{crate::fmt_ui!(" · {} стр.","{}",list(&l["items"]).len())}else if l["kind"]=="playlist"{crate::fmt_ui!(" · {} файлов","{}",list(&l["items"]).len())}else{String::new()};
       if row(ui,&format!("{}{}",text(&l["name"]),suffix),false).clicked(){selected=Some(model::independent(l.clone()))}
      }
     });
    }
    section(ui,crate::i18n::t("Захват видео"));
    ui.horizontal(|ui|{
     if ui.button(crate::i18n::t("Обновить список")).clicked(){self.devices()}
     ui.checkbox(&mut ring,crate::i18n::t("Круглая маска и рамка"));
    });
    ui.small(crate::i18n::t("Источник включается при выборе. Приёмники видят исходный видеопоток до обработки маской."));
    if !self.active.is_empty()&&ui.button(crate::i18n::t("Отключить все видеовходы")).clicked(){
     for id in self.active.drain(){server::stop_live(&id)}
     self.status=crate::i18n::t("Видеовходы отключены").into()
    }
    let mut live=|kind:&str,name:&str,device:&str|{
     let mut l=source("live",name);
     l["feedId"]=json!(uid());l["capture"]=json!(kind);l["device"]=json!(device);
     if ring{l["mask"]=json!("ellipse");l["border"]=json!(2)}
     selected=Some(l)
    };
    ui.collapsing(crate::i18n::t("Камера / карта захвата / OBS Virtual Camera"),|ui|{
     if self.devices.0.is_empty(){ui.small(crate::i18n::t("Нет доступных камер. Для OBS запустите виртуальную камеру и обновите список."));}
     for device in &self.devices.0{
      if row(ui,device,false).clicked(){live("camera",device,device)}
     }
    });
    ui.collapsing(crate::i18n::t("Экран · окно · игра · браузер"),|ui|{
     if row(ui,crate::i18n::t("Весь рабочий стол Windows"),false).clicked(){live("display",crate::i18n::t("Рабочий стол"),"")}
     ui.small(crate::i18n::t("Захватывайте игру в оконном режиме. Для защищённого или аппаратного содержимого используйте OBS."));
     egui::ScrollArea::vertical().id_salt("windows").max_height(140.).show(ui,|ui|{
      for name in &self.devices.1{if row(ui,name,false).clicked(){live("window",name,name)}}
     });
    });
    ui.collapsing(crate::i18n::t("Звук пульта"),|ui|{
     ui.small(crate::i18n::t("Локальное прослушивание без передачи в сеть. Подключите наушники для работы с микрофоном."));
     ui.add(egui::Slider::new(&mut volume,0..=100).text(crate::i18n::t("Громкость при запуске")));
     ui.horizontal_wrapped(|ui|{
      if ui.button(crate::i18n::t("Аудиофайл…")).clicked(){
       if let Some(file)=rfd::FileDialog::new().add_filter(crate::i18n::t("Звук"),&["mp3","wav","flac","m4a","ogg","opus","aac"]).pick_file(){
        self.monitor(file.file_name().unwrap_or_default().to_string_lossy().into_owned(),&["-vn"],Some(&file),volume);
       }
      }
      if ui.button(crate::i18n::t("Аудиовходы")).clicked(){mics=media::microphones()}
     });
     for name in &mics{
      if ui.button(crate::fmt_ui!("Слушать · {name}","{name}")).clicked(){self.monitor(name.clone(),&["-f","dshow","-i",&format!("audio={name}")],None,volume);}
     }
     self.audio.retain_mut(|ch|ch.child.try_wait().ok()==Some(None));
     self.audio.retain(|ch|!ui.button(crate::fmt_ui!("Остановить · {}","{}",ch.title)).clicked());
    });
    ui.separator();
    ui.label(&self.status);
   });
  });
        ctx.data_mut(|d| {
            d.insert_temp(key, ring);
            d.insert_temp(key, volume);
            d.insert_temp(key, mics)
        });
        if !open {
            self.source = None
        }
        if pick {
            self.pick(import_target)
        } else if let Some(l) = selected {
            self.apply_source(target, l)
        }
    }
}
