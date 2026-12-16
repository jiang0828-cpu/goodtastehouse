# ============================================================================
# 人间有味 (goodtastehouse) · 本地一键「上传 GitHub + 触发服务器 Git 拉取实时发布」脚本
# 用法（在项目根目录或任意位置执行）：
#   powershell -ExecutionPolicy Bypass -File scripts/publish.ps1 "提交说明（可选）"
# 或使用已配置的 Git 别名：
#   git publish "提交说明"
# ============================================================================
param(
    [Parameter(Position = 0)]
    [string]$Message = "",
    [string]$Branch = "main",
    [string]$SshHost = "yanwu-aliyun",
    [string]$RemoteDir = "/opt/renjian-youwei"
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host ">>> [1/3] 检查本地代码变更并推送至 GitHub (origin/$Branch)..." -ForegroundColor Cyan
$Status = git status --porcelain
if ($Status) {
    if (-not $Message) {
        $NowStr = Get-Date -Format "yyyy-MM-dd HH:mm"
        $Message = "chore(release): sync and deploy ($NowStr)"
    }
    git add -A
    git commit -m $Message
    if ($LASTEXITCODE -ne 0) { throw "Git 提交失败。" }
} else {
    Write-Host "    工作区无新增未提交改动，直接同步已有提交..." -ForegroundColor DarkGray
}

git push origin "HEAD:$Branch"
if ($LASTEXITCODE -ne 0) { throw "推送至 GitHub 失败，请检查网络或 GitHub 凭据。" }

Write-Host ">>> [2/3] 经 SSH 极速同步 Git 对象至阿里云服务器并触发原子发布（免国内服务器直连 GitHub 波动）..." -ForegroundColor Cyan
if (Test-Path "C:/Windows/System32/OpenSSH/ssh.exe") {
    $env:GIT_SSH_COMMAND = "C:/Windows/System32/OpenSSH/ssh.exe -o BatchMode=yes"
}
git push -f "ssh://$SshHost$RemoteDir" "HEAD:refs/remotes/origin/$Branch"
if ($LASTEXITCODE -ne 0) { throw "向阿里云服务器同步 Git 提交失败。" }

ssh -o BatchMode=yes $SshHost "git -C $RemoteDir checkout -B $Branch origin/$Branch && git -C $RemoteDir reset --hard origin/$Branch && bash $RemoteDir/deploy/scripts/git_pull_and_deploy.sh $Branch --skip-fetch"
if ($LASTEXITCODE -ne 0) { throw "服务器端 Git 拉取或容器发布失败（已触发自动回滚保护）。" }

Write-Host ">>> [3/3] 核验公网正式站点 https://food.trialmatch.xin/api/health ..." -ForegroundColor Cyan
$HealthJson = curl.exe -fsSL "https://food.trialmatch.xin/api/health"
Write-Host "    公网健康状态: $HealthJson" -ForegroundColor Green
Write-Host "发布全部完成！线上地址: https://food.trialmatch.xin/" -ForegroundColor Yellow
