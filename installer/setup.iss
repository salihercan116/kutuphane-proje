; ============================================================================
;  Kütüphane Uygulaması - Windows kurulum sihirbazı (Inno Setup 6)
;  Derleme: powershell -ExecutionPolicy Bypass -File installer\scripts\paket-olustur.ps1
;           (yalnızca geliştirme bilgisayarında; son kullanıcı yalnızca dist\Setup.exe dosyasını kullanır)
;  Çıktı  : dist\Setup.exe  (kaldırma aracı: dist\Remove.exe)
;
;  Uygulama dosyaları : {app}  (varsayılan C:\Program Files\Kutuphane Uygulamasi)
;  Veriler            : C:\ProgramData\KutuphaneUygulamasi\ (data, backups, logs, uploads, config)
;  Veriler hiçbir kurulum/güncellemede silinmez; yalnızca kaldırmada kullanıcı isterse silinir.
;  Veri klasörüne yalnızca SYSTEM, Yöneticiler ve uygulamayı kuran Windows kullanıcısı erişebilir.
; ============================================================================

; Aşağıdaki tanımlar yalnızca otomatik kurulum testlerinde ISCC /D parametresiyle değiştirilir.
#ifndef AppName
  #define AppName    "Kütüphane Uygulaması"
#endif
#define AppVersion   "1.7.10"
#define AppExe       "KutuphaneUygulamasi.exe"
#ifndef AppIdGuid
  #define AppIdGuid  "6F3A2C1E-9B4D-4E8A-A1C7-2D5E8F0B3C61"
#endif
#ifndef DataRoot
  #define DataRoot   "{commonappdata}\KutuphaneUygulamasi"
#endif

[Setup]
; Sabit AppId: aynı uygulamanın birden fazla kurulum kaydı oluşmaz, tekrar kurulum güncelleme olarak çalışır
AppId={{{#AppIdGuid}}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Okul Kütüphanesi
AppComments=Okul kütüphanesi için çevrim dışı kitap ve ödünç takip uygulaması
VersionInfoVersion={#AppVersion}.0
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}
VersionInfoDescription={#AppName} Kurulumu
VersionInfoCompany=Okul Kütüphanesi
VersionInfoCopyright=Okul içi kullanım
DefaultDirName={autopf}\Kutuphane Uygulamasi
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableDirPage=auto
DisableReadyPage=no
UsePreviousAppDir=yes
UsePreviousTasks=yes
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=commandline
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\dist
OutputBaseFilename=Setup
SetupIconFile=assets\logo.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern
WizardImageFile=assets\wizard-buyuk-100.bmp,assets\wizard-buyuk-150.bmp,assets\wizard-buyuk-200.bmp
WizardSmallImageFile=assets\wizard-kucuk-100.bmp,assets\wizard-kucuk-150.bmp,assets\wizard-kucuk-200.bmp
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
CloseApplications=no
RestartApplications=no
SetupLogging=yes
ShowLanguageDialog=no

[Languages]
Name: "turkish"; MessagesFile: "compiler:Languages\Turkish.isl"

[Messages]
turkish.SetupAppTitle=Kütüphane Uygulaması Kurulumu
turkish.SetupWindowTitle=Kütüphane Uygulaması Kurulumu
turkish.UninstallAppTitle=Kütüphane Uygulamasını Kaldır
turkish.UninstallAppFullTitle=Kütüphane Uygulamasını Kaldır
turkish.ConfirmUninstall=Kütüphane Uygulamasını bu bilgisayardan kaldırmak istediğinize emin misiniz?
turkish.FinishedLabel=Kütüphane Uygulaması bilgisayarınıza kuruldu. Uygulamayı masaüstündeki veya Başlat menüsündeki Kütüphane Uygulaması simgesiyle açabilirsiniz.

[Tasks]
Name: "desktopicon"; Description: "Masaüstüne ""Kütüphane Uygulaması"" kısayolu oluştur"; GroupDescription: "Kısayollar:"

[Dirs]
; Kullanıcı verileri Program Files dışında tutulur. Klasör izinleri kurulumun sonunda daraltılır
; (bkz. VeriKlasoruIzinleriniAyarla): öğrenci bilgilerine diğer Windows kullanıcıları erişemez.
; Kaldırmada varsayılan olarak korunur.
Name: "{#DataRoot}"; Flags: uninsneveruninstall
Name: "{#DataRoot}\data"; Flags: uninsneveruninstall
Name: "{#DataRoot}\backups"; Flags: uninsneveruninstall
Name: "{#DataRoot}\logs"; Flags: uninsneveruninstall
Name: "{#DataRoot}\uploads"; Flags: uninsneveruninstall
Name: "{#DataRoot}\config"; Flags: uninsneveruninstall

[InstallDelete]
; Güncellemede eski sürümün uygulama dosyaları temizlenir (veriler {app} içinde değildir)
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\runtime"

[Files]
Source: "build\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "assets\ayarlar.env"; DestDir: "{#DataRoot}\config"; Flags: onlyifdoesntexist uninsneveruninstall

[Icons]
Name: "{autoprograms}\{#AppName}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; IconFilename: "{app}\logo.ico"; Comment: "Kütüphane Uygulamasını açar"
Name: "{autoprograms}\{#AppName}\Kütüphane Uygulamasını Kaldır"; Filename: "{uninstallexe}"; IconFilename: "{app}\logo.ico"; Comment: "Kütüphane Uygulamasını kaldırır"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; IconFilename: "{app}\logo.ico"; Comment: "Kütüphane Uygulamasını açar"; Tasks: desktopicon
Name: "{app}\Kütüphane Uygulamasını Kaldır"; Filename: "{uninstallexe}"; IconFilename: "{app}\logo.ico"

[Run]
Filename: "{app}\{#AppExe}"; Description: "Kütüphane Uygulamasını Başlat"; Flags: postinstall nowait skipifsilent runasoriginaluser
; Uygulama içinden başlatılan güncellemede uygulamayı DeinitializeSetup yeniden açar

[UninstallRun]
; Kaldırmadan önce yalnızca bu kurulumun sunucusu durdurulur (başka Node.js uygulamalarına dokunulmaz)
Filename: "{app}\{#AppExe}"; Parameters: "/durdur"; Flags: runhidden waituntilterminated; RunOnceId: "SunucuyuDurdur"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\runtime"

[Code]
var
  IsUpgrade: Boolean;
  DeleteAllData: Boolean;
  UygulamaDurduruldu: Boolean;
  BackupNote: String;

function DataRootDir(): String;
begin
  Result := ExpandConstant('{#DataRoot}');
end;

function HasParam(const Name: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), Name) = 0 then
      Result := True;
end;

function UygulamaIciGuncelleme(): Boolean;
begin
  Result := WizardSilent() and HasParam('/GUNCELLE');
end;

{ ---------------------------------------------------------------- Kurulum }

procedure InitializeWizard();
begin
  IsUpgrade := WizardForm.PrevAppDir <> '';
  if IsUpgrade then
  begin
    WizardForm.WelcomeLabel1.Caption := 'Kütüphane Uygulaması Güncelleme Sihirbazı';
    WizardForm.WelcomeLabel2.Caption :=
      'Bu bilgisayarda Kütüphane Uygulaması zaten kurulu. Sihirbaz uygulamayı {#AppVersion} sürümüne güncelleyecek.' + #13#10#13#10 +
      'Kitap kayıtları, ödünç işlemleri, öğrenci bilgileri, yönetici hesabı, okul logosu ve ayarlar korunur. ' +
      'Güncellemeden önce veritabanının otomatik yedeği alınır ve çalışan uygulama güvenli şekilde durdurulur.' + #13#10#13#10 +
      'Devam etmek için Sonraki düğmesine tıklayın.';
  end
  else
  begin
    WizardForm.WelcomeLabel1.Caption := 'Kütüphane Uygulaması Kurulum Sihirbazına Hoş Geldiniz';
    WizardForm.WelcomeLabel2.Caption :=
      'Bu sihirbaz Kütüphane Uygulaması {#AppVersion} sürümünü bilgisayarınıza kuracak.' + #13#10#13#10 +
      'Uygulama internet bağlantısı gerektirmez. Node.js veya başka bir programı ayrıca kurmanız gerekmez.' + #13#10#13#10 +
      'Kitap kayıtları ve ayarlar şu klasörde saklanır:' + #13#10 + DataRootDir() + #13#10#13#10 +
      'Devam etmek için Sonraki düğmesine tıklayın.';
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  S: String;
begin
  if IsUpgrade then
    S := 'Kurulum türü:' + NewLine + Space + 'Güncelleme (mevcut veriler korunur, önce veritabanı yedeklenir)'
  else
    S := 'Kurulum türü:' + NewLine + Space + 'Yeni kurulum';
  S := S + NewLine + NewLine + 'Kurulum konumu:' + NewLine + Space + ExpandConstant('{app}');
  S := S + NewLine + NewLine + 'Veri klasörü (veritabanı, yedekler, kayıtlar):' + NewLine + Space + DataRootDir();
  if MemoTasksInfo <> '' then
    S := S + NewLine + NewLine + MemoTasksInfo;
  S := S + NewLine + NewLine + 'Başlat menüsü klasörü:' + NewLine + Space + '{#AppName}';
  Result := S;
end;

{ Dosyalar kopyalanmadan önce: çalışan sunucuyu durdur ve veritabanını yedekle }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Rc: Integer;
  Exe, Db, BackupDir, Target: String;
begin
  Result := '';
  BackupNote := '';
  Exe := ExpandConstant('{app}\{#AppExe}');
  if FileExists(Exe) then
  begin
    WizardForm.PreparingLabel.Caption := 'Çalışan Kütüphane Uygulaması durduruluyor...';
    Exec(Exe, '/durdur', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Rc);
    UygulamaDurduruldu := True;
  end;

  Db := DataRootDir() + '\data\kutuphane.db';
  if FileExists(Db) then
  begin
    BackupDir := DataRootDir() + '\backups';
    ForceDirectories(BackupDir);
    Target := BackupDir + '\guncelleme_oncesi_' + GetDateTimeString('yyyymmdd_hhnnss', #0, #0) + '.db';
    if not FileCopy(Db, Target, True) then
    begin
      Result := 'Veritabanının güncelleme öncesi yedeği alınamadı. Verilerinizi korumak için kurulum durduruldu.' + #13#10 +
                'Uygulamanın kapalı olduğundan emin olup kurulumu yeniden başlatın.' + #13#10 + 'Veritabanı: ' + Db;
      Exit;
    end;
    { Uygulama beklenmedik şekilde kapandıysa yarım kalan işlem günlüğü de yedeklenir (SQLite bununla tutarlı açar) }
    if FileExists(Db + '-journal') then
      FileCopy(Db + '-journal', Target + '-journal', True);
    BackupNote := Target;
    Log('Veritabanı yedeği alındı: ' + Target);
  end;
end;

{ Kurulumu başlatan (yükseltilmemiş) Windows kullanıcısının SID değeri.
  Yönetici şifresi başka bir hesaptan girilse bile uygulamayı kullanacak kişi bu kullanıcıdır. }
function OrijinalKullaniciSid(): String;
var
  Tmp, S: String;
  Rc, P: Integer;
  Lines: TArrayOfString;
begin
  Result := '';
  { ProgramData kökü tüm kullanıcıların geçici dosya oluşturabildiği bir konumdur; dosya hemen silinir }
  Tmp := ExpandConstant('{commonappdata}') + '\kys-kurulum-' + GetDateTimeString('yyyymmddhhnnss', #0, #0) + '.tmp';
  if ExecAsOriginalUser(ExpandConstant('{sys}\cmd.exe'),
       '/C ""' + ExpandConstant('{sys}\whoami.exe') + '" /user /fo csv /nh > "' + Tmp + '""',
       '', SW_HIDE, ewWaitUntilTerminated, Rc) and (Rc = 0) then
  begin
    if LoadStringsFromFile(Tmp, Lines) and (GetArrayLength(Lines) > 0) then
    begin
      S := Lines[0];
      P := Pos('"S-1-', S);
      if P > 0 then
      begin
        S := Copy(S, P + 1, Length(S));
        StringChangeEx(S, '"', '', True);
        S := Trim(S);
        if Copy(S, 1, 4) = 'S-1-' then Result := S;
      end;
    end;
  end;
  DeleteFile(Tmp);
end;

function IcaclsCalistir(const Params: String): Boolean;
var
  Rc: Integer;
begin
  Result := Exec(ExpandConstant('{sys}\icacls.exe'), Params, '', SW_HIDE, ewWaitUntilTerminated, Rc) and (Rc = 0);
  Log('icacls ' + Params + ' -> ' + IntToStr(Rc));
end;

{ Veri klasörü (öğrenci bilgileri içeren veritabanı, yedekler, kayıtlar) yalnızca SYSTEM, Yöneticiler ve
  uygulamayı kuran kullanıcı tarafından açılabilir. Kullanıcılar / Kimliği Doğrulanmış Kullanıcılar /
  Herkes gruplarının erişimi kaldırılır. Güncellemede eski sürümün geniş izinleri de daraltılır. }
procedure VeriKlasoruIzinleriniAyarla();
var
  Root, Sid, Kim: String;
  Ok: Boolean;
begin
  Root := DataRootDir();
  Sid := OrijinalKullaniciSid();
  if Sid <> '' then
    Kim := '*' + Sid
  else
  begin
    Kim := GetUserNameString();
    Log('Kurulumu başlatan kullanıcının SID değeri okunamadı, kullanıcı adı kullanılıyor: ' + Kim);
  end;
  Log('Veri klasörü erişimi verilecek kullanıcı: ' + Kim);

  Ok := IcaclsCalistir('"' + Root + '" /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F "' + Kim + ':(OI)(CI)M"');
  if Ok then Ok := IcaclsCalistir('"' + Root + '" /inheritance:r');
  if Ok then Ok := IcaclsCalistir('"' + Root + '" /remove:g *S-1-5-32-545 *S-1-5-11 *S-1-1-0 *S-1-3-0');
  { Alt klasör ve dosyalar yalnızca üst klasörün izinlerini devralır }
  if Ok then IcaclsCalistir('"' + Root + '\*" /reset /T /C /Q');
  if not Ok then
    SuppressibleMsgBox('Veri klasörünün erişim izinleri ayarlanamadı. Uygulama çalışır, ancak diğer Windows kullanıcılarının ' +
      'verilere erişimi kısıtlanamamış olabilir.' + #13#10#13#10 + 'Klasör: ' + Root + #13#10 +
      'Bilgisayar yöneticisine başvurun.', mbError, MB_OK, IDOK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Rc: Integer;
  Ok: Boolean;
begin
  if CurStep = ssPostInstall then
  begin
    { Veritabanının hazırlanması: yeni kurulumda oluşturulur, güncellemede yalnızca eksik migration'lar uygulanır }
    WizardForm.StatusLabel.Caption := 'Veritabanı hazırlanıyor...';
    WizardForm.FilenameLabel.Caption := 'Kitap kayıtları ve ayarlar korunarak veritabanı hazırlanıyor. Bu işlem birkaç saniye sürebilir.';
    WizardForm.ProgressGauge.Style := npbstMarquee;
    Ok := Exec(ExpandConstant('{app}\runtime\node.exe'),
      '"' + ExpandConstant('{app}\app\kurulum\veritabani-hazirla.js') + '" "' + DataRootDir() + '"',
      ExpandConstant('{app}\app\backend'), SW_HIDE, ewWaitUntilTerminated, Rc);
    WizardForm.ProgressGauge.Style := npbstNormal;
    if (not Ok) or (Rc <> 0) then
    begin
      Log('Veritabanı hazırlama başarısız. Kod: ' + IntToStr(Rc));
      SuppressibleMsgBox('Veritabanı hazırlanırken bir sorun oluştu.' + #13#10#13#10 +
        'Mevcut verileriniz silinmedi. Ayrıntılar: ' + DataRootDir() + '\logs\kurulum.log' + #13#10#13#10 +
        'Kurulumu yeniden çalıştırmayı deneyin.', mbError, MB_OK, IDOK);
    end
    else
      Log('Veritabanı hazır.');

    WizardForm.StatusLabel.Caption := 'Veri klasörünün güvenlik izinleri ayarlanıyor...';
    WizardForm.FilenameLabel.Caption := DataRootDir();
    VeriKlasoruIzinleriniAyarla();
  end;
end;

{ Uygulama içinden başlatılan güncellemede (/SILENT /GUNCELLE) durdurulan uygulama yeniden açılır; açık tarayıcı sayfası
  yeni sürüme kendisi bağlanır. Kurulum yarıda kaldığında da (ör. yedek alınamadı) çalışır.
  Run bölümünde değildir: oradaki komutlar veritabanı hazırlığından (ssPostInstall) önce çalışır ve iki süreç aynı anda
  veritabanını yükseltmeye kalkardı. }
procedure DeinitializeSetup();
var
  Rc: Integer;
begin
  if UygulamaDurduruldu then
    if UygulamaIciGuncelleme() then
      ExecAsOriginalUser(ExpandConstant('{app}\{#AppExe}'), '/sessiz', '', SW_HIDE, ewNoWait, Rc);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and IsUpgrade then
  begin
    WizardForm.FinishedHeadingLabel.Caption := 'Güncelleme Tamamlandı';
    WizardForm.FinishedLabel.Caption := 'Kütüphane Uygulaması {#AppVersion} sürümüne güncellendi. Mevcut kayıtlarınız korundu.';
    if BackupNote <> '' then
      WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 +
        'Güncelleme öncesi veritabanı yedeği:' + #13#10 + BackupNote;
    if WizardForm.RunList.Items.Count > 0 then
      WizardForm.RunList.ItemCaption[0] := 'Kütüphane Uygulamasını yeniden başlat';
  end;
end;

{ ---------------------------------------------------------------- Kaldırma }

function AskDataChoice(): Integer;
{ 0 = iptal, 1 = verileri koru, 2 = tüm verileri sil }
var
  Form: TSetupForm;
  Info, Note: TNewStaticText;
  KeepRadio, DeleteRadio: TNewRadioButton;
  OkButton, CancelButton: TNewButton;
  W: Integer;
begin
  Result := 0;
  Form := CreateCustomForm(ScaleX(470), ScaleY(232), False, True);
  try
    Form.Caption := 'Kütüphane Uygulamasını Kaldır';

    Info := TNewStaticText.Create(Form);
    Info.Parent := Form;
    Info.Left := ScaleX(16);
    Info.Top := ScaleY(14);
    Info.Width := Form.ClientWidth - ScaleX(32);
    Info.AutoSize := False;
    Info.WordWrap := True;
    Info.Height := ScaleY(34);
    Info.Caption := 'Kütüphane Uygulaması kaldırılacak. Kitap kayıtları, ödünç geçmişi ve ayarlarla ne yapılsın?';

    KeepRadio := TNewRadioButton.Create(Form);
    KeepRadio.Parent := Form;
    KeepRadio.Left := ScaleX(16);
    KeepRadio.Top := ScaleY(56);
    KeepRadio.Width := Form.ClientWidth - ScaleX(32);
    KeepRadio.Height := ScaleY(20);
    KeepRadio.Caption := 'Uygulamayı kaldır, kitap kayıtlarını ve veritabanını koru (önerilen)';
    KeepRadio.Checked := True;

    DeleteRadio := TNewRadioButton.Create(Form);
    DeleteRadio.Parent := Form;
    DeleteRadio.Left := ScaleX(16);
    DeleteRadio.Top := ScaleY(84);
    DeleteRadio.Width := Form.ClientWidth - ScaleX(32);
    DeleteRadio.Height := ScaleY(20);
    DeleteRadio.Caption := 'Uygulamayı ve tüm kayıtlı verileri tamamen kaldır';

    Note := TNewStaticText.Create(Form);
    Note.Parent := Form;
    Note.Left := ScaleX(16);
    Note.Top := ScaleY(116);
    Note.Width := Form.ClientWidth - ScaleX(32);
    Note.AutoSize := False;
    Note.WordWrap := True;
    Note.Height := ScaleY(60);
    Note.Caption := 'Veriler korunursa uygulama yeniden kurulduğunda kitaplar, ödünç kayıtları, yönetici hesabı ve ayarlar aynen geri gelir.' + #13#10 +
                    'Veri klasörü: ' + DataRootDir();

    OkButton := TNewButton.Create(Form);
    OkButton.Parent := Form;
    OkButton.Caption := 'Devam';
    OkButton.ModalResult := mrOk;
    OkButton.Default := True;

    CancelButton := TNewButton.Create(Form);
    CancelButton.Parent := Form;
    CancelButton.Caption := 'İptal';
    CancelButton.ModalResult := mrCancel;
    CancelButton.Cancel := True;

    W := Form.CalculateButtonWidth([OkButton.Caption, CancelButton.Caption]);
    OkButton.Width := W;
    CancelButton.Width := W;
    OkButton.Height := ScaleY(23);
    CancelButton.Height := ScaleY(23);
    CancelButton.Left := Form.ClientWidth - ScaleX(16) - W;
    OkButton.Left := CancelButton.Left - ScaleX(8) - W;
    OkButton.Top := Form.ClientHeight - ScaleY(23 + 14);
    CancelButton.Top := OkButton.Top;

    Form.ActiveControl := KeepRadio;
    if Form.ShowModal() = mrOk then
    begin
      if DeleteRadio.Checked then Result := 2 else Result := 1;
    end;
  finally
    Form.Free();
  end;
end;

function InitializeUninstall(): Boolean;
var
  Choice: Integer;
begin
  Result := True;
  DeleteAllData := False;

  if UninstallSilent() then
  begin
    { Sessiz kaldırmada veriler korunur; yalnızca /VERILERISIL parametresi verilirse silinir }
    DeleteAllData := HasParam('/VERILERISIL');
    Exit;
  end;

  while True do
  begin
    Choice := AskDataChoice();
    if Choice = 0 then
    begin
      Result := False;
      Exit;
    end;
    if Choice = 1 then
      Exit;
    if MsgBox('DİKKAT: Tüm kitap kayıtları, ödünç geçmişi, öğrenci bilgileri, yönetici hesabı, ayarlar ve veritabanı yedekleri KALICI olarak silinecek.' + #13#10#13#10 +
              'Bu işlem geri alınamaz. Devam etmek istiyor musunuz?' + #13#10#13#10 +
              'Silinecek klasör: ' + DataRootDir(), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    begin
      DeleteAllData := True;
      Exit;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DeleteAllData then
  begin
    if DirExists(DataRootDir()) then
      DelTree(DataRootDir(), True, True, True);
  end;
end;
