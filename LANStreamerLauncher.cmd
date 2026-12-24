@echo off
setlocal
cd /d "%~dp0"

set "EXE_PATH=launcher\ui\bin\Release\net8.0-windows\LANStreamerLauncher.exe"

where dotnet >nul 2>nul
if not errorlevel 1 (
    echo Building WPF launcher...
    dotnet build "launcher\ui\LANStreamerLauncher.csproj" -c Release
    if errorlevel 1 goto build_failed
    if not exist "%EXE_PATH%" goto build_failed
    start "" "%EXE_PATH%"
    exit /b 0
)

if exist "%EXE_PATH%" (
    echo .NET SDK unavailable; starting the existing launcher build.
    start "" "%EXE_PATH%"
    exit /b 0
)

echo [.NET SDK unavailable] Falling back to PowerShell launcher core...
powershell -NoProfile -ExecutionPolicy Bypass -File "launcher\lan-streamer-core.ps1"
pause
exit /b 0

:build_failed
echo Launcher build failed. The existing executable was not started because it may be out of date.
pause
exit /b 1
