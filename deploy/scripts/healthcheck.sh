#!/usr/bin/env bash
# ============================================================================
# 人间有味 v2.x 运行健康检查与缓存安全核验脚本
# ============================================================================
set -euo pipefail

LOCAL_PORT="${RENJIAN_LOCAL_PORT:-18920}"
BASE_URL="http://127.0.0.1:${LOCAL_PORT}"

echo "=== 1. 接口健康检查 (/api/health) ==="
HEALTH_JSON="$(curl -fsS "${BASE_URL}/api/health")"
echo "${HEALTH_JSON}"
echo "${HEALTH_JSON}" | grep -q '"status":"ok"'

echo "=== 2. 隐私接口禁止公共缓存头检查 (/api/auth/me) ==="
API_HEADERS="$(curl -sSI "${BASE_URL}/api/auth/me")"
echo "${API_HEADERS}" | grep -i "cache-control" | grep -qi "no-store"

echo "=== 3. 公开配图允许公共缓存头检查 (/assets/dishes/lu01.webp) ==="
ASSET_HEADERS="$(curl -sSI "${BASE_URL}/assets/dishes/lu01.webp")"
echo "${ASSET_HEADERS}" | grep -i "cache-control" | grep -qi "public"

echo "ALL HEALTH & CACHE ISOLATION CHECKS PASSED."
