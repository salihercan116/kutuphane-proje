@echo off
chcp 65001 >nul
setlocal
REM Uygulamayi derler. install.bat tarafindan cagrilir; kod degisikliginden sonra elle de calistirilabilir.
cd /d "%~dp0.."

echo.
echo [Derleme 1/2] Sunucu (backend) derleniyor...
cd backend
call npm run build
if errorlevel 1 (
  echo.
  echo HATA: Sunucu derlenemedi. Yukarıdaki hata mesajını inceleyin.
  goto :fail
)
cd ..

echo.
echo [Derleme 2/2] Arayüz (frontend) derleniyor...
cd frontend
call npm run build
if errorlevel 1 (
  echo.
  echo HATA: Arayüz derlenemedi. Yukarıdaki hata mesajını inceleyin.
  goto :fail
)
cd ..

echo.
echo Derleme başarıyla tamamlandı.
if /i not "%~1"=="nopause" pause
exit /b 0

:fail
if /i not "%~1"=="nopause" pause
exit /b 1
