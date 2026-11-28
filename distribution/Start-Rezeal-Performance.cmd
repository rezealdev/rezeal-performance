@echo off
setlocal DisableDelayedExpansion
if not exist "%~dp0runtime\node.exe" goto incomplete
if not exist "%~dp0app\runs.cjs" goto incomplete
"%~dp0runtime\node.exe" "%~dp0app\runs.cjs" studio --open yes
if errorlevel 1 (
  echo Rezeal Performance could not start. See the message above.
  pause
  exit /b 1
)
exit /b 0

:incomplete
echo The portable package is incomplete. Extract the whole ZIP to a folder, then run this script from that folder.
pause
exit /b 1
