@echo off
chcp 65001 >nul
setlocal
REM Arka planda calisan uygulama sunucusunu (backend\.env icindeki PORT) durdurur.
cd /d "%~dp0.."
set PORT=3000
for /f "usebackq tokens=1,* delims==" %%a in ("%~dp0..\backend\.env") do (
  if /i "%%a"=="PORT" set PORT=%%b
)
if defined KYS_PORT set PORT=%KYS_PORT%

echo Kütüphane Yönetim Sistemi durduruluyor (port %PORT%)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if (-not $c) { Write-Host 'Çalışan uygulama bulunamadı.'; exit 0 }; $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $c.OwningProcess); if ($p.Name -ne 'node.exe' -or $p.CommandLine -notmatch 'index\.js') { Write-Host 'Bu portu başka bir program kullanıyor; durdurulmadı.'; exit 1 }; Stop-Process -Id $p.ProcessId -Force; Write-Host 'Uygulama durduruldu.'"
ping -n 3 127.0.0.1 >nul
