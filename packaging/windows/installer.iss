; Installateur Windows (Inno Setup 6) — NON SIGNÉ (signature Authenticode reportée par décision
; du client : Windows SmartScreen affichera « Éditeur inconnu », voir docs/guide-installation.md).
;
; Compilation (depuis packaging/windows, voir .github/workflows/release.yml) :
;   iscc /DAppVersion=0.1.0 installer.iss
; Fichiers attendus :
;   ..\sea\dist\gestion-stock.exe        exécutable unique (npm run build:sea)
;   vendor\WinSW-x64.exe                  WinSW (MIT), version et empreinte épinglées par le workflow

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6D7C1B0E-3B5A-4E58-9F43-5E0C5A1B7A10}
AppName=Gestion des stocks
AppVersion={#AppVersion}
AppPublisher=Gestion des stocks (logiciel libre)
DefaultDirName={autopf}\GestionStock
DefaultGroupName=Gestion des stocks
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\sea\dist
OutputBaseFilename=GestionStock-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Gestion des stocks
LicenseFile=..\..\LICENSE

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Dirs]
; Les données ne sont JAMAIS supprimées à la désinstallation.
Name: "{commonappdata}\GestionStock"
Name: "{commonappdata}\GestionStock\logs"

[Files]
Source: "..\sea\dist\gestion-stock.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "vendor\WinSW-x64.exe"; DestDir: "{app}"; DestName: "GestionStockService.exe"; Flags: ignoreversion
Source: "winsw.xml"; DestDir: "{app}"; DestName: "GestionStockService.xml"; Flags: ignoreversion
Source: "firewall.ps1"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
; Raccourci « Ouvrir le stock » : localhost accepte HTTP sans certificat à installer.
Name: "{autoprograms}\Ouvrir le stock"; Filename: "http://localhost:8080"
Name: "{autodesktop}\Ouvrir le stock"; Filename: "http://localhost:8080"

[Run]
; 1. Service (compte virtuel NT SERVICE\GestionStock, sans mot de passe).
Filename: "{app}\GestionStockService.exe"; Parameters: "install"; Flags: runhidden waituntilterminated; StatusMsg: "Installation du service..."
Filename: "{sys}\sc.exe"; Parameters: "config GestionStock obj= ""NT SERVICE\GestionStock"""; Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "sidtype GestionStock unrestricted"; Flags: runhidden waituntilterminated
; 2. Droits du dossier de données : compte du service + Administrateurs (+ Système), rien d'autre.
Filename: "{sys}\icacls.exe"; Parameters: """{commonappdata}\GestionStock"" /inheritance:r /grant:r ""NT SERVICE\GestionStock:(OI)(CI)F"" ""BUILTIN\Administrators:(OI)(CI)F"" ""NT AUTHORITY\SYSTEM:(OI)(CI)F"""; Flags: runhidden waituntilterminated; StatusMsg: "Protection du dossier de données..."
; 3. Pare-feu : profil Privé uniquement.
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\firewall.ps1"" -Action Add -Program ""{app}\gestion-stock.exe"""; Flags: runhidden waituntilterminated; StatusMsg: "Ouverture du pare-feu (réseaux privés)..."
; 4. Démarrage.
Filename: "{app}\GestionStockService.exe"; Parameters: "start"; Flags: runhidden waituntilterminated; StatusMsg: "Démarrage du service..."

[UninstallRun]
Filename: "{app}\GestionStockService.exe"; Parameters: "stop"; Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "{app}\GestionStockService.exe"; Parameters: "uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveService"
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\firewall.ps1"" -Action Remove"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveFirewall"

[Code]
var
  TokenText: String;

{ Mise à jour : arrêter l'ancien service avant de remplacer les fichiers. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop GestionStock', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(2000);
  Result := '';
end;

{ Lit le jeton d'installation (créé au premier démarrage du service) pour l'afficher à la fin. }
procedure ReadSetupToken();
var
  ResultCode, I: Integer;
  OutFile: String;
  Lines: TArrayOfString;
begin
  OutFile := ExpandConstant('{tmp}\gs-token.txt');
  TokenText := '';
  for I := 1 to 15 do
  begin
    Exec(ExpandConstant('{cmd}'),
      '/C ""' + ExpandConstant('{app}\gestion-stock.exe') + '" print-setup-token --data-dir "' +
      ExpandConstant('{commonappdata}\GestionStock') + '" > "' + OutFile + '" 2>&1"',
      '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    if (ResultCode = 0) and LoadStringsFromFile(OutFile, Lines) and (GetArrayLength(Lines) > 0) then
    begin
      TokenText := Trim(Lines[0]);
      Exit;
    end;
    Sleep(1000);
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then ReadSetupToken();
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpFinished then
  begin
    if TokenText <> '' then
      WizardForm.FinishedLabel.Caption :=
        'Installation terminée.' + #13#10 + #13#10 +
        'Pour créer le premier compte, ouvrez « Ouvrir le stock » (bureau) et saisissez ce code :' + #13#10 + #13#10 +
        '      ' + TokenText + #13#10 + #13#10 +
        'Notez-le : il ne sert qu''une fois. Pour le revoir : voir le guide d''installation (« Retrouver le code »).'
    else
      WizardForm.FinishedLabel.Caption :=
        'Installation terminée. Ouvrez « Ouvrir le stock » (bureau). Si un code d''installation est demandé, ' +
        'consultez le guide d''installation.';
  end;
end;
