@echo off
rem Opens the settings window. Saving starts the helper (and makes it start with Windows).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0DailyCounterClicks.ps1" -Setup
