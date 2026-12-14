@echo off
REM 确保本机 chatgpt-web API(8318)在线,不在线则拉起看门狗(看门狗会自动拉起 9224/9225 调试浏览器)
REM 可在切换到 chatgpt-web / chatgpt-guest 模型前运行,也可加入客户端启动流程
setlocal
set HERE=%~dp0
curl -s --max-time 3 http://127.0.0.1:8318/health >nul 2>&1
if %errorlevel%==0 (
  echo [OK] chatgpt-web API 在线 : 8318
) else (
  echo [START] chatgpt-web API 未响应,正在拉起看门狗...
  wscript /b "%HERE%watchdog-hidden.vbs"
  REM 看门狗就绪最多需要几秒
  timeout /t 5 /nobreak >nul
  curl -s --max-time 5 http://127.0.0.1:8318/health >nul 2>&1 && echo [OK] 已恢复 : 8318 || echo [WARN] 尚未就绪,请稍候几秒后重试或查看 data\watchdog.log
)
endlocal
