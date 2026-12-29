@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Kütüphane Yönetim Sistemi

REM ---- Ön kontroller ----
where node >nul 2>nul
if errorlevel 1 (
  echo HATA: Node.js bulunamadı. Önce install.bat dosyasını çalıştırın.
  pause
  exit /b 1
)
if not exist "%~dp0backend\dist\index.js" (
  echo HATA: Uygulama derlenmemiş. Önce install.bat dosyasını çalıştırın.
  pause
  exit /b 1
)
if not exist "%~dp0frontend\dist\index.html" (
  echo HATA: Arayüz derlenmemiş. Önce install.bat dosyasını çalıştırın.
  pause
  exit /b 1
)

set PORT=3000
for /f "usebackq tokens=1,* delims==" %%a in ("%~dp0backend\.env") do (
  if /i "%%a"=="PORT" set PORT=%%b
)
if defined KYS_PORT set PORT=%KYS_PORT%
set "URL=http://localhost:%PORT%"
set "LOG=%~dp0data\sunucu.log"

REM ---- Zaten çalışıyorsa yalnızca tarayıcıyı aç ----
call :isup
if "%UP%"=="1" (
  if not "%KYS_NO_BROWSER%"=="1" start "" "%URL%"
  exit /b 0
)

echo Kütüphane Yönetim Sistemi başlatılıyor, lütfen bekleyin...

REM ---- Bekleyen veritabanı güncellemelerini sunucu açılışta uygular ----
REM      (güncellemeden önce backups klasörüne otomatik yedek alınır)

REM ---- Sunucuyu pencere açmadan arka planda başlat ----
set NODE_ENV=production
set OPEN_BROWSER=0
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "Start-Process -FilePath 'node' -ArgumentList 'backend\dist\index.js' -WorkingDirectory '%~dp0.' -WindowStyle Hidden -RedirectStandardOutput '%LOG%' -RedirectStandardError '%LOG%.hata'"
if errorlevel 1 (
  echo HATA: Sunucu başlatılamadı.
  pause
  exit /b 1
)

REM ---- Sunucunun hazır olmasını bekle (en fazla ~30 sn) ----
set /a TRIES=0
:wait
call :isup
if "%UP%"=="1" goto :ready
set /a TRIES+=1
if %TRIES% GEQ 30 goto :failed
ping -n 2 127.0.0.1 >nul
goto :wait

:failed
echo.
echo HATA: Uygulama başlatılamadı. Ayrıntılar:
type "%LOG%.hata" 2>nul
type "%LOG%" 2>nul
echo.
pause
exit /b 1

:ready
if not "%KYS_NO_BROWSER%"=="1" start "" "%URL%"
exit /b 0

REM ---- Sunucu yanıt veriyor mu? UP=1 / UP=0 ----
:isup
set UP=0
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri 'http://127.0.0.1:%PORT%/api/auth/status'; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 set UP=1
exit /b 0
