type Item = (&'static str, &'static str);
const SEP: Item = ("", "");
const CUT: Item = ("cutLayer", "Вырезать слой\tCtrl+X");
const COPY: Item = ("copyLayer", "Копировать слой\tCtrl+C");
const PASTE: Item = ("pasteLayer", "Вставить слой\tCtrl+V");
const OVERVIEW: Item = ("overview", "Вся сцена");
const FILE: &[Item] = &[
    ("new", "Новый проект"),
    ("open", "Открыть файл…"),
    ("save", "Сохранить\tCtrl+S"),
    SEP,
    ("home", "Все проекты"),
];
const EDIT: &[Item] = &[
    ("undo", "Отменить\tCtrl+Z"),
    ("redo", "Повторить\tCtrl+Shift+Z"),
    SEP,
    CUT,
    COPY,
    PASTE,
    SEP,
    ("transform", "Свободная трансформация\tCtrl+T"),
];
const LAYER: &[Item] = &[
    ("sources", "Источники и захват…"),
    ("media", "Добавить медиа…"),
    ("text", "Добавить текст"),
    ("rect", "Добавить прямоугольник"),
    SEP,
    ("duplicateLayer", "Дублировать слой\tCtrl+J"),
    ("up", "Переместить выше"),
    ("down", "Переместить ниже"),
    ("hide", "Показать / скрыть"),
    ("delete", "Удалить слой\tDelete"),
];
const VIEW: &[Item] = &[
    ("zoomIn", "Увеличить\tCtrl++"),
    ("zoomOut", "Уменьшить\tCtrl+−"),
    ("fit", "Вписать в окно\tCtrl+0"),
    ("actualSize", "Масштаб 100%\tCtrl+1"),
    OVERVIEW,
    SEP,
    ("guides", "Направляющие\tCtrl+;"),
    ("guideClear", "Очистить направляющие"),
    ("comment", "Добавить комментарий"),
    SEP,
    ("outputs", "Настроить вывод…"),
];
const HELP: &[Item] = &[("help", "Руководство ReArena\tF1")];
pub const BAR: &[(&str, &[Item])] = &[
    ("&Файл", FILE),
    ("&Правка", EDIT),
    ("&Слой", LAYER),
    ("&Вид", VIEW),
    ("Спр&авка", HELP),
];
fn context_items(target: &str) -> &'static [Item] {
    match target {
        "layer" => &[
            ("transform", "Свободная трансформация\tCtrl+T"),
            ("duplicateLayer", "Дублировать слой\tCtrl+J"),
            SEP,
            CUT,
            COPY,
            PASTE,
            OVERVIEW,
            SEP,
            ("hide", "Показать / скрыть"),
            SEP,
            ("up", "Переместить выше"),
            ("down", "Переместить ниже"),
            SEP,
            ("key", "Добавить ключи слоя"),
            ("comment", "Добавить комментарий"),
            SEP,
            ("delete", "Удалить слой\tDelete"),
        ],
        "canvas" => &[
            ("sources", "Источники и захват…"),
            ("text", "Добавить текст"),
            ("rect", "Добавить прямоугольник"),
            PASTE,
            SEP,
            ("transform", "Свободная трансформация\tCtrl+T"),
            ("fit", "Вписать в окно\tCtrl+0"),
            ("actualSize", "Масштаб 100%\tCtrl+1"),
            OVERVIEW,
            SEP,
            ("guides", "Направляющие\tCtrl+;"),
            ("guideClear", "Очистить направляющие"),
            ("comment", "Добавить комментарий"),
        ],
        "timeline" | "keys" => &[
            ("play", "Пуск / пауза\tПробел"),
            SEP,
            ("key", "Добавить ключ"),
            ("unkey", "Удалить ключ в этой позиции"),
            SEP,
            ("undo", "Отменить\tCtrl+Z"),
            ("redo", "Повторить\tCtrl+Shift+Z"),
        ],
        "screen" => &[
            OVERVIEW,
            PASTE,
            SEP,
            ("addScreen", "Добавить экран"),
            ("outputs", "Настроить вывод…"),
            SEP,
            ("delScreen", "Удалить экран…"),
        ],
        "scene" => &[
            OVERVIEW,
            SEP,
            ("addScene", "Добавить сцену"),
            ("duplicate", "Копировать сцену"),
            SEP,
            ("delScene", "Удалить сцену…"),
        ],
        "project" => &[
            ("new", "Новый проект"),
            ("open", "Открыть файл…"),
            ("demo", "Демонстрация"),
        ],
        "show" => &[
            ("prev", "Предыдущий шаг\t←"),
            ("next", "Следующий шаг\t→"),
            SEP,
            ("go", "В эфир\tПробел"),
            ("black", "Затемнить"),
            SEP,
            ("outputs", "Настроить вывод…"),
            ("edit", "Редактор"),
        ],
        "text" => &[
            ("undoText", "Отменить\tCtrl+Z"),
            SEP,
            ("cutText", "Вырезать\tCtrl+X"),
            ("copyText", "Копировать\tCtrl+C"),
            ("pasteText", "Вставить\tCtrl+V"),
            SEP,
            ("selectText", "Выделить всё\tCtrl+A"),
        ],
        _ => &[],
    }
}

pub fn enabled(command: &str, mode: &str, selected: bool) -> bool {
    match command {
        "new" | "open" | "help" => true,
        "save" | "home" | "outputs" => mode != "home",
        "transform" | "duplicateLayer" | "copyLayer" | "cutLayer" | "hide" | "delete" | "up"
        | "down" | "key" | "unkey" | "delScene" | "delScreen" | "cutText" | "copyText" => {
            mode == "edit" && selected
        }
        _ => mode == "edit",
    }
}

type Handle = isize;
#[repr(C)]
#[derive(Default)]
struct Point {
    x: i32,
    y: i32,
}

#[link(name = "user32")]
extern "system" {

    fn CreatePopupMenu() -> Handle;
    fn DestroyMenu(menu: Handle) -> i32;
    fn AppendMenuW(menu: Handle, flags: u32, id: usize, label: *const u16) -> i32;
    fn GetActiveWindow() -> Handle;
    fn GetCursorPos(point: *mut Point) -> i32;
    fn SetForegroundWindow(hwnd: Handle) -> i32;
    fn TrackPopupMenuEx(
        menu: Handle,
        flags: u32,
        x: i32,
        y: i32,
        hwnd: Handle,
        params: *const (),
    ) -> i32;
}
const MF_GRAYED: u32 = 1;

const MF_SEPARATOR: u32 = 0x800;
const TPM_FLAGS: u32 = 0x100 | 0x80 | 2; // RETURNCMD, NONOTIFY, RIGHTBUTTON
struct Menu(Handle);
impl Drop for Menu {
    fn drop(&mut self) {
        unsafe {
            DestroyMenu(self.0);
        }
    }
}
impl Menu {
    fn append(&self, flags: u32, id: usize, text: &str) -> bool {
        let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
        unsafe { AppendMenuW(self.0, flags, id, wide.as_ptr()) != 0 }
    }
    fn popup(items: &[Item], base: usize, mode: &str, selected: bool) -> Option<Self> {
        let raw = unsafe { CreatePopupMenu() };
        if raw == 0 {
            return None;
        }
        let menu = Menu(raw);
        for (i, &(action, label)) in items.iter().enumerate() {
            let flags = if action.is_empty() {
                MF_SEPARATOR
            } else if enabled(action, mode, selected) {
                0
            } else {
                MF_GRAYED
            };
            if !menu.append(flags, base + i, crate::i18n::raw(label)) {
                return None;
            }
        }
        Some(menu)
    }
}
pub fn popup(target: &str, selected: bool) -> Option<&'static str> {
    let items = context_items(target);
    let menu = Menu::popup(items, 1, "edit", selected)?;
    let mut pt = Point::default();
    let n = unsafe {
        let h = GetActiveWindow();
        if h == 0 || GetCursorPos(&mut pt) == 0 {
            return None;
        };
        SetForegroundWindow(h);
        TrackPopupMenuEx(menu.0, TPM_FLAGS, pt.x, pt.y, h, std::ptr::null())
    };
    if n <= 0 {
        return None;
    }
    items.get((n - 1) as usize).map(|p| p.0)
}
