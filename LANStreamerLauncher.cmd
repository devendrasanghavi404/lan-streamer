@echo off
setlocal
cd /d "%~dp0"

set "EXE_PATH=launcher\ui\bin\Release\net8.0-windows\LANStreamerLauncher.exe"

if exist "%EXE_PATH%" (
    start "" "%EXE_PATH%"
    exit /b 0
)

where dotnet >nul 2>nul
if %errorlevel% equ 0 (
    echo Building WPF launcher...
    dotnet build "launcher\ui\LANStreamerLauncher.csproj" -c Release
    if %errorlevel% equ 0 if exist "%EXE_PATH%" (
        start "" "%EXE_PATH%"
        exit /b 0
    )
)

echo [.NET SDK unavailable or launcher build failed] Falling back to PowerShell launcher core...
powershell -NoProfile -ExecutionPolicy Bypass -File "launcher\lan-streamer-core.ps1"
pause
