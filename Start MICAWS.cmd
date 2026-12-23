@echo off
setlocal
title Start MICAWS
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-micaws.ps1"
if errorlevel 1 (
  echo.
  pause
  exit /b 1
)
