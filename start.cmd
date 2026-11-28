@echo off
title Local AI
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 (
  echo.
  echo   Something went wrong - read the message above.
  pause
)
