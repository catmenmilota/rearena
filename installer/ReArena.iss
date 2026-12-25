#define AppName "ReArena"
#define Version "0.4.0"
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
UsePreviousTasks=no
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
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked
Name: "association"; Description: "{cm:AssocFileExtension,ReArena,.arena}"
[InstallDelete]
; Only remove exact, unmodified files from the previous Windows build.
Type: files; Name: "{app}\WebView2Loader.dll"; Check: LegacyFile('WebView2Loader.dll', '8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C')
Type: files; Name: "{app}\WebView2-License.txt"; Check: LegacyFile('WebView2-License.txt', '0AF8F1B807512AAE39C2AC1AA4D0CAE65CABECB6FD554B8439A5162A0D6ECA55')
Type: files; Name: "{app}\WebView2-Notice.txt"; Check: LegacyFile('WebView2-Notice.txt', '106423785C5B7EBA0A8E61D1837F2132E9C828E20AD530F565D981C1DF60DD90')
[Files]
Source: "..\dist\{#Version}\ReArena\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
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
Filename: "{app}\ReArena.exe"; Description: "{cm:LaunchProgram,ReArena}"; Flags: nowait postinstall skipifsilent; Check: not TestInstall
[Code]
function TestInstall: Boolean;
begin
  Result := ExpandConstant('{param:ISOLATED|0}') = '1';
end;

function LegacyFile(Name, ExpectedHash: String): Boolean;
var
  Path: String;
begin
  Result := False;
  Path := ExpandConstant('{app}\') + Name;
  if FileExists(ExpandConstant('{app}\ReArena.exe')) and FileExists(Path) then
    Result := CompareText(GetSHA256OfFile(Path), ExpectedHash) = 0;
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
