'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ZiweiApp = require('../app.js');

function createMinimalDoc() {
  const makeEl = () => ({
    hidden: true,
    disabled: false,
    checked: false,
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
    removeEventListener() {},
    _nodes: nodes
  };
}

const SAMPLE_RECIPES = [
  {
    id: 'lu01',
    name: '糖醋鲤鱼',
    cuisine: '鲁菜',
    categories: ['地方菜'],
    region: '济南',
    meals: ['午餐', '晚餐'],
    minutes: 35,
    difficulty: '进阶',
    servings: 2,
    ingredients: [['净鲤鱼', 750, '克']],
    steps: ['改刀。', '拍粉。', '炸制。', '浇糖醋汁。']
  },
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
    steps: ['切块。', '滑蛋。', '炒番茄。', '合炒。']
  }
];

test('T-014 稳定菜号深链：#dish=lu01 初始直达、复制纯净公开链接（剥离查询参数）及无效编号安全回退提示', () => {
  // 1. 解析与纯净分享 URL 生成（严禁夹带查询参数或脚本）
  assert.deepEqual(ZiweiApp.parseDishHash('#dish=lu01'), { hasDishParam: true, dishId: 'lu01' });
  assert.deepEqual(ZiweiApp.parseDishHash('#dish=<img/onerror=1>'), { hasDishParam: true, dishId: '' });
  assert.deepEqual(ZiweiApp.parseDishHash('#overview'), { hasDishParam: false, dishId: '' });

  const cleanUrl = ZiweiApp.buildCleanDishShareUrl(
    'file:///D:/kitchen/index.html?private_token=secret123&user=abc#old',
    'a101'
  );
  assert.equal(cleanUrl, 'file:///D:/kitchen/index.html#dish=a101', '复制链接只允许含公开稳定菜号');

  // 2. 页面带 #dish=lu01 启动时直接定位展开详情
  const doc = createMinimalDoc();
  const win = {
    document: doc,
    location: { href: 'file:///D:/kitchen/index.html?temp=1#dish=lu01', hash: '#dish=lu01' },
    addEventListener() {},
    removeEventListener() {}
  };
  const app = ZiweiApp.initApp({ win, doc, recipes: SAMPLE_RECIPES });
  assert.equal(app.getState().activeRecipeId, 'lu01');
  assert.equal(doc.getElementById('detail-modal').hidden, false);
  assert.equal(doc.getElementById('deeplink-notice').hidden, true);
  assert.equal(app.getCleanShareUrl(), 'file:///D:/kitchen/index.html#dish=lu01');

  // 3. 切换至无效菜号 #dish=unknown99：安全关闭弹窗落回四方风味列表，并显示可读提示
  app.switchMode('planner');
  const badRes = app.openFromHash('#dish=unknown99');
  assert.equal(badRes.invalid, true);
  assert.equal(app.getState().activeMode, 'catalog');
  assert.equal(app.getState().activeRecipeId, null);
  assert.equal(doc.getElementById('detail-modal').hidden, true);
  assert.equal(doc.getElementById('deeplink-notice').hidden, false);
  assert.ok(doc.getElementById('deeplink-notice').textContent.includes('unknown99'));

  // 4. 再次打开有效增量编号 #dish=a101：自动收起错误提示并打开详情
  const okRes = app.openFromHash('#dish=a101');
  assert.equal(okRes.matched, true);
  assert.equal(app.getState().activeRecipeId, 'a101');
  assert.equal(doc.getElementById('deeplink-notice').hidden, true);
});
