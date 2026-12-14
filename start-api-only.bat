@echo off
chcp 65001 >nul
REM 只启动 API,不动浏览器(适合已经手动开好调试版 Chrome 的情况)
cd /d "%~dp0"
node server.js
