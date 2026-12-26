#define AppName "ReArena"
#define Version "0.4.2"
[Setup]
AppId={{272C3DC3-C08F-45DA-BD9E-F8B7788E572E}
AppName={#AppName}
AppVersion={#Version}
AppPublisher=ReArena
DefaultDirName={localappdata}\Programs\ReArena
DefaultGroupName=ReArena
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DisableProgramGroupPage=yes
AllowNoIcons=yes
ChangesAssociations=yes
SetupIconFile=..\native\rearena.ico
UninstallDisplayIcon={app}\ReArena.exe
VersionInfoVersion={#Version}.0
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
OutputDir=..\dist\{#Version}
OutputBaseFilename=ReArena-Setup-x64
Uninstallable=not TestInstall
UsePreviousAppDir=yes
UsePreviousTasks=yes
ShowLanguageDialog=yes
LanguageDetectionMethod=uilanguage
[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "zh"; MessagesFile: "ChineseSimplified.isl"
Name: "ar"; MessagesFile: "compiler:Languages\Arabic.isl"
[CustomMessages]
ru.ProjectType=Проект ReArena
en.ProjectType=ReArena project
fr.ProjectType=Projet ReArena
es.ProjectType=Proyecto de ReArena
zh.ProjectType=ReArena 项目
ar.ProjectType=مشروع ReArena
ru.GuideTitle=руководство
en.GuideTitle=User guide
fr.GuideTitle=Guide d’utilisation
es.GuideTitle=Guía de uso
zh.GuideTitle=使用指南
ar.GuideTitle=دليل الاستخدام
ru.LanTitle=локальная сеть
en.LanTitle=Local network
fr.LanTitle=Réseau local
es.LanTitle=Red local
zh.LanTitle=局域网
ar.LanTitle=الشبكة المحلية
ru.RuntimeCheck=Проверка WebView2 и установка при необходимости…
en.RuntimeCheck=Checking WebView2 and installing it if needed…
fr.RuntimeCheck=Vérification de WebView2 et installation si nécessaire…
es.RuntimeCheck=Comprobando WebView2 e instalándolo si es necesario…
zh.RuntimeCheck=正在检查 WebView2 并在需要时安装…
ar.RuntimeCheck=جارٍ التحقّق من WebView2 وتثبيته عند الحاجة…
ru.RuntimeError=ReArena установлена, но среда Microsoft Edge WebView2 недоступна. Проверьте подключение к интернету и запустите ReArena снова. Если проблема повторится, установите WebView2 Runtime с сайта Microsoft.
en.RuntimeError=ReArena is installed, but Microsoft Edge WebView2 is unavailable. Check your internet connection and open ReArena again. If this persists, install the WebView2 Runtime from Microsoft.
fr.RuntimeError=ReArena est installé, mais Microsoft Edge WebView2 est indisponible. Vérifiez votre connexion Internet et relancez ReArena. Si le problème persiste, installez WebView2 Runtime depuis le site de Microsoft.
es.RuntimeError=ReArena se ha instalado, pero Microsoft Edge WebView2 no está disponible. Comprueba tu conexión a Internet y abre ReArena de nuevo. Si el problema continúa, instala WebView2 Runtime desde el sitio de Microsoft.
zh.RuntimeError=ReArena 已安装，但 Microsoft Edge WebView2 不可用。请检查网络连接并重新启动 ReArena。如果问题仍然存在，请从微软网站安装 WebView2 运行时。
ar.RuntimeError=تم تثبيت ReArena، لكن Microsoft Edge WebView2 غير متاح. تحقّق من اتصالك بالإنترنت وافتح ReArena من جديد. إذا استمرت المشكلة، ثبّت WebView2 Runtime من موقع Microsoft.
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked
Name: "association"; Description: "{cm:AssocFileExtension,ReArena,.arena}"
[Files]
Source: "..\dist\{#Version}\ReArena\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
[INI]
Filename: "{app}\ReArena.install"; Section: "Setup"; Key: "Installed"; String: "1"; Check: not TestInstall

[UninstallDelete]
Type: files; Name: "{app}\ReArena.install"

[Icons]
Name: "{group}\ReArena"; Filename: "{app}\ReArena.exe"; Check: not TestInstall
Name: "{group}\ReArena — {code:ShortcutTitle|GuideTitle}"; Filename: "{app}\Guide.html"; Comment: "{cm:GuideTitle}"; Check: not TestInstall
Name: "{group}\ReArena — {code:ShortcutTitle|LanTitle}"; Filename: "{app}\ReArena.exe"; Parameters: "--lan"; Comment: "{cm:LanTitle}"; Check: not TestInstall
Name: "{userdesktop}\ReArena"; Filename: "{app}\ReArena.exe"; Tasks: desktopicon; Check: not TestInstall
[Registry]
Root: HKCU; Subkey: "Software\Classes\.arena"; ValueType: string; ValueData: "ReArena.Project"; Flags: createvalueifdoesntexist; Tasks: association; Check: not TestInstall
Root: HKCU; Subkey: "Software\Classes\.arena\OpenWithProgids"; ValueType: string; ValueName: "ReArena.Project"; ValueData: ""; Flags: uninsdeletevalue; Tasks: association; Check: not TestInstall
Root: HKCU; Subkey: "Software\Classes\ReArena.Project"; ValueType: string; ValueData: "{cm:ProjectType}"; Flags: uninsdeletekey; Tasks: association; Check: not TestInstall
Root: HKCU; Subkey: "Software\Classes\ReArena.Project\DefaultIcon"; ValueType: string; ValueData: """{app}\ReArena.exe"",0"; Tasks: association; Check: not TestInstall
Root: HKCU; Subkey: "Software\Classes\ReArena.Project\shell\open\command"; ValueType: string; ValueData: """{app}\ReArena.exe"" --open ""%1"""; Tasks: association; Check: not TestInstall
[Run]
Filename: "{app}\ReArena.exe"; Description: "{cm:LaunchProgram,ReArena}"; Flags: nowait postinstall skipifsilent; Check: CanLaunch
[Code]
var
  RuntimeFailed: Boolean;

function TestInstall: Boolean;
begin
  Result := ExpandConstant('{param:ISOLATED|0}') = '1';
end;

function CanLaunch: Boolean;
begin
  Result := not TestInstall and not RuntimeFailed;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
  Ran: Boolean;
begin
  if (CurStep <> ssPostInstall) or TestInstall then Exit;
  WizardForm.StatusLabel.Caption := CustomMessage('RuntimeCheck');
  WizardForm.StatusLabel.Update;
  { The app and portable edition share the runtime probe, bootstrapper
    validation and post-install check. Never invoke the bootstrapper directly. }
  Ran := ExecAsOriginalUser(ExpandConstant('{app}\ReArena.exe'),
    '--ensure-runtime', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
  RuntimeFailed := not Ran or (Code <> 0);
  if RuntimeFailed then begin
    Log(Format('WebView2 check failed (code %d)', [Code]));
    SuppressibleMsgBox(CustomMessage('RuntimeError'), mbError, MB_OK, IDOK);
  end;
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := 0;
  if RuntimeFailed then Result := 100;
end;

function ShortcutTitle(Key: String): String;
var
  OldTitle: String;
begin
  { Keep the original .lnk paths across language changes. The Russian-only
    releases predate our saved title fields. }
  Result := GetPreviousData(Key, '');
  if (Result <> '') and (ExtractFileName(Result) = Result) and
     (Pos('/', Result) = 0) and (Pos(':', Result) = 0) then Exit;
  if Key = 'GuideTitle' then OldTitle := 'руководство'
  else OldTitle := 'локальная сеть';
  if FileExists(ExpandConstant('{group}\ReArena — ') + OldTitle + '.lnk') then
    Result := OldTitle
  else
    Result := CustomMessage(Key);
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  if not TestInstall then begin
    SetPreviousData(PreviousDataKey, 'GuideTitle', ShortcutTitle('GuideTitle'));
    SetPreviousData(PreviousDataKey, 'LanTitle', ShortcutTitle('LanTitle'));
  end;
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Association: String;
begin
  if Step = usUninstall then
    if RegQueryStringValue(HKCU, 'Software\Classes\.arena', '', Association) and (Association = 'ReArena.Project') then
      RegDeleteValue(HKCU, 'Software\Classes\.arena', '');
end;
