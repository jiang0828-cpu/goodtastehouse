'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ZiweiApp = require('../app.js');

function createMinimalDoc() {
  const makeEl = () => ({
    hidden: false,
    disabled: false,
    checked: true,
    value: '',
    textContent: '',
    innerHTML: '',
    children: [],
    style: {},
    dataset: {},
    onerror: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    hasAttribute() { return false; },
    removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
    focus() {}
  });
  const nodes = {};
  return {
    body: makeEl(),
    activeElement: null,
    getElementById(id) {
      if (!nodes[id]) nodes[id] = makeEl();
      return nodes[id];
    },
    createElement() { return makeEl(); },
    addEventListener() {},
    removeEventListener() {}
  };
}

function createQuotaLimitedStorage(maxCharsPerValue) {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      const str = String(v);
      if (str.length > maxCharsPerValue) {
        const err = new Error('QuotaExceededError: storage quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      map.set(k, str);
    },
    removeItem(k) { map.delete(k); },
    _rawMap: map
  };
}

const SAMPLE_CATALOG = [
  {
    id: 'a101',
    name: '番茄炒蛋',
    cuisine: '家常',
    categories: ['家常菜'],
    region: '全国',
    meals: ['午餐', '晚餐'],
    minutes: 12,
    difficulty: '快手',
    servings: 2,
    ingredients: [['番茄', 320, '克'], ['鸡蛋', 3, '个']],
    steps: ['备料。', '滑蛋。', '炒番茄。', '合炒出锅。']
  }
];

test('T-013 灶边小记：支持关联菜号与菜库外自填饭菜、编辑递增版本、照片上限3张与非法图片协议拦截', () => {
  const store = createQuotaLimitedStorage(200000);
  const app = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes: SAMPLE_CATALOG,
    storage: store
  });

  const cleanPhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

  // 1. 关联菜库菜品的小记 + 过滤危险脚本/外链图片，最多保留 3 张
  const res1 = app.addOrUpdateJournalEntry({
    id: 'j-test-1',
    dishId: 'a101',
    dishName: '', // 自动回填“番茄炒蛋”
    cookedDate: '2026-12-15',
    note: '粉果番茄汁水很足，下次少放1克糖。',
    photos: [
      { id: 'p1', dataUrl: cleanPhoto, width: 1200, height: 900, originalBytes: 800000, compressedBytes: 120000 },
      { id: 'p-bad1', dataUrl: 'javascript:alert(1)' },
      { id: 'p-bad2', dataUrl: 'https://evil.example/tracker.jpg' },
      { id: 'p2', dataUrl: cleanPhoto, width: 1000, height: 800 },
      { id: 'p3', dataUrl: cleanPhoto, width: 1000, height: 800 },
      { id: 'p4-overflow', dataUrl: cleanPhoto, width: 1000, height: 800 }
    ]
  });
  assert.equal(res1.photoDroppedOnQuota, false);
  assert.equal(res1.entry.dishName, '番茄炒蛋');
  assert.equal(res1.entry.version, 1);
  assert.equal(res1.entry.photos.length, 3, '仅保留合法 data:image 且上限 3 张');

  // 2. 记录菜库外的家常便饭（dishId 为 null）
  const res2 = app.addOrUpdateJournalEntry({
    id: 'j-test-2',
    dishId: null,
    dishName: '周末外婆咸肉菜饭',
    cookedDate: '2026-12-15',
    note: '电饭煲焖完拌一勺猪油非常香。',
    photos: []
  });
  assert.equal(res2.entry.dishId, null);
  assert.equal(res2.entry.dishName, '周末外婆咸肉菜饭');

  // 3. 编辑既有小记：不重复建档，version 自动递增为 2
  const edited = app.addOrUpdateJournalEntry({
    id: 'j-test-1',
    dishId: 'a101',
    dishName: '番茄炒蛋',
    cookedDate: '2026-12-15',
    note: '二刷更新：出锅前关火撒葱花更香。'
  });
  assert.equal(edited.entry.version, 2);
  assert.equal(app.getState().journalEntries.length, 2);

  // 4. 删除单条小记
  assert.equal(app.deleteJournalEntry('j-test-2'), true);
  assert.equal(app.getState().journalEntries.length, 1);
  assert.throws(() => app.addOrUpdateJournalEntry({ dishName: '   ' }), TypeError);
});

test('T-013 配额空间不足保护：照片超限时自动剥离超限大图并将文字心得写入真实持久存储，绝不丢字', () => {
  // 限制单键最多 1500 字符：足以存文字小记，但存不下 8000 字符的照片 Data URI
  const tightStore = createQuotaLimitedStorage(1500);
  const app1 = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes: SAMPLE_CATALOG,
    storage: tightStore
  });

  const hugePhoto = 'data:image/jpeg;base64,' + 'A'.repeat(8000);
  const saveRes = app1.addOrUpdateJournalEntry({
    id: 'j-quota-1',
    dishId: 'a101',
    dishName: '番茄炒蛋',
    cookedDate: '2026-12-15',
    note: '空间不足时也绝不能弄丢的珍贵做菜心得！',
    photos: [{ id: 'big', dataUrl: hugePhoto, width: 1600, height: 1200 }]
  });

  assert.equal(saveRes.photoDroppedOnQuota, true, '应检测到配额超限并触发保文字降级');
  assert.equal(saveRes.entry.note, '空间不足时也绝不能弄丢的珍贵做菜心得！');

  // 模拟关闭浏览器重新打开页面，验证文字真的已落盘持久化到 tightStore 中
  const app2 = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes: SAMPLE_CATALOG,
    storage: tightStore
  });
  const reloaded = app2.getState().journalEntries;
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].dishName, '番茄炒蛋');
  assert.equal(reloaded[0].note, '空间不足时也绝不能弄丢的珍贵做菜心得！');
  assert.equal(reloaded[0].photos.length, 0);
});

test('T-013 朋友家的饭分享卡与全站备份恢复：校验值防损坏、重复导入去重、分享卡严格隔离家庭隐私', () => {
  const storeA = createQuotaLimitedStorage(500000);
  const appA = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes: SAMPLE_CATALOG,
    storage: storeA
  });

  // 登记虚拟收藏、评分、私密家庭禁忌成员与灶边小记
  appA.toggleFavorite('a101');
  appA.setRating('a101', 5);
  appA.addFamilyMember({
    id: 'priv-1',
    nickname: '虚拟私密成员X',
    role: 'child',
    childStage: '10-12m',
    allergens: ['花生', '牛奶'],
    taboos: ['不吃辣']
  });
  const photoUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  const jRes = appA.addOrUpdateJournalEntry({
    id: 'j-share-1',
    dishId: 'a101',
    dishName: '番茄炒蛋',
    cookedDate: '2026-12-15',
    note: '酸甜适口的一餐。',
    photos: [{ id: 'p1', dataUrl: photoUri, width: 600, height: 400 }]
  });

  // 1. 验证单张分享卡：支持按勾选项裁剪内容，且绝不泄露任何家庭成员称呼或过敏原隐私
  const svgWithAll = ZiweiApp.buildJournalShareCardSvg(jRes.entry, {
    includeTitle: true,
    includeNote: true,
    includePhoto: true
  });
  assert.ok(svgWithAll.includes('人间有味 · 朋友家的饭'));
  assert.ok(svgWithAll.includes('番茄炒蛋'));
  assert.ok(svgWithAll.includes('酸甜适口的一餐。'));
  assert.ok(svgWithAll.includes('<image '));
  assert.ok(!svgWithAll.includes('虚拟私密成员X') && !svgWithAll.includes('花生') && !svgWithAll.includes('牛奶'));

  const svgTitleOnly = ZiweiApp.buildJournalShareCardSvg(jRes.entry, {
    includeTitle: true,
    includeNote: false,
    includePhoto: false
  });
  assert.ok(svgTitleOnly.includes('番茄炒蛋'));
  assert.ok(!svgTitleOnly.includes('酸甜适口的一餐。'));
  assert.ok(!svgTitleOnly.includes('<image '));

  // 2. 导出带版本备份并校验损坏拦截
  const backupObj = appA.exportBackup();
  assert.equal(backupObj.formatVersion, '1.0');
  assert.ok(backupObj.checksum.startsWith('fnv1a-'));
  const backupJson = JSON.stringify(backupObj);

  // 损坏 JSON、未知版本号、篡改数据导致 checksum 不一致均必须被拒绝且不污染目标库
  const storeB = createQuotaLimitedStorage(500000);
  const appB = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes: SAMPLE_CATALOG,
    storage: storeB
  });

  assert.equal(appB.restoreBackup('{broken_json').restored, false);
  assert.equal(
    appB.restoreBackup(JSON.stringify(Object.assign({}, backupObj, { formatVersion: '9.9' }))).restored,
    false
  );
  const tampered = JSON.parse(backupJson);
  tampered.data.journalEntries[0].note = '被篡改的文字';
  const tamperedRes = appB.restoreBackup(JSON.stringify(tampered));
  assert.equal(tamperedRes.restored, false, '校验值不匹配时必须拒绝恢复');
  assert.equal(appB.getState().journalEntries.length, 0, '拒绝损坏备份后目标存储保持干净');

  // 3. 合法备份预览与恢复（连续两次合并导入不产生重复日记或重复成员）
  const preview1 = appB.inspectBackup(backupJson);
  assert.equal(preview1.ok, true);
  assert.equal(preview1.counts.journalNew, 1);

  const restore1 = appB.restoreBackup(backupJson, { mode: 'merge' });
  assert.equal(restore1.restored, true);
  assert.equal(appB.getState().userState.favorites.a101, true);
  assert.equal(appB.getState().userState.ratings.a101, 5);
  assert.equal(appB.getState().familyState.members.length, 1);
  assert.equal(appB.getState().journalEntries.length, 1);

  const preview2 = appB.inspectBackup(backupJson);
  assert.equal(preview2.counts.journalDuplicate, 1);
  assert.equal(preview2.counts.journalNew, 0);

  const restore2 = appB.restoreBackup(backupJson, { mode: 'merge' });
  assert.equal(restore2.restored, true);
  assert.equal(appB.getState().journalEntries.length, 1, '重复合并导入不得产生重复日记');
  assert.equal(appB.getState().familyState.members.length, 1, '重复合并导入不得产生重复家庭成员');
});
