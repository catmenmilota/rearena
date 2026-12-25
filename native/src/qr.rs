use egui::{vec2, Color32 as C, Ui};
use std::{
    os::windows::process::CommandExt,
    process::Command,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
#[derive(Clone)]
struct Entry {
    profile: Arc<Mutex<String>>,
    since: Instant,
    code: Arc<qrcode::QrCode>,
}
pub fn admin(ui: &mut Ui, url: &str, ip: &str) {
    let id = egui::Id::new(("remote-qr", url));
    let cached = ui.ctx().data(|d| d.get_temp::<Entry>(id));
    let entry = if let Some(e) = cached.filter(|e| e.since.elapsed() < Duration::from_secs(30)) {
        e
    } else {
        let Ok(code) = qrcode::QrCode::new(url) else {
            ui.label(crate::i18n::t("Ошибка создания QR"));
            return;
        };
        let profile = Arc::new(Mutex::new(crate::i18n::t("Определение сети…").to_string()));
        let result = profile.clone();
        let ip = ip.to_owned();
        std::thread::spawn(move || {
            let name = if_addrs::get_if_addrs()
                .unwrap_or_default()
                .into_iter()
                .find(|a| a.ip().to_string() == ip)
                .map(|a| a.name)
                .unwrap_or_default();
            let mut label = crate::fmt_ui!("Адаптер  {name}", "{name}");
            if let Ok(out)=Command::new("powershell.exe").creation_flags(0x08000000).env("REARENA_BIND",ip).args(["-NoProfile","-NonInteractive","-Command",
 "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $a=Get-NetIPAddress -IPAddress $env:REARENA_BIND -ErrorAction Stop | Select-Object -First 1; $p=Get-NetConnectionProfile -InterfaceIndex $a.InterfaceIndex -ErrorAction Stop | Select-Object -First 1; Write-Output ($p.Name+'  /  '+$a.InterfaceAlias)"]).output(){
 let s=String::from_utf8_lossy(&out.stdout);
 if out.status.success()&&!s.trim().is_empty(){label=s.trim().to_owned()}
 }
            if let Ok(mut p) = result.lock() {
                *p = label;
            }
        });
        let e = Entry {
            profile,
            since: Instant::now(),
            code: Arc::new(code),
        };
        ui.ctx().data_mut(|d| d.insert_temp(id, e.clone()));
        e
    };
    let code = &entry.code;
    ui.horizontal(|ui|{
 let n=code.width();let k=ui.ctx().pixels_per_point();
 let unit=(220.*k/(n+8)as f32).floor().max(2.)/k;
 let (rect,_)=ui.allocate_exact_size(egui::Vec2::splat(unit*(n+8)as f32),egui::Sense::hover());
 let p=ui.painter();p.rect_filled(rect,0.,C::WHITE);
 for y in 0..n{for x in 0..n{if code[(x,y)]==qrcode::Color::Dark{
 let min=rect.min+vec2((x+4)as f32,(y+4)as f32)*unit;
 p.rect_filled(egui::Rect::from_min_size(min,egui::Vec2::splat(unit)),0.,C::BLACK);
 }}}
 ui.vertical(|ui|{ui.strong(crate::i18n::t("Пульт оператора"));if let Ok(name)=entry.profile.lock(){ui.label(crate::fmt_ui!("Сеть  ·  {}","{}",*name));}
 ui.monospace(format!("IP  {ip}"));ui.label(crate::i18n::t("Подключите телефон к этой сети и отсканируйте код. Ссылка действует до закрытия ReArena."));ui.colored_label(C::LIGHT_RED,crate::i18n::t("Не показывайте этот код зрителям."));});
 });
}
