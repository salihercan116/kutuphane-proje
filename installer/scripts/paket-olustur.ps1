# Kurulum paketini hazırlar; Inno Setup ile dist\Setup.exe ve .NET derleyicisiyle dist\Remove.exe üretir,
# ardından ikisini proje kök dizinindeki Kurulum.zip ve kurulum-guncel.zip arşivlerine koyar
# (her production sürümünde güncellenir; iki arşivin içeriği aynıdır).
# Yalnızca geliştirme bilgisayarında kullanılır; okul bilgisayarlarına yalnızca Kurulum.zip gönderilir.
# Önce uygulama derlenmiş olmalıdır (install.bat veya scripts\derle.bat).
# Kullanım: powershell -NoProfile -ExecutionPolicy Bypass -File installer\scripts\paket-olustur.ps1
# Dağıtıma yalnızca çalışma için gereken dosyalar girer: geliştirme bağımlılıkları, kaynak kod,
# testler, .env dosyaları ve veritabanları pakete alınmaz.
$ErrorActionPreference = 'Stop'
$kok = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$installer = Join-Path $kok 'installer'
$stage = Join-Path $installer 'build'

function Adim($m) { Write-Host ''; Write-Host "==> $m" -ForegroundColor Cyan }
function Dur($m) { Write-Host ''; Write-Host "HATA: $m" -ForegroundColor Red; exit 1 }

# ---- Inno Setup Compiler ----
$iscc = $null
$adaylar = @(
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
  "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
)
foreach ($k in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1')) {
  try { $adaylar += (Join-Path (Get-ItemProperty $k -ErrorAction Stop).InstallLocation 'ISCC.exe') } catch {}
}
foreach ($a in $adaylar) { if ($a -and (Test-Path $a)) { $iscc = $a; break } }
if (-not $iscc) {
  Write-Host ''
  Write-Host 'Inno Setup 6 bulunamadı. Setup.exe oluşturmak için Inno Setup gereklidir.' -ForegroundColor Yellow
  Write-Host '  1. https://jrsoftware.org/isdl.php adresinden Inno Setup 6 sürümünü indirip kurun'
  Write-Host '     (veya komut isteminde: winget install JRSoftware.InnoSetup)'
  Write-Host '  2. Ardından bu betiği (installer\scripts\paket-olustur.ps1) yeniden çalıştırın.'
  Write-Host 'Uygulamanın kendisi bu durumdan etkilenmez; start.bat ile çalışmaya devam eder.'
  exit 2
}

# ---- Ön kontroller ----
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Dur 'Node.js bulunamadı. Paket oluşturmak için geliştirme bilgisayarında Node.js kurulu olmalıdır.' }
$npm = Join-Path (Split-Path $node) 'npm.cmd'
foreach ($f in @('backend\dist\index.js', 'frontend\dist\index.html', 'frontend\dist\logo.png', 'backend\node_modules\prisma\build\index.js', 'backend\node_modules\.prisma\client\index.js')) {
  if (-not (Test-Path (Join-Path $kok $f))) { Dur "$f bulunamadı. Önce install.bat ile kurulum ve derlemeyi tamamlayın." }
}
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { Dur '.NET Framework 4 derleyicisi (csc.exe) bulunamadı.' }

Adim 'Dağıtım klasörü hazırlanıyor (installer\build)'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$app = Join-Path $stage 'app'
New-Item -ItemType Directory -Force -Path "$app\backend\prisma", "$app\frontend", "$app\kurulum", "$stage\runtime" | Out-Null

# Backend: derlenmiş kod + şema/migration + üretim bağımlılıkları
Copy-Item (Join-Path $kok 'backend\dist') "$app\backend\dist" -Recurse
Copy-Item (Join-Path $kok 'backend\prisma\schema.prisma') "$app\backend\prisma\"
Copy-Item (Join-Path $kok 'backend\prisma\migrations') "$app\backend\prisma\migrations" -Recurse
Copy-Item (Join-Path $kok 'backend\package.json'), (Join-Path $kok 'backend\package-lock.json') "$app\backend\"
Get-ChildItem "$app\backend\dist" -Recurse -Filter *.map | Remove-Item -Force

Adim 'Üretim bağımlılıkları kopyalanıyor'
$null = robocopy (Join-Path $kok 'backend\node_modules') "$app\backend\node_modules" /E /NFL /NDL /NJH /NJS /NP /XD .cache /XF *.tmp*
if ($LASTEXITCODE -ge 8) { Dur "node_modules kopyalanamadı (robocopy kodu $LASTEXITCODE)." }

Adim 'Geliştirme bağımlılıkları çıkarılıyor (npm prune --omit=dev)'
Push-Location "$app\backend"
& $npm prune --omit=dev --offline --no-audit --no-fund --ignore-scripts
$pruneKod = $LASTEXITCODE
Pop-Location
if ($pruneKod -ne 0) { Dur 'npm prune başarısız oldu.' }
# Prisma istemcisinin üretilmiş dosyaları (.prisma) npm tarafından yönetilmez; eksikse yeniden kopyala
if (-not (Test-Path "$app\backend\node_modules\.prisma\client\query_engine-windows.dll.node")) {
  $null = robocopy (Join-Path $kok 'backend\node_modules\.prisma') "$app\backend\node_modules\.prisma" /E /NFL /NDL /NJH /NJS /NP /XF *.tmp*
}
foreach ($dev in @('typescript', 'tsx', 'esbuild', '@types\express', '@types\bcrypt', '@types\multer')) {
  if (Test-Path "$app\backend\node_modules\$dev") { Dur "Geliştirme bağımlılığı pakete girdi: $dev" }
}
# npm prune'un bıraktığı boş klasörleri temizle
Get-ChildItem "$app\backend\node_modules" -Directory | Where-Object { -not (Get-ChildItem $_.FullName -Force) } | Remove-Item -Force
# Prisma istemcisi, üretildiği geliştirme bilgisayarının klasör yollarını (kullanıcı adı dahil) bilgi amaçlı saklar.
# Bu yollar çalışma sırasında kullanılmaz; dağıtımda nötr kurulum yoluyla değiştirilir.
$gelistirmeYolu = (Join-Path $kok 'backend').Replace('\', '\\')
$notrYol = 'C:\\Program Files\\Kutuphane Uygulamasi\\app\\backend'
foreach ($f in Get-ChildItem "$app\backend\node_modules\.prisma\client" -File -Filter *.js) {
  $icerik = [IO.File]::ReadAllText($f.FullName)
  if ($icerik.Contains($gelistirmeYolu)) {
    [IO.File]::WriteAllText($f.FullName, $icerik.Replace($gelistirmeYolu, $notrYol), (New-Object Text.UTF8Encoding $false))
  }
}

# Frontend: yalnızca derlenmiş arayüz
Copy-Item (Join-Path $kok 'frontend\dist') "$app\frontend\dist" -Recurse

# Kurulum yardımcısı
Copy-Item (Join-Path $installer 'scripts\veritabani-hazirla.js') "$app\kurulum\"

Adim 'Node.js çalışma ortamı ekleniyor'
Copy-Item $node "$stage\runtime\node.exe"
$nodeLisans = Join-Path (Split-Path $node) 'LICENSE'
if (Test-Path $nodeLisans) { Copy-Item $nodeLisans "$stage\runtime\LICENSE.txt" }
Write-Host ('  Node.js ' + (& $node -v))

Adim 'Başlatıcı (KutuphaneUygulamasi.exe) derleniyor'
Copy-Item (Join-Path $installer 'assets\logo.ico') "$stage\logo.ico"
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
  "/win32icon:$installer\assets\logo.ico" "/out:$stage\KutuphaneUygulamasi.exe" `
  /r:System.Windows.Forms.dll /r:System.dll `
  (Join-Path $installer 'launcher\Baslatici.cs')
if ($LASTEXITCODE -ne 0) { Dur 'Başlatıcı derlenemedi.' }

Adim 'Paket güvenlik kontrolü'
$yasak = Get-ChildItem $stage -Recurse -Force -File | Where-Object {
  $_.Name -match '^\.env' -or $_.Extension -in '.db', '.db-journal', '.sqlite'
}
foreach ($d in @("$app\backend\src", "$app\backend\tests", "$app\frontend\src", "$app\frontend\node_modules")) {
  if (Test-Path $d) { Dur "Kaynak kod veya geliştirme klasörü pakete girdi: $d" }
}
if ($yasak) { $yasak | ForEach-Object { Write-Host "  Uygunsuz dosya: $($_.FullName)" }; Dur 'Pakette olmaması gereken dosyalar bulundu.' }
# Geliştirme bilgisayarına ait klasör yolu / kullanıcı adı metin dosyalarında kalmamalı
$izler = @($kok, $kok.Replace('\', '\\'), $kok.Replace('\', '/'), $env:USERPROFILE, $env:USERPROFILE.Replace('\', '\\'), $env:USERPROFILE.Replace('\', '/')) | Select-Object -Unique
$sizan = Get-ChildItem $stage -Recurse -File -Include *.js, *.cjs, *.mjs, *.json, *.prisma, *.sql, *.html, *.css, *.env, *.txt |
  Select-String -SimpleMatch -Pattern $izler -List
if ($sizan) { $sizan | ForEach-Object { Write-Host "  Geliştirme yolu içeren dosya: $($_.Path)" }; Dur 'Pakette geliştirme bilgisayarına ait yol bilgisi bulundu.' }
$boyut = (Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ('  Dağıtım boyutu: {0:N0} MB, dosya sayısı: {1}' -f $boyut, (Get-ChildItem $stage -Recurse -File).Count)

$dist = Join-Path $kok 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
foreach ($f in 'Setup.exe', 'Remove.exe') { if (Test-Path (Join-Path $dist $f)) { Remove-Item (Join-Path $dist $f) -Force } }

Adim 'Setup.exe derleniyor (Inno Setup)'
& $iscc /Q (Join-Path $installer 'setup.iss')
if ($LASTEXITCODE -ne 0) { Dur "Inno Setup derlemesi başarısız oldu (kod $LASTEXITCODE)." }

Adim 'Remove.exe (kaldırma aracı) derleniyor'
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
  "/win32icon:$installer\assets\logo.ico" "/out:$dist\Remove.exe" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.dll `
  (Join-Path $installer 'kaldirici\Kaldirici.cs')
if ($LASTEXITCODE -ne 0) { Dur 'Remove.exe derlenemedi.' }

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$sha = [Security.Cryptography.SHA256]::Create()

# Arşivi geçici dosyaya yazar, doğrular ve ancak doğrulama başarılıysa yerine koyar.
# Hedef dosyanın üzerine yazılamazsa (ör. başka bir programda açık) ve alternatif ad verilmişse o adla kaydeder.
function Yeni-KurulumArsivi($zip, $alternatifAd) {
  $ad = Split-Path $zip -Leaf
  $zipGecici = "$zip.tmp"
  if (Test-Path $zipGecici) { Remove-Item $zipGecici -Force }
  $arsiv = [IO.Compression.ZipFile]::Open($zipGecici, [IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($f in 'Setup.exe', 'Remove.exe') {
      $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($arsiv, (Join-Path $dist $f), $f, [IO.Compression.CompressionLevel]::Optimal)
    }
  } finally { $arsiv.Dispose() }
  # Doğrulama: arşivde tam olarak iki dosya, kök dizinde ve dist ile birebir aynı
  $arsiv = [IO.Compression.ZipFile]::OpenRead($zipGecici)
  try {
    $adlar = @($arsiv.Entries | ForEach-Object { $_.FullName }) | Sort-Object
    if (($adlar -join '|') -ne 'Remove.exe|Setup.exe') { Dur "$ad içeriği beklenenden farklı: $($adlar -join ', ')" }
    foreach ($e in $arsiv.Entries) {
      $s = $e.Open()
      try { $h1 = [BitConverter]::ToString($sha.ComputeHash($s)) } finally { $s.Dispose() }
      $h2 = (Get-FileHash (Join-Path $dist $e.FullName) -Algorithm SHA256).Hash -replace '(..)(?!$)', '$1-'
      if ($h1 -ne $h2) { Dur "$ad içindeki $($e.FullName) dist klasöründekiyle aynı değil." }
    }
  } finally { $arsiv.Dispose() }
  try {
    Move-Item $zipGecici $zip -Force -ErrorAction Stop
    return $zip
  } catch {
    if (-not $alternatifAd) { Dur "$ad yazılamadı: $($_.Exception.Message)" }
    $alt = Join-Path (Split-Path $zip) $alternatifAd
    Write-Host "  $ad üzerine yazılamadı ($($_.Exception.Message)); $alternatifAd oluşturuluyor." -ForegroundColor Yellow
    Move-Item $zipGecici $alt -Force -ErrorAction Stop
    return $alt
  }
}

Adim 'Kurulum.zip ve kurulum-guncel.zip oluşturuluyor (yalnızca Setup.exe ve Remove.exe)'
$zip = Join-Path $kok 'Kurulum.zip'
$zipGuncel = Join-Path $kok 'kurulum-guncel.zip'
$zip = Yeni-KurulumArsivi $zip
$zipGuncel = Yeni-KurulumArsivi $zipGuncel 'kurulum-guncel2.zip'

Write-Host ''
foreach ($yol in (Join-Path $dist 'Setup.exe'), (Join-Path $dist 'Remove.exe'), $zip, $zipGuncel) {
  Write-Host ('Hazır: {0} ({1:N1} MB)' -f $yol, ((Get-Item $yol).Length / 1MB)) -ForegroundColor Green
}
exit 0
