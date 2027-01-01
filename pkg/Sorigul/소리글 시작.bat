@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0runtime\installed.txt" goto setup
if not exist "%~dp0runtime\python\pythonw.exe" goto setup
goto run
:setup
if not exist "%~dp0app\setup.ps1" goto lost
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\setup.ps1"
if not "%errorlevel%"=="0" goto end
:run
start "" "%~dp0runtime\python\pythonw.exe" "%~dp0app\sorigul.py"
goto end
:lost
powershell -NoProfile -Command "Write-Host ([regex]::Unescape('\uC18C\uB9AC\uAE00\uC758 \uB098\uBA38\uC9C0 \uD30C\uC77C\uC744 \uCC3E\uC9C0 \uBABB\uD588\uC5B4\uC694.\n\uC555\uCD95\uC744 \uD480\uC9C0 \uC54A\uACE0 \uC5F4\uC5C8\uAC70\uB098, \uC774 \uD30C\uC77C\uB9CC \uB2E4\uB978 \uACF3\uC5D0 \uC62E\uACA8 \uB454 \uAC83 \uAC19\uC544\uC694.\n\n1. \uB0B4\uB824\uBC1B\uC740 \uC555\uCD95 \uD30C\uC77C\uC744 \uB9C8\uC6B0\uC2A4 \uC624\uB978\uCABD \uB2E8\uCD94\uB85C \uB204\uB974\uACE0 [\uC555\uCD95 \uD480\uAE30]\uB97C \uACE0\uB974\uC138\uC694.\n2. \uD480\uB9B0 Sorigul \uD3F4\uB354\uB97C \uC5F4\uACE0, \uADF8 \uC548\uC758 \u2018\uC18C\uB9AC\uAE00 \uC2DC\uC791\u2019\uC744 \uB450 \uBC88 \uB204\uB974\uC138\uC694.\n'))"
pause
:end
endlocal
