# 人间有味（原滋味美食）· 项目交接状态账本

## 当前 Harness
Antigravity · 应用 **v2.7.12 已正式上线** https://food.trialmatch.xin/ 且已建立 GitHub 备份与服务器 Git 实时发布流水线 https://github.com/jiang0828-cpu/goodtastehouse.git （说明书 **v2.27**）。

## 宪法版本
SCOPE v1.4.0 sha=f333173a ACK

## 已完成
1. **`v2.0`–`v2.6` 全套程序、测试与文档 100% 本地完成并归档**：
   - 保留 200 道食谱基线与双击 `index.html` 纯离线版；完成 FastAPI + SQLite WAL + 私有照片库 + PWA + 厨房大字/计时/常亮 + 邀请制四级角色 + 跨端云同步 + 「朋友家的饭」可控分享与即时撤回 + 「家庭厨房」共同菜单与菜篮子勾选 + 轻量管理后台与 SQLite `Connection.backup()` 在线一致性备份/异地恢复。
   - 22 项 Python 测试 + 28 项 Node 测试 + Docker Compose 三模式校验 + Chromium 全栈多端联调全部通过。
   - 唯一正式说明书已更新至 `v2.6`（`docs/人间有味说明书.md` 及 `docs/export/人间有味说明书_最新.html`），并配套 `docs/manuals/01..03-*.md` 三册操作手册。
   - 已生成 LF 规范化的 Linux 生产部署归档包：`.handoff/out/deploy-pack/renjian-youwei-v2.6.0-deploy.tar.gz`（233 文件，4.84 MB）及本机交互部署脚本 `scripts/aliyun_deploy_wizard.ps1`。
2. **阿里云 ECS 与域名线上只读摸底（零破坏、零现有配置改动）**：
   - 服务器：华东1（杭州）`i-bp14bq0bwwlk9ggx1lnq`（名称 `dev-nginx-key`，公网 IP `47.114.47.164`，`Ubuntu 24.04` 2C2G，剩余磁盘 `9.2G`）。已安装 `Docker 29.1.3`、`Docker Compose 2.40.3`，宿主机运行 `nginx/1.24.0` 监听 `80`/`443`。
   - **关键端口避让**：实测服务器上 `127.0.0.1:18080` 已被其他服务占用，已将 `deploy/.env.example`、`deploy/docker-compose.yml`、`deploy/nginx/host-nginx-cloudflare-strict.conf.example` 与 `scripts/aliyun_deploy_wizard.ps1` 的默认回环端口统一改为 **`18920`**（`127.0.0.1:18920`）。
   - 已在服务器上创建独立空目录 `/opt/renjian-youwei`（未改动宿主机任何已有容器、Nginx 配置或防火墙）。
   - 域名：主域名 `trialmatch.xin` 在阿里云的 DNS 服务器为 `opal.ns.cloudflare.com` / `yevgen.ns.cloudflare.com`（**完全未改动**），实际归属在用户**外部 Chrome 已登录的 Google/Gmail Cloudflare 账号**下（该账号已开通 Zero Trust Tunnels 且运行着 `ai-workbench` 等现有业务；切勿改用无域名的 QQ 邮箱 Cloudflare 账号）。用户已确认目标子域名为 **`food.trialmatch.xin`**。

3. 2026-12-15 Codex 复核 233 个文件并校验包，Docker Hub 在 ECS 拉取超时，改本机 linux/amd64 构建、SHA-256 校验传输及加载。已启动 API 与 Nginx，绑定 127.0.0.1:18920，生成 213 个前端文件。数据库确认 1 个用户、3 个邀请码。独立 Nginx 验证站已加载，原六站响应码一致。

4. 公网浏览器已验证 200 道菜、搜索和详情。API 返回 private, no-store，原六站响应码保持一致，Certbot 模拟续期通过。手机真机、微信和正式账号跨端同步待验。

5. **2026-12-16 反重力完成 `v2.7.1`–`v2.7.2` 本地修缮、文案替换、页脚精简、「一菜一故事」默认折叠与验收（说明书 `v2.14`，未改动线上环境）**：
   - 先复现 `v2.7.0` 跨场景串忌口与清空勾选问题（`.handoff/out/v271-verification/reproduction_v270_baseline.json`），完成 `A1` 每场景独立 `avoid` 与 `activeKeys` 同名同量同单位勾选保留、在席成员限制变更全场景重筛（禁止从旧草稿带回被排除菜）、空菜单隐藏采购单与全抵扣提示。
   - 完成 `A2` 顶部动态可见菜谱计数（加载期显示 `正在准备菜谱…`，移除写死 `200`）与页脚异常协调器；按负责人明确指示，全站移除「AI 示意图」与「心头好、评分与记录保存在当前浏览器」常驻字样，页脚默认仅保留「有味 · 日子寻常，三餐有味。」；并将详情弹窗「一菜一故事」改为默认自动折叠、点击展开，让备料与烹调步骤直接呈现首屏。
   - 完成 `B` 节界面替换稿、宽窄屏登录按钮、分享前可见字段实时预览、视频入口三分级（`看这道菜的做法` / `看相关技法` / `搜同名做法`）及 `?v=2.7.2` PWA 缓存一致性升级。
   - 新增 `tests/v271_polish.test.js`（5 项），全量 Node `36/36`、Python `22/22` 及 Chromium 多视口/慢网/断网/多会话实测全部通过。

## 进行中
无阻塞任务。`v2.7.12` 已完成阿里云容器滚动升级与公网 `https://food.trialmatch.xin/` 验收归档（`releases/previous`、`rollback270` 与 `renjian-backup-pre-v2712-20261216T064440Z.tar.gz` 回退链完整保留）。

## 下一步
1. **待负责人确认事项**：
   - 是否批准将本地已验收的 `v2.7.1` 按 `docs/manuals/01-阿里云容器与Cloudflare接入部署手册.md` 备份并发布至 `https://food.trialmatch.xin/`。
   - **真机与正式账号未验项补验**：物理手机浏览器、微信内置浏览器及获准正式测试账号跨端同步与撤回（当前本地仅完成 Chromium 触屏模拟与临时虚构账号多会话验证，按工单要求明确列为“未验”）。
   - 选定下一阶段路线（`v2.8` 三道徽州菜视频核验与 10 道日常菜点饮品试补，或 `v2.9` 场景菜单冲突预览转入「一周食光」）。
2. **线上运维备忘（保持不变）**：
   - 本机 SSH 配置 `yanwu-aliyun` 可用，严禁重复初始化管理员，严禁将明文密钥或密码带回聊天。
   - 域名沿用 `opal.ns.cloudflare.com` 和 `yevgen.ns.cloudflare.com`，解析仅在 Cloudflare `trialmatch.xin → DNS → Records` 维护。
   - 发布获准前严禁直接编辑 `deploy/releases/` 副本或改动线上容器。

## 门禁结果
- 2026-12-16 `v2.7.1` 本地修缮实测：
- `harness.ps1 gate`：PASS。
- `python -B -m unittest discover -s tests -v`：22 / 22 OK。
- `node --test tests/*.test.js`：36 / 36 PASS（含新增 `tests/v271_polish.test.js` 5 项）。
- Chromium 1440px + 模拟触屏 390px/320px 六场景、慢网首点、`file://` 离线双击、PWA `?v=2.7.1` 资源一致性与本地多会话分享撤回 `410`/换号隔离：PASS（物理手机真机与微信：未验）。
- `git diff --check`：PASS。
