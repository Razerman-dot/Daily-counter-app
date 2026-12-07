@echo off
rem Stops the helper, removes it from Windows startup and deletes the saved key.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0DailyCounterClicks.ps1" -Uninstall
pause
