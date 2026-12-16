#!/usr/bin/env bash
# ============================================================================
# 人间有味 v2.x 阿里云服务器原子发布脚本（含自动备份、健康检查与失败自动回滚）
# 用法（在服务器独立项目目录 /opt/renjian-youwei 下执行）：
#   bash deploy/scripts/deploy_release.sh [--tunnel]
# ============================================================================
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEPLOY_DIR="${PROJECT_DIR}/deploy"
RELEASES_DIR="${DEPLOY_DIR}/releases"
DATA_DIR="${DEPLOY_DIR}/runtime_data"
LOCAL_PORT="${RENJIAN_LOCAL_PORT:-18920}"
USE_TUNNEL="${1:-}"

echo "[1/5] 执行升级前 SQLite 一致性在线备份与照片归档..."
mkdir -p "${RELEASES_DIR}" "${DATA_DIR}/backups"
if [ -f "${DATA_DIR}/renjian.db" ]; then
  python3 "${PROJECT_DIR}/scripts/backup_restore.py" backup \
    --data-dir "${DATA_DIR}" \
    --out-dir "${DATA_DIR}/backups" \
    --tag "pre-deploy"
fi

echo "[2/5] 构建新版纯净静态与 PWA 发布包（自动保留 previous 回退包）..."
python3 "${PROJECT_DIR}/scripts/release_v2.py" --out-base "${RELEASES_DIR}"

echo "[3/5] 启动/滚动更新隔离容器组 renjian-youwei..."
cd "${DEPLOY_DIR}"
if [ "${USE_TUNNEL}" = "--tunnel" ]; then
  docker compose --profile tunnel up -d --build
  docker compose --profile tunnel up -d --force-recreate nginx
else
  docker compose up -d --build
  docker compose up -d --force-recreate nginx
fi

echo "[4/5] 轮询健康检查接口 http://127.0.0.1:${LOCAL_PORT}/api/health ..."
HEALTH_OK=0
for i in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:${LOCAL_PORT}/api/health" | grep -q '"status":"ok"'; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [ "${HEALTH_OK}" -ne 1 ]; then
  echo "[ERROR] 新版本健康检查未通过，立即触发自动回滚！" >&2
  bash "${DEPLOY_DIR}/scripts/rollback_release.sh"
  exit 1
fi

echo "[5/5] 校验动静缓存隔离响应头并输出状态..."
bash "${DEPLOY_DIR}/scripts/healthcheck.sh"
echo "发布完成：人间有味当前版本已就绪，回滚备份已保留于 ${RELEASES_DIR}/previous。"
