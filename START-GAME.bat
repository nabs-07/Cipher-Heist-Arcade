@echo off
title Cipher Heist
cd /d "%~dp0"
start "" cmd /c "timeout /t 5 >nul & start http://localhost:3001"
node server.js
pause
