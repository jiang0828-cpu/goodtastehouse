# 人间有味 v2.7 · 阿里云容器部署与 Cloudflare 配置手册

> 适用环境：已有阿里云 ECS（Linux，已运行其他网站/数据库/Nginx 亦可安全共存）+ 独立域名 + Cloudflare DNS 托管。  
> 核心原则：**独立目录、独立容器名、独立内网、零公网端口冲突、公共静态资源可缓存、个人与管理接口严禁公共缓存。**

---

## 本次生产现场优先于下方通用示例

应用 v2.7.0 已上线 https://food.trialmatch.xin/ ，Cloudflare 橙云与单主机 Strict 规则已启用。

发布、回滚及探活脚本默认使用 18920。用 GET 核对 /api/version 和 /api/auth/me 响应及缓存头，后者不支持 HEAD。回退至 2.6.0 时从 rollback260/files.tgz 恢复旧代码、配置和静态文件，用原镜像重建 api、nginx 两容器，保留 runtime_data。回退后显式指定 RENJIAN_LOCAL_PORT=18920 探活。

- 工作目录 /opt/renjian-youwei。API 镜像使用非 root 用户，挂载 runtime_data 须与容器 UID/GID 匹配。已加载镜像时在 deploy 下使用 `docker compose up -d --no-build --pull never --wait api nginx`。先执行 `export RENJIAN_LOCAL_PORT=18920` 再执行任何探活、发布、回滚脚本。不要再次初始化管理员或复制环境文件。
- 域名沿用 opal.ns.cloudflare.com 和 yevgen.ns.cloudflare.com。解析只在 Cloudflare 的 trialmatch.xin → DNS → Records 维护。阿里云云解析页面提示未接入属预期，不用补录 food，也不要据此更换 NS。
- 宿主机 renjian-youwei.conf 已链接至 /opt/renjian-youwei/food-live.conf，反代 127.0.0.1:18920。保留 acme 验证目录。续期检查用 `certbot renew --cert-name food.trialmatch.xin --dry-run`。仅在故障回退时切回 food-stage.conf，经 nginx -t 后平滑重载。全域 SSL 未改，其他灰云记录仍可见同一源站 IP。

## 一、部署前安全与隔离核对清单

| 检查项 | 隔离策略与影响范围 |
|---|---|
| 项目目录 | `/opt/renjian-youwei`（全新独立目录，不读写宿主机任何既有网站目录） |
| 容器与网络命名 | Compose 项目名 `renjian-youwei`；容器名固定为 `renjian_youwei_api`、`renjian_youwei_nginx`、`renjian_youwei_cloudflared`；桥接网络 `renjian_youwei_net` |
| 端口影响 | **公网端口占用：0 个**。宿主机仅在本地回环绑定 `127.0.0.1:18920`（可通过 `.env` 中 `RENJIAN_LOCAL_PORT` 调整），绝不触碰宿主机 `:80`、`:443`、`:3306`、`:5432`、`:6379` |
| 数据库与私人照片 | SQLite（WAL 模式）与用户私密照片统一存放在 `/opt/renjian-youwei/deploy/runtime_data/`（位于 Nginx 静态目录之外，仅经 FastAPI 鉴权流式读取） |

---

## 二、服务器目录初始化与首次构建（待负责人确认后执行）

1. **检查宿主机端口 `18920` 是否空闲**（若已被占用可改为 `18081` 等任意空闲回环端口）：
   ```bash
   ss -tlnp | grep 18920 || echo "18920 空闲可用"
   ```
2. **上传代码并配置服务器本地 `.env`（严禁将真实 `.env` 提交进代码仓库）**：
   ```bash
   sudo mkdir -p /opt/renjian-youwei
   sudo chown -R "$USER":"$USER" /opt/renjian-youwei
   # 将项目代码同步至 /opt/renjian-youwei 后：
   cd /opt/renjian-youwei/deploy
   cp .env.example .env
   chmod 600 .env
   ```
3. **生成 v2 静态与 PWA 纯净发布包**：
   ```bash
   cd /opt/renjian-youwei
   python3 scripts/release_v2.py --out-base deploy/releases --version 2.7.0
   ```

---

## 三、主方案 A：Cloudflare Tunnel 接入（推荐 · 零公网端口暴露）

### 1. Cloudflare Zero Trust 控制台配置
1. 登录 Cloudflare Dashboard → 进入 **Zero Trust** → **Networks** → **Tunnels**。
2. 点击 **Create a tunnel** → 选择 **Cloudflared** → 命名为 `renjian-youwei-prod`。
3. 复制生成的 **Tunnel Token**，填入服务器 `/opt/renjian-youwei/deploy/.env` 中的 `CLOUDFLARE_TUNNEL_TOKEN=...`（仅保存在服务器 `.env`，切勿外传）。
4. 在 Tunnel 的 **Public Hostname** 标签页点击 **Add a public hostname**：
   - **Subdomain**：如 `food`（对应独立子域名 `food.yourdomain.com`，不影响主域名及其他子域名）
   - **Domain**：选择您的独立域名
   - **Service Type**：`HTTP`
   - **URL**：`nginx:8080`（走 Docker 内部网络 `renjian_youwei_net` 直达容器 Nginx）

### 2. Cloudflare 缓存与安全规则设置（必查）
1. **SSL/TLS → Edge Certificates**：仅针对本站设置 HTTPS 跳转，保留全域设置（确保电脑、手机与微信内置浏览器均全程走 HTTPS，保障 PWA Service Worker 与屏幕常亮 API 正常工作）。
2. **Caching → Cache Rules**（双重保险）：
   - 虽然源站 Nginx 与 FastAPI 已对 `/api/*` 强制输出 `Cache-Control: private, no-store, no-cache, must-revalidate`，建议在 Cloudflare 再加一条规则：
     - 当 `URI Path` `starts with` `/api/` 时 → **Cache eligibility: Bypass cache**。
   - 公开菜谱配图 `/assets/dishes/*` 保持标准缓存（Standard），由 Cloudflare 边缘节点加速分发，降低阿里云 ECS 带宽消耗。

### 3. 启动容器并初始化管理员账号
```bash
cd /opt/renjian-youwei
bash deploy/scripts/deploy_release.sh --tunnel

# 在容器内初始化首个管理员账号（自动生成一次性随机强密码与 2 个亲友邀请码）
cd /opt/renjian-youwei/deploy
docker compose exec api python scripts/admin_init.py --data-dir /data --username admin --generate-password --invites 2
```

---

## 四、备选方案 B：Cloudflare 橙云代理 + Full (strict) HTTPS 回源

> **何时切换**：若您与家人在国内移动网络或微信内置浏览器实测 Cloudflare Tunnel 首屏耗时持续 > 2.5 秒，可平滑切换至备选方案 B（无需迁移任何数据库或照片）。

1. **停止 Tunnel 容器，保留 API 与容器 Nginx 在 `127.0.0.1:18920` 运行**：
   ```bash
   cd /opt/renjian-youwei/deploy
   docker compose stop cloudflared
   docker compose up -d api nginx
   ```
2. **签发 Cloudflare 源站证书（15 年免续期）**：
   - Cloudflare 控制台 → 您的域名 → **SSL/TLS** → **Origin Server** → **Create Certificate**（仅覆盖 `food.yourdomain.com`）。
   - 将证书保存至服务器 `/etc/nginx/certs/renjian_cf_origin.pem` 与 `/etc/nginx/certs/renjian_cf_origin.key`（`chmod 600`）。
   - 将该子域名的 SSL/TLS 模式设为 **Full (strict)**（可用 Configuration Rules 仅针对 `food.yourdomain.com` 开启 `Full (strict)`，避免影响主域名的其他子站！）。
3. **在宿主机既有 Nginx 添加独立 vhost**：
   - 参考 `deploy/nginx/host-nginx-cloudflare-strict.conf.example` 写入 `/etc/nginx/conf.d/renjian-youwei.conf`，反代至 `http://127.0.0.1:18920`。
   - 先执行 `sudo nginx -t` 校验无误，再执行 `sudo nginx -s reload` 平滑重载。
4. **Cloudflare DNS**：确认同名记录无冲突再添加 `A` 记录 `food` 指向阿里云 ECS 公网 IP，开启**橙色云朵（Proxied）**。

---

## 五、日常版本升级、健康检查与秒级回滚

- **健康与缓存头巡检**：
  ```bash
  bash /opt/renjian-youwei/deploy/scripts/healthcheck.sh
  ```
- **安全版本升级**（自动先做一致性备份 → 迁移数据库 → 切换 `releases/current` → 探活失败自动回滚）：
  ```bash
  bash /opt/renjian-youwei/deploy/scripts/deploy_release.sh --tunnel
  ```
- **手动秒级回滚至上一版本**：
  ```bash
  # 仅回滚前端与接口版本（保留最新用户日记数据）：
  bash /opt/renjian-youwei/deploy/scripts/rollback_release.sh

  # 连同数据库与照片一并回退至指定备份归档：
  bash /opt/renjian-youwei/deploy/scripts/rollback_release.sh --restore-db /opt/renjian-youwei/deploy/runtime_data/backups/renjian-backup-xxx.tar.gz
  ```
