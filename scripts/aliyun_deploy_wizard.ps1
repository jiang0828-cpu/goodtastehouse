# ============================================================================
# 人间有味 v2.7 · 阿里云 ECS + Cloudflare Tunnel 交互式自助部署向导 (Windows PowerShell)
# 特点：
# 1. 全程在本机 PowerShell 终端运行，SSH 密码与 Cloudflare Token 由您亲自输入，绝不经过 AI 对话或写入代码库
# 2. 严格隔离于服务器 /opt/renjian-youwei 目录与 127.0.0.1 回环端口，零公网端口抢占，不影响已有网站/数据库
# ============================================================================
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$TarBundle = Join-Path $ProjectRoot ".handoff\out\deploy-pack\renjian-youwei-v2.7.0-deploy.tar.gz"

if (-not (Test-Path $TarBundle)) {
    Write-Host "[准备] 正在生成 Linux 纯净部署包..." -ForegroundColor Cyan
    python -B (Join-Path $PSScriptRoot "pack_server_bundle.py")
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Yellow
Write-Host "   人间有味 v2.7 · 阿里云服务器 + Cloudflare 自助上线向导" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Yellow
Write-Host ""

$ServerHost = (Read-Host "【第 1 步】请输入阿里云服务器公网 IP（直接回车默认 47.114.47.164）").Trim()
if (-not $ServerHost) { $ServerHost = "47.114.47.164" }

$SshUser = (Read-Host "请输入 SSH 登录用户名（直接回车默认 root）").Trim()
if (-not $SshUser) { $SshUser = "root" }

$SshPort = (Read-Host "请输入 SSH 端口（直接回车默认 22）").Trim()
if (-not $SshPort) { $SshPort = "22" }

$SshKeyPath = (Read-Host "若服务器使用指定 .pem 密钥文件请输入完整路径（使用密码或默认 ~/.ssh 密钥请直接回车）").Trim().Trim('"')
$SshBaseArgs = @("-p", $SshPort)
$ScpBaseArgs = @("-P", $SshPort)
if ($SshKeyPath) {
    if (-not (Test-Path $SshKeyPath)) { throw "未找到指定的密钥文件: $SshKeyPath" }
    $SshBaseArgs += @("-i", $SshKeyPath)
    $ScpBaseArgs += @("-i", $SshKeyPath)
}

$LocalPort = (Read-Host "请输入服务器本机回环探活端口（仅绑 127.0.0.1，直接回车默认 18920）").Trim()
if (-not $LocalPort) { $LocalPort = "18920" }

$SubDomain = (Read-Host "请输入独立子域名（直接回车默认 food.trialmatch.xin）").Trim()
if (-not $SubDomain) { $SubDomain = "food.trialmatch.xin" }

Write-Host ""
Write-Host ">>> [步骤 1/4] 连接阿里云服务器进行环境预检并创建独立目录 /opt/renjian-youwei ..." -ForegroundColor Cyan
Write-Host "    （接下来会出现系统的 SSH 密码提示，请输入服务器密码，输入时不显示字符属正常现象）" -ForegroundColor DarkGray

$PrecheckCmd = (@"
set -e
echo '--- 服务器系统与磁盘空间 ---'
uname -a
df -h /
echo '--- 检查 Docker 与 Docker Compose ---'
if ! command -v docker >/dev/null 2>&1; then
  echo '[NEED_DOCKER] 服务器尚未安装 Docker。'
  exit 3
fi
docker --version
docker compose version
echo '--- 检查回环端口 127.0.0.1:${LocalPort} 是否空闲 ---'
if ss -tln | grep -q ':${LocalPort} '; then
  echo '[WARN] 端口 ${LocalPort} 已被占用，建议重跑向导换用 18081！'
  exit 2
fi
mkdir -p /opt/renjian-youwei
echo '[OK] 环境预检通过，独立目录 /opt/renjian-youwei 已就绪。'
"@ -replace "`r", "")

ssh @SshBaseArgs "${SshUser}@${ServerHost}" $PrecheckCmd
if ($LASTEXITCODE -eq 3) {
    $InstallDocker = (Read-Host "检测到服务器尚未安装 Docker，是否使用阿里云镜像自动安装 Docker Engine 与 Compose 插件？(y/n，默认 y)").Trim().ToLower()
    if ($InstallDocker -ne "n") {
        $InstallCmd = (@"
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://mirrors.aliyun.com/docker-ce/linux/ubuntu/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
chmod a+r /etc/apt/keyrings/docker.gpg
echo "deb [arch=`$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://mirrors.aliyun.com/docker-ce/linux/ubuntu `$(. /etc/os-release && echo `$VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin python3
systemctl enable --now docker
mkdir -p /opt/renjian-youwei
docker --version
docker compose version
"@ -replace "`r", "")
        ssh @SshBaseArgs "${SshUser}@${ServerHost}" $InstallCmd
        if ($LASTEXITCODE -ne 0) { throw "Docker 自动安装失败。" }
    } else {
        throw "请先在服务器安装 Docker 后重试。"
    }
} elseif ($LASTEXITCODE -ne 0) {
    throw "服务器环境预检未通过，请按上方提示处理后重试。"
}

Write-Host ""
Write-Host ">>> [步骤 2/4] 上传 4.84 MB 纯净部署包至 /opt/renjian-youwei 并解压..." -ForegroundColor Cyan
scp @ScpBaseArgs "$TarBundle" "${SshUser}@${ServerHost}:/opt/renjian-youwei/renjian-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "部署包上传失败。" }

$UnpackCmd = (@"
set -e
cd /opt/renjian-youwei
tar -xzf renjian-deploy.tar.gz
rm -f renjian-deploy.tar.gz
chmod +x deploy/scripts/*.sh
if [ ! -f deploy/.env ]; then
  cp deploy/.env.example deploy/.env
  chmod 600 deploy/.env
fi
sed -i "s/^RENJIAN_LOCAL_PORT=.*/RENJIAN_LOCAL_PORT=${LocalPort}/" deploy/.env
echo '[OK] 部署包解压与基础配置完成。'
"@ -replace "`r", "")
ssh @SshBaseArgs "${SshUser}@${ServerHost}" $UnpackCmd

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "【第 3 步：在 Cloudflare 控制台创建独立 Tunnel（2 分钟）】" -ForegroundColor Green
Write-Host "1. 浏览器打开 https://one.dash.cloudflare.com/ 登录您的 Cloudflare 账号"
Write-Host "2. 左侧菜单点击 Networks（网络） -> Tunnels（隧道） -> Create a tunnel"
Write-Host "3. 选择 Cloudflared -> 名称填 renjian-youwei-prod -> Save tunnel"
Write-Host "4. 在页面中间复制生成的 Tunnel Token（eyJ... 开头的一长串字符）"
Write-Host "5. 点 Next 进入 Public Hostname（公共主机名）："
Write-Host "   - Subdomain + Domain 填您的子域名：$SubDomain"
Write-Host "   - Service Type 选 HTTP，URL 填：nginx:8080"
Write-Host "   - 点击 Save tunnel 保存"
Write-Host "==========================================================" -ForegroundColor Green
Write-Host ""

$UseTunnel = (Read-Host "是否现在输入 Cloudflare Tunnel Token？（直接回车=是；输入 n=暂不启用 Tunnel，仅启动本地回环容器）").Trim().ToLower()
$DeployFlag = ""

if ($UseTunnel -ne "n") {
    $SecureToken = Read-Host "请粘贴刚才复制的 Cloudflare Tunnel Token（加密隐藏输入）" -AsSecureString
    $Bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureToken)
    try {
        $PlainToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto($Bstr).Trim()
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr)
    }
    # 如果用户粘贴了整行 cloudflared service install eyJ...，自动提取 eyJ... Token 本体
    if ($PlainToken -match "(eyJ[A-Za-z0-9_\-=]+)") {
        $PlainToken = $Matches[1]
    }
    if (-not $PlainToken) { throw "未检测到有效 Token。" }

    Write-Host ">>> 正在通过加密标准输入将 Token 写入服务器 /opt/renjian-youwei/deploy/.env (chmod 600)..." -ForegroundColor Cyan
    $PlainToken | ssh @SshBaseArgs "${SshUser}@${ServerHost}" "tr -d '\r\n' > /tmp/.rj_tok && sed -i ""s|^CLOUDFLARE_TUNNEL_TOKEN=.*|CLOUDFLARE_TUNNEL_TOKEN=\$(cat /tmp/.rj_tok)|"" /opt/renjian-youwei/deploy/.env && rm -f /tmp/.rj_tok && chmod 600 /opt/renjian-youwei/deploy/.env"
    $PlainToken = $null
    $DeployFlag = "--tunnel"
}

Write-Host ""
Write-Host ">>> [步骤 4/4] 启动隔离容器组、执行健康检查并生成首个管理员账号与邀请码..." -ForegroundColor Cyan
$LaunchCmd = (@"
set -e
cd /opt/renjian-youwei
bash deploy/scripts/deploy_release.sh ${DeployFlag}
cd /opt/renjian-youwei/deploy
echo ''
echo '================ 管理员账号与首批亲友邀请码 ================'
docker compose exec -T api python scripts/admin_init.py --data-dir /data --username admin --generate-password --invites 3
echo '============================================================'
"@ -replace "`r", "")
ssh @SshBaseArgs "${SshUser}@${ServerHost}" $LaunchCmd

Write-Host ""
Write-Host "部署全部完成！请立即保存上方打印的「一次性随机初始管理员密码」与「初始亲友邀请码」。" -ForegroundColor Green
if ($SubDomain) {
    Write-Host "现在可在电脑、手机与微信中访问：https://$SubDomain" -ForegroundColor Yellow
}
