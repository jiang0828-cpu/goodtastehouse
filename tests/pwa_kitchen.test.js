'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CloudApp = require('../cloud-app.js');

const ROOT = path.resolve(__dirname, '..');

test('v2.1 PWA 清单与图标齐备，Service Worker 严格禁止缓存 /api/* 隐私接口', function () {
  const manifestRaw = fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.equal(manifest.short_name, '人间有味');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#FBF6EC');
  assert.equal(manifest.theme_color, '#8B3028');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  for (let i = 0; i < manifest.icons.length; i += 1) {
    const iconFile = path.join(ROOT, manifest.icons[i].src);
    assert.equal(fs.existsSync(iconFile), true, '缺少 PWA 图标文件: ' + manifest.icons[i].src);
  }

  const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.equal(swCode.includes("p.startsWith('/api/')"), true, 'Service Worker 必须排除 /api/ 接口缓存');
  assert.equal(swCode.includes('SKIP_WAITING'), true, 'Service Worker 必须支持用户点击平滑升级');
  assert.equal(swCode.includes('/data/photos'), false);
});

test('v2.1 厨房模式：从步骤自动提取计时并过滤“分次/分成”误判，时间戳倒计时防后台漂移', function () {
  const steps = [
    '排骨冷水下锅焯水 3 分钟撇净浮沫，分成两份备用。',
    '转小火慢炖 40~45 分钟，期间分次勾芡。',
    '关火焖半小时，出锅前大火收汁 30 秒。'
  ];
  const timers = CloudApp.extractStepTimers(steps);
  assert.equal(timers.length, 4);
  assert.deepEqual(
    timers.map(function (t) { return [t.label, t.seconds]; }),
    [
      ['步骤1 · 3分', 180],
      ['步骤2 · 45分', 2700],
      ['步骤3 · 0.5小时', 1800],
      ['步骤3 · 30秒', 30]
    ]
  );

  // 模拟手机微信切后台跳跃 185 秒，基于真实时钟的计时器不漂移且仅触发一次到点通知
  let fakeNow = 1000000;
  const store = CloudApp.createKitchenTimerStore(function () { return fakeNow; });
  const id1 = store.start('焯水', 180);
  const id2 = store.start('慢炖', 600);

  fakeNow += 60000;
  let snap = store.tick();
  assert.equal(snap.items[0].remainingSec, 120);
  assert.equal(snap.newlyFinished.length, 0);

  // 暂停慢炖计时
  assert.equal(store.togglePause(id2), true);
  fakeNow += 125000;
  snap = store.tick();
  assert.equal(snap.items[0].done, true);
  assert.equal(snap.newlyFinished.length, 1);
  assert.equal(snap.newlyFinished[0].id, id1);
  // 已暂停的计时器剩余时间保持 540 秒不变
  assert.equal(snap.items[1].remainingSec, 540);

  // 再次 tick 不会重复触发同一条到点通知
  assert.equal(store.tick().newlyFinished.length, 0);
  assert.equal(CloudApp.formatCountdown(3665), '1:01:05');
  assert.equal(CloudApp.formatCountdown(75), '01:15');
});

test('v2.1 多终端安装引导：准确区分微信内置浏览器、iOS Safari、原生安装与 file:// 离线双击版', function () {
  const wechat = CloudApp.detectInstallEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) MicroMessenger/8.0.50',
    protocol: 'https:'
  });
  assert.equal(wechat.mode, 'wechat');
  assert.ok(wechat.guideText.includes('浮窗'));

  const ios = CloudApp.detectInstallEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
    protocol: 'https:'
  });
  assert.equal(ios.mode, 'ios');
  assert.ok(ios.guideText.includes('添加到主屏幕'));

  const offlineFile = CloudApp.detectInstallEnvironment({
    userAgent: 'Mozilla/5.0 Windows NT 10.0',
    protocol: 'file:'
  });
  assert.equal(offlineFile.mode, 'file');
  assert.ok(offlineFile.guideText.includes('离线'));
});

test('v2.7.13 免填码请柬链接解析与离线 ISO 二维码矩阵生成', function () {
  assert.equal(CloudApp.parseInviteHash('#invite=yw-mg84-pqp9'), 'YW-MG84-PQP9');
  assert.equal(CloudApp.parseInviteHash('#invite=HOME-7UEC-CMTK'), 'HOME-7UEC-CMTK');
  assert.equal(CloudApp.parseInviteHash('#dish=lu01'), '');

  const url = CloudApp.buildInviteShareUrl('https://food.trialmatch.xin/?from=wx#dish=lu01', 'yw-mg84-pqp9');
  assert.equal(url, 'https://food.trialmatch.xin/#invite=YW-MG84-PQP9');

  const matrix = CloudApp.encodeQrMatrix(url);
  assert.equal(matrix.length, 29);
  assert.equal(matrix[0].length, 29);
  // 左上、右上、左下 7x7 寻像图形外框角点恒为深色(1)
  assert.equal(matrix[0][0], 1);
  assert.equal(matrix[0][28], 1);
  assert.equal(matrix[28][0], 1);
});
