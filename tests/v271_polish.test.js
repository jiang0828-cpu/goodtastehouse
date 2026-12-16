'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ZiweiApp = require('../app.js');
const CloudApp = require('../cloud-app.js');

const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'index.html');

function loadRealCatalog() {
  const ctx = { window: {} };
  for (const rel of ['data/recipes.js', 'data/videos.js', 'data/catalog-extra.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx);
  }
  const mergedRecipes = ZiweiApp.mergeCatalogRecipes(
    ctx.window.RECIPES,
    ctx.window.RECIPES_EXTRA,
    ctx.window.BASE_ENRICHMENTS,
    ctx.window.CHILD_GUIDES
  );
  const mergedVideos = ZiweiApp.mergeCatalogVideos(ctx.window.VIDEOS, ctx.window.VIDEOS_EXTRA);
  return {
    rawRecipes: mergedRecipes,
    rawVideos: mergedVideos,
    recipes: ZiweiApp.normalizeRecipes(mergedRecipes),
    videos: ZiweiApp.normalizeVideos(mergedVideos)
  };
}

function createDomFromIndex() {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const VOID = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);
  class NodeEl {
    constructor(tag, doc) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
      this.parentElement = null;
      this.children = [];
      this._attrs = new Map();
      this._listeners = new Map();
      this._text = '';
      this.value = '';
      this.checked = false;
      this.onclick = null;
      this.onchange = null;
      this.onerror = null;
      this.style = {};
      this.dataset = {};
      const self = this;
      this.classList = {
        _list() { return (self._attrs.get('class') || '').split(/\s+/).filter(Boolean); },
        add(t) { const s = new Set(this._list()); s.add(t); self.setAttribute('class', Array.from(s).join(' ')); },
        remove(t) { const s = new Set(this._list()); s.delete(t); self.setAttribute('class', Array.from(s).join(' ')); },
        contains(t) { return this._list().includes(t); },
        toggle(t, f) {
          const has = this.contains(t);
          const add = typeof f === 'boolean' ? f : !has;
          if (add) this.add(t); else this.remove(t);
          return add;
        }
      };
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    get hidden() { return this._attrs.has('hidden'); }
    set hidden(v) { if (v) this._attrs.set('hidden', ''); else this._attrs.delete('hidden'); }
    get disabled() { return this._attrs.has('disabled'); }
    set disabled(v) { if (v) this._attrs.set('disabled', ''); else this._attrs.delete('disabled'); }
    get lastElementChild() { return this.children.length ? this.children[this.children.length - 1] : null; }
    get firstElementChild() { return this.children.length ? this.children[0] : null; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this.children = []; this._text = v == null ? '' : String(v); }
    get innerHTML() { return this.textContent; }
    set innerHTML(v) { this.children = []; this._text = v == null ? '' : String(v); }
    setAttribute(k, v) {
      const low = k.toLowerCase();
      this._attrs.set(low, String(v));
      if (low === 'value') this.value = String(v);
      if (low === 'checked') this.checked = true;
    }
    getAttribute(k) { return this._attrs.has(k.toLowerCase()) ? this._attrs.get(k.toLowerCase()) : null; }
    hasAttribute(k) { return this._attrs.has(k.toLowerCase()); }
    removeAttribute(k) { this._attrs.delete(k.toLowerCase()); }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    focus() { this.ownerDocument.activeElement = this; }
    reset() {}
    scrollIntoView() {}
    addEventListener(t, fn) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(fn); }
    removeEventListener(t, fn) { const a = this._listeners.get(t); if (a) { const i = a.indexOf(fn); if (i !== -1) a.splice(i, 1); } }
    dispatchEvent(ev) {
      const e = Object.assign({ target: this, bubbles: true, stopPropagation() { this._stop = true; }, preventDefault() {} }, ev);
      let cur = this;
      while (cur) {
        if (e.type === 'click' && cur === this && typeof cur.onclick === 'function') {
          cur.onclick.call(cur, e);
        }
        if (e.type === 'change' && cur === this && typeof cur.onchange === 'function') {
          cur.onchange.call(cur, e);
        }
        const hs = cur._listeners.get(e.type) || [];
        for (const h of hs.slice()) h.call(cur, e);
        if (!e.bubbles || e._stop) break;
        cur = cur.parentElement;
      }
    }
    click() { if (!this.disabled) this.dispatchEvent({ type: 'click', bubbles: true }); }
    querySelectorAll(sel) {
      const res = [];
      const matchOne = (node) => {
        if (sel.startsWith('#')) return node.id === sel.slice(1);
        if (sel.startsWith('.')) return node.classList.contains(sel.slice(1));
        if (sel.startsWith('[') && sel.endsWith(']')) {
          const inner = sel.slice(1, -1);
          const eq = inner.indexOf('=');
          if (eq === -1) return node.hasAttribute(inner);
          const k = inner.slice(0, eq);
          const v = inner.slice(eq + 1).replace(/^["']|["']$/g, '');
          return node.getAttribute(k) === v;
        }
        return node.tagName === sel.toUpperCase();
      };
      const walk = (n) => {
        for (const ch of n.children) {
          if (matchOne(ch)) res.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return res;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const doc = {
    _listeners: new Map(),
    createElement(t) { return new NodeEl(t, this); },
    getElementById(id) { return this.documentElement.querySelector('#' + id); },
    querySelector(s) { return this.documentElement.querySelector(s); },
    querySelectorAll(s) { return this.documentElement.querySelectorAll(s); },
    addEventListener(t, fn) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(fn); },
    removeEventListener() {}
  };
  doc.documentElement = new NodeEl('html', doc);
  doc.head = new NodeEl('head', doc);
  doc.body = new NodeEl('body', doc);
  doc.activeElement = doc.body;

  const stack = [];
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) { const e = html.indexOf('-->', i + 4); i = e === -1 ? html.length : e + 3; continue; }
    if (html.startsWith('<!', i)) { const e = html.indexOf('>', i + 2); i = e === -1 ? html.length : e + 1; continue; }
    if (html[i] === '<') {
      const j = html.indexOf('>', i + 1);
      const raw = html.slice(i + 1, j).trim();
      i = j + 1;
      if (!raw) continue;
      if (raw.startsWith('/')) {
        const cn = raw.slice(1).trim().toUpperCase();
        for (let s = stack.length - 1; s >= 0; s -= 1) { if (stack[s].tagName === cn) { stack.length = s; break; } }
        continue;
      }
      const selfClose = raw.endsWith('/');
      const clean = selfClose ? raw.slice(0, -1).trim() : raw;
      const sp = clean.search(/\s/);
      const tag = (sp === -1 ? clean : clean.slice(0, sp)).toUpperCase();
      const attrs = sp === -1 ? '' : clean.slice(sp + 1);
      const el = tag === 'HTML' ? doc.documentElement : (tag === 'HEAD' ? doc.head : (tag === 'BODY' ? doc.body : doc.createElement(tag)));
      const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
      let m;
      while ((m = re.exec(attrs)) !== null) {
        el.setAttribute(m[1], m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] || '')));
      }
      if (stack.length > 0 && el !== stack[stack.length - 1]) stack[stack.length - 1].appendChild(el);
      if (!selfClose && !VOID.has(tag)) stack.push(el);
    } else {
      const nxt = html.indexOf('<', i);
      const txt = (nxt === -1 ? html.slice(i) : html.slice(i, nxt)).replace(/\s+/g, ' ').trim();
      i = nxt === -1 ? html.length : nxt;
      if (txt && stack.length > 0) {
        const cur = stack[stack.length - 1];
        cur._text = cur._text ? (cur._text + ' ' + txt) : txt;
      }
    }
  }
  return doc;
}

function createMemoryStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

const CATALOG = loadRealCatalog();

test('v2.7.1 A1 跨场合临时忌口与采购勾选隔离：家常便饭换菜勾选两项→切节庆家宴输“鱼”→回切保持菜名人数与勾选，节庆家宴仍排除鱼', () => {
  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });

  app.switchMode('family');

  // 1. 默认场合为「家常便饭」(sceneIndex = 2, 3 人)，点「换一桌」并勾选两项采购
  doc.getElementById('occasion-next').click();
  const homeDishesBefore = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  assert.equal(homeDishesBefore.length, 3);
  assert.equal(doc.getElementById('occasion-count').value, '3');

  const buyCheckboxes = doc.getElementById('occasion-buy').querySelectorAll('input');
  assert.ok(buyCheckboxes.length >= 4);
  buyCheckboxes[0].checked = true;
  buyCheckboxes[0].dispatchEvent({ type: 'change', bubbles: true });
  buyCheckboxes[1].checked = true;
  buyCheckboxes[1].dispatchEvent({ type: 'change', bubbles: true });
  const homeBuyTitleBefore = doc.getElementById('occasion-buy-title').textContent;
  assert.ok(homeBuyTitleBefore.startsWith('这顿要买什么 · 已买 2 / '), homeBuyTitleBefore);

  // 2. 切换到「节庆家宴」(index 5)，输入临时忌口“鱼”
  const choices = doc.getElementById('occasion-choices').children;
  choices[5].click();
  assert.equal(doc.getElementById('occasion-count').value, '8');
  assert.equal(doc.getElementById('occasion-avoid').value, '');

  const avoidInput = doc.getElementById('occasion-avoid');
  avoidInput.value = '鱼';
  avoidInput.dispatchEvent({ type: 'input', bubbles: true });

  const banquetDishes = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  assert.equal(banquetDishes.some(name => name.includes('鱼')), false, '节庆家宴输入“鱼”后不得推荐含鱼菜品');
  assert.ok(doc.getElementById('occasion-dishes').textContent.includes('有余暂时没找到合适的菜，这道先空着。'));

  // 3. 回切「家常便饭」(index 2)：菜名、人数、两项勾选均完整保持，输入框恢复为空
  choices[2].click();
  assert.equal(doc.getElementById('occasion-avoid').value, '');
  assert.equal(doc.getElementById('occasion-count').value, '3');
  const homeDishesAfter = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  assert.deepEqual(homeDishesAfter, homeDishesBefore, '回切家常便饭后换菜进度须完整保留');
  assert.equal(doc.getElementById('occasion-buy-title').textContent, homeBuyTitleBefore, '回切家常便饭后两项采购勾选须完整保留');

  // 4. 再切回「节庆家宴」(index 5)：临时忌口仍有“鱼”且不推荐命中项
  choices[5].click();
  assert.equal(doc.getElementById('occasion-avoid').value, '鱼');
  const banquetDishesAgain = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  assert.equal(banquetDishesAgain.some(name => name.includes('鱼')), false);
});

test('v2.7.1 A1 边界补测：清空临时忌口、在席成员限制变化禁止从旧草稿带回被排除菜、人员离席、改人数重算勾选、无候选隐藏采购单、库存全抵扣', () => {
  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });
  app.switchMode('family');
  const choices = doc.getElementById('occasion-choices').children;
  const avoidInput = doc.getElementById('occasion-avoid');

  // 1. 家常便饭换到含豆腐菜（家常豆腐 + 菌菇豆腐汤），切到一人食后新增「大豆过敏」在席成员，回切家常便饭不得从旧草稿带回豆腐菜
  doc.getElementById('occasion-next').click();
  assert.ok(doc.getElementById('occasion-dishes').textContent.includes('家常豆腐'));
  choices[0].click(); // 切到一人食
  assert.equal(doc.getElementById('occasion-count').disabled, true, '一人食人数固定不可改');

  app.addFamilyMember({
    id: 'soy-member',
    nickname: '豆类过敏测试员',
    role: 'adult',
    allergens: ['大豆'],
    taboos: [],
    active: true
  });
  choices[2].click(); // 回切家常便饭
  const afterSoyExclusion = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  assert.equal(afterSoyExclusion.includes('家常豆腐'), false, '新增大豆过敏后严禁从旧草稿带回被排除的家常豆腐');
  assert.equal(afterSoyExclusion.includes('菌菇豆腐汤'), false, '新增大豆过敏后严禁从旧草稿带回被排除的菌菇豆腐汤');

  // 2. 人员设为暂不在席后，其限制不再排除菜品
  const toggleAwayBtn = doc.getElementById('family-member-list').querySelector('button');
  assert.equal(toggleAwayBtn.textContent, '同桌在席');
  toggleAwayBtn.click(); // -> 暂不在席
  assert.ok(doc.getElementById('occasion-summary').textContent.includes('还没选同桌的人。'));

  // 3. 改人数：同名同单位但数量变了须重新确认（取消旧数量勾选），已移除项不计入已买
  const boxes3 = doc.getElementById('occasion-buy').querySelectorAll('input');
  boxes3[0].checked = true;
  boxes3[0].dispatchEvent({ type: 'change', bubbles: true });
  assert.ok(doc.getElementById('occasion-buy-title').textContent.includes('已买 1 / '));

  const countSelect = doc.getElementById('occasion-count');
  countSelect.value = '6';
  countSelect.dispatchEvent({ type: 'change', bubbles: true });
  assert.ok(doc.getElementById('occasion-buy-title').textContent.includes('已买 0 / '), '人数翻倍导致采购量变化后须重新确认勾选');
  assert.ok(doc.getElementById('occasion-summary').textContent.includes('6 人吃，每道约备 6 人份。'));

  // 4. 无候选空菜单：隐藏采购单并说明原因；清空输入后恢复菜单与采购单
  choices[1].click(); // 快手应急
  avoidInput.value = '面 饼 葱包桧 蛋 肉 菜 玉米 菇 土豆 香干 汤 水';
  avoidInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(doc.getElementById('occasion-shopping').hidden, true, '空菜单必须隐藏采购单');
  assert.ok(doc.getElementById('occasion-summary').textContent.includes('暂时没找到合适的菜'));
  assert.ok(doc.getElementById('occasion-dishes').textContent.includes('快手主食暂时没找到合适的菜，这道先空着。'));

  avoidInput.value = '';
  avoidInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(doc.getElementById('occasion-shopping').hidden, false, '清空临时忌口后恢复菜单与采购单');

  // 5. 库存全抵扣：有菜但库存与常备调料已够用时显示「家里的存货够了，这顿不用另买。」
  const activeFastDishNames = doc.getElementById('occasion-dishes').querySelectorAll('strong').map(el => el.textContent);
  const fullPantryText = activeFastDishNames
    .map(dName => CATALOG.recipes.find(r => r.name === dName))
    .filter(Boolean)
    .flatMap(rec => rec.ingredients.map(ing => ing[0] + ' ' + (typeof ing[1] === 'number' ? String(ing[1] * 10) : '10') + (ing[2] || '份')))
    .join(', ');
  app.setPantryFromText(fullPantryText);
  app.switchMode('family');
  assert.equal(doc.getElementById('occasion-shopping').hidden, false);
  assert.equal(doc.getElementById('occasion-buy-title').textContent, '家里的存货够了，这顿不用另买。');
});

test('v2.7.1 A2 顶部状态与页脚落盘协调：加载中不写死 200、本地/游客按实际可见菜谱计数、登录成功不当作备份成功、重绘不覆盖云同步状态', async () => {
  // 1. 静态初始 HTML 与空菜库不显示任何写死的数字
  const rawHtml = fs.readFileSync(INDEX_PATH, 'utf8');
  assert.equal(rawHtml.includes('200 道'), false, 'index.html 不得写死 200 道');
  const emptyDoc = createDomFromIndex();
  assert.equal(emptyDoc.getElementById('cloud-status-pill').textContent, '正在准备菜谱…');
  ZiweiApp.initApp({ doc: emptyDoc, recipes: [], storage: createMemoryStorage() });
  assert.equal(emptyDoc.getElementById('cloud-status-pill').textContent, '正在准备菜谱…');

  // 2. 本地双击 file:// 模式：按实际菜谱数量显示（测试传入 3 道则显示 3 道，而非 200）
  const localDoc = createDomFromIndex();
  const sample3 = CATALOG.rawRecipes.slice(0, 3);
  const localApp = ZiweiApp.initApp({
    win: { document: localDoc, location: { protocol: 'file:', href: 'file:///E:/index.html', hash: '' } },
    doc: localDoc,
    recipes: sample3,
    storage: createMemoryStorage()
  });
  assert.equal(localDoc.getElementById('cloud-status-pill').textContent, '本机浏览 · 3 道菜谱');
  assert.equal(localDoc.getElementById('footer-storage-note').hidden, true);
  assert.equal(localDoc.getElementById('footer-storage-note').textContent, '');
  localApp.toggleFavorite(sample3[0].id);
  assert.equal(localDoc.getElementById('footer-storage-note').hidden, true, '正常保存时页脚保持简洁，不额外显示状态小字');
  assert.equal(localDoc.getElementById('footer-storage-note').textContent, '');

  // 3. 在线 HTTPS 模式：等待接口探测期间保持「正在准备菜谱…」，游客态显示「游客浏览 · 4 道菜谱」（含 1 道自定义上架菜）
  const onlineDoc = createDomFromIndex();
  const onlineWin = {
    document: onlineDoc,
    location: { protocol: 'https:', href: 'https://food.trialmatch.xin/', hash: '' },
    addEventListener() {},
    removeEventListener() {}
  };
  const onlineApp = ZiweiApp.initApp({
    win: onlineWin,
    doc: onlineDoc,
    recipes: sample3,
    storage: createMemoryStorage(),
    awaitCloudProbe: true
  });
  assert.equal(onlineDoc.getElementById('cloud-status-pill').textContent, '正在准备菜谱…');

  let syncShouldFail = true;
  let loggedIn = false;
  const fakeFetch = async function (url, opts) {
    const okJson = (obj) => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => obj
    });
    const failJson = (status, detail) => ({
      ok: false,
      status,
      headers: { get: () => 'application/json' },
      json: async () => ({ detail })
    });
    if (url === '/api/auth/me') {
      return okJson({ authenticated: loggedIn, user: loggedIn ? { id: 'u1', username: 'chef_a', displayName: '阿林', role: 'user' } : null });
    }
    if (url === '/api/recipes/custom') {
      return okJson({ recipes: [CATALOG.rawRecipes[3]], videos: {} });
    }
    if (url === '/api/auth/login') {
      loggedIn = true;
      return okJson({ ok: true, user: { id: 'u1', username: 'chef_a', displayName: '阿林', role: 'user' } });
    }
    if (url === '/api/family') {
      return okJson({ hasHousehold: false, household: null });
    }
    if (url === '/api/shares/mine') {
      return okJson({ ok: true, created: [], received: [] });
    }
    if (url === '/api/sync/push') {
      if (syncShouldFail) {
        return failJson(503, '模拟网络中断');
      }
      return okJson({
        ok: true,
        sync: {
          revision: 2,
          userState: onlineApp.getState().userState,
          familyState: onlineApp.getState().familyState,
          plannerState: onlineApp.getState().plannerState,
          journalEntries: onlineApp.getState().journalEntries
        }
      });
    }
    return okJson({ ok: true });
  };

  const cloud = CloudApp.initCloudExtension({
    win: onlineWin,
    doc: onlineDoc,
    coreApp: onlineApp,
    fetchImpl: fakeFetch
  });
  await cloud.ready;

  // 3 道本地 + 1 道自定义菜 = 4 道实际可见菜谱
  assert.equal(onlineDoc.getElementById('cloud-status-pill').textContent, '游客浏览 · 4 道菜谱');

  // 先在本机收藏一道菜（正常保存时页脚不出现多余提示）
  onlineApp.toggleFavorite(sample3[0].id);
  assert.equal(onlineDoc.getElementById('footer-storage-note').hidden, true);

  // 4. 登录成功但 /api/sync/push 失败：页脚仅在异常时显现提示，绝不把登录成功当作备份成功！
  onlineDoc.getElementById('login-username').value = 'chef_a';
  onlineDoc.getElementById('login-password').value = 'Password_12345';
  onlineDoc.getElementById('login-form').dispatchEvent({ type: 'submit', bubbles: true });
  await new Promise(r => setTimeout(r, 40));

  assert.ok(onlineDoc.getElementById('cloud-status-pill').textContent.includes('阿林（厨友）'));
  assert.equal(onlineDoc.getElementById('footer-storage-note').hidden, false);
  assert.equal(
    onlineDoc.getElementById('footer-storage-note').textContent,
    '已存到这台设备。同步没成功，请稍后重试。'
  );
  assert.equal(onlineDoc.getElementById('account-status-msg').textContent.includes('已同步到账号'), false);

  // 5. 网络恢复后同步成功：页脚异常提示自动收起，仅保留干净的「有味 · 日子寻常，三餐有味。」且重绘不再冒出任何旧提示
  syncShouldFail = false;
  await cloud.pushAndMergeCloudSync({ mode: 'merge', authoritative: false });
  assert.equal(onlineDoc.getElementById('footer-storage-note').hidden, true);
  assert.equal(onlineDoc.getElementById('footer-storage-note').textContent, '');
  assert.ok(onlineDoc.getElementById('cloud-sync-now-btn').textContent.startsWith('已同步'));

  onlineApp.setSearch('番茄');
  onlineApp.resetFilters();
  assert.equal(onlineDoc.getElementById('footer-storage-note').hidden, true);
  assert.equal(onlineDoc.getElementById('footer-storage-note').textContent, '');
});

test('v2.7.1 B 节首批界面替换稿、窄屏/宽屏登录按钮与分享前可见字段预览', () => {
  const doc = createDomFromIndex();
  const win = { document: doc, location: { protocol: 'file:', href: 'file:///E:/index.html', hash: '' } };
  const app = ZiweiApp.initApp({
    win,
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });
  CloudApp.initCloudExtension({ win, doc, coreApp: app });

  // 极简登录入口与单卡片登录/邀请码注册按需切换
  const accountBtn = doc.getElementById('open-account-btn');
  assert.equal(accountBtn.getAttribute('aria-label'), '登录或注册');
  assert.equal(accountBtn.textContent, '登录');
  assert.ok(doc.getElementById('account-guest-view').textContent.includes('需要邀请码'));
  assert.equal(doc.getElementById('login-form').hidden, false, '默认仅展示极简登录表单');
  assert.equal(doc.getElementById('register-form').hidden, true, '注册表单默认收起，点按后再切换');
  doc.getElementById('switch-to-register-btn').click();
  assert.equal(doc.getElementById('login-form').hidden, true);
  assert.equal(doc.getElementById('register-form').hidden, false);
  doc.getElementById('switch-to-login-btn').click();
  assert.equal(doc.getElementById('login-form').hidden, false);

  // 家庭厨房、同桌忌口、儿童分餐、一周食光、灶边小记、可控分享全部文案核对
  app.switchMode('family');
  assert.equal(doc.getElementById('tab-family').textContent.trim().startsWith('家庭厨房'), true);
  assert.equal(doc.getElementById('occasion-heading').textContent, '今天几个人吃？');
  assert.equal(doc.getElementById('occasion-subheading').textContent, '选个场合，再按人数备菜。');
  assert.equal(doc.getElementById('occasion-settings').textContent, '谁来吃，有什么忌口？');
  assert.equal(doc.getElementById('family-union-heading').textContent, '这桌要避开的食材');
  assert.ok(doc.getElementById('family-union-lead').textContent.includes('只要有一位同桌的人不吃，配餐时就会避开。'));

  // 键盘焦点跳转与返回保持
  doc.getElementById('occasion-settings').click();
  assert.equal(doc.activeElement, doc.getElementById('occasion-members'));
  doc.getElementById('occasion-back').click();
  assert.equal(doc.activeElement, doc.getElementById('occasion-choices').children[2]);

  const choiceSpans = doc.getElementById('occasion-choices').querySelectorAll('span').map(s => s.textContent);
  assert.deepEqual(choiceSpans, [
    '一个人，也好好吃饭',
    '约 15 分钟，快手成餐',
    '两菜一汤，趁热吃',
    '有凉有热，边吃边聊',
    '先问忌口，分道上桌',
    '提前炖好，团圆开席'
  ]);
  assert.ok(doc.getElementById('occasion-note').textContent.includes('这份菜单和勾选只留在当前页面，刷新后会重置，不影响一周食光。'));
  assert.ok(doc.getElementById('occasion-note').textContent.includes('这次填的忌口只用于这顿饭'));
  assert.ok(doc.getElementById('panel-family').querySelector('.safety-notice-box').textContent.includes('请逐项核对配料和调料，给孩子分餐前再确认一遍。'));

  assert.equal(
    doc.getElementById('planner-subtitle-main').textContent,
    '先看看家里有什么，再安排这一周。找不到合适的菜，会把那一餐留空。'
  );
  assert.ok(doc.getElementById('planner-subtitle-pairing').textContent.includes('点心、饮品仅作搭配'));

  assert.equal(doc.getElementById('journal-dish-select-label').textContent, '今天做了哪道菜？');
  assert.equal(doc.getElementById('journal-dish-help').textContent, '菜谱里找不到，也可以自己写。');
  assert.equal(
    doc.getElementById('cloud-friend-share-desc').textContent,
    '选好谁能看，再把这顿饭分享出去。撤回后，原链接无法再打开，已保存的副本不会被收回。'
  );

  // 分享前实时预览可见字段
  const tinyPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  app.addOrUpdateJournalEntry({
    id: 'j-preview-1',
    dishId: 'a101',
    dishName: '番茄炒蛋',
    cookedDate: '2026-12-16',
    note: '酸甜可口。',
    photos: [{ id: 'p1', dataUrl: tinyPhoto, width: 400, height: 300 }]
  });
  const previewEl = doc.getElementById('cloud-share-field-preview');
  assert.ok(previewEl.textContent.includes('菜名与日期（番茄炒蛋 · 2026-12-16）'));
  assert.ok(previewEl.textContent.includes('灶边心得文字'));
  assert.ok(previewEl.textContent.includes('做菜照片（1 张）'));

  doc.getElementById('cloud-share-inc-note').checked = false;
  doc.getElementById('cloud-share-inc-note').dispatchEvent({ type: 'change', bubbles: true });
  doc.getElementById('cloud-share-inc-author').checked = false;
  doc.getElementById('cloud-share-inc-author').dispatchEvent({ type: 'change', bubbles: true });
  assert.equal(previewEl.textContent.includes('灶边心得文字'), false);
  assert.ok(previewEl.textContent.includes('匿名显示为“一位好友”'));
});

test('v2.7.1 视频入口三分级与防误标：同菜“看这道菜的做法”、相关“看相关技法”、待核验与搜索页一律标为“搜同名做法”', () => {
  // 1. 搜索结果页 URL 即使被传入 url 字段也不得冒充直达视频
  const cleaned = ZiweiApp.normalizeVideos({
    '测试搜索菜': {
      url: 'https://search.bilibili.com/all?keyword=%E7%BA%A2%E7%83%A7%E8%82%89',
      title: '搜索页不能当直达视频'
    }
  });
  assert.equal(cleaned['测试搜索菜'].url, '', '搜索页地址不得存入直达 video.url');
  assert.equal(ZiweiApp.classifyVideoEntry(cleaned['测试搜索菜']).tier, 'search');
  assert.equal(ZiweiApp.classifyVideoEntry(cleaned['测试搜索菜']).actionLabel, '搜同名做法');

  // 2. 真实 200 道菜库验证三类菜品在详情弹窗中的按钮与直达链接表现
  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });

  // (a) 同菜核实：番茄炒蛋 (a101)
  app.openDetail('a101');
  assert.equal(doc.getElementById('video-jump').textContent, '▶ 看这道菜的做法');
  assert.equal(doc.getElementById('modal-video-link').hidden, false);
  assert.equal(doc.getElementById('modal-video-link').textContent, '看这道菜的做法 ↗');
  assert.equal(doc.getElementById('load-bili-player-btn').textContent, '看这道菜的做法');

  // (b) 相关技法：家常豆腐 (a104)
  const relatedRecipe = CATALOG.recipes.find(r => r.name === '家常豆腐');
  app.openDetail(relatedRecipe.id);
  assert.equal(doc.getElementById('video-jump').textContent, '▶ 看相关技法');
  assert.equal(doc.getElementById('modal-video-link').hidden, false);
  assert.equal(doc.getElementById('modal-video-link').textContent, '看相关技法 ↗');
  assert.equal(doc.getElementById('load-bili-player-btn').textContent, '看相关技法');

  // (c) 待核验无直达视频：徽州苞芦馃
  const unverifiedRecipe = CATALOG.recipes.find(r => r.name === '徽州苞芦馃');
  app.openDetail(unverifiedRecipe.id);
  assert.equal(doc.getElementById('video-jump').textContent, '▶ 搜同名做法');
  assert.equal(doc.getElementById('modal-video-link').hidden, true, '未核实视频必须隐藏直达链接');
  assert.equal(doc.getElementById('load-bili-player-btn'), null);
  const previewLinks = doc.getElementById('modal-video-preview').querySelectorAll('a');
  assert.equal(previewLinks.length, 1);
  assert.equal(previewLinks[0].textContent, '搜同名做法 ↗');
});

test('v2.7.6 右下角一键「回到顶部」按钮：页面顶部隐藏，下拉超过阈值显现，点击平滑返回顶部并自动收起', () => {
  const doc = createDomFromIndex();
  const scrollListeners = [];
  const fakeWin = {
    scrollY: 0,
    addEventListener(type, fn) {
      if (type === 'scroll') scrollListeners.push(fn);
    },
    scrollTo(arg1, arg2) {
      if (typeof arg1 === 'object' && arg1 !== null) {
        fakeWin.scrollY = Number(arg1.top || 0);
      } else {
        fakeWin.scrollY = Number(arg2 || 0);
      }
      scrollListeners.forEach(fn => fn());
    }
  };

  ZiweiApp.initApp({
    win: fakeWin,
    doc,
    recipes: CATALOG.rawRecipes.slice(0, 12),
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });

  const backBtn = doc.getElementById('back-to-top-btn');
  assert.ok(backBtn, '应存在回到顶部按钮');
  assert.equal(backBtn.hidden, true, '初始位于顶部时按钮隐藏');

  fakeWin.scrollY = 680;
  scrollListeners.forEach(fn => fn());
  assert.equal(backBtn.hidden, false, '向下滚动后应显现回到顶部按钮');

  backBtn.click();
  assert.equal(fakeWin.scrollY, 0, '点击后应回到页面顶部');
  assert.equal(backBtn.hidden, true, '回到顶部后按钮自动收起');
});

test('v2.7.7 一周食光「常见食材分类点选」：支持六大分类与全部展开免打字点选、反选与一键清空，并实时联动凑菜匹配', () => {
  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });

  app.switchMode('planner');
  const catsEl = doc.getElementById('pantry-quick-cats');
  const itemsEl = doc.getElementById('pantry-quick-items');
  const clearBtn = doc.getElementById('pantry-clear-items-btn');

  const tabs = catsEl.querySelectorAll('button');
  assert.equal(tabs.length, 8, '应包含 6 个食材分类、「常备调料」与「全部展开」共 8 个统一分类页签（不再单独罗列调料块）');
  assert.equal(doc.getElementById('pantry-seasoning-pane').hidden, true, '默认在食材分类下隐藏调料子面板');
  assert.equal(clearBtn.hidden, true, '未选食材时隐藏清空按钮');

  // 1. 默认「时令蔬菜」下点击“番茄”
  const tomatoChip = itemsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-pick') === '番茄');
  assert.ok(tomatoChip, '时令蔬菜应包含番茄快捷点选');
  tomatoChip.click();
  assert.equal(clearBtn.hidden, false);

  // 2. 切到「蛋奶豆品」下点击“鸡蛋” -> 右侧“现在能做”立即命中番茄炒蛋
  const eggTab = catsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-cat') === 'egg_dairy_soy');
  eggTab.click();
  const eggChip = itemsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-pick') === '鸡蛋');
  assert.ok(eggChip, '蛋奶豆品应包含鸡蛋快捷点选');
  eggChip.click();

  assert.equal(app.getState().plannerState.pantryItems.length, 2);
  assert.ok(doc.getElementById('match-now-list').textContent.includes('番茄炒蛋'), '免打字点选番茄与鸡蛋后应即时匹配出番茄炒蛋');

  // 3. 再次点击已选的“鸡蛋”即可取消选中
  const eggChipPicked = itemsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-pick') === '鸡蛋');
  assert.equal(eggChipPicked.getAttribute('aria-pressed'), 'true');
  eggChipPicked.click();
  assert.equal(app.getState().plannerState.pantryItems.length, 1);

  // 4. 切换到「常备调料」分类页签，验证调料已整合入同一分类选择器；切换到「全部展开」同时展示 6 组食材与常备调料
  const seasoningTab = catsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-cat') === 'seasoning');
  assert.ok(seasoningTab, '应包含常备调料分类页签');
  seasoningTab.click();
  assert.equal(doc.getElementById('pantry-seasoning-pane').hidden, false);
  assert.equal(itemsEl.hidden, true);

  const allTab = catsEl.querySelectorAll('button').find(b => b.getAttribute('data-pantry-cat') === 'all');
  allTab.click();
  assert.equal(itemsEl.querySelectorAll('.pantry-cat-group').length, 6);
  assert.equal(doc.getElementById('pantry-seasoning-pane').hidden, false);

  clearBtn.click();
  assert.equal(app.getState().plannerState.pantryItems.length, 0);
  assert.equal(clearBtn.hidden, true);
});

test('v2.7.8 一人食自由组餐：支持简简单单(1道)/一菜一汤(3道)/细品慢酌(5道)/全席慢享(6道)、菜位自由开关及全库 230 道随心添菜（1 人份折算）', () => {
  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({
    doc,
    recipes: CATALOG.rawRecipes,
    videos: CATALOG.rawVideos,
    storage: createMemoryStorage()
  });

  app.switchMode('family');
  const choices = doc.getElementById('occasion-choices').children;
  // 默认在家常便饭时隐藏一人食组餐器
  assert.equal(doc.getElementById('occasion-solo-composer').hidden, true);

  // 切到一人食：默认 1 道简餐且组餐器默认自动折叠（点击展开）
  choices[0].click();
  const soloComposer = doc.getElementById('occasion-solo-composer');
  assert.equal(soloComposer.hidden, false);
  assert.equal(Boolean(soloComposer.open), false, '一人食自由组餐面板默认应处于折叠状态');
  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 1 道');
  assert.equal(doc.getElementById('occasion-dishes').querySelectorAll('strong').length, 1);

  // 1. 点击展开后切到「一菜一汤（3道）」
  soloComposer.open = true;
  const balancedBtn = doc.getElementById('solo-preset-bar').querySelectorAll('button')
    .find(b => b.getAttribute('data-solo-preset') === 'balanced');
  balancedBtn.click();
  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 3 道');

  // 2. 一键切到「细品慢酌（5道）」，再手动开启第 6 项「佐餐饮品」成为 6 道
  const leisurelyBtn = doc.getElementById('solo-preset-bar').querySelectorAll('button')
    .find(b => b.getAttribute('data-solo-preset') === 'leisurely');
  leisurelyBtn.click();
  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 5 道');

  const drinkToggle = doc.getElementById('solo-course-toggles').querySelectorAll('button')
    .find(b => b.getAttribute('data-solo-course') === '5');
  drinkToggle.click();
  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 6 道');

  // 3. 从全库 230 道搜索并随心加菜（例如搜“寿喜烧”），并验证移出与 1 人份汇总
  const soloSearch = doc.getElementById('solo-custom-search');
  soloSearch.value = '寿喜烧';
  soloSearch.dispatchEvent({ type: 'input', bubbles: true });
  const addSukiyakiBtn = doc.getElementById('solo-custom-candidates').querySelectorAll('button')
    .find(b => b.textContent.includes('寿喜烧'));
  assert.ok(addSukiyakiBtn, '全库搜索应能搜出寿喜烧供一人食添菜');
  addSukiyakiBtn.click();

  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 7 道');
  assert.ok(doc.getElementById('occasion-dishes').textContent.includes('寿喜烧'));
  assert.ok(doc.getElementById('occasion-summary').textContent.includes('1 人吃，每道约备 1 人份。'));

  const removeCustomBtn = doc.getElementById('occasion-dishes').querySelectorAll('button')
    .find(b => b.textContent === '移出');
  assert.ok(removeCustomBtn);
  removeCustomBtn.click();
  assert.equal(doc.getElementById('occasion-title').textContent, '一人食 · 6 道');
});
