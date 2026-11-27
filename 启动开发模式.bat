@echo off
chcp 65001 >nul
title 女武神计划: 极限战术 (Project Valkyrie 3D) - 开发模式
echo ========================================================
echo     正在启动《女武神计划: 极限战术》开发调试模式 (Vite)
echo ========================================================
echo.

cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 系统中未检测到 Node.js！
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo 正在安装依赖...
    call npm install
)

echo 正在启动 Vite 开发服务并自动打开浏览器...
echo.
call npx vite --host 127.0.0.1 --port 3000 --open

pause
