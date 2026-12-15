@echo off
cd /d "%~dp0"
set "HOST=127.0.0.1"
node server/main.ts --open
if errorlevel 1 pause
