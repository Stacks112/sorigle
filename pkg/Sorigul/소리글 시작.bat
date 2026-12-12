@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0runtime\installed.txt" goto setup
if not exist "%~dp0runtime\python\pythonw.exe" goto setup
goto run
:setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\setup.ps1"
if errorlevel 1 goto end
:run
start "" "%~dp0runtime\python\pythonw.exe" "%~dp0app\sorigul.py"
:end
endlocal
