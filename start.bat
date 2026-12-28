@echo off
REM ============================================================================
REM Jindal Steel & Power - In-Motion Weighbridge Dashboard
REM One launcher: first run creates the .venv and installs the packages, then starts the site.
REM   start.bat          start the site (waitress, settings from .env)
REM   start.bat setup    create / change the .env settings file
REM   start.bat dev      Flask development server
REM ============================================================================
setlocal
cd /d "%~dp0"
TITLE IMWB Weighbridge Production Server

python --version >nul 2>&1
if errorlevel 1 (
    if not exist ".venv\Scripts\python.exe" (
        echo [ERROR] Python was not found in PATH. Install Python 3.10+ or add it to PATH.
        pause
        exit /b 1
    )
)

if not exist ".venv\Scripts\python.exe" (
    echo [*] Creating virtual environment in .venv ...
    python -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Could not create the virtual environment.
        pause
        exit /b 1
    )
)
set "PY=.venv\Scripts\python.exe"

"%PY%" -c "import flask, waitress, openpyxl, tzdata" 2>nul
if errorlevel 1 (
    echo [*] Installing the required packages from requirements.txt ...
    "%PY%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [ERROR] Package installation failed. Check the network connection and try again.
        pause
        exit /b 1
    )
)

if not exist ".env" if /i not "%~1"=="setup" (
    echo [INFO] No .env file yet - the site will show simulated data. Run "start.bat setup" to connect the database.
)

echo.
echo Starting the dashboard. Press CTRL+C to stop it.
echo.
"%PY%" app.py %*

echo.
echo The server has stopped.
pause
