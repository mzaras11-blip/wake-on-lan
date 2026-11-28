@echo off
rem wol_host.bat - launcher for the Wake on LAN native messaging host.
rem Chrome runs this file (named in com.swishgame.wakeonlan.json); it
rem starts wol_host.py with the first Python it can find. stdin/stdout
rem pass straight through untouched - nothing here may print to stdout.

set "HOST_PY=%~dp0wol_host.py"

where py >nul 2>nul
if %errorlevel% equ 0 (
  py -3 "%HOST_PY%"
  exit /b %errorlevel%
)

where python >nul 2>nul
if %errorlevel% equ 0 (
  python "%HOST_PY%"
  exit /b %errorlevel%
)

rem Fallback: the Alpaca Python environment on Michael's PC.
if exist "%USERPROFILE%\alpaca_env\Scripts\python.exe" (
  "%USERPROFILE%\alpaca_env\Scripts\python.exe" "%HOST_PY%"
  exit /b %errorlevel%
)

rem No Python found. Chrome reports this as a failed host start; the
rem extension popup shows its "helper not found" state.
exit /b 1
