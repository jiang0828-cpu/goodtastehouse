'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ZiweiApp = require('../app.js');

const ROOT = path.resolve(__dirname, '..');

function loadMergedRealCatalog() {
  const ctx = { window: {} };
  for (const rel of ['data/recipes.js', 'data/videos.js', 'data/catalog-extra.js']) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) {
      vm.runInNewContext(fs.readFileSync(full, 'utf8'), ctx);
    }
  }
  const mergedRaw = ZiweiApp.mergeCatalogRecipes(
    ctx.window.RECIPES,
    ctx.window.RECIPES_EXTRA,
    ctx.window.BASE_ENRICHMENTS,
    ctx.window.CHILD_GUIDES
  );
  const mergedVideosRaw = ZiweiApp.mergeCatalogVideos(
    ctx.window.VIDEOS,
    ctx.window.VIDEOS_EXTRA
  );
  return {
    recipes: ZiweiApp.normalizeRecipes(mergedRaw),
    videos: ZiweiApp.normalizeVideos(mergedVideosRaw),
    windowObj: ctx.window
  };
}

function createMemoryStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

function createMinimalDoc() {
  const makeEl = () => ({
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    textContent: '',
    innerHTML: '',
    children: [],
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return ''; },
    removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {},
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

/* ==================== v1.3 菜谱品质、基线升级无损与多维组合检索 ==================== */

test('v1.3 升级扩容后原 80 道菜 ID 不变，既有收藏、五星评分与步骤进度仍精确归属同一道菜', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, '.handoff/out/baseline-80-manifest.json'), 'utf8')
  );
  const storage = createMemoryStorage({
    [ZiweiApp.STORAGE_KEY]: JSON.stringify({
      favorites: { chuan01: true, lu01: true, su03: true },
      ratings: { chuan01: 5, yue02: 4 },
      checkedSteps: { chuan01: [0, 2] }
    })
  });

  const { recipes, videos } = loadMergedRealCatalog();
  assert.equal(recipes.length, 230, '增量合并后总菜谱数应精确为 230 道');
  assert.equal(recipes.filter(r => r.cuisine === '西餐').length, 10, '西餐应为 10 道');
  assert.equal(recipes.filter(r => r.cuisine === '日韩料理').length, 10, '日韩料理应为 10 道');
  assert.equal(recipes.filter(r => r.cuisine === '素菜').length, 10, '素菜应为 10 道');

  const byId = new Map(recipes.map(r => [r.id, r]));
  for (const base of manifest) {
    const current = byId.get(base.id);
    assert.ok(current, '缺失基线 ID: ' + base.id);
    assert.equal(current.name, base.name, '基线 ID 菜名发生错位: ' + base.id);
    assert.equal(videos[current.name].cover, base.cover, '基线封面发生错位: ' + base.id);
  }

  const loaded = ZiweiApp.loadUserState(storage);
  assert.equal(byId.get('chuan01').name, '麻婆豆腐');
  assert.equal(loaded.favorites.chuan01, true);
  assert.equal(loaded.ratings.chuan01, 5);
  assert.deepEqual(loaded.checkedSteps.chuan01, [0, 2]);
});

test('v1.3 多维组合检索：实测“西红柿 鸡蛋”“早餐＋主食”“饮品＋无额外加糖”“点心＋不用烤箱”与耗时筛选', () => {
  const { recipes } = loadMergedRealCatalog();

  // 1. “西红柿 鸡蛋”
  const tomatoEgg = ZiweiApp.filterAndSortRecipes(recipes, { query: '西红柿 鸡蛋' });
  const teNames = tomatoEgg.map(r => r.name);
  assert.ok(teNames.includes('番茄炒蛋'), '应命中番茄炒蛋');
  assert.ok(teNames.includes('番茄鸡蛋面'), '应命中番茄鸡蛋面');

  // 2. “早餐＋主食”
  const breakfastStaples = ZiweiApp.filterAndSortRecipes(recipes, {
    meal: '早餐',
    category: '主食'
  });
  assert.ok(breakfastStaples.length >= 16);
  for (const r of breakfastStaples) {
    assert.ok(r.meals.includes('早餐'));
    assert.ok(r.categories.includes('主食'));
  }

  // 3. “饮品＋无额外加糖”
  const sugarFreeDrinks = ZiweiApp.filterAndSortRecipes(recipes, {
    category: '饮品',
    noAddedSugar: true
  });
  assert.ok(sugarFreeDrinks.length >= 10);
  const sfNames = sugarFreeDrinks.map(r => r.name);
  assert.ok(sfNames.includes('原味豆浆'));
  assert.ok(!sfNames.includes('酸梅汤'), '含额外加糖饮品不应混入');
  assert.ok(!sfNames.includes('港式奶茶'), '含额外加糖饮品不应混入');

  // 4. “点心＋不用烤箱”
  const noOvenPastries = ZiweiApp.filterAndSortRecipes(recipes, {
    category: '点心',
    noOven: true
  });
  assert.ok(noOvenPastries.length >= 12);
  const noOvenNames = noOvenPastries.map(r => r.name);
  assert.ok(noOvenNames.includes('红糖发糕'));
  assert.ok(noOvenNames.includes('双皮奶'));
  assert.ok(!noOvenNames.includes('葡式蛋挞'), '烤箱点心必须被排除');
  assert.ok(!noOvenNames.includes('蛋黄酥'), '烤箱点心必须被排除');
  assert.ok(!noOvenNames.includes('核桃酥'), '烤箱点心必须被排除');

  // 5. 做菜时间组合筛选（20分钟内快手家常菜）
  const fastHome = ZiweiApp.filterAndSortRecipes(recipes, {
    category: '家常菜',
    maxMinutes: 20
  });
  assert.ok(fastHome.length >= 5);
  for (const r of fastHome) {
    assert.ok(r.minutes <= 20);
  }

  // 6. 强制验证“湘菜＋晚餐”及全角加号文本组合检索
  const hasXiang = recipes.some(r => r.cuisine === '湘菜');
  assert.ok(hasXiang, '湘菜批次须已入库');
  const xiangDinner = ZiweiApp.filterAndSortRecipes(recipes, {
    cuisine: '湘菜',
    meal: '晚餐'
  });
  assert.ok(xiangDinner.length >= 10);
  assert.ok(xiangDinner.some(r => r.name === '剁椒鱼头'));
  assert.ok(
    ZiweiApp.filterAndSortRecipes(recipes, { query: '湘菜＋晚餐' }).some(r => r.name === '剁椒鱼头'),
    '搜索框直接输入全角加号“湘菜＋晚餐”亦应命中'
  );
  assert.ok(
    ZiweiApp.filterAndSortRecipes(recipes, { query: '饮品＋无额外加糖' }).some(r => r.name === '原味豆浆'),
    '搜索框直接输入“饮品＋无额外加糖”亦应命中'
  );
  assert.ok(
    ZiweiApp.filterAndSortRecipes(recipes, { query: '点心＋不用烤箱' }).some(r => r.name === '红糖发糕'),
    '搜索框直接输入“点心＋不用烤箱”亦应命中'
  );
});

/* ==================== v1.4 家庭厨房：虚拟成员并集禁忌、儿童安全与持久化清除 ==================== */

test('v1.4 家庭厨房：同桌虚拟成员限制求并集（先排禁忌再排偏好）、未知儿童月龄不默认适龄、本机保存与清除', () => {
  const { recipes } = loadMergedRealCatalog();

  // 使用纯虚拟成员测试
  const virtualAdult = {
    id: 'v1',
    nickname: '虚拟成员甲',
    role: 'adult',
    allergens: ['花生', '虾蟹贝类'],
    taboos: ['不吃辣'],
    tastes: ['酸甜', '快手'],
    active: true
  };
  const virtualInfant = {
    id: 'v2',
    nickname: '虚拟幼儿乙',
    role: 'child',
    childStage: '10-12m',
    allergens: ['牛奶'],
    taboos: [],
    tastes: ['软烂'],
    active: true
  };

  const safeForBoth = ZiweiApp.filterAndSortRecipes(recipes, {
    familySafe: true,
    familyMembers: [virtualAdult, virtualInfant]
  });
  const safeNames = safeForBoth.map(r => r.name);

  // 明确过敏原与忌口求并集排除
  assert.ok(!safeNames.includes('宫保鸡丁'), '含花生与辣须排除');
  assert.ok(!safeNames.includes('白灼虾'), '含虾类过敏原须排除');
  assert.ok(!safeNames.includes('奶香馒头'), '含牛奶过敏原须排除');
  assert.ok(!safeNames.includes('双皮奶'), '含牛奶过敏原须排除');

  // 酒、茶/咖啡因、整粒坚果不自动推荐给儿童
  assert.ok(!safeNames.includes('酒酿小圆子'), '含酒酿须对儿童排除');
  assert.ok(!safeNames.includes('桂花乌龙茶'), '含茶与咖啡因须对儿童排除');
  assert.ok(!safeNames.includes('核桃酥'), '含整粒/碎块坚果须对低龄幼儿排除');

  // 已人工核对且达月龄的常做菜（如番茄炒蛋 a101）可保留，且因契合“酸甜+快手”排在前列
  assert.ok(safeNames.includes('番茄炒蛋'));
  const tomatoEval = ZiweiApp.evaluateRecipeForFamily(
    recipes.find(r => r.id === 'a101'),
    [virtualAdult, virtualInfant]
  );
  assert.equal(tomatoEval.excluded, false);
  assert.ok(tomatoEval.childStatus.includes('已核对儿童同锅分餐版'));
  assert.ok(tomatoEval.preferenceScore >= 2);

  // 复合调料触发人工核对提示（不宣称无过敏原）
  const oysterDish = recipes.find(r => r.name === '蚝油生菜');
  const oysterEval = ZiweiApp.evaluateRecipeForFamily(oysterDish, [virtualAdult]);
  assert.ok(oysterEval.manualCheckNotes.some(n => n.includes('人工核对')));

  // 儿童阶段未填写时不默认适龄，且无成员时不影响普通食谱使用
  const unknownAgeChild = {
    id: 'v3',
    nickname: '虚拟儿童丙',
    role: 'child',
    childStage: 'unknown',
    allergens: [],
    taboos: [],
    tastes: [],
    active: true
  };
  const unknownEval = ZiweiApp.evaluateRecipeForFamily(
    recipes.find(r => r.id === 'a101'),
    [unknownAgeChild]
  );
  assert.ok(unknownEval.childStatus.includes('不默认适龄'));

  // 控制器本机保存、异常拦截与一键清除验证
  const memStore = createMemoryStorage();
  const app = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes,
    storage: memStore
  });
  assert.throws(() => app.addFamilyMember({ nickname: '   ' }), TypeError);

  app.addFamilyMember(virtualAdult);
  assert.equal(ZiweiApp.loadFamilyState(memStore).members.length, 1);

  app.clearFamilyMembers();
  assert.equal(ZiweiApp.loadFamilyState(memStore).members.length, 0);
  assert.equal(app.getState().recipesCount, recipes.length);
});

/* ==================== v1.5 本地智能配餐：三组凑菜、锁定重排、换菜联动、库存扣减与刷新恢复 ==================== */

test('v1.5 智能配餐：实测三组食材匹配、常备调料勾选、锁定后重排、换菜联动、库存扣减、异单位分列、无结果缺口与刷新恢复', () => {
  const { recipes } = loadMergedRealCatalog();
  const memStore = createMemoryStorage();

  // 1. 输入手头食材（含同义词与数量）测试现在能做 / 缺一种 / 30分钟内
  const pantryItems = ZiweiApp.parsePantryInput('西红柿 500克, 鸡子 6个, 洋芋 0.4千克');
  assert.equal(pantryItems[0].canonical, '番茄');
  assert.equal(pantryItems[0].amount, 500);
  assert.equal(pantryItems[2].canonical, '土豆');
  assert.equal(pantryItems[2].amount, 400);
  assert.equal(pantryItems[2].unit, '克');

  const groupsWithStaples = ZiweiApp.classifyRecipesByPantry(
    recipes,
    pantryItems,
    ZiweiApp.DEFAULT_STAPLE_SEASONINGS,
    []
  );
  assert.ok(groupsWithStaples.canCookNow.some(r => r.name === '番茄炒蛋'), '有番茄+鸡蛋+常备葱油盐糖应现在能做番茄炒蛋');
  assert.ok(groupsWithStaples.missingOne.some(x => x.recipe.name === '青椒土豆丝' && x.missing === '青椒'), '缺青椒应归入缺一种');
  assert.ok(groupsWithStaples.under30Min.some(x => x.recipe.name === '番茄炒蛋'));

  // 取消常备调料（全不选）后，番茄炒蛋不再归入“现在能做”
  const groupsNoSeasoning = ZiweiApp.classifyRecipesByPantry(recipes, pantryItems, [], []);
  assert.ok(!groupsNoSeasoning.canCookNow.some(r => r.name === '番茄炒蛋'));

  // 2. 7 天排餐：饮品和纯点心不占正餐主位，相邻天同餐次不连续重复
  const app1 = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes,
    storage: memStore
  });
  app1.setPantryFromText('番茄 500克, 鸡蛋 4个');
  const plan7 = app1.runMealPlan({ days: 7, servings: 4, maxMinutes: 45 });
  assert.equal(plan7.schedule.length, 7);

  const byId = new Map(recipes.map(r => [r.id, r]));
  for (let d = 0; d < 7; d += 1) {
    for (const slotName of ['早餐', '午餐', '晚餐']) {
      const slot = plan7.schedule[d].slots[slotName];
      assert.ok(slot.recipeId, `第${d + 1}天${slotName}应分配正餐`);
      const dish = byId.get(slot.recipeId);
      assert.ok(!dish.categories.includes('饮品'), '饮品不能充当正餐主菜');
      assert.ok(!(dish.categories.includes('点心') && !dish.categories.includes('主食')), '纯甜点点心不能充当正餐主菜');
      if (d > 0) {
        const prevId = plan7.schedule[d - 1].slots[slotName].recipeId;
        assert.notEqual(slot.recipeId, prevId, `第${d}与${d + 1}天${slotName}不应连续重复`);
      }
    }
  }

  // 3. 锁定后重排：锁定第 1 天午餐后重排，锁定菜品保持不变
  const lockedLunchId = plan7.schedule[0].slots['午餐'].recipeId;
  assert.equal(app1.togglePlanSlotLock(0, '午餐'), true);
  const replanned = app1.runMealPlan({ days: 7, servings: 4, maxMinutes: 45 });
  assert.equal(replanned.schedule[0].slots['午餐'].recipeId, lockedLunchId);
  assert.equal(replanned.schedule[0].slots['午餐'].locked, true);

  // 4. 单独换菜与采购单联动
  const beforeDinnerId = replanned.schedule[0].slots['晚餐'].recipeId;
  const swapRes = app1.swapPlanSlot(0, '晚餐');
  assert.equal(swapRes.swapped, true);
  const afterDinnerId = app1.getState().plannerState.plan.schedule[0].slots['晚餐'].recipeId;
  assert.notEqual(afterDinnerId, beforeDinnerId);

  // 5. 购物清单用量合并、库存扣减与异单位分列验证
  const customPlan = {
    days: 1,
    servings: 4, // 2倍于2人份
    maxMinutes: 0,
    schedule: [{
      day: 1,
      slots: {
        '早餐': { recipeId: 'a202', locked: true, pairingName: '', gapReason: '' }, // 番茄鸡蛋面
        '午餐': { recipeId: 'a101', locked: true, pairingName: '', gapReason: '' }, // 番茄炒蛋 (320g*2=640g 番茄, 3*2=6个鸡蛋)
        '晚餐': { recipeId: null, locked: false, pairingName: '', gapReason: '留空' }
      }
    }]
  };
  // 注入一个带“克”为单位鸡蛋液的虚拟菜谱，验证“个”与“克”异单位分列
  const extraTestRecipes = recipes.concat([
    ZiweiApp.normalizeRecipe({
      id: 'unit-split-test',
      name: '蛋液测试菜',
      cuisine: '家常',
      categories: ['家常菜'],
      region: '全国',
      meals: ['晚餐'],
      minutes: 10,
      difficulty: '快手',
      servings: 2,
      ingredients: [['鸡蛋液', 50, '克']],
      steps: ['步骤1', '步骤2', '步骤3', '步骤4']
    }, 999)
  ]);
  customPlan.schedule[0].slots['晚餐'].recipeId = 'unit-split-test';

  const shop = ZiweiApp.buildShoppingList(
    customPlan,
    extraTestRecipes,
    ZiweiApp.parsePantryInput('番茄 500克, 鸡蛋 4个'),
    ZiweiApp.DEFAULT_STAPLE_SEASONINGS
  );
  const tomatoRow = shop.toBuy.find(x => x.name === '番茄' && x.unit === '克');
  assert.ok(tomatoRow, '合并后的番茄总需超过 500 克库存，扣减后应列出剩余待购克数');
  assert.equal(tomatoRow.deductedAmount, 500);
  assert.equal(tomatoRow.buyAmount, tomatoRow.totalAmount - 500);

  const eggRows = shop.toBuy.filter(x => x.name === '鸡蛋');
  assert.equal(eggRows.length, 2, '鸡蛋“个”与“克”不可换算，必须在采购单中分列两行');
  assert.deepEqual(eggRows.map(r => r.unit).sort(), ['个', '克'].sort());

  // 6. 刷新恢复：用同一存储重新初始化应用，排餐锁定与库存完整恢复
  const appReloaded = ZiweiApp.initApp({
    doc: createMinimalDoc(),
    recipes,
    storage: memStore
  });
  const restoredState = appReloaded.getState().plannerState;
  assert.equal(restoredState.pantryItems.length, 2);
  assert.equal(restoredState.plan.schedule[0].slots['午餐'].recipeId, lockedLunchId);
  assert.equal(restoredState.plan.schedule[0].slots['午餐'].locked, true);
  assert.equal(restoredState.plan.schedule[0].slots['晚餐'].recipeId, afterDinnerId);

  // 7. 无结果边界：严苛限时 + 过敏禁忌下绝不放宽禁忌，明确报告缺口原因
  appReloaded.addFamilyMember({
    nickname: '严格过敏测试员',
    role: 'adult',
    allergens: ['鸡蛋', '小麦', '大豆', '牛奶'],
    taboos: ['忌猪肉', '忌牛羊'],
    active: true
  });
  const impossiblePlan = appReloaded.runMealPlan({ days: 1, servings: 2, maxMinutes: 3, keepLocks: false });
  for (const mealName of ['早餐', '午餐', '晚餐']) {
    const slot = impossiblePlan.schedule[0].slots[mealName];
    assert.equal(slot.recipeId, null, '无符合禁忌与限时菜谱时绝不能放宽过敏原强塞菜品');
    assert.ok(slot.gapReason.includes('无可选') && slot.gapReason.includes('未放宽'));
  }
});
