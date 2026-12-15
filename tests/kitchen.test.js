'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = require('../app.js');
const context = { window: {} };
for (const file of ['recipes', 'videos']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../data', file + '.js'), 'utf8'), context);
}
const recipes = app.normalizeRecipes(context.window.RECIPES);
const videos = app.normalizeVideos(context.window.VIDEOS);

/**
 * Return names from the actual rendered recipe dataset.
 * @param {string} query - Search expression
 * @returns {string[]} Matching recipe names
 */
function search(query) {
  return app.filterAndSortRecipes(recipes, {query}).map(r => r.name);
}

test('全部实菜与视频索引在离线环境下可用', () => {
  assert.equal(recipes.length, 80);
  for (const row of recipes) {
    assert.equal(videos[row.name].cover, 'assets/dishes/' + row.id + '.webp');
    assert.ok(videos[row.name].url.startsWith('https://'));
  }
});

test('肉类按实际原料检索，鱼香肉丝按菜名可搜', () => {
  const pork = search('猪肉');
  for (const name of ['鱼香肉丝', '糖醋里脊', '回锅肉', '苏式红烧肉', '钟水饺']) {
    assert.ok(pork.includes(name), name);
  }
  assert.ok(!pork.includes('麻婆豆腐'));
  assert.ok(!pork.includes('水煮牛肉'));
  assert.ok(!search('鱼').includes('鱼香肉丝'));
  assert.ok(search('鱼').includes('松鼠桂鱼'));
  assert.ok(search('鱼香肉丝').includes('鱼香肉丝'));
});

test('鸡蛋和虾支持别名，多词为交集，葱姜蒜可连写', () => {
  assert.ok(search('虾 鸡蛋').includes('滑蛋虾仁'));
  assert.ok(search('虾仁 鸡子').includes('滑蛋虾仁'));
  assert.ok(search('猪肉 葱姜蒜').includes('鱼香肉丝'));
  assert.deepEqual(search('葱姜蒜 猪肉'), search('葱 姜 蒜 猪肉'));
  assert.equal(search('不存在食材 鸡蛋').length, 0);
});
