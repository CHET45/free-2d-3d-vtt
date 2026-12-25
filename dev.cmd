@echo off
rem Building a scene: serves it straight from the sources and reloads on every save. This computer only.
rem Usage: dev.cmd [scene] [--port 3001]
cd /d "%~dp0"
rem a ready archive brings a Node of its own (tools/pack.mjs)
if exist runtime\node.exe set "PATH=%~dp0runtime;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install version 22.18 or newer from https://nodejs.org and run this again.
  pause
  exit /b 1
)
node tools/node-version.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
node tools/deps.mjs
if errorlevel 1 (
  echo Installing dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    node tools/deps.mjs --failed
    pause
    exit /b 1
  )
)
node tools/run.mjs --dev %*
pause
