@echo off
rem Creates a new scene folder from the template. Usage: new-scene.cmd [name] ["Title"]
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install version 22.18 or newer from https://nodejs.org and run this again.
  pause
  exit /b 1
)
node tools/new-scene.mjs %*
pause
