@echo off
setlocal DisableDelayedExpansion
if not exist "%~dp0runtime\node.exe" (
  echo The portable Node runtime is missing. Extract the whole archive before starting.
  pause
  exit /b 1
)
"%~dp0runtime\node.exe" "%~dp0app\runs.cjs" studio --open yes
if errorlevel 1 (
  echo Rezeal Performance could not start. See the message above.
  pause
  exit /b 1
)
