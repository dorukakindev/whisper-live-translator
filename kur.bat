@echo off
chcp 65001 >nul
REM Whisper Pro - İlk Kurulum (Windows)
REM README.md "Quick start" adımlarını otomatikleştirir:
REM   npm ci -> .venv -> pip requirements -> .env kopyası

cd /d "%~dp0"
setlocal enabledelayedexpansion

echo.
echo ========================================
echo  Whisper Pro - Ilk Kurulum
echo ========================================
echo.

REM --- 1. Node.js / npm ---
where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo HATA: npm bulunamadi.
    echo Node.js kurun: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

REM --- 2. Python bulucu: 3.12 -> 3.11 -> varsayilan 3 -> python ---
set "PY_CMD="
where py.exe >nul 2>nul
if not errorlevel 1 (
    py -3.12 -c "import sys" >nul 2>nul
    if not errorlevel 1 set "PY_CMD=py -3.12"
    if not defined PY_CMD (
        py -3.11 -c "import sys" >nul 2>nul
        if not errorlevel 1 set "PY_CMD=py -3.11"
    )
    if not defined PY_CMD (
        py -3 -c "import sys" >nul 2>nul
        if not errorlevel 1 set "PY_CMD=py -3"
    )
)
if not defined PY_CMD (
    python -c "import sys" >nul 2>nul
    if not errorlevel 1 set "PY_CMD=python"
)
if not defined PY_CMD (
    echo HATA: Python bulunamadi.
    echo 64-bit Python kurun: https://www.python.org/downloads/
    echo.
    pause
    exit /b 1
)
echo Python: %PY_CMD%

REM --- 3. npm bagimliliklari ---
REM npm ci her kosuda calisir: var olan node_modules yarim/eski kalmis
REM olabilir; 'npm ci' dizini silip package-lock'a gore temiz kurar.
echo.
echo [1/4] npm ci calisiyor...
call npm.cmd ci --no-audit --no-fund
if errorlevel 1 (
    echo HATA: npm ci basarisiz oldu.
    pause
    exit /b 1
)

REM --- 4. .venv ---
if not exist ".venv\Scripts\python.exe" (
    echo.
    echo [2/4] .venv olusturuluyor...
    %PY_CMD% -m venv .venv
    if errorlevel 1 (
        echo HATA: venv olusturulamadi.
        pause
        exit /b 1
    )
) else (
    echo [2/4] .venv mevcut, atlanıyor.
)

REM --- 5. pip requirements ---
echo.
echo [3/4] Python bagimliliklari kuruluyor (birkac dakika surebilir)...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 (
    echo UYARI: pip yukseltme basarisiz; devam ediliyor.
)
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
    echo HATA: requirements.txt kurulumu basarisiz.
    echo Torch/CUDA icin resmi PyTorch secicisine bakin: https://pytorch.org/
    pause
    exit /b 1
)

REM --- 6. .env ---
echo.
if not exist ".env" (
    copy /y ".env.example" ".env" >nul
    echo [4/4] .env olusturuldu - API anahtarlarinizi icine yazin.
) else (
    echo [4/4] .env mevcut, korundu.
)

echo.
echo ========================================
echo  Kurulum tamamlandi.
echo  Baslatmak icin: baslat.bat
echo ========================================
echo.
pause
exit /b 0
