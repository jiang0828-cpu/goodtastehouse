'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app.js');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = {window:{}};
for (const file of ['recipes','catalog-extra']) {
  vm.runInNewContext(fs.readFileSync(require.resolve('../data/' + file + '.js'),'utf8'),ctx);
}
const w = ctx.window;
const recipes = app.normalizeRecipes(app.mergeCatalogRecipes(w.RECIPES,w.RECIPES_EXTRA,w.BASE_ENRICHMENTS,w.CHILD_GUIDES));
test('六种场景按道搭配，每道都可替换且不跨道重复', () => {
  [6,3,3,8,10,12].forEach((count,index) => {
    const rows = app.occasionCourses(recipes,index,[],'',[]);
    assert.equal(rows.length,count);
    assert.ok(rows.every(row=>row.choices.length>=2));
    const all = rows.flatMap(row=>row.choices);
    assert.equal(new Set(all.map(r=>r.id)).size,all.length);
    if(index===1) assert.ok(all.every(r=>r.minutes<=15));
  });
});
test('临时关键词和在席限制同时生效，无可选菜保留空位', () => {
  const rows=app.occasionCourses(recipes,2,[{allergens:['鸡蛋'],taboos:['忌牛羊']}],'鸡、香菇',[]);
  const dishes=rows.flatMap(r=>r.choices);
  assert.ok(dishes.length);
  assert.ok(dishes.every(d=>!/[鸡蛋牛羊]|香菇/.test(d.name)));
  assert.equal(app.occasionCourses([],1,[],'',[])[0].choices.length,0);
  assert.equal(app.occasionCourses(recipes,1,[],'面 饼 葱包桧',[])[0].choices.length,0);
});
test('快手应急优先匹配库存，离席人员不影响菜单',()=>{
  const rows=app.occasionCourses(recipes,1,[{active:false,allergens:['鸡蛋']}],'',app.parsePantryInput('鸡蛋'));
  assert.equal(rows[0].choices[0].name,'葱花鸡蛋饼');
});
