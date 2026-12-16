@echo off
chcp 65001 >nul
title 人间有味 · 一键测试、上传 GitHub 并实时发布上线
cd /d "%~dp0"

echo ==============================================================
echo    人间有味 (food.trialmatch.xin) · 本地自检与一键实时上线
echo ==============================================================
echo.
echo [1/2] 正在执行本地前端与数据契约自检测试 (node --test) ...
node --test tests/*.test.js
if errorlevel 1 (
    echo.
    echo [错误] 本地测试未通过，已自动中止发布以保护线上站点！
    pause
    exit /b 1
)

echo.
set /p COMMIT_MSG=请输入本次更新备注（直接回车使用当前时间自动备注）: 
echo.
echo [2/2] 正在推送至 GitHub 并触发阿里云服务器实时拉取与零停机上线...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\publish.ps1" "%COMMIT_MSG%"
if errorlevel 1 (
    echo.
    echo [错误] 同步或线上发布失败，请查看上方提示（服务器已具备自动回滚保护）。
    pause
    exit /b 1
)

echo.
echo ==============================================================
echo    全部完成！线上站点 https://food.trialmatch.xin/ 已实时更新。
echo ==============================================================
pause
