@echo off
rem Launcher for the my-creative-studio CLI (short name: mycs) on Windows.
rem Finds Node 22.12 or later on PATH and runs the bundled CLI in dist\ with all arguments.
setlocal

for %%I in ("%~dp0..") do set "ROOT=%%~fI"

where node >nul 2>nul
if errorlevel 1 goto no_node

for /f "delims=" %%V in ('node --version') do set "NODE_VERSION=%%V"
for /f "tokens=1,2 delims=." %%M in ("%NODE_VERSION:~1%") do (
  set "NODE_MAJOR=%%M"
  set "NODE_MINOR=%%N"
)
if %NODE_MAJOR% LSS 22 goto old_node
if %NODE_MAJOR% EQU 22 if %NODE_MINOR% LSS 12 goto old_node

if not exist "%ROOT%\dist\mycs.mjs" goto not_built

node "%ROOT%\dist\mycs.mjs" %*
exit /b %ERRORLEVEL%

:no_node
echo my-creative-studio needs Node 22.12 or later; node was not found on PATH. Install it from https://nodejs.org or with your package manager. 1>&2
exit /b 1

:old_node
echo my-creative-studio needs Node 22.12 or later; found %NODE_VERSION%. Install it from https://nodejs.org or with your package manager. 1>&2
exit /b 1

:not_built
echo my-creative-studio is not built: run npm install ^&^& npm run build in %ROOT% 1>&2
exit /b 1
