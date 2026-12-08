@echo off
cd /d "%~dp0"
echo Starting Crew Payroll on http://localhost:3000
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node server.js
pause
