@echo off
setlocal DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_COMPILE_CACHE="
set "NODE_V8_COVERAGE="
set "NODE_REDIRECT_WARNINGS="
set "NODE_DISABLE_COMPILE_CACHE=1"
set "NODE_EXE=node.exe"
if exist "%~dp0runtime\node.exe" set "NODE_EXE=%~dp0runtime\node.exe"
if exist "%~dp0release-manifest.json" if not exist "%~dp0runtime\node.exe" goto broken
"%NODE_EXE%" "%~dp0agent\desktop.cjs" --demo
if errorlevel 1 goto failed
exit /b 0
:broken
echo Incomplete package. Extract the verified ZIP to a new folder.
:failed
pause
exit /b 1
