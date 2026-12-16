#!/usr/bin/env bash
# ============================================================================
# 人间有味 (goodtastehouse) · 服务器端 Git 实时同步与零停机原子发布脚本
# 用法（在服务器 /opt/renjian-youwei 下执行，或由本地 publish.ps1 / Webhook 远程触发）：
#   bash deploy/scripts/git_pull_and_deploy.sh [branch]
# 流程：
#   1. 从 GitHub 拉取最新提交（不触碰 .gitignore 保护的 runtime_data / .env / releases）
#   2. 自动提取 backend/__init__.py 中的最新 APP_VERSION 与 DATA_VERSION
#   3. 执行升级前 SQLite + 照片在线一致性备份
#   4. 构建新版静态/PWA 发布包（保留目录 inode 并留存 previous 回滚包）
#   5. 优先复用本机缓存镜像极速构建新版 API 镜像（免 Docker Hub 外网拉取超时），滚动重启容器
#   6. 执行健康检查与缓存隔离校验；若异常自动触发 rollback_release.sh 回滚
# ============================================================================
set -euo pipefail

BRANCH="${1:-main}"
SKIP_FETCH="${2:-}"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEPLOY_DIR="${PROJECT_DIR}/deploy"
RELEASES_DIR="${DEPLOY_DIR}/releases"
DATA_DIR="${DEPLOY_DIR}/runtime_data"

cd "${PROJECT_DIR}"

echo ">>> [1/6] 同步最新 Git 代码 (${BRANCH})..."
if [ "${SKIP_FETCH}" != "--skip-fetch" ]; then
  if ! timeout 10 git fetch origin "${BRANCH}"; then
    echo "    [提示] 服务器直连 GitHub 超时，改用已同步至本机 Git 库的 origin/${BRANCH} 提交。"
  fi
fi
LOCAL_BEFORE="$(git rev-parse HEAD 2>/dev/null || echo 'none')"
git checkout -B "${BRANCH}" "origin/${BRANCH}"
git reset --hard "origin/${BRANCH}"
chmod +x deploy/scripts/*.sh
COMMIT_SHA="$(git rev-parse --short HEAD)"

APP_VERSION="$(python3 -c "import backend; print(backend.APP_VERSION)")"
DATA_VERSION="$(python3 -c "import backend; print(backend.DATA_VERSION)")"
BUILD_ID="$(date -u +%Y%m%d)-v${APP_VERSION}-${COMMIT_SHA}"
echo "    当前目标版本: v${APP_VERSION} (${DATA_VERSION}, build=${BUILD_ID}, prev_commit=${LOCAL_BEFORE:0:7})"

echo ">>> [2/6] 执行升级前 SQLite + 私有照片在线一致性备份..."
mkdir -p "${RELEASES_DIR}" "${DATA_DIR}/backups"
if docker ps --format '{{.Names}}' | grep -qx 'renjian_youwei_api'; then
  docker exec renjian_youwei_api python scripts/backup_restore.py backup \
    --data-dir /data \
    --out-dir /data/backups \
    --tag "git-${COMMIT_SHA}" >/dev/null
  echo "    在线备份已完成（tag=git-${COMMIT_SHA}）。"
elif [ -f "${DATA_DIR}/renjian.db" ]; then
  python3 "${PROJECT_DIR}/scripts/backup_restore.py" backup \
    --data-dir "${DATA_DIR}" \
    --out-dir "${DATA_DIR}/backups" \
    --tag "git-${COMMIT_SHA}" >/dev/null
fi

echo ">>> [3/6] 生成纯净静态与 PWA 发布包 (v${APP_VERSION})..."
python3 "${PROJECT_DIR}/scripts/release_v2.py" --out-base "${RELEASES_DIR}" --version "${APP_VERSION}"

echo ">>> [4/6] 构建容器镜像 renjian-youwei-api:${APP_VERSION} ..."
BASE_IMAGE="$(docker images --format '{{.Repository}}:{{.Tag}}' | grep '^renjian-youwei-api:' | head -n 1 || true)"
if [ -n "${BASE_IMAGE}" ]; then
  TMP_DOCKERFILE="$(mktemp /tmp/Dockerfile.renjian.XXXXXX)"
  cat > "${TMP_DOCKERFILE}" <<EOF
FROM ${BASE_IMAGE}
USER root
COPY backend /app/backend
COPY scripts /app/scripts
RUN chown -R renjian:renjian /app
USER renjian
EOF
  docker build -t "renjian-youwei-api:${APP_VERSION}" -f "${TMP_DOCKERFILE}" "${PROJECT_DIR}" >/dev/null
  rm -f "${TMP_DOCKERFILE}"
else
  docker build -t "renjian-youwei-api:${APP_VERSION}" -f "${DEPLOY_DIR}/Dockerfile.api" "${PROJECT_DIR}"
fi

echo ">>> [5/6] 更新环境版本标识并滚动重启隔离容器..."
touch "${DEPLOY_DIR}/.env"
chmod 600 "${DEPLOY_DIR}/.env"
for kv in \
  "RENJIAN_APP_VERSION=${APP_VERSION}" \
  "RENJIAN_DATA_VERSION=${DATA_VERSION}" \
  "RENJIAN_BUILD_ID=${BUILD_ID}"; do
  k="${kv%%=*}"
  if grep -q "^${k}=" "${DEPLOY_DIR}/.env"; then
    sed -i "s|^${k}=.*|${kv}|" "${DEPLOY_DIR}/.env"
  else
    echo "${kv}" >> "${DEPLOY_DIR}/.env"
  fi
done
chmod 600 "${DEPLOY_DIR}/.env"

LOCAL_PORT="$(grep '^RENJIAN_LOCAL_PORT=' "${DEPLOY_DIR}/.env" | cut -d= -f2- || true)"
LOCAL_PORT="${LOCAL_PORT:-18920}"

cd "${DEPLOY_DIR}"
docker compose up -d --no-build
docker compose up -d --force-recreate nginx

echo ">>> [6/6] 验证回环健康检查与缓存隔离 (127.0.0.1:${LOCAL_PORT})..."
HEALTH_OK=0
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${LOCAL_PORT}/api/health" | grep -Eq "\"appVersion\"[[:space:]]*:[[:space:]]*\"${APP_VERSION}\""; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done

if [ "${HEALTH_OK}" -ne 1 ]; then
  echo "[ERROR] 健康检查未通过，自动回滚至上一可用版本！" >&2
  bash "${DEPLOY_DIR}/scripts/rollback_release.sh"
  exit 1
fi

RENJIAN_LOCAL_PORT="${LOCAL_PORT}" bash "${DEPLOY_DIR}/scripts/healthcheck.sh"
echo "=================================================================="
echo "Git 实时发布成功: v${APP_VERSION} (commit ${COMMIT_SHA}) 已在线上生效！"
echo "线上地址: https://food.trialmatch.xin/"
echo "=================================================================="
