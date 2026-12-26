// UI text only. Source names, form values, editable text and render targets are never localized.
;(() => {
 'use strict'
 const query = new URLSearchParams(location.search)
 if (!query.has('admin') || window.rearena?.operator === false) return
 const languages = {ru:'Русский', en:'English', fr:'Français', es:'Español', zh:'简体中文', ar:'العربية'}
 const codes = Object.keys(languages)
 const labels = Object.create(null)
 const normalize = s => s.trim().replace(/\s+/g,' ')
 const merge = data => {
  for (const [source, translations] of Object.entries(data)) {
   if (Array.isArray(translations) && translations.length === 5 && translations.every(v => typeof v === 'string'))
    labels[normalize(source)] = translations
  }
 }
 const extra = {
 "Автообновление":["Automatic updates","Mises à jour automatiques","Actualización automática","自动更新","التحديث التلقائي"],
 "Проверить обновления":["Check for updates","Rechercher des mises à jour","Buscar actualizaciones","检查更新","البحث عن تحديثات"],
 "Проверка и загрузка…":["Checking and downloading…","Vérification et téléchargement…","Comprobando y descargando…","正在检查并下载…","جارٍ البحث والتنزيل…"],
 "Установлена последняя версия":["Up to date","À jour","Versión al día","已是最新版本","لديك أحدث إصدار"],
 "Обновление при выходе":["Will update on exit","Mise à jour à la fermeture","Se actualizará al salir","退出时更新","سيتم التحديث عند الخروج"],
 "Ошибка проверки или загрузки":["Check or download failed","Échec de la vérification ou du téléchargement","Error de comprobación o descarga","检查或下载失败","فشل البحث أو التنزيل"],
 "Обновление не установлено":["Update failed to install","Échec de l’installation","No se pudo instalar","更新安装失败","تعذر تثبيت التحديث"],
 "Шрифт":["Font","Police","Fuente","字体","الخط"],
 "Начертание":["Weight","Graisse","Peso","字重","الوزن"],
  "Язык": ["Language","Langue","Idioma","语言","اللغة"],
  "Вся сцена в эфир": ["Take full scene live","Diffuser toute la scène","Emitir escena completa","播出整个场景","بث المشهد الكامل"],
  "В эфир": ["Go live","Diffuser","Al aire","播出","بث مباشر"],
  "Пуск": ["Play","Lecture","Reproducir","播放","تشغيل"],
  "Стоп": ["Stop","Arrêt","Detener","停止","إيقاف"],
  "Пауза": ["Pause","Pause","Pausa","暂停","إيقاف مؤقت"],
  "С начала": ["From start","Depuis le début","Desde el inicio","从头播放","من البداية"],
  "Добавить в эфир": ["Add to live output","Ajouter au direct","Añadir al directo","添加到直播","إضافة إلى البث"],
  "Заменить…": ["Replace…","Remplacer…","Reemplazar…","替换…","استبدال…"],
  "Ждать запуска в эфире": ["Wait for live trigger","Attendre le lancement en direct","Esperar al inicio en directo","等待直播触发","انتظار التشغيل المباشر"],
  "Пульт с телефона": ["Phone remote","Télécommande mobile","Control desde el móvil","手机遥控","التحكّم من الهاتف"],
  "Показать QR и адрес": ["Show QR code and URL","Afficher le code QR et l’adresse","Mostrar código QR y enlace","显示二维码和地址","عرض رمز QR والعنوان"],
  "Выход → следующий": ["Exit → next","Sortie → suite","Salida → siguiente","退场 → 下一步","خروج ← التالي"],
  "Слайд": ["Slide","Diapositive","Diapositiva","幻灯片","شريحة"],
  "Предыдущий": ["Previous","Précédent","Anterior","上一个","السابق"],
  "Следующий": ["Next","Suivant","Siguiente","下一个","التالي"],
  "Сцена": ["Scene","Scène","Escena","场景","المشهد"],
  "Медиа": ["Media","Médias","Multimedia","媒体","الوسائط"],
  "Экраны": ["Screens","Écrans","Pantallas","屏幕","الشاشات"],
  "Сетевой режим": ["Network mode","Mode réseau","Modo de red","网络模式","وضع الشبكة"],
  "Локальный режим": ["Local mode","Mode local","Modo local","本地模式","الوضع المحلي"],
  "Открыть проект…": ["Open project…","Ouvrir un projet…","Abrir proyecto…","打开项目…","فتح مشروع…"],
  "Текущий проект": ["Current project","Projet actuel","Proyecto actual","当前项目","المشروع الحالي"],
  "Руководство": ["Guide","Guide","Guía","指南","الدليل"],
  "Знакомство с ReArena": ["Get started with ReArena","Découvrir ReArena","Primeros pasos con ReArena","初识 ReArena","تعرّف على ReArena"],
  "Демо-проект / 3 сцены / 1920 × 1080": ["Demo project / 3 scenes / 1920 × 1080","Projet démo / 3 scènes / 1920 × 1080","Proyecto de ejemplo / 3 escenas / 1920 × 1080","示例项目 / 3 个场景 / 1920 × 1080","مشروع تجريبي / 3 مشاهد / 1920 × 1080"],
  "Открыть": ["Open","Ouvrir","Abrir","打开","فتح"],
  "Откройте демо, выберите слой и переместите его на холсте. Для показа перейдите в «Сценарий».": ["Open the demo, select a layer and drag it on the canvas. Switch to Rundown to go live.","Ouvrez la démo, sélectionnez un calque et déplacez-le sur le canevas. Passez au conducteur pour diffuser.","Abre el ejemplo, selecciona una capa y muévela por el lienzo. Pasa a la escaleta para emitir.","打开示例，选择一个图层并在画布上拖动。切换到流程表开始播放。","افتح المثال واختر طبقة واسحبها على مساحة التصميم. انتقل إلى تسلسل العرض لبدء البث."],
  "Enter — применить · Esc — отменить": ["Enter to apply · Esc to cancel","Entrée pour valider · Échap pour annuler","Intro para aplicar · Esc para cancelar","Enter 应用 · Esc 取消","Enter للتطبيق · Esc للإلغاء"],
  "Перетащите холст": ["Drag the canvas","Déplacez le canevas","Arrastra el lienzo","拖动画布","اسحب مساحة التصميم"],
  "Shift — пропорции · Alt — от центра": ["Shift to constrain · Alt from center","Maj pour les proportions · Alt depuis le centre","Mayús para mantener proporciones · Alt desde el centro","Shift 保持比例 · Alt 从中心缩放","Shift لحفظ النسب · Alt من المركز"],
  "Применить": ["Apply","Appliquer","Aplicar","应用","تطبيق"],
  "Выберите видимый слой": ["Select a visible layer","Sélectionnez un calque visible","Selecciona una capa visible","选择可见图层","اختر طبقة ظاهرة"],
  "Настройки шага": ["Cue settings","Réglages de l’étape","Ajustes del paso","步骤设置","إعدادات الخطوة"],
  "Выберите сцену слева, чтобы добавить её в сценарий.": ["Choose a scene on the left to add it to the rundown.","Choisissez une scène à gauche pour l’ajouter au conducteur.","Elige una escena a la izquierda para añadirla a la escaleta.","从左侧选择场景以添加到流程表。","اختر مشهدًا من اليسار لإضافته إلى تسلسل العرض."],
  "Связанные экраны": ["Linked screens","Écrans liés","Pantallas vinculadas","关联屏幕","الشاشات المرتبطة"],
  "Цвет": ["Color","Couleur","Color","颜色","اللون"],
  "Чёрный экран": ["Black screen","Écran noir","Pantalla negra","黑屏","شاشة سوداء"],
  "Ошибка сервера": ["Server error","Erreur du serveur","Error del servidor","服务器错误","خطأ في الخادم"],
  "Не удалось открыть проект. Проверьте файл": ["Could not open project. Check the file.","Impossible d’ouvrir le projet. Vérifiez le fichier.","No se pudo abrir el proyecto. Comprueba el archivo.","无法打开项目，请检查文件。","تعذّر فتح المشروع. تحقّق من الملف."],
  "Неподдерживаемый формат": ["Unsupported format","Format non pris en charge","Formato no compatible","不支持的格式","صيغة غير مدعومة"],
  "Скопируйте слой в этом проекте": ["Copy a layer in this project","Copiez un calque dans ce projet","Copia una capa de este proyecto","请在此项目中复制图层","انسخ طبقة في هذا المشروع"],
  "Вывод на экраны": ["Display outputs","Sorties vidéo","Salidas de pantalla","屏幕输出","مخارج الشاشات"],
  "Номер выхода соответствует порядку экранов в каждой сцене. Откройте отдельное окно на каждом мониторе.": ["Outputs follow the screen order in each scene. Open a separate window on each monitor.","Les sorties suivent l’ordre des écrans de chaque scène. Ouvrez une fenêtre sur chaque moniteur.","Las salidas siguen el orden de las pantallas de cada escena. Abre una ventana por monitor.","输出编号遵循每个场景的屏幕顺序。请在每台显示器上单独打开一个窗口。","تتبع المخارج ترتيب الشاشات في كل مشهد. افتح نافذة مستقلة على كل شاشة."],
  "Определить мониторы": ["Detect displays","Détecter les écrans","Detectar monitores","检测显示器","اكتشاف الشاشات"],
  "Скачать выбор монитора": ["Download display selector","Télécharger le sélecteur d’écran","Descargar selector de monitor","下载显示器选择工具","تنزيل أداة اختيار الشاشة"],
  "Рендерер": ["Renderer","Moteur de rendu","Motor gráfico","渲染器","محرّك العرض"],
  "Авто": ["Auto","Auto","Auto","自动","تلقائي"],
  "Столбцы": ["Columns","Colonnes","Columnas","列","الأعمدة"],
  "Ряды": ["Rows","Lignes","Filas","行","الصفوف"],
  "Нумерация панелей слева направо, сверху вниз.": ["Panels are numbered left to right, then top to bottom.","Numérotation de gauche à droite puis de haut en bas.","Paneles numerados de izquierda a derecha y de arriba abajo.","面板从左到右、从上到下编号。","تُرقّم اللوحات من اليسار إلى اليمين ثم من الأعلى إلى الأسفل."],
  "Копировать": ["Copy","Copier","Copiar","复制","نسخ"],
  "Адреса сервера в сети": ["Server addresses","Adresses du serveur","Direcciones del servidor","服务器网络地址","عناوين الخادم"],
  "Ссылка даёт доступ к эфиру. Используйте доверенную сеть.": ["This link grants access to the live feed. Use a trusted network.","Ce lien donne accès au direct. Utilisez un réseau de confiance.","Este enlace da acceso al directo. Usa una red de confianza.","此链接可访问直播。请使用受信任的网络。","يتيح الرابط الوصول إلى البث. استخدم شبكة موثوقة."],
  "Локальный режим. Для сети запустите ReArena-LAN.cmd.": ["Local mode. Run ReArena-LAN.cmd for network access.","Mode local. Lancez ReArena-LAN.cmd pour accéder au réseau.","Modo local. Ejecuta ReArena-LAN.cmd para usar la red.","本地模式。运行 ReArena-LAN.cmd 启用网络。","وضع محلي. شغّل ReArena-LAN.cmd لاستخدام الشبكة."],
  "Подключения": ["Connections","Connexions","Conexiones","连接","الاتصالات"],
  "ожидание": ["waiting","en attente","en espera","等待","انتظار"],
  "загрузка": ["loading","chargement","cargando","加载中","تحميل"],
  "ошибка медиа": ["media error","erreur de média","error multimedia","媒体错误","خطأ في الوسائط"],
  "готово": ["ready","prêt","listo","就绪","جاهز"],
  "чёрный экран": ["black screen","écran noir","pantalla negra","黑屏","شاشة سوداء"],
  "резерв": ["fallback","secours","respaldo","备用","احتياطي"],
  "локально": ["local","local","local","本地","محلي"],
  "Подключение": ["Connecting","Connexion","Conectando","正在连接","جارٍ الاتصال"],
  "Нет подключений": ["No connections","Aucune connexion","Sin conexiones","没有连接","لا توجد اتصالات"],
  "Нет подключённых экранов": ["No screens connected","Aucun écran connecté","Sin pantallas conectadas","未连接屏幕","لا توجد شاشات متصلة"],
  "Выберите шаг": ["Select a cue","Choisissez une étape","Elige un paso","选择步骤","اختر خطوة"],
  "Подготовка медиа…": ["Preparing media…","Préparation des médias…","Preparando medios…","正在准备媒体…","جارٍ تحضير الوسائط…"],
  "Готовы к следующему шагу": ["Ready for next cue","Prêt pour la suite","Listos para el siguiente paso","下一步已就绪","جاهز للخطوة التالية"],
  "из": ["of","sur","de","共","من"],
  "Ошибка": ["Error","Erreur","Error","错误","خطأ"],
  "Резервный поток": ["Fallback stream","Flux de secours","Señal de respaldo","备用流","بث احتياطي"],
  "Нет связи с сервером": ["Server disconnected","Serveur déconnecté","Sin conexión al servidor","服务器已断开","انقطع الاتصال بالخادم"],
  "Ссылка выхода скопирована": ["Output link copied","Lien de sortie copié","Enlace de salida copiado","已复制输出链接","نُسخ رابط المخرج"],
  "Разрешите всплывающие окна": ["Allow pop-ups","Autorisez les fenêtres contextuelles","Permite las ventanas emergentes","请允许弹出窗口","اسمح بالنوافذ المنبثقة"],
  "Дождитесь сохранения проекта": ["Wait for the project to finish saving","Attendez la fin de l’enregistrement","Espera a que se guarde el proyecto","请等待项目保存完成","انتظر حتى يكتمل حفظ المشروع"],
  "Не удалось открыть выбранный файл": ["Could not open selected file","Impossible d’ouvrir le fichier sélectionné","No se pudo abrir el archivo elegido","无法打开所选文件","تعذّر فتح الملف المحدد"],
  "Источники и захват": ["Sources and capture","Sources et capture","Fuentes y captura","素材与采集","المصادر والالتقاط"],
  "Перемещение": ["Move","Déplacement","Mover","移动","تحريك"],
  "Свободная трансформация": ["Free transform","Transformation libre","Transformación libre","自由变换","تحويل حر"],
  "Рука": ["Hand","Main","Mano","抓手","اليد"],
  "Добавить медиа": ["Add media","Ajouter un média","Añadir multimedia","添加媒体","إضافة وسائط"],
  "Вписать в окно": ["Fit to window","Ajuster à la fenêtre","Ajustar a la ventana","适合窗口","ملاءمة النافذة"],
  "Удалить сцену": ["Delete scene","Supprimer la scène","Eliminar escena","删除场景","حذف المشهد"],
  "Копировать слой": ["Copy layer","Copier le calque","Copiar capa","复制图层","نسخ الطبقة"],
  "Удалить слой": ["Delete layer","Supprimer le calque","Eliminar capa","删除图层","حذف الطبقة"],
  "Настроить вывод": ["Configure outputs","Configurer les sorties","Configurar salidas","设置输出","ضبط المخارج"],
  "Файл": ["File","Fichier","Archivo","文件","ملف"],
  "Правка": ["Edit","Édition","Edición","编辑","تحرير"],
  "Вырезать слой": ["Cut layer","Couper le calque","Cortar capa","剪切图层","قص الطبقة"],
  "Вставить слой": ["Paste layer","Coller le calque","Pegar capa","粘贴图层","لصق الطبقة"],
  "Вид": ["View","Affichage","Ver","视图","عرض"],
  "Направляющие": ["Guides","Repères","Guías","参考线","خطوط الإرشاد"],
  "Меню": ["Menu","Menu","Menú","菜单","القائمة"],
  "Инструменты": ["Tools","Outils","Herramientas","工具","الأدوات"],
  "Название проекта": ["Project name","Nom du projet","Nombre del proyecto","项目名称","اسم المشروع"],
  "Вывод": ["Outputs","Sorties","Salidas","输出","المخارج"],
  "Название": ["Name","Nom","Nombre","名称","الاسم"],
  "Фон экрана": ["Screen background","Fond de l’écran","Fondo de pantalla","屏幕背景","خلفية الشاشة"],
  "Перенос и синхронизация слоёв": ["Move and sync layers","Déplacer et synchroniser les calques","Mover y sincronizar capas","移动并同步图层","نقل الطبقات ومزامنتها"],
  "Экраны сцены": ["Scene screens","Écrans de la scène","Pantallas de la escena","场景屏幕","شاشات المشهد"],
  "Масштаб": ["Zoom","Zoom","Zoom","缩放","التكبير"],
  "Источник": ["Source","Source","Fuente","素材","المصدر"],
  "Добавьте медиа, текст или фигуру с панели инструментов.": ["Use the toolbar to add media, text or a shape.","Ajoutez un média, un texte ou une forme avec la barre d’outils.","Añade medios, texto o una forma desde la barra de herramientas.","从工具栏添加媒体、文本或形状。","أضف وسائط أو نصًا أو شكلًا من شريط الأدوات."],
  "Скрыть": ["Hide","Masquer","Ocultar","隐藏","إخفاء"],
  "Показать": ["Show","Afficher","Mostrar","显示","إظهار"],
  "Непрозр., %": ["Opacity, %","Opacité, %","Opacidad, %","不透明度（%）","العتامة، %"],
  "Угол, °": ["Angle, °","Angle, °","Ángulo, °","角度（°）","الزاوية، °"],
  "Имя слоя": ["Layer name","Nom du calque","Nombre de la capa","图层名称","اسم الطبقة"],
  "Сменить": ["Change","Changer","Cambiar","更换","تغيير"],
  "Подключить": ["Connect","Connecter","Conectar","连接","اتصال"],
  "Отключить": ["Disconnect","Déconnecter","Desconectar","断开","فصل"],
  "Рамка": ["Border","Bordure","Borde","边框","إطار"],
  "Предыдущий кадр": ["Previous frame","Image précédente","Fotograma anterior","上一帧","الإطار السابق"],
  "Воспроизвести · Пробел": ["Play · Space","Lecture · Espace","Reproducir · Espacio","播放 · 空格","تشغيل · مسافة"],
  "Пауза · Пробел": ["Pause · Space","Pause · Espace","Pausa · Espacio","暂停 · 空格","إيقاف مؤقت · مسافة"],
  "Следующий кадр": ["Next frame","Image suivante","Fotograma siguiente","下一帧","الإطار التالي"],
  "Удалить текущий ключ": ["Delete current keyframe","Supprimer l’image clé actuelle","Eliminar fotograma clave actual","删除当前关键帧","حذف الإطار المفتاحي الحالي"],
  "Позиция": ["Position","Position","Posición","位置","الموضع"],
  "Непрозрачность": ["Opacity","Opacité","Opacidad","不透明度","العتامة"],
  "Монтажная шкала": ["Timeline","Montage","Línea de tiempo","时间轴","المخطط الزمني"],
  "Высота панели": ["Panel height","Hauteur du panneau","Altura del panel","面板高度","ارتفاع اللوحة"],
  "Часы, минуты, секунды, кадры · 25 к/с": ["Hours, minutes, seconds, frames · 25 fps","Heures, minutes, secondes, images · 25 i/s","Horas, minutos, segundos, fotogramas · 25 fps","时、分、秒、帧 · 25 帧/秒","ساعات ودقائق وثوانٍ وإطارات · 25 إطارًا/ث"],
  "25 к/с": ["25 fps","25 i/s","25 fps","25 帧/秒","25 إطارًا/ث"],
  "Ключ": ["Keyframe","Image clé","Fotograma clave","关键帧","إطار مفتاحي"],
  "Масштаб времени": ["Timeline zoom","Zoom temporel","Zoom temporal","时间轴缩放","تكبير المخطط الزمني"],
  "Длительность входа, с": ["Intro duration, s","Durée d’entrée, s","Duración de entrada, s","入场时长（秒）","مدة الدخول بالثواني"],
  "Длительность выхода, с": ["Exit duration, s","Durée de sortie, s","Duración de salida, s","退场时长（秒）","مدة الخروج بالثواني"],
  "Ctrl + щелчок по ключам для совместного редактирования": ["Ctrl-click keyframes to edit together","Ctrl + clic pour modifier plusieurs images clés","Ctrl + clic para editar varios fotogramas clave","按住 Ctrl 单击以同时编辑多个关键帧","اضغط Ctrl وانقر على الإطارات المفتاحية لتحريرها معًا"],
  "Выделенные ключи": ["Selected keyframes","Images clés sélectionnées","Fotogramas clave elegidos","选中的关键帧","الإطارات المفتاحية المحددة"],
  "Шаблоны движения": ["Motion presets","Modèles de mouvement","Plantillas de movimiento","运动预设","قوالب الحركة"],
  "Дорожки": ["Tracks","Pistes","Pistas","轨道","المسارات"],
  "Позиция воспроизведения": ["Playhead position","Tête de lecture","Posición de reproducción","播放位置","موضع التشغيل"],
  "Отключить анимацию и сохранить текущее значение": ["Disable animation and keep current value","Désactiver l’animation et conserver la valeur","Desactivar animación y conservar el valor actual","关闭动画并保留当前值","إيقاف الحركة والاحتفاظ بالقيمة الحالية"],
  "График": ["Graph","Courbe","Curva","曲线图","المنحنى"],
  "Тяните по горизонтали или щёлкните для ввода.": ["Drag horizontally or click to enter a value.","Faites glisser horizontalement ou cliquez pour saisir une valeur.","Arrastra horizontalmente o haz clic para escribir.","水平拖动或单击输入数值。","اسحب أفقيًا أو انقر لإدخال قيمة."],
  "Добавить или удалить ключ": ["Toggle keyframe","Ajouter ou retirer une image clé","Añadir o quitar fotograma clave","添加或删除关键帧","إضافة إطار مفتاحي أو حذفه"],
  "Интерполяция до следующего ключа": ["Interpolation to next keyframe","Interpolation vers l’image clé suivante","Interpolación hasta el siguiente fotograma clave","到下一关键帧的插值","الاستيفاء إلى الإطار المفتاحي التالي"],
  "Интерполяция": ["Interpolation","Interpolation","Interpolación","插值","الاستيفاء"],
  "Восстановить плавную кривую": ["Restore smooth curve","Rétablir la courbe lissée","Restaurar curva suave","恢复平滑曲线","استعادة المنحنى السلس"],
  "Двойной щелчок добавит ключ · Shift — по кадрам": ["Double-click to add a keyframe · Shift to snap to frames","Double-clic pour ajouter une image clé · Maj pour caler sur une image","Doble clic para añadir un fotograma clave · Mayús para ajustar por fotograma","双击添加关键帧 · Shift 对齐帧","نقر مزدوج لإضافة إطار مفتاحي · Shift للمحاذاة مع الإطارات"],
  "Скрыть слой": ["Hide layer","Masquer le calque","Ocultar capa","隐藏图层","إخفاء الطبقة"],
  "Показать слой": ["Show layer","Afficher le calque","Mostrar capa","显示图层","إظهار الطبقة"],
  "Двойной щелчок добавит ключ": ["Double-click to add a keyframe","Double-clic pour ajouter une image clé","Doble clic para añadir un fotograma clave","双击添加关键帧","انقر مرتين لإضافة إطار مفتاحي"],
  "Нужно два ключа": ["Two keyframes required","Deux images clés requises","Se necesitan dos fotogramas clave","需要两个关键帧","يلزم إطاران مفتاحيان"],
  "с": ["s","s","s","秒","ث"],
  "Пробел": ["Space","Espace","Espacio","空格","مسافة"],
  "Видеозахват": ["Video capture","Capture vidéo","Captura de vídeo","视频采集","التقاط الفيديو"],
  "Камера / карта захвата": ["Camera / capture card","Caméra / carte d’acquisition","Cámara / capturadora","摄像头 / 采集卡","كاميرا / بطاقة التقاط"],
  "Монитор": ["Monitor","Moniteur","Monitor","显示器","شاشة"],
  "Окно приложения": ["Application window","Fenêtre d’application","Ventana de aplicación","应用窗口","نافذة التطبيق"],
  "Игра · захват окна": ["Game · window capture","Jeu · capture de fenêtre","Juego · capturar ventana","游戏 · 窗口采集","لعبة · التقاط نافذة"],
  "Браузер · окно / вкладка": ["Browser · window / tab","Navigateur · fenêtre / onglet","Navegador · ventana / pestaña","浏览器 · 窗口 / 标签页","المتصفّح · نافذة / علامة تبويب"],
  "Медиа и графика": ["Media and graphics","Médias et graphisme","Medios y gráficos","媒体与图形","الوسائط والرسوم"],
  "Фото / видео": ["Photo / video","Photo / vidéo","Foto / vídeo","照片 / 视频","صورة / فيديو"],
  "Текст из файла": ["Text from file","Texte d’un fichier","Texto de archivo","从文件导入文本","نص من ملف"],
  "Микрофон / звук ПК / файл": ["Microphone / PC audio / file","Micro / son du PC / fichier","Micrófono / audio del PC / archivo","麦克风 / 电脑音频 / 文件","ميكروفون / صوت الحاسوب / ملف"],
  "Захват включается вручную. В эфире приёмники получают исходное видео до наложения маски. Используйте доверенную сеть.": ["Start capture manually. Live receivers get the original video before masking. Use a trusted network.","Activez la capture manuellement. Les récepteurs reçoivent la vidéo d’origine avant le masque. Utilisez un réseau de confiance.","Inicia la captura manualmente. Los receptores reciben el vídeo original sin máscara. Usa una red de confianza.","手动启用采集。直播时接收端会收到应用蒙版前的原始视频。请使用受信任的网络。","ابدأ الالتقاط يدويًا. تستقبل الأجهزة الفيديو الأصلي قبل تطبيق القناع. استخدم شبكة موثوقة."],
  "Размер текста превышает 64 КБ": ["Text exceeds 64 KB","Le texte dépasse 64 Ko","El texto supera los 64 KB","文本超过 64 KB","يتجاوز النص 64 كيلوبايت"],
  "Захват остановлен": ["Capture stopped","Capture arrêtée","Captura detenida","采集已停止","توقّف الالتقاط"],
  "Слайд-шоу": ["Slideshow","Diaporama","Presentación","幻灯片放映","عرض الشرائح"],
  "Схема сцены": ["Scene layout","Plan de la scène","Disposición de la escena","场景布局","تخطيط المشهد"],
  "Экран сцены": ["Scene screen","Écran de la scène","Pantalla de la escena","场景屏幕","شاشة المشهد"],
  "Перетащите экраны. Alt отключает привязку.": ["Drag screens. Hold Alt to disable snapping.","Déplacez les écrans. Alt désactive le magnétisme.","Arrastra las pantallas. Alt desactiva el ajuste.","拖动屏幕，按住 Alt 关闭吸附。","اسحب الشاشات. اضغط Alt لتعطيل المحاذاة التلقائية."],
  "В ряд": ["Row","En ligne","En fila","横排","صف"],
  "В столбец": ["Column","En colonne","En columna","竖排","عمود"],
  "Компьютер в сети": ["Network computer","Ordinateur en réseau","Equipo en red","网络电脑","حاسوب على الشبكة"],
  "Сетевой адрес": ["Network address","Adresse réseau","Dirección de red","网络地址","عنوان الشبكة"],
  "Копировать ссылку на все выходы": ["Copy link to all outputs","Copier le lien vers toutes les sorties","Copiar enlace de todas las salidas","复制所有输出链接","نسخ رابط كل المخارج"],
  "Откройте ссылку на другом ПК и выберите выход для каждого монитора. Ссылка действует до закрытия приложения.": ["Open this link on another PC and select an output for each monitor. It expires when the app closes.","Ouvrez ce lien sur un autre PC et choisissez une sortie par moniteur. Il expire à la fermeture de l’application.","Abre el enlace en otro PC y elige una salida por monitor. El enlace caduca al cerrar la aplicación.","在另一台电脑上打开链接，为每个显示器选择输出。关闭应用后链接失效。","افتح الرابط على حاسوب آخر واختر مخرجًا لكل شاشة. تنتهي صلاحية الرابط عند إغلاق التطبيق."],
  "Для удалённых экранов подключитесь к сети и запустите ReArena в режиме локальной сети.": ["Connect to the network and launch ReArena in LAN mode to use remote displays.","Connectez-vous au réseau et lancez ReArena en mode réseau local pour utiliser des écrans distants.","Conéctate a la red e inicia ReArena en modo de red local para usar pantallas remotas.","连接网络并在局域网模式下启动 ReArena，以使用远程显示器。","اتصل بالشبكة وشغّل ReArena في وضع الشبكة المحلية لاستخدام الشاشات البعيدة."],
  "Ссылка приёмника скопирована": ["Receiver link copied","Lien du récepteur copié","Enlace del receptor copiado","已复制接收端链接","نُسخ رابط جهاز الاستقبال"],
  "Скопируйте ссылку": ["Copy the link","Copiez le lien","Copia el enlace","请复制链接","انسخ الرابط"],
  "Панель №": ["Panel no.","Panneau nº","Panel n.º","面板编号","رقم اللوحة"],
  "Ещё окно": ["New window","Nouvelle fenêtre","Otra ventana","新建窗口","نافذة أخرى"],
  "Поиск дисплеев…": ["Detecting displays…","Détection des écrans…","Buscando pantallas…","正在检测显示器…","جارٍ البحث عن الشاشات…"],
  "Показать номера поверх изображения на всех дисплеях на 3 секунды": ["Overlay the numbers on all displays for 3 seconds","Afficher les numéros sur tous les écrans pendant 3 secondes","Mostrar los números en todas las pantallas durante 3 segundos","在所有显示器上显示编号 3 秒","عرض الأرقام على كل الشاشات لمدة 3 ثوانٍ"],
  "Выберите выход и щёлкните по монитору на схеме.": ["Select an output and click a monitor on the map.","Sélectionnez une sortie et cliquez sur un moniteur du plan.","Elige una salida y haz clic en un monitor del plano.","选择输出并在布局图中单击显示器。","اختر مخرجًا وانقر على شاشة في المخطط."],
  "Назначить по порядку свободные дисплеи, кроме экрана пульта": ["Assign available displays in order, excluding the operator screen","Affecter les écrans libres dans l’ordre, sauf celui de la régie","Asignar las pantallas libres en orden excepto la del operador","按顺序分配空闲显示器，跳过操作员屏幕","تخصيص الشاشات المتاحة بالترتيب باستثناء شاشة المشغّل"],
  "Выбранный монитор отключён. Назначьте доступный дисплей.": ["Selected monitor disconnected. Assign an available display.","Moniteur déconnecté. Affectez un écran disponible.","Monitor desconectado. Asigna una pantalla disponible.","所选显示器已断开，请分配可用显示器。","الشاشة المحددة مفصولة. اختر شاشة متاحة."],
  "Два выхода назначены на один монитор. Выберите разные дисплеи.": ["Two outputs share a monitor. Choose different displays.","Deux sorties utilisent le même moniteur. Choisissez des écrans différents.","Dos salidas usan un monitor. Elige pantallas distintas.","两个输出分配给了同一台显示器。请选择不同的显示器。","خُصّص مخرجان لشاشة واحدة. اختر شاشتين مختلفتين."],
  "Выбранные выходы уже работают.": ["Selected outputs are already running.","Les sorties sélectionnées sont déjà actives.","Las salidas seleccionadas ya están activas.","所选输出已在运行。","المخارج المحددة قيد التشغيل بالفعل."],
  "Отключён · смените монитор": ["Disconnected · change monitor","Déconnecté · changer d’écran","Desconectado · cambia de monitor","已断开 · 更换显示器","غير متصل · غيّر الشاشة"],
  "Мониторы": ["Monitors","Moniteurs","Monitores","显示器","الشاشات"],
  "Окна": ["Windows","Fenêtres","Ventanas","窗口","النوافذ"],
  "Назначение выхода": ["Output assignment","Affectation de sortie","Asignación de salida","输出分配","تخصيص المخرج"],
  "Отдельное окно": ["Separate window","Fenêtre distincte","Ventana independiente","独立窗口","نافذة مستقلة"],
  "Один дисплей. Для второго включите расширение в Windows.": ["One display. Enable Extend in Windows to add a second one.","Un seul écran. Activez le mode Étendre dans Windows pour en ajouter un deuxième.","Una pantalla. Activa Extender en Windows para añadir otra.","仅有一台显示器。请在 Windows 中启用扩展模式以添加第二台。","شاشة واحدة. فعّل وضع التوسيع في Windows لإضافة شاشة ثانية."],
  "Открытые окна": ["Open windows","Fenêtres ouvertes","Ventanas abiertas","已打开窗口","النوافذ المفتوحة"],
  "Весь экран": ["Full screen","Plein écran","Pantalla completa","全屏","ملء الشاشة"],
  "Окно": ["Window","Fenêtre","Ventana","窗口","نافذة"],
  "Перенести окно": ["Move window","Déplacer la fenêtre","Mover ventana","移动窗口","نقل النافذة"],
  "В оконный режим": ["Windowed mode","Mode fenêtré","Modo ventana","窗口模式","وضع النافذة"],
  "Закрыть окно": ["Close window","Fermer la fenêtre","Cerrar ventana","关闭窗口","إغلاق النافذة"],
  "Режим выхода": ["Output mode","Mode de sortie","Modo de salida","输出模式","وضع الإخراج"],
  "Стык X": ["Gap X","Écart X","Separación X","水平间隙","الفاصل X"],
  "Стык Y": ["Gap Y","Écart Y","Separación Y","垂直间隙","الفاصل Y"],
  "Снимите обе панели. Для одной вспышки введите номер кадра B минус номер кадра A. При положительной разнице B отстаёт.": ["Film both panels. For the same flash, subtract frame A from frame B. A positive result means B lags.","Filmez les deux panneaux. Pour le même flash, saisissez le numéro d’image B moins A. Un résultat positif indique un retard de B.","Graba ambos paneles. Para el mismo destello, introduce el número de fotograma B menos A. Si es positivo, B va con retraso.","拍摄两块面板。针对同一次闪光，输入 B 帧号减去 A 帧号的值。正值表示 B 滞后。","صوّر اللوحتين. للومضة نفسها، أدخل رقم الإطار B ناقص رقم الإطار A. القيمة الموجبة تعني تأخّر B."],
  "Проверьте границы и диагонали. Для возврата к эфиру нажмите Пробел на приёмнике.": ["Check edges and diagonals. Press Space on the receiver to return to live output.","Vérifiez les bords et les diagonales. Appuyez sur Espace sur le récepteur pour revenir au direct.","Comprueba bordes y diagonales. Pulsa Espacio en el receptor para volver al directo.","检查边缘和对角线。在接收端按空格键返回直播。","تحقّق من الحواف والأقطار. اضغط زر المسافة في جهاز الاستقبال للعودة إلى البث."],
  "Для видеостены укажите сетку ниже и ширину стыка двух панелей в пикселях полотна.": ["Set the video wall grid below and specify the gap between panels in canvas pixels.","Réglez la grille du mur d’images et la largeur du joint en pixels du canevas.","Define la cuadrícula del videowall y la separación entre paneles en píxeles del lienzo.","在下方设置视频墙网格和面板间隙，单位为画布像素。","حدّد شبكة جدار الفيديو أدناه وعرض الفاصل بين اللوحتين ببكسلات مساحة التصميم."],
  "К эфиру": ["Back to live","Retour au direct","Volver al directo","返回直播","العودة للبث"],
  "Вернуть все локальные выходы к программе": ["Restore program feed on all local outputs","Rétablir le programme sur toutes les sorties locales","Restaurar la emisión en todas las salidas locales","将所有本地输出切回节目画面","إعادة العرض إلى كل المخارج المحلية"],
  "Стык X, px": ["Gap X, px","Écart X, px","Separación X, px","水平间隙（像素）","الفاصل X بالبكسل"],
  "Стык Y, px": ["Gap Y, px","Écart Y, px","Separación Y, px","垂直间隙（像素）","الفاصل Y بالبكسل"],
  "Δ кадров": ["Δ frames","Δ images","Δ fotogramas","帧差","فرق الإطارات"],
  "мс": ["ms","ms","ms","毫秒","مللي ث"],
  "шаг": ["step","pas","paso","步长","خطوة"],
  "Камера, к/с": ["Camera, fps","Caméra, i/s","Cámara, fps","相机帧率","الكاميرا، إطار/ث"],
  "Обзор экранов": ["Screen overview","Vue des écrans","Vista de pantallas","屏幕总览","نظرة عامة على الشاشات"],
  "Разместить одно изображение на общей площади экранов": ["Span one image across all selected screens","Étendre une image sur les écrans sélectionnés","Extender una imagen sobre las pantallas seleccionadas","将一张图像铺满所选屏幕","تمديد صورة واحدة على الشاشات المحددة"],
  "Повторить слой на каждом выбранном экране": ["Repeat the layer on each selected screen","Répéter le calque sur chaque écran choisi","Repetir la capa en cada pantalla elegida","在每个所选屏幕上重复图层","تكرار الطبقة على كل شاشة محددة"],
  "Ctrl+C · копировать Ctrl+X · вырезать": ["Ctrl+C · copy   Ctrl+X · cut","Ctrl+C · copier   Ctrl+X · couper","Ctrl+C · copiar   Ctrl+X · cortar","Ctrl+C · 复制   Ctrl+X · 剪切","Ctrl+C · نسخ   Ctrl+X · قص"],
  "Ctrl+V · вставить на выбранный экран": ["Ctrl+V · paste on selected screen","Ctrl+V · coller sur l’écran choisi","Ctrl+V · pegar en la pantalla elegida","Ctrl+V · 粘贴到所选屏幕","Ctrl+V · لصق على الشاشة المحددة"],
  "Перетащите экран за любое место. Alt отключает привязку к краям соседей.": ["Drag anywhere on a screen to move it. Hold Alt to disable edge snapping.","Déplacez un écran en le faisant glisser. Alt désactive l’aimantation aux bords.","Arrastra la pantalla desde cualquier punto. Alt desactiva el ajuste a los bordes.","拖动屏幕任意位置即可移动。按住 Alt 关闭边缘吸附。","اسحب الشاشة من أي موضع. اضغط Alt لتعطيل المحاذاة مع الحواف."],
  "Перенос слоя · Ctrl — копия · Shift — на несколько экранов · Колесо — масштаб · Средняя кнопка — панорама": ["Move layer · Ctrl to copy · Shift for multiple screens · Wheel to zoom · Middle button to pan","Déplacer · Ctrl pour copier · Maj pour plusieurs écrans · Molette pour zoomer · Bouton central pour naviguer","Mover capa · Ctrl para copiar · Mayús para varias pantallas · Rueda para zoom · Botón central para desplazar","移动图层 · Ctrl 复制 · Shift 跨屏 · 滚轮缩放 · 中键平移","نقل الطبقة · Ctrl للنسخ · Shift لعدة شاشات · العجلة للتكبير · الزر الأوسط للتحريك"],
  "Обзор сцены": ["Scene overview","Vue de la scène","Vista de escena","场景总览","نظرة عامة على المشهد"],
  "Выберите слой на схеме или в списке": ["Select a layer on the map or in the list","Choisissez un calque sur le plan ou dans la liste","Selecciona una capa en el plano o en la lista","在布局图或列表中选择图层","اختر طبقة من المخطط أو القائمة"],
  "Без выделения": ["No selection","Aucune sélection","Sin selección","未选择","لا يوجد تحديد"],
  "Скрыт": ["Hidden","Masqué","Oculto","已隐藏","مخفي"],
  "Действие недоступно для этого слоя.": ["Action unavailable for this layer.","Action indisponible pour ce calque.","Acción no disponible para esta capa.","此图层不支持该操作。","الإجراء غير متاح لهذه الطبقة."],
  "Создана копия": ["Copy created","Copie créée","Copia creada","已创建副本","أُنشئت نسخة"],
  "Созданы связанные копии": ["Linked copies created","Copies liées créées","Copias vinculadas creadas","已创建关联副本","أُنشئت نسخ مرتبطة"],
  "Слой распределён по экранам": ["Layer distributed across screens","Calque réparti sur les écrans","Capa distribuida entre pantallas","图层已分布到多个屏幕","وُزعت الطبقة على الشاشات"],
  "Слой растянут на выбранные экраны": ["Layer spans selected screens","Calque étendu aux écrans choisis","Capa extendida a las pantallas elegidas","图层已铺满所选屏幕","تم تمديد الطبقة على الشاشات المحددة"],
  "Выберите экран назначения": ["Select target screen","Choisir l’écran cible","Elige la pantalla de destino","选择目标屏幕","اختر الشاشة المستهدفة"],
  "Слой вырезан": ["Layer cut","Calque coupé","Capa cortada","已剪切图层","قُصّت الطبقة"],
  "Слой вставлен": ["Layer pasted","Calque collé","Capa pegada","已粘贴图层","لُصقت الطبقة"],
  "Экран не найден": ["Screen not found","Écran introuvable","Pantalla no encontrada","找不到屏幕","لم يُعثر على الشاشة"],
  "Слой не найден": ["Layer not found","Calque introuvable","Capa no encontrada","找不到图层","لم يُعثر على الطبقة"],
  "Некорректное смещение": ["Invalid offset","Décalage incorrect","Desplazamiento no válido","偏移量无效","إزاحة غير صالحة"],
  "Неизвестный режим переноса": ["Unknown transfer mode","Mode de transfert inconnu","Modo de transferencia desconocido","未知传输模式","وضع النقل غير معروف"],
  "Выберите минимум два экрана": ["Select at least two screens","Choisissez au moins deux écrans","Elige al menos dos pantallas","请至少选择两个屏幕","اختر شاشتين على الأقل"],
  "Убрать цвет": ["Remove color","Supprimer la couleur","Quitar color","移除颜色","إزالة اللون"],
  "Потяните на линейку для удаления": ["Drag to ruler to remove","Glissez sur la règle pour supprimer","Arrastra a la regla para eliminar","拖回标尺以删除","اسحب إلى المسطرة للحذف"],
  "Заметка для редактора": ["Editor note","Note pour l’éditeur","Nota para el editor","编辑器备注","ملاحظة للمحرّر"],
  "Например, заменить логотип перед эфиром": ["For example, replace the logo before going live","Par exemple, remplacer le logo avant le direct","Por ejemplo, cambiar el logo antes de emitir","例如，播出前更换标志","مثلًا، استبدل الشعار قبل البث"],
  "Выберите точку внутри экрана": ["Pick a point inside the screen","Choisissez un point dans l’écran","Elige un punto dentro de la pantalla","请选择屏幕内的一点","اختر نقطة داخل الشاشة"],
  "Потяните на холст, чтобы создать направляющую": ["Drag onto canvas to add a guide","Glissez sur le canevas pour créer un repère","Arrastra al lienzo para crear una guía","拖到画布上创建参考线","اسحب إلى مساحة التصميم لإنشاء خط إرشاد"],
  "Щёлкните на экране для заметки · Esc — отмена": ["Click screen to add a note · Esc to cancel","Cliquez sur l’écran pour annoter · Échap pour annuler","Haz clic en la pantalla para anotar · Esc para cancelar","单击屏幕添加备注 · Esc 取消","انقر على الشاشة لإضافة ملاحظة · Esc للإلغاء"],
  "Направляющие скрыты": ["Guides hidden","Repères masqués","Guías ocultas","参考线已隐藏","أُخفيت خطوط الإرشاد"],
  "Направляющие видны": ["Guides visible","Repères visibles","Guías visibles","参考线已显示","خطوط الإرشاد ظاهرة"],
  "Направляющие удалены": ["Guides removed","Repères supprimés","Guías eliminadas","参考线已删除","حُذفت خطوط الإرشاد"],
  "Перетащите сюда изображения или выберите файлы. Стрелки меняют порядок воспроизведения.": ["Drop images here or choose files. Use the arrows to reorder them.","Déposez des images ou choisissez des fichiers. Utilisez les flèches pour modifier l’ordre.","Arrastra imágenes o elige archivos. Usa las flechas para cambiar el orden.","拖入图片或选择文件。使用箭头调整顺序。","اسحب الصور هنا أو اختر ملفات. استخدم الأسهم لتعديل الترتيب."],
  "Перетащите сюда изображения и видео или выберите файлы. Стрелки меняют порядок воспроизведения.": ["Drop images and videos here or choose files. Use the arrows to reorder them.","Déposez des images et vidéos ou choisissez des fichiers. Utilisez les flèches pour modifier l’ordre.","Arrastra imágenes y vídeos o elige archivos. Usa las flechas para cambiar el orden.","拖入图片和视频或选择文件。使用箭头调整顺序。","اسحب الصور والفيديو هنا أو اختر ملفات. استخدم الأسهم لتعديل الترتيب."],
  "Добавить файлы…": ["Add files…","Ajouter des fichiers…","Añadir archivos…","添加文件…","إضافة ملفات…"],
  "Фото, с": ["Photo, s","Photo, s","Foto, s","照片（秒）","الصورة، ث"],
  "Для всех фото": ["Apply to all photos","Pour toutes les photos","Para todas las fotos","应用到所有照片","لكل الصور"],
  "Создать слой": ["Create layer","Créer le calque","Crear capa","创建图层","إنشاء طبقة"],
  "Чтение файлов…": ["Reading files…","Lecture des fichiers…","Leyendo archivos…","正在读取文件…","جارٍ قراءة الملفات…"],
  "файлов": ["files","fichiers","archivos","个文件","ملفات"],
  "Длительность, с": ["Duration, s","Durée, s","Duración, s","时长（秒）","المدة، ث"],
  "Выше": ["Move up","Monter","Subir","上移","تحريك لأعلى"],
  "Ниже": ["Move down","Descendre","Bajar","下移","تحريك لأسفل"],
  "Удалить из списка": ["Remove from list","Retirer de la liste","Quitar de la lista","从列表移除","إزالة من القائمة"],
  "Длительность видео": ["Video duration","Durée de la vidéo","Duración del vídeo","视频时长","مدة الفيديو"],
  "Камера или карта захвата": ["Camera or capture card","Caméra ou carte d’acquisition","Cámara o capturadora","摄像头或采集卡","كاميرا أو بطاقة التقاط"],
  "Подключите веб-камеру или USB-карту захвата. После разрешения доступа в списке появятся названия устройств.": ["Connect a webcam or USB capture card. Allow access to see device names.","Branchez une caméra ou une carte USB. Autorisez l’accès pour afficher les noms des appareils.","Conecta una cámara o capturadora USB. Permite el acceso para ver los nombres de los dispositivos.","连接网络摄像头或 USB 采集卡。授权后将显示设备名称。","صِل الكاميرا أو بطاقة التقاط USB واسمح بالوصول لرؤية أسماء الأجهزة."],
  "Виртуальная камера OBS": ["OBS Virtual Camera","Caméra virtuelle OBS","Cámara virtual de OBS","OBS 虚拟摄像头","كاميرا OBS الافتراضية"],
  "В OBS Studio выберите сцену и нажмите «Запустить виртуальную камеру». Обновите список устройств и выберите OBS Virtual Camera.": ["In OBS Studio, select a scene and click Start Virtual Camera. Refresh the list and choose OBS Virtual Camera.","Dans OBS Studio, choisissez la scène et démarrez la caméra virtuelle. Actualisez la liste et choisissez OBS Virtual Camera.","Elige una escena en OBS Studio e inicia la cámara virtual. Actualiza la lista y elige OBS Virtual Camera.","在 OBS Studio 中选择场景并启动虚拟摄像头。刷新列表并选择 OBS Virtual Camera。","اختر مشهدًا في OBS Studio وشغّل الكاميرا الافتراضية. حدّث القائمة واختر OBS Virtual Camera."],
  "Захват монитора": ["Display capture","Capture d’écran","Captura de pantalla","显示器采集","التقاط الشاشة"],
  "В системном окне выберите монитор. Если возможно, используйте отдельный экран, чтобы не получить повторяющееся изображение пульта.": ["Select a monitor in the system dialog. Use a separate screen to avoid a repeating image of the console.","Choisissez un moniteur dans la boîte de dialogue système. Utilisez un autre écran pour éviter un effet de miroir.","Elige un monitor en la ventana del sistema. Usa otra pantalla para evitar que se repita la imagen del panel.","在系统窗口中选择显示器。请尽量使用独立屏幕，避免重复显示控制台画面。","اختر شاشة في نافذة النظام. استخدم شاشة أخرى لتجنّب تكرار صورة لوحة التحكّم."],
  "Захват окна": ["Window capture","Capture de fenêtre","Captura de ventana","窗口采集","التقاط نافذة"],
  "В системном окне выберите нужное приложение. Некоторые программы при сворачивании перестают обновлять изображение.": ["Select an app in the system dialog. Some apps stop updating when minimized.","Choisissez l’application dans la fenêtre système. Certaines applications suspendent l’affichage une fois réduites.","Elige la aplicación en la ventana del sistema. Algunas dejan de actualizar la imagen al minimizarse.","在系统窗口中选择应用。部分应用最小化后会停止更新画面。","اختر التطبيق في نافذة النظام. بعض التطبيقات تتوقف عن تحديث الصورة عند تصغيرها."],
  "Захват игры": ["Game capture","Capture de jeu","Captura de juego","游戏采集","التقاط لعبة"],
  "Включите в игре оконный режим без рамки. Выберите окно игры или весь монитор. Для отдельного захвата игры в OBS используйте виртуальную камеру.": ["Run the game in borderless windowed mode. Select the game window or entire screen. For dedicated capture in OBS, use its virtual camera.","Passez en mode fenêtré sans bordure. Choisissez la fenêtre du jeu ou tout l’écran. Dans OBS, utilisez la caméra virtuelle pour capturer uniquement le jeu.","Usa el modo ventana sin bordes. Elige la ventana del juego o toda la pantalla. Para capturar solo el juego en OBS usa la cámara virtual.","将游戏切换到无边框窗口模式。选择游戏窗口或整个屏幕。如需在 OBS 中单独采集游戏，请使用虚拟摄像头。","شغّل اللعبة في نافذة بلا حدود. اختر نافذة اللعبة أو الشاشة بالكامل. لالتقاط اللعبة فقط في OBS استخدم الكاميرا الافتراضية."],
  "Захват браузера": ["Browser capture","Capture de navigateur","Captura del navegador","浏览器采集","التقاط المتصفّح"],
  "Выберите окно браузера. Если программа предлагает вкладки, можно выбрать одну вкладку. Для отдельной вкладки в настольной версии откройте её в собственном окне.": ["Choose a browser window or a tab if available. On desktop, open the desired tab in its own window.","Choisissez la fenêtre du navigateur ou un onglet si possible. Sur ordinateur, ouvrez cet onglet dans une fenêtre séparée.","Elige la ventana del navegador o una pestaña si está disponible. En el escritorio, abre la pestaña en su propia ventana.","选择浏览器窗口或可选的标签页。桌面版请将所需的标签页移到单独的窗口。","اختر نافذة المتصفح أو علامة تبويب إن أمكن. في نسخة سطح المكتب افتح علامة التبويب في نافذة منفصلة."],
  "Доступ не предоставлен. Выберите источник ещё раз или проверьте разрешения Windows и приложения.": ["Access denied. Select the source again or check Windows and app permissions.","Accès refusé. Sélectionnez à nouveau la source ou vérifiez les autorisations Windows et de l’application.","Acceso denegado. Vuelve a elegir la fuente o comprueba los permisos de Windows y la aplicación.","访问被拒绝。请重新选择素材或检查 Windows 和应用权限。","رُفض الوصول. اختر المصدر من جديد أو تحقّق من أذونات Windows والتطبيق."],
  "Нет доступного видеоисточника. Проверьте подключение и обновите список.": ["No video source available. Check the connection and refresh the list.","Aucune source vidéo disponible. Vérifiez la connexion et actualisez la liste.","No hay fuentes de vídeo. Comprueba la conexión y actualiza la lista.","无可用视频源。请检查连接并刷新列表。","لا يوجد مصدر فيديو متاح. تحقّق من الاتصال وحدّث القائمة."],
  "Устройство занято или источник недоступен. Закройте другие программы захвата и повторите попытку.": ["Device busy or source unavailable. Close other capture apps and try again.","Périphérique occupé ou source indisponible. Fermez les autres logiciels de capture et réessayez.","Dispositivo ocupado o fuente no disponible. Cierra otros programas de captura e inténtalo de nuevo.","设备忙或视频源不可用。关闭其他采集应用后重试。","الجهاز مشغول أو المصدر غير متاح. أغلق برامج الالتقاط الأخرى وأعد المحاولة."],
  "Выбранное устройство больше недоступно. Обновите список.": ["Device no longer available. Refresh the list.","Appareil indisponible. Actualisez la liste.","Dispositivo ya no disponible. Actualiza la lista.","所选设备已不可用。请刷新列表。","الجهاز لم يعد متاحًا. حدّث القائمة."],
  "Выбор прерван. Можно повторить попытку.": ["Selection interrupted. Try again.","Sélection interrompue. Réessayez.","Selección interrumpida. Inténtalo de nuevo.","选择已中断，请重试。","توقّف الاختيار. أعد المحاولة."],
  "Верните фокус окну ReArena и повторите выбор.": ["Focus the ReArena window and try again.","Revenez à la fenêtre ReArena et réessayez.","Vuelve a la ventana de ReArena e inténtalo de nuevo.","请返回 ReArena 窗口重试。","عُد إلى نافذة ReArena وأعد المحاولة."],
  "В этом окне недоступен доступ к камере.": ["Camera access unavailable in this window.","Accès à la caméra indisponible dans cette fenêtre.","Esta ventana no puede acceder a la cámara.","此窗口无法访问摄像头。","الكاميرا غير متاحة في هذه النافذة."],
  "Системный захват недоступен. Попробуйте виртуальную камеру OBS.": ["System capture unavailable. Try OBS Virtual Camera.","Capture système indisponible. Essayez la caméra virtuelle OBS.","Captura del sistema no disponible. Prueba la cámara virtual de OBS.","系统采集不可用。请尝试 OBS 虚拟摄像头。","التقاط النظام غير متاح. جرّب كاميرا OBS الافتراضية."],
  "Видеоисточник": ["Video source","Source vidéo","Fuente de vídeo","视频源","مصدر الفيديو"],
  "Круглая маска": ["Circular mask","Masque circulaire","Máscara circular","圆形蒙版","قناع دائري"],
  "Для предпросмотра выберите источник. Запрашивается только видео.": ["Choose a source to preview. Video only.","Choisissez une source pour l’aperçu. Vidéo uniquement.","Elige una fuente para la vista previa. Solo vídeo.","选择视频源进行预览。仅请求视频。","اختر مصدرًا للمعاينة. يُطلب الفيديو فقط."],
  "Выбрать источник": ["Choose source","Choisir la source","Elegir fuente","选择素材","اختيار المصدر"],
  "Устройство по умолчанию": ["Default device","Périphérique par défaut","Dispositivo predeterminado","默认设备","الجهاز الافتراضي"],
  "OBS Virtual Camera не найдена. Запустите её в OBS и обновите список.": ["OBS Virtual Camera not found. Start it in OBS and refresh the list.","Caméra virtuelle introuvable. Démarrez-la dans OBS et actualisez la liste.","No se encontró la cámara virtual. Iníciala en OBS y actualiza la lista.","找不到 OBS 虚拟摄像头。请在 OBS 中启动并刷新列表。","لم يُعثر على الكاميرا الافتراضية. شغّلها في OBS وحدّث القائمة."],
  "Список недоступен. Попробуйте подключить устройство по умолчанию.": ["List unavailable. Try the default device.","Liste indisponible. Essayez le périphérique par défaut.","Lista no disponible. Prueba el dispositivo predeterminado.","列表不可用。请尝试默认设备。","القائمة غير متاحة. جرّب الجهاز الافتراضي."],
  "Нажмите «Подключить» для проверки выбранного устройства.": ["Click Connect to test the device.","Cliquez sur Connecter pour tester le périphérique.","Pulsa Conectar para probar el dispositivo.","单击连接测试设备。","اضغط على اتصال لاختبار الجهاز."],
  "Не удалось запустить видео. Подключите устройство повторно.": ["Could not start video. Reconnect the device.","Impossible de démarrer la vidéo. Reconnectez l’appareil.","No se pudo iniciar el vídeo. Vuelve a conectar el dispositivo.","无法启动视频。请重新连接设备。","تعذّر بدء الفيديو. أعد توصيل الجهاز."],
  "Ожидаем разрешения и первый кадр…": ["Waiting for permission and the first frame…","En attente de l’autorisation et de la première image…","Esperando permiso y el primer fotograma…","正在等待授权和第一帧…","في انتظار الإذن والإطار الأول…"],
  "Захват остановлен. Выберите источник заново.": ["Capture stopped. Select the source again.","Capture arrêtée. Choisissez à nouveau la source.","Captura detenida. Vuelve a elegir la fuente.","采集已停止，请重新选择视频源。","توقّف الالتقاط. اختر المصدر مجددًا."],
  "Используется другая камера. Для OBS выберите OBS Virtual Camera.": ["Another camera is active. For OBS, select OBS Virtual Camera.","Une autre caméra est active. Choisissez OBS Virtual Camera pour OBS.","Hay otra cámara activa. Para OBS elige OBS Virtual Camera.","当前使用其他摄像头。请为 OBS 选择 OBS Virtual Camera。","كاميرا أخرى قيد الاستخدام. اختر OBS Virtual Camera لتشغيل OBS."],
  "Нет изображения. Проверьте источник и повторите попытку.": ["No image. Check the source and try again.","Aucune image. Vérifiez la source et réessayez.","No hay imagen. Comprueba la fuente e inténtalo de nuevo.","没有图像。请检查视频源并重试。","لا توجد صورة. تحقّق من المصدر وأعد المحاولة."],
  "Звук · локальный микшер": ["Audio · local mixer","Audio · mixeur local","Audio · mezclador local","音频 · 本地混音器","الصوت · مزج محلي"],
  "Выберите устройство или поделитесь вкладкой, окном или экраном со звуком. Для приложения доступность звука зависит от системного диалога.": ["Choose a device or share a tab, window or screen with audio. App audio depends on the system dialog.","Choisissez un périphérique ou partagez un onglet, une fenêtre ou un écran avec le son. L’audio des applications dépend du système.","Elige un dispositivo o comparte una pestaña, ventana o pantalla con sonido. El audio de aplicaciones depende del sistema.","选择设备或共享含音频的标签页、窗口或屏幕。应用程序音频取决于系统对话框。","اختر جهازًا أو شارك علامة تبويب أو نافذة أو شاشة مع الصوت. إتاحة صوت التطبيق تعتمد على خيارات النظام."],
  "Аудиовход": ["Audio input","Entrée audio","Entrada de audio","音频输入","مدخل الصوت"],
  "Вход по умолчанию": ["Default input","Entrée par défaut","Entrada predeterminada","默认输入","المدخل الافتراضي"],
  "Микрофон": ["Microphone","Micro","Micrófono","麦克风","الميكروفون"],
  "Звук ПК": ["PC audio","Son du PC","Audio del PC","电脑音频","صوت الحاسوب"],
  "Прослушивание идёт через аудиовыход пульта. Для микрофона используйте наушники. Источники действуют до отключения или смены проекта. По сети звук не передаётся.": ["Monitor through the console audio output. Use headphones with the microphone. Sources stay active until disconnected or the project changes. Audio is not sent over the network.","Écoute sur la sortie audio de la régie. Utilisez un casque avec le micro. Les sources restent actives jusqu’à la déconnexion ou au changement de projet. Aucun son sur le réseau.","Escucha por la salida del panel. Usa auriculares con el micrófono. Las fuentes permanecen activas hasta desconectarlas o cambiar de proyecto. El audio no se envía por la red.","通过控制台音频输出监听。使用麦克风时请戴耳机。断开或切换项目前，音频源保持活动。音频不会通过网络发送。","تتم المراقبة عبر مخرج صوت لوحة التحكّم. استخدم سماعات الرأس مع الميكروفون. تبقى المصادر نشطة حتى فصلها أو تغيير المشروع. لا يُرسل الصوت عبر الشبكة."],
  "Громкость": ["Volume","Volume","Volumen","音量","مستوى الصوت"],
  "Слышать": ["Monitor","Écouter","Escuchar","监听","استماع"],
  "Звук не выбран или недоступен. Выберите вкладку с передачей звука.": ["No audio available. Choose a tab with audio sharing enabled.","Son indisponible. Choisissez un onglet avec partage du son.","No hay audio. Elige una pestaña que comparta el sonido.","未选择音频或音频不可用。请选择启用音频共享的标签页。","الصوت غير متاح. اختر علامة تبويب تشارك الصوت."],
  "Добавление отменено": ["Addition cancelled","Ajout annulé","Se canceló la adición","已取消添加","أُلغيت الإضافة"],
  "Не удалось декодировать файл": ["Could not decode file","Impossible de décoder le fichier","No se pudo decodificar el archivo","无法解码文件","تعذّر فك ترميز الملف"],
  "Текстовый файл больше 1 МБ": ["Text file exceeds 1 MB","Le fichier texte dépasse 1 Mo","El archivo de texto supera 1 MB","文本文件超过 1 MB","ملف النص يتجاوز 1 ميغابايت"],
  "Размер документа превышает 256 МБ": ["Document exceeds 256 MB","Le document dépasse 256 Mo","El documento supera los 256 MB","文档超过 256 MB","المستند يتجاوز 256 ميغابايت"],
  "Не удалось преобразовать документ": ["Document conversion failed","Échec de conversion du document","Error al convertir el documento","文档转换失败","تعذّر تحويل المستند"],
  "Нет страниц для показа": ["No pages to display","Aucune page à afficher","No hay páginas que mostrar","没有可显示的页面","لا توجد صفحات للعرض"],
  "Подготовка материалов…": ["Preparing assets…","Préparation des ressources…","Preparando materiales…","正在准备素材…","جارٍ تحضير المواد…"],
  "Эфир изменился. Выберите источник заново.": ["Live output changed. Select the source again.","Le direct a changé. Sélectionnez à nouveau la source.","La emisión ha cambiado. Elige la fuente de nuevo.","直播已更改。请重新选择素材。","تغيّر البث. اختر المصدر من جديد."],
  "Новые видео ждут запуска": ["Start new videos manually","Démarrer les vidéos manuellement","Iniciar vídeos manualmente","手动启动新视频","تشغيل الفيديوهات الجديدة يدويًا"],
  "‹ Слайд": ["‹ Slide","‹ Diapo","‹ Diapositiva","‹ 幻灯片","الشريحة السابقة"],
  "Слайд ›": ["Slide ›","Diapo ›","Diapositiva ›","幻灯片 ›","الشريحة التالية"],
  "Добавить источник": ["Add source","Ajouter une source","Añadir fuente","添加素材","إضافة مصدر"],
  "Не удалось открыть проект. Проверьте файл .arena": ["Could not open project. Check the .arena file.","Impossible d’ouvrir le projet. Vérifiez le fichier .arena.","No se pudo abrir el proyecto. Comprueba el archivo .arena.","无法打开项目。请检查 .arena 文件。","تعذّر فتح المشروع. تحقّق من ملف ‎.arena"],
  "Не удалось прочитать": ["Could not read","Lecture impossible","No se pudo leer","无法读取","تعذّرت قراءة"],
  "Не удалось декодировать": ["Could not decode","Décodage impossible","No se pudo decodificar","无法解码","تعذّر فك الترميز"],
  "Мониторы Windows": ["Windows displays","Écrans Windows","Monitores de Windows","Windows 显示器","شاشات Windows"],
  "Панель": ["Panel","Panneau","Panel","面板","اللوحة"],
  "После выхода": ["After exit","Après sortie","Tras salir","退场后","بعد الخروج"],
  "Выход (экран)": ["Output","Sortie","Salida","输出","مخرج"],
  "Закрыть проект без сохранения?": ["Close the project without saving?","Fermer le projet sans enregistrer ?","¿Cerrar el proyecto sin guardar?","关闭项目而不保存？","هل تريد إغلاق المشروع دون حفظ؟"],
  "Удалить сцену и её шаги из сценария?": ["Delete the scene and its rundown cues?","Supprimer la scène et ses étapes du conducteur ?","¿Eliminar la escena y sus pasos de la escaleta?","删除场景及其在流程表中的所有步骤？","هل تريد حذف المشهد وخطواته من تسلسل العرض؟"],
  "Удалить экран со слоями?": ["Delete the screen and its layers?","Supprimer l’écran et ses calques ?","¿Eliminar la pantalla y sus capas?","删除屏幕及其图层？","هل تريد حذف الشاشة وطبقاتها؟"],
  "Показ закроет пульт на этом мониторе. Для возврата нажмите Esc. Продолжить?": ["The show will cover the console on this monitor. Press Esc to return. Continue?","Le spectacle masquera la régie sur cet écran. Échap pour revenir. Continuer ?","La emisión ocultará el panel en esta pantalla. Pulsa Esc para volver. ¿Continuar?","播放画面将覆盖此显示器上的控制台。按 Esc 返回。继续吗？","سيحجب العرض لوحة التحكّم على هذه الشاشة. اضغط Esc للعودة. هل تريد المتابعة؟"],
  "Показ закроет пульт. Для возврата нажмите Esc. Продолжить?": ["The show will cover the console. Press Esc to return. Continue?","Le spectacle masquera la régie. Échap pour revenir. Continuer ?","La emisión ocultará el panel. Pulsa Esc para volver. ¿Continuar?","播放画面将覆盖控制台。按 Esc 返回。继续吗？","سيحجب العرض لوحة التحكّم. اضغط Esc للعودة. هل تريد المتابعة؟"],
  "Скопировать адрес пульта": ["Copy remote URL","Copier le lien de la télécommande","Copiar enlace de control","复制遥控地址","نسخ رابط لوحة التحكّم"]
 }
 merge(extra)
 const protectedUI = [
  'canvas','svg','script','style','[contenteditable]','[translate=no]',
  '.startmenu [data-act=edit]','.item span','.tl-clip span','.tl-name',
  '[data-act^="screen "]','[data-act^="scene "]','[data-act^="layer "]',
  '.show section .row > span','.ov-output option','.ov-layer option:not([value="-1"])','.ov-area b','.ov-targets',
  '.map-area','.sequence-files span','.channels h3','#sequence','#display',
  '.comment-pin','#live-controls span','.display-map button[title] > b',
  '.classic-language','[data-locale-skip]'
 ].join(',')
 const meta = ['aria-label','title','placeholder']
 const originals = new WeakMap()
 let lang, index, initialized = false
 function resolve(text) {
  if (lang === 'ru') return text
  const key = normalize(text)
  const lookup = k => labels[k]?.[index] ?? k
  let value = lookup(key)
  if (value === key) {
   // Keep dynamic suffixes verbatim (scene names may equal a UI label).
   const prefix = key.match(/^(Эфир|В эфире|Подготовка|Обзор сцены|Адреса сервера в сети|Связанные экраны)( · | \/ )/)
   if (key==='Эфир · Чёрный экран') return lookup('Эфир')+' · '+lookup('Чёрный экран')
   if (prefix && !/^Эфир · .+ Подготовка · /.test(key)) return text.replace(prefix[1],lookup(prefix[1]))
   if (/^Выход \d+ · /.test(key)) return text.replace('Выход',lookup('Выход (экран)'))
   if (/^(Не удалось прочитать|Не удалось декодировать) /.test(key))
    return text.replace(/Не удалось (прочитать|декодировать)/,lookup)
   if (key.startsWith('Эфир ·') && key.includes('Подготовка ·'))
    return text.replace(/чёрный экран|ошибка медиа|[А-Яа-яЁё]+/g,lookup)
   value = key.replace(/^(＋\s+)?(.+?)(\s+(?:F1|↗))?$/,(_,left='',body,right='') => {
    if (labels[body]) return left + lookup(body) + right
    return left + body.split(/(\s*·\s*|\s+\/\s+|\s+Shift ×)/).map(bit => {
     if (labels[bit]) return lookup(bit)
     return bit.replace(/^(?=Выход \d)Выход/,lookup('Выход (экран)'))
       .replace(/^(Экран|Слайд|Ключ|Простой|Масштаб|Панель|Сцена|Монитор|Назначение выхода|Ошибка сервера)(?=\s+\d)/,lookup)
       .replace(/(?<=\d\s)(мс|файлов)$/,lookup).replace(/^шаг /,lookup('шаг')+' ')
       .replace(/(?<=\d\s)с$/,lookup('с')).replace(/\d+ из \d+/,s=>s.replace('из',lookup('из')))
    }).join('') + right
   })
  }
  return value === key ? text : text.replace(/\S(?:[\s\S]*\S)?/,()=>value)
 }
 function localize(node, attr='') {
  const value = attr ? node.getAttribute(attr) : node.data
  if (!value) return
  const saved = originals.get(node)?.[attr]
  const source = saved?.last === value ? saved.source : value
  if (!/[А-Яа-яЁё]/.test(source)) return
  const el = attr ? node : node.parentElement
  if (!el || el.closest(protectedUI) || (!attr && el.tagName==='TEXTAREA')) return
  if (el.tagName==='OPTION' && !el.matches('[value=""],[value=linear],[value=bezier],[value=hold],[value=clear],[value=delete],[value=save],[value=load],[value=grid],[value=clock],#monitor option,[data-field="l.mask"] option,.ov-layer option[value="-1"]')) return
  const translated = resolve(source)
  if (translated === value) return
  let entry = originals.get(node)
  if (!entry) originals.set(node,entry=Object.create(null))
  entry[attr] = {source,last:translated}
  if (attr) node.setAttribute(attr,translated)
  else node.data = translated
 }
 function switcher(header) {
  if (header.querySelector('.classic-language')) return
  const select = document.createElement('select')
  select.className = 'classic-language'
  select.translate = false
  for (const [code,name] of Object.entries(languages)) {
   const option = new Option(name,code)
   option.lang = code
   option.dir = code === 'ar' ? 'rtl' : 'ltr'
   select.add(option)
  }
  select.addEventListener('change',e=>{ e.stopPropagation(); setLang(select.value) })
  select.addEventListener('input',e=>e.stopPropagation())
  select.addEventListener('keydown',e=>e.stopPropagation())
  header.append(select)
  updateSelector(select)
 }
 function updateSelector(select) {
  select.value = lang
  select.title = resolve('Язык')
  select.setAttribute('aria-label',select.title)
 }
 function visit(root) {
  if (root.nodeType === 3) { localize(root); return }
  if (root.nodeType !== 1) return
  const walker = document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
   acceptNode(node) {
    if (node.nodeType===3) return NodeFilter.FILTER_ACCEPT
    if (['svg','script','style','canvas'].includes(node.localName)) return NodeFilter.FILTER_REJECT
    return NodeFilter.FILTER_ACCEPT
   }
  })
  let current = root
  do {
   if (current.nodeType === 3) localize(current)
   else {
    if (current.localName==='header' && current.parentElement?.localName==='main') switcher(current)
    for (const attr of meta) if (current.hasAttribute(attr)) localize(current,attr)
   }
  } while ((current=walker.nextNode()))
 }
 // No animation loop, polling, class/style observers or characterData observer.
 // textContent/innerHTML changes arrive as added nodes. Ignore per-frame clock updates.
 const observer = new MutationObserver(records=>{
  for (const r of records) {
   if (!r.target.isConnected) continue
   if (r.type==='attributes') {if(lang!=='ru') localize(r.target,r.attributeName); continue}
   if (lang==='ru' && r.target.localName!=='main' && r.target!==document.body) continue
   if (r.target.id==='clock' || r.target.id==='count') continue
   for (const node of r.addedNodes) if (node.isConnected) visit(node)
  }
 })
 function refresh() {
  if (!document.body) return
  observer.disconnect()
  visit(document.body)
  document.querySelectorAll('.classic-language').forEach(updateSelector)
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:meta})
 }
 function setLang(code) {
  if (!codes.includes(code) || (initialized && lang===code)) return
  lang = code
  index = codes.indexOf(code)-1
  document.documentElement.lang = lang
  try { localStorage.setItem('rearenaLanguage',lang) } catch {}
  refresh()
  if (initialized || window.rearena?.lang !== lang)
   window.ipc?.postMessage(JSON.stringify({type:'language',lang}))
  initialized = true
 }
 window.rearenaSetLanguage = setLang
 // Keep the host's blocking confirmation and return value for known commands.
 for (const method of ['alert','confirm']) {
  const nativeDialog=window[method].bind(window)
  window[method]=message=>nativeDialog(typeof message==='string' && Object.hasOwn(extra,message) ? resolve(message) : message)
 }
 function start() {
  let saved
  try { saved=localStorage.getItem('rearenaLanguage') } catch {}
  const code=[lang,window.rearena?.lang,window.rearena?.language,query.get('lang'),saved,'ru'].find(s=>codes.includes(s))
  if (initialized) refresh()
  else setLang(code)
  fetch('/locales.json?admin='+encodeURIComponent(query.get('admin')),{cache:'no-store'}).then(response=>{
   if (!response.ok) throw Error(response.status)
   return response.json()
  }).then(messages=>{merge(messages);merge(extra);refresh()})
    .catch(()=>console.warn('ReArena language resources unavailable'))
 }
 if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',start,{once:true})
 else start()
})()
