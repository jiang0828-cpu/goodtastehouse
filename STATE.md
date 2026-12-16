# STATE · 项目全局状态账本

> 主驾驶在每次派发新工单前必读；每次工单验收归档时必须同步更新。

## 当前阶段
- 2026-12-16 · **GitHub 代码仓库备份与服务器 Git 实时发布流水线已打通**（说明书 **v2.27**）：完整源码已推送至 https://github.com/jiang0828-cpu/goodtastehouse.git （`main` 分支，零密钥/零运行库泄露），阿里云 `/opt/renjian-youwei` 已切换为该仓库 Git 克隆工作区；后续执行 `git publish "说明"`（或 `scripts/publish.ps1`）即可一键上传 GitHub 并触发服务器自动备份、拉取与实时零停机发布至 https://food.trialmatch.xin/ 。
- 2026-12-16 · v2.7.0 阶段收尾。说明书 v2.11。反重力接手[修缮工单](.handoff/tasks/人间有味/2026-12-16-反重力接手与修缮.md)，先做 A、B 并按 C 验收，D 为后续建议。
- 2026-12-15 · 家庭厨房六种用餐场景、独立菜单及本餐采购单已发布。说明书 v2.10。53 项测试通过，默认端口统一为 18920。
- 应用 v2.7.0 已上线 https://food.trialmatch.xin/ ，Cloudflare 橙云与单主机 Strict 规则已启用。
- 已完成的线上只读预检事实（零破坏、零现有配置改动）：
  - 阿里云 ECS：`cn-hangzhou`（华东1 杭州），实例 `i-bp14bq0bwwlk9ggx1lnq`（`dev-nginx-key`），公网 IP `47.114.47.164`，`Ubuntu 24.04`（剩余磁盘 `9.2G`），已安装 `Docker 29.1.3`、`Docker Compose 2.40.3` 及宿主机 `nginx/1.24.0`（监听 `80` / `443`）；**实测 `127.0.0.1:18080` 已被既有服务占用**，已将本项目默认回环端口切换为 **`127.0.0.1:18920`**；已新建空目录 `/opt/renjian-youwei`。
  - 域名与 Cloudflare：主域名 `trialmatch.xin` 在阿里云的 DNS 服务器为 `opal.ns.cloudflare.com` / `yevgen.ns.cloudflare.com`（**未作任何修改**），归属于用户外部 Chrome 已登录的 **Google/Gmail Cloudflare 账号**（该账号已开通 Zero Trust Tunnels；注意勿使用无域名的 QQ 邮箱 Cloudflare 账号）。目标独立子域名已确认为 **`food.trialmatch.xin`**。
- 更新时间 2026-12-15 · 公网接入完成

## 已锁定架构决策
- [2026-12-15 18:22] 宿主机回环探活/反代端口由 `18080` 调整为 `127.0.0.1:18920`，避开 `47.114.47.164` 上已占用的 `18080` 端口；保持阿里云 `trialmatch.xin` 原有 Cloudflare DNS 服务器（`opal` / `yevgen`）不变
- [2026-12-15 16:58] 采用 SQLite 原生 `Connection.backup()` 在线事务一致性备份 + 私有照片库 + SHA-256 校验清单打包 `.tar.gz` 异地灾备，恢复前强制校验完整性并自动保存 `pre-restore-safety` 回退包
- [2026-12-15 16:48] 「朋友家的饭」云端分享物理隔离家庭禁忌资料，支持指定站内好友或口令有效期访问，撤回后分享卡片与关联照片地址即刻同步返回 `410`
- [2026-12-15 16:40] 邀请制四级权限（`admin` / `user` / `family_member` / `guest`），`scrypt` 密码哈希，会话仅存 SHA-256 摘要，私人照片经二进制魔数校验后隔离于 Web 静态目录之外，`/api/*` 与 Service Worker 双重严禁公共缓存
- [2026-12-15 16:25] 取消原腾讯云 EdgeOne / CloudBase 选型，采用既有阿里云 ECS（独立目录 `/opt/renjian-youwei` 与 `renjian_youwei_*` 隔离容器）+ Cloudflare Tunnel 主方案（或橙云 `Full (strict)` HTTPS 回源备选方案）+ FastAPI + SQLite WAL + PWA
- [2026-12-15 15:30] 品牌定稿「人间有味（小火慢炖，好友常来）」，永久保留 `ziwei_gourmet_state_v1` 等既有本地存储键、离线双击版 `index.html` 与 200 道菜号不变

## 已完成里程碑（归档记录）
<!-- ARCHIVE_LOG_START -->
- [2026-12-16 14:48] `v2.7.12 阿里云与 Cloudflare 公网正式发布上线`：经负责人授权，先生成线上 SQLite 一致性备份 `renjian-backup-pre-v2712-20261216T064440Z.tar.gz` 与 `releases/previous`、`rollback270` 回退包，再上传校验 `renjian-youwei-v2.7.12-deploy.tar.gz`（263 文件），滚动更新 `renjian_youwei_api:2.7.12` 与 `renjian_youwei_nginx`，完成 Migration 7 与 `super` 超级管理员初始化；公网 https://food.trialmatch.xin/ 实测 230 道菜谱、双击印章进后台及缓存隔离全绿，同机其余服务零影响，导出说明书 `v2.26`
- [2026-12-16 10:55] `v2.7.1–v2.7.4 本地修缮、宴席升级与 230 道食谱扩充`：完成六场合临时忌口与采购勾选隔离（`A1`）、动态菜谱计数与落盘/同步异常协调器（`A2`）、B 节 18 项界面替换稿、全站移除「AI 示意图」及页脚常驻存储小字、「一菜一故事」默认自动折叠及四字小标题（历史渊源/奇闻轶事/品评推荐）、「商务宴请 10 道 / 节庆家宴 12 道」升级，以及新增 `A9` 西餐 10 道、`A10` 日韩料理 10 道、`A11` 素菜 10 道（总计 **230 道**、230 张 WebP 配图、227 条原站视频），PWA `?v=2.7.4` 缓存版本对齐；36 项 Node + 22 项 Python 验收全绿，说明书更新并导出至 `v2.17`（线上未改动）
- [2026-12-15] 阿里云 v2.6.0 双容器健康，已通过回环探活、缓存隔离和管理员初始化。公网待确认 food 解析、签发证书、切换独立反代及验证橙云。
- [2026-12-15 18:10] `线上预检与部署包就绪`：通过阿里云云助手确认 `47.114.47.164` Docker/Compose 就绪、创建 `/opt/renjian-youwei`、避开已占用 `18080` 切换至 `18920`；生成 LF 规范化 Linux 部署包 `.handoff/out/deploy-pack/renjian-youwei-v2.6.0-deploy.tar.gz`（233 文件，4.84 MB）与交互向导 `scripts/aliyun_deploy_wizard.ps1`
- [2026-12-15 17:02] `T-019..T-021 (v2.4–v2.6)`：交付「朋友家的饭」指定好友/口令有效期可控分享与即时撤回、「家庭厨房」共享禁忌/共同菜单/菜篮子买菜勾选协作、轻量管理后台及 SQLite 在线一致性备份与异地恢复工具，通过 22 项 Python + 28 项 Node + 全栈 Playwright 验收，导出说明书 `v2.6` 及三册专用手册
- [2026-12-15 16:52] `T-017..T-018 (v2.2–v2.3)`：交付邀请制多角色账号体系、跨设备个人数据云同步及服务器私有照片库，导出说明书 `v2.3`
- [2026-12-15 16:48] `T-016 (v2.1)`：交付 PWA 多端安装、离线缓存、平滑更新与厨房大字模式/步骤计时器/屏幕常亮，导出说明书 `v2.1`
- [2026-12-15 16:35] `T-015 (v2.0)`：交付阿里云隔离容器编排、Nginx 动静缓存隔离、Cloudflare 双接入方案、健康检查及原子发布回滚脚本，导出说明书 `v2.0`
- [2026-12-15 16:00] `T-012..T-014`：完成「人间有味」品牌视觉升级、灶边小记与本机校验备份、`#dish=` 深链与 D0 纯净发布包演练
- [2026-12-15 15:15] `总工单 v1.3–v1.5 & 200道扩容`：新增 `A1`–`A8` 共 120 道至 200 道独立食谱，交付产品 v1.3/v1.4/v1.5
<!-- ARCHIVE_LOG_END -->

## 当前阻塞项
<!-- BLOCKED_LOG_START -->
- 无代码或线上部署阻塞。`v2.7.12` 已上线 https://food.trialmatch.xin/ ；负责人可随时在电脑、手机真机与微信中日常使用并体验。
<!-- BLOCKED_LOG_END -->
