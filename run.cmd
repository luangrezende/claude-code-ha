@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20 or newer is required: https://nodejs.org & exit /b 1)
echo Running tests...
node --test
if errorlevel 1 (echo Tests failed. & exit /b 1)
echo.
echo Tests passed. To install the collector as a background task, run in an elevated PowerShell:
echo   .\scripts\install-task.ps1 -HaUrl http://homeassistant.local:8123 -WebhookId ^<webhook-id^> -Label main
echo See README.md for the Home Assistant setup.
