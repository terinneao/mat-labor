@echo off
cd /d "%~dp0"
title TPSO material price viewer
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" %*
echo.
echo The server has stopped.
pause
