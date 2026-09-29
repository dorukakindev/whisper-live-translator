@echo off
chcp 65001 >nul
REM Whisper Pro - Başlatma Dosyası
REM Bu dosya Whisper Pro uygulamasını başlatır

cd /d "%~dp0"

echo.
echo ========================================
echo  Whisper Pro Başlatılıyor...
echo ========================================
echo.

REM Ilk kurulum yapilmadiysa kur.bat'a yonlendir
if not exist "node_modules" (
    echo UYARI: node_modules bulunamadi - once kurulum gerekli.
    echo Baslatmak icin: kur.bat
    echo.
    pause
    exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
    echo UYARI: .venv bulunamadi - once kurulum gerekli.
    echo Baslatmak icin: kur.bat
    echo.
    pause
    exit /b 1
)

REM npm start komutunu çalıştır
call npm.cmd start

if errorlevel 1 (
    echo.
    echo HATA: npm start başarısız oldu.
    echo Lütfen aşağıdakileri kontrol edin:
    echo 1. Node.js ve npm kurulu mu?
    echo 2. package.json dosyası mevcut mu?
    echo.
    pause
)
