@echo off
chcp 65001 >nul
title 女武神计划: 极限战术 (Project Valkyrie 3D)
echo ========================================================
echo       正在启动《女武神计划: 极限战术》(Project Valkyrie 3D)
echo ========================================================
echo.

cd /d "%~dp0"

:: 检查 Node.js 环境
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [错误] 系统中未检测到 Node.js，请先安装 Node.js！
    echo 下载地址: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

:: 检查并安装依赖
if not exist "node_modules" (
    echo [1/3] 首次运行，正在自动安装项目依赖...
    call npm install
    if %errorlevel% neq 0 (
        echo [错误] 依赖安装失败，请检查网络连接。
        pause
        exit /b 1
    )
)

:: 检查并打包生产构建
if not exist "dist" (
    echo [2/3] 正在打包编译游戏代码...
    call npm run build
    if %errorlevel% neq 0 (
        echo [错误] 打包失败。
        pause
        exit /b 1
    )
)

echo [3/3] 正在启动本地游戏服务并自动打开浏览器...
echo.
echo ========================================================
echo  【游戏运行中】
echo   - 浏览器已自动打开游戏主页: http://127.0.0.1:60123/
echo   - 操作指南:
echo     * 鼠标瞄准 + 左键射击 + 右键精准开镜(ADS)
echo     * W A S D 移动 + SHIFT 冲刺 + SPACE 翻滚(无敌帧)
echo     * 1-4 切换武器 (突击步枪/霰弹枪/狙击炮/等离子重炮)
echo     * E 键 开启时空子弹时间 (减速70%)
echo   - 退出游戏时，直接关闭本命令行窗口即可。
echo ========================================================
echo.

:: 启动 vite preview 本地服务并在默认浏览器中唤起
call npx vite preview --host 127.0.0.1 --port 60123 --open
