/* ==========================================================================
 * 人间有味 (Renjian Youwei) v2.1–v2.7 Service Worker
 * 安全与离线铁律：
 * 1. 所有 /api/* 与 /healthz 请求（登录、同步、私人照片、好友分享、家庭协作、管理后台）
 *    严格执行 NetworkOnly，绝不写入任何 Service Worker Cache！
 * 2. 核心公开壳资源预缓存 + 公开菜谱配图按需缓存，断网亦可流畅查 200 道食谱与做菜步骤。
 * 3. 版本升级采用等待激活 + 用户点击平滑刷新，绝不强行刷新打断灶台做菜。
 * ========================================================================== */
'use strict';

const CACHE_VERSION = 'renjian-pwa-2.7.13-20261216';
const SHELL_CACHE = CACHE_VERSION + '-shell';
const DISH_IMAGE_CACHE = CACHE_VERSION + '-dishes';

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=2.7.13',
  './app.js?v=2.7.13',
  './cloud-app.js?v=2.7.13',
  './manifest.webmanifest',
  './data/recipes.js',
  './data/videos.js',
  './data/catalog-extra.js?v=2.7.13',
  './assets/ui/seal-logo.svg',
  './assets/ui/dish-fallback.svg',
  './assets/ui/pwa-icon-192.png',
  './assets/ui/pwa-icon-512.png'
];

function isPrivateOrApiPath(urlObj) {
  const p = urlObj.pathname || '';
  return (
    p.startsWith('/api/') ||
    p.includes('/api/') ||
    p === '/healthz' ||
    p.endsWith('/healthz')
  );
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return cache.addAll(PRECACHE_URLS);
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== SHELL_CACHE && key !== DISH_IMAGE_CACHE) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function (event) {
  const data = event && event.data ? event.data : {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (!req || req.method !== 'GET') {
    return;
  }

  let parsed;
  try {
    parsed = new URL(req.url);
  } catch (_err) {
    return;
  }

  // 跨源请求（如按需点击的 B 站外链视频）与全部 /api/* 隐私接口一律不进缓存
  if (parsed.origin !== self.location.origin || isPrivateOrApiPath(parsed)) {
    return;
  }

  // 公开菜谱 WebP 配图：Cache-First + 后台补存，保障手机离线看菜图流畅省流量
  if (parsed.pathname.includes('/assets/dishes/')) {
    event.respondWith(
      caches.open(DISH_IMAGE_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) {
            return cached;
          }
          return fetch(req).then(function (networkResp) {
            if (networkResp && networkResp.status === 200) {
              cache.put(req, networkResp.clone());
            }
            return networkResp;
          });
        });
      })
    );
    return;
  }

  // HTML 导航与核心 JS/CSS：Network-First 优先经服务端校验拿最新版，断网无缝回退本地预缓存
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then(function (networkResp) {
        if (networkResp && networkResp.status === 200) {
          const copy = networkResp.clone();
          caches.open(SHELL_CACHE).then(function (cache) {
            cache.put(req, copy);
          });
        }
        return networkResp;
      })
      .catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached) {
            return cached;
          }
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        });
      })
  );
});
