@echo off
rem Short-name launcher for the my-creative-studio CLI on Windows; runs my-creative-studio.cmd.
call "%~dp0my-creative-studio.cmd" %*
exit /b %ERRORLEVEL%
