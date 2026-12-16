#!/usr/bin/env bash
# ============================================================================
# 人间有味 v2.x 一键回滚脚本（静态/PWA 发布包回切 previous + 可选数据库快照恢复）
# 用法：
#   bash deploy/scripts/rollback_release.sh [--restore-db /path/to/backup.tar.gz]
# ============================================================================
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEPLOY_DIR="${PROJECT_DIR}/deploy"
RELEASES_DIR="${DEPLOY_DIR}/releases"
DATA_DIR="${DEPLOY_DIR}/runtime_data"
LOCAL_PORT="${RENJIAN_LOCAL_PORT:-18920}"

if [ ! -f "${RELEASES_DIR}/previous/index.html" ]; then
  echo "[ERROR] 未找到可回滚的前一版本目录 ${RELEASES_DIR}/previous" >&2
  exit 1
fi

echo "[1/3] 将静态发布目录切换回 previous 已验证版本..."
python3 "${PROJECT_DIR}/scripts/release_v2.py" --out-base "${RELEASES_DIR}" --rollback

if [ "${1:-}" = "--restore-db" ] && [ -n "${2:-}" ]; then
  echo "[2/3] 按指定归档恢复数据库与私有照片: ${2}"
  cd "${DEPLOY_DIR}"
  docker compose stop api
  python3 "${PROJECT_DIR}/scripts/backup_restore.py" restore \
    --archive "${2}" \
    --data-dir "${DATA_DIR}"
  docker compose start api
else
  echo "[2/3] 重载容器配置并保留当前用户数据库..."
  cd "${DEPLOY_DIR}"
  docker compose restart api
  docker compose up -d --force-recreate nginx
fi

echo "[3/3] 验证回滚后健康状态..."
sleep 2
curl -fsS "http://127.0.0.1:${LOCAL_PORT}/api/health"
echo ""
echo "回滚完成：系统已恢复至上一可用版本。"
