@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Kütüphane Yönetim Sistemi - Kurulum

echo.
echo ============================================================
echo   OKUL KÜTÜPHANE YÖNETİM SİSTEMİ - KURULUM
echo ============================================================
echo.

REM ---- 1. Node.js kontrolü ----
where node >nul 2>nul
if errorlevel 1 (
  echo HATA: Node.js bulunamadı.
  echo Lütfen https://nodejs.org adresinden Node.js LTS sürümünü kurun
  echo ve bu dosyayı yeniden çalıştırın.
  echo.
  pause
  exit /b 1
)
for /f "tokens=1 delims=v." %%a in ('node -v') do set NODE_MAJOR=%%a
for /f %%v in ('node -v') do echo Node.js sürümü: %%v
if %NODE_MAJOR% LSS 18 (
  echo HATA: Node.js 18 veya daha yeni bir sürüm gereklidir.
  pause
  exit /b 1
)

REM ---- 2. Klasörler ve ayar dosyası ----
if not exist data mkdir data
if not exist backups mkdir backups
if not exist backend\.env (
  copy /y .env.example backend\.env >nul
  echo Ayar dosyası oluşturuldu: backend\.env
)

REM ---- 3. Backend bağımlılıkları ----
echo.
echo [1/4] Sunucu bileşenleri yükleniyor (internet gerekir)...
cd backend
if exist package-lock.json (
  call npm ci --no-audit --no-fund
) else (
  call npm install --no-audit --no-fund
)
if errorlevel 1 goto :error
cd ..

REM ---- 4. Frontend bağımlılıkları ----
echo.
echo [2/4] Arayüz bileşenleri yükleniyor...
cd frontend
if exist package-lock.json (
  call npm ci --no-audit --no-fund
) else (
  call npm install --no-audit --no-fund
)
if errorlevel 1 goto :error
cd ..

REM ---- 5. Production build ----
echo.
echo [3/4] Uygulama derleniyor...
call "%~dp0scripts\derle.bat" nopause
if errorlevel 1 goto :error

REM ---- 6. Veritabanı (mevcut veritabanı varsa önce backups klasörüne yedeklenir) ----
echo.
echo [4/4] Veritabanı oluşturuluyor / güncelleniyor...
node "%~dp0backend\dist\migrate-cli.js"
if errorlevel 1 goto :error

echo.
echo ============================================================
echo   KURULUM TAMAMLANDI
echo   Uygulamayı başlatmak için start.bat dosyasını çalıştırın.
echo   İlk açılışta yönetici hesabını oluşturmanız istenecektir.
echo ============================================================
echo.
pause
exit /b 0

:error
cd /d "%~dp0"
echo.
echo ************************************************************
echo   KURULUM BAŞARISIZ OLDU. Yukarıdaki hata mesajını inceleyin.
echo   İnternet bağlantınızı kontrol edip tekrar deneyin.
echo ************************************************************
echo.
pause
exit /b 1
