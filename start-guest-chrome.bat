@echo off
chcp 65001 >nul
REM ============================================
REM  启动「未登录游客」通道的 Chrome(端口 9225)
REM  用一份独立 profile 访问 chatgpt.com,
REM  请求记在匿名身份上,和你的 ChatGPT 账号完全隔离。
REM  只需运行一次,之后保持这个 Chrome 开着即可。
REM ============================================

set "PROFILE=C:\chatgpt-guest-profile"

if not defined CHROME set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"

if not exist "%CHROME%" (
    echo 找不到 Chrome / Edge,请把脚本里的 CHROME 改成你本机的实际路径。
    pause
    exit /b 1
)

curl -s --max-time 2 http://127.0.0.1:9225/json/version >nul 2>&1
if %errorlevel%==0 (
    echo 游客 Chrome 已在 9225 运行,无需重复启动。
    pause
    exit /b 0
)

echo 启动游客 Chrome(profile: %PROFILE%)...
echo 注意:这个窗口里 ***不要登录任何 ChatGPT 账号***,否则就失去意义了。
start "" "%CHROME%" --remote-debugging-port=9225 --user-data-dir="%PROFILE%" --no-first-run --no-default-browser-check --disable-features=Translate "https://chatgpt.com/"

timeout /t 8 /nobreak >nul
echo.
echo 校验端口 9225:
curl -s --max-time 3 http://127.0.0.1:9225/json/version
echo.
echo.
echo 完成。回到主程序用模型名 chatgpt-guest 即可走这条通道。
echo 关闭此窗口不影响 Chrome 运行。
pause
