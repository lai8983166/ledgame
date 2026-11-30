// Keep the newly introduced controls available in every supported language.
const copy = {
  'zh-CN': ['上标题字号','下标题字号','返回首页倒计时（秒）','此项必填','请输入 {min}～{max} 的整数','请输入 {min}～{max} 个字符','退出密码需为4～12位数字','关卡列表','共 {count} 关，已选第 {selected} 关','所选关卡配置','未保存的修改','是否保存当前修改？','保存并离开','不保存并离开','继续编辑','时长（秒）','步长必须是正整数','场地宽度和高度需为1～50的整数'],
  'en-US': ['Top title font size','Bottom title font size','Return-to-home timeout (seconds)','This field is required','Enter an integer from {min} to {max}','Enter {min} to {max} characters','The exit password must contain 4 to 12 digits','Levels','{count} levels · selected level {selected}','Selected level configuration','Unsaved changes','Save the current changes?','Save and leave','Leave without saving','Keep editing','Duration (seconds)','Step must be a positive integer','Field width and height must be integers from 1 to 50'],
  'es-ES': ['Tamaño del título superior','Tamaño del título inferior','Tiempo para volver al inicio (segundos)','Este campo es obligatorio','Introduce un entero entre {min} y {max}','Introduce entre {min} y {max} caracteres','La contraseña debe tener de 4 a 12 dígitos','Niveles','{count} niveles · seleccionado: {selected}','Configuración del nivel seleccionado','Cambios sin guardar','¿Guardar los cambios actuales?','Guardar y salir','Salir sin guardar','Seguir editando','Duración (segundos)','El paso debe ser un entero positivo','El ancho y el alto deben ser enteros entre 1 y 50'],
  'pt-PT': ['Tamanho do título superior','Tamanho do título inferior','Tempo para voltar ao início (segundos)','Este campo é obrigatório','Introduza um inteiro entre {min} e {max}','Introduza entre {min} e {max} caracteres','A palavra-passe deve ter 4 a 12 dígitos','Níveis','{count} níveis · selecionado: {selected}','Configuração do nível selecionado','Alterações não guardadas','Guardar as alterações atuais?','Guardar e sair','Sair sem guardar','Continuar a editar','Duração (segundos)','O passo deve ser um inteiro positivo','A largura e a altura devem ser inteiros entre 1 e 50'],
  'fr-FR': ['Taille du titre supérieur','Taille du titre inférieur','Délai de retour à l’accueil (secondes)','Ce champ est obligatoire','Saisissez un entier de {min} à {max}','Saisissez de {min} à {max} caractères','Le mot de passe doit contenir 4 à 12 chiffres','Niveaux','{count} niveaux · niveau sélectionné : {selected}','Configuration du niveau sélectionné','Modifications non enregistrées','Enregistrer les modifications actuelles ?','Enregistrer et quitter','Quitter sans enregistrer','Continuer à modifier','Durée (secondes)','Le pas doit être un entier positif','La largeur et la hauteur doivent être des entiers de 1 à 50'],
  'de-DE': ['Schriftgröße des oberen Titels','Schriftgröße des unteren Titels','Rückkehr zur Startseite (Sekunden)','Dieses Feld ist erforderlich','Ganze Zahl von {min} bis {max} eingeben','{min} bis {max} Zeichen eingeben','Das Passwort muss 4 bis 12 Ziffern enthalten','Level','{count} Level · Level {selected} ausgewählt','Konfiguration des ausgewählten Levels','Ungespeicherte Änderungen','Aktuelle Änderungen speichern?','Speichern und verlassen','Ohne Speichern verlassen','Weiter bearbeiten','Dauer (Sekunden)','Die Schrittweite muss eine positive ganze Zahl sein','Breite und Höhe müssen ganze Zahlen von 1 bis 50 sein'],
  'pl-PL': ['Rozmiar górnego tytułu','Rozmiar dolnego tytułu','Powrót do strony głównej (sekundy)','To pole jest wymagane','Wpisz liczbę całkowitą od {min} do {max}','Wpisz od {min} do {max} znaków','Hasło musi zawierać od 4 do 12 cyfr','Poziomy','Liczba poziomów: {count} · wybrano: {selected}','Konfiguracja wybranego poziomu','Niezapisane zmiany','Zapisać bieżące zmiany?','Zapisz i wyjdź','Wyjdź bez zapisywania','Kontynuuj edycję','Czas (sekundy)','Krok musi być dodatnią liczbą całkowitą','Szerokość i wysokość muszą być liczbami całkowitymi od 1 do 50'],
  'ru-RU': ['Размер верхнего заголовка','Размер нижнего заголовка','Возврат на главную (секунды)','Обязательное поле','Введите целое число от {min} до {max}','Введите от {min} до {max} символов','Пароль должен содержать от 4 до 12 цифр','Уровни','Всего уровней: {count} · выбран: {selected}','Настройки выбранного уровня','Несохранённые изменения','Сохранить текущие изменения?','Сохранить и выйти','Выйти без сохранения','Продолжить редактирование','Длительность (секунды)','Шаг должен быть положительным целым числом','Ширина и высота должны быть целыми числами от 1 до 50'],
  'vi-VN': ['Cỡ chữ tiêu đề trên','Cỡ chữ tiêu đề dưới','Thời gian về trang chủ (giây)','Trường này là bắt buộc','Nhập số nguyên từ {min} đến {max}','Nhập từ {min} đến {max} ký tự','Mật khẩu phải có từ 4 đến 12 chữ số','Các màn','{count} màn · đang chọn màn {selected}','Cấu hình màn đã chọn','Thay đổi chưa lưu','Lưu các thay đổi hiện tại?','Lưu và rời đi','Rời đi không lưu','Tiếp tục chỉnh sửa','Thời lượng (giây)','Bước phải là số nguyên dương','Chiều rộng và chiều cao phải là số nguyên từ 1 đến 50'],
  'it-IT': ['Dimensione titolo superiore','Dimensione titolo inferiore','Ritorno alla pagina iniziale (secondi)','Questo campo è obbligatorio','Inserisci un intero da {min} a {max}','Inserisci da {min} a {max} caratteri','La password deve contenere da 4 a 12 cifre','Livelli','{count} livelli · selezionato: {selected}','Configurazione del livello selezionato','Modifiche non salvate','Salvare le modifiche attuali?','Salva ed esci','Esci senza salvare','Continua a modificare','Durata (secondi)','Il passo deve essere un intero positivo','Larghezza e altezza devono essere interi da 1 a 50'],
  'cs-CZ': ['Velikost horního nadpisu','Velikost dolního nadpisu','Návrat na úvodní stránku (sekundy)','Toto pole je povinné','Zadejte celé číslo od {min} do {max}','Zadejte {min} až {max} znaků','Heslo musí obsahovat 4 až 12 číslic','Úrovně','Počet úrovní: {count} · vybraná: {selected}','Nastavení vybrané úrovně','Neuložené změny','Uložit aktuální změny?','Uložit a odejít','Odejít bez uložení','Pokračovat v úpravách','Doba (sekundy)','Krok musí být kladné celé číslo','Šířka a výška musí být celá čísla od 1 do 50'],
  'ko-KR': ['위 제목 글자 크기','아래 제목 글자 크기','홈 복귀 대기 시간(초)','필수 항목입니다','{min}~{max} 사이의 정수를 입력하세요','{min}~{max}자를 입력하세요','종료 비밀번호는 4~12자리 숫자여야 합니다','레벨 목록','총 {count}개 · 선택한 레벨 {selected}','선택한 레벨 설정','저장하지 않은 변경 사항','현재 변경 사항을 저장할까요?','저장하고 나가기','저장하지 않고 나가기','계속 편집','시간(초)','간격은 양의 정수여야 합니다','너비와 높이는 1~50 사이의 정수여야 합니다'],
  'ro-RO': ['Mărimea titlului de sus','Mărimea titlului de jos','Revenire la pagina principală (secunde)','Acest câmp este obligatoriu','Introduceți un întreg de la {min} la {max}','Introduceți între {min} și {max} caractere','Parola trebuie să conțină între 4 și 12 cifre','Niveluri','{count} niveluri · selectat: {selected}','Configurarea nivelului selectat','Modificări nesalvate','Salvați modificările curente?','Salvează și ieși','Ieși fără salvare','Continuă editarea','Durată (secunde)','Pasul trebuie să fie un întreg pozitiv','Lățimea și înălțimea trebuie să fie întregi de la 1 la 50'],
  'ar-SA': ['حجم خط العنوان العلوي','حجم خط العنوان السفلي','مهلة العودة للرئيسية (ثوانٍ)','هذا الحقل مطلوب','أدخل عددًا صحيحًا من {min} إلى {max}','أدخل من {min} إلى {max} حرفًا','يجب أن تتكون كلمة المرور من 4 إلى 12 رقمًا','المستويات','{count} مستويات · المستوى المحدد {selected}','إعدادات المستوى المحدد','تغييرات غير محفوظة','هل تريد حفظ التغييرات الحالية؟','حفظ ومغادرة','مغادرة دون حفظ','متابعة التحرير','المدة (ثوانٍ)','يجب أن تكون الخطوة عددًا صحيحًا موجبًا','يجب أن يكون العرض والارتفاع عددين صحيحين من 1 إلى 50'],
};
const subtitleStyleLabels = {
  'zh-CN': ['下标题样式', '霓虹断层', '钛金熔铸', '绿磷终端'],
  'en-US': ['Bottom title style', 'Neon glitch', 'Titanium gold', 'Green phosphor terminal'],
  'es-ES': ['Estilo del título inferior', 'Glitch de neón', 'Oro de titanio', 'Terminal de fósforo verde'],
  'pt-PT': ['Estilo do título inferior', 'Falha néon', 'Titânio dourado', 'Terminal de fósforo verde'],
  'fr-FR': ['Style du titre inférieur', 'Néon décalé', 'Titane doré', 'Terminal au phosphore vert'],
  'de-DE': ['Stil des unteren Titels', 'Neon-Glitch', 'Titangold', 'Grünphosphor-Terminal'],
  'pl-PL': ['Styl dolnego tytułu', 'Neonowe zakłócenia', 'Tytanowe złoto', 'Zielony terminal fosforowy'],
  'ru-RU': ['Стиль нижнего заголовка', 'Неоновый глитч', 'Золотой титан', 'Зелёный люминофор'],
  'vi-VN': ['Kiểu tiêu đề dưới', 'Nhiễu neon', 'Titan ánh vàng', 'Màn hình phốt pho xanh'],
  'it-IT': ['Stile del titolo inferiore', 'Glitch al neon', 'Titanio dorato', 'Terminale al fosforo verde'],
  'cs-CZ': ['Styl dolního nadpisu', 'Neonová porucha', 'Zlatý titan', 'Zelený fosforový terminál'],
  'ko-KR': ['아래 제목 스타일', '네온 글리치', '티타늄 골드', '그린 인광 터미널'],
  'ro-RO': ['Stilul titlului de jos', 'Glitch neon', 'Titan auriu', 'Terminal cu fosfor verde'],
  'ar-SA': ['نمط العنوان السفلي', 'خلل نيون', 'تيتانيوم ذهبي', 'طرفية الفوسفور الأخضر'],
};

const nextLevel = {
  'zh-CN':'进入下一关', 'en-US':'Advance to next level', 'es-ES':'Pasar al siguiente nivel',
  'pt-PT':'Avançar para o nível seguinte', 'fr-FR':'Passer au niveau suivant', 'de-DE':'Zum nächsten Level',
  'pl-PL':'Przejdź do następnego poziomu', 'ru-RU':'Перейти к следующему уровню', 'vi-VN':'Chuyển sang màn tiếp theo',
  'it-IT':'Passa al livello successivo', 'cs-CZ':'Přejít na další úroveň', 'ko-KR':'다음 레벨로 이동',
  'ro-RO':'Treci la nivelul următor', 'ar-SA':'الانتقال إلى المستوى التالي',
};

const touchReadyCountdownLabels = {
  'zh-CN': '触屏就绪倒计时（秒）',
  'en-US': 'Touch ready countdown (seconds)',
  'es-ES': 'Cuenta atrás de inicio táctil (segundos)',
  'pt-PT': 'Contagem decrescente de início tátil (segundos)',
  'fr-FR': 'Compte à rebours avant le démarrage tactile (secondes)',
  'de-DE': 'Countdown vor dem Touch-Spielstart (Sekunden)',
  'pl-PL': 'Odliczanie do startu gry dotykowej (sekundy)',
  'ru-RU': 'Отсчёт до запуска игры на сенсорном экране (секунды)',
  'vi-VN': 'Đếm ngược trước khi bắt đầu trên màn hình cảm ứng (giây)',
  'it-IT': 'Conto alla rovescia prima dell’avvio da schermo touch (secondi)',
  'cs-CZ': 'Odpočet do spuštění hry na dotykové obrazovce (sekundy)',
  'ko-KR': '터치 게임 시작 준비 카운트다운(초)',
  'ro-RO': 'Numărătoare inversă înainte de pornirea jocului tactil (secunde)',
  'ar-SA': 'العد التنازلي قبل بدء اللعب على شاشة اللمس (ثوانٍ)',
};

export function feedback23Catalog(locale) {
  const [label, sans, serif, mono] = subtitleStyleLabels[locale];
  const [top, bottom, timeout, required, integer, text, password, levelList, levelSelection, levelConfiguration, title, message, save, discard, stay, seconds, step, dimensions] = copy[locale];
  return {
    applicationSettings: { subtitleStyle: { label, sans, serif, mono }, secondaryIdleTopTitleFontSize: top, secondaryIdleSubtitleFontSize: bottom, preparationTimeoutSeconds: timeout, touchReadyCountdownSeconds: touchReadyCountdownLabels[locale], validation: { required, integer, text, password } },
    editorDebug: { levelList, levelSelection, levelConfiguration, nextLevel: nextLevel[locale] },
    editorLeave: { title, message, save, discard, stay },
    simple: { levelTimeSecondsValue: seconds },
    effect: { errors: { step } },
    editorSave: { fieldDimensions: dimensions },
    ...(locale === 'en-US' ? { nav: { spirits: 'Sprite Library' }, spirits: { title: 'Sprite Library' } } : {}),
  };
}
