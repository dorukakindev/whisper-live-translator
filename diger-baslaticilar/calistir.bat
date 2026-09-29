@echo off
cd /d "%~dp0.."

REM Proje-ici sanal ortami (.venv, Python 3.11) tercih et: tum bagimliliklar
REM (webrtcvad, faster-whisper, torch...) ORADA kurulu. PATH'teki "python"
REM baska bir surume (orn. 3.14) isaret edebilir ve o surumde bu paketler
REM yoktur -> "ModuleNotFoundError: No module named 'webrtcvad'". Bu yuzden
REM once venv python'u dene, yoksa PATH'teki python'a dus.
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" buyedektir.py
) else if exist "venv\Scripts\python.exe" (
    "venv\Scripts\python.exe" buyedektir.py
) else (
    echo UYARI: .venv bulunamadi, PATH'teki python kullaniliyor.
    echo Eksik modul hatasi alirsaniz: .venv\Scripts\python.exe -m pip install -r requirements.txt
    REM 'where python' Windows App Execution Alias stub'unu da bulur; stub
    REM calistirildiginda Microsoft Store acar ve Python baslamaz. Gercek
    REM calisabilirligi 'python --version' ile dogrula, yoksa py'ye dus.
    python --version >nul 2>nul
    if not errorlevel 1 (
        python buyedektir.py
    ) else (
        py -3 buyedektir.py
    )
)
pause
