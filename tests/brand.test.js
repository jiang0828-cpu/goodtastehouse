'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ZiweiApp = require('../app.js');

const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'index.html');
const CSS_PATH = path.join(ROOT, 'styles.css');
const SEAL_PATH = path.join(ROOT, 'assets', 'ui', 'seal-logo.svg');

function hexToRgb(hex) {
  const clean = hex.replace('#', '').trim();
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(rgb) {
  const chans = rgb.map(function (v) {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chans[0] + 0.7152 * chans[1] + 0.0722 * chans[2];
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hexToRgb(hex1));
  const l2 = relativeLuminance(hexToRgb(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function createDomFromIndex() {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  // Reuse lightweight parser pattern for deterministic offline Node tests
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
      this.style = {};
      this.dataset = {};
      this.onerror = null;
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
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this.children = []; this._text = v == null ? '' : String(v); }
    get innerHTML() { return this.textContent; }
    set innerHTML(v) { this.children = []; this._text = v == null ? '' : String(v); }
    setAttribute(k, v) { this._attrs.set(k.toLowerCase(), String(v)); if (k.toLowerCase() === 'value') this.value = String(v); }
    getAttribute(k) { return this._attrs.has(k.toLowerCase()) ? this._attrs.get(k.toLowerCase()) : null; }
    hasAttribute(k) { return this._attrs.has(k.toLowerCase()); }
    removeAttribute(k) { this._attrs.delete(k.toLowerCase()); }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    focus() { this.ownerDocument.activeElement = this; }
    addEventListener(t, fn) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(fn); }
    removeEventListener(t, fn) { const a = this._listeners.get(t); if (a) { const i = a.indexOf(fn); if (i !== -1) a.splice(i, 1); } }
    dispatchEvent(ev) {
      const e = Object.assign({ target: this, bubbles: true, stopPropagation() { this._stop = true; }, preventDefault() {} }, ev);
      let cur = this;
      while (cur) {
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

const SAMPLE_RECIPES = [
  {
    id: 'yue13',
    name: '滑蛋虾仁',
    aliases: ['虾仁炒蛋'],
    cuisine: '粤菜',
    categories: ['地方菜', '家常菜'],
    region: '广州',
    meals: ['早餐', '午餐', '晚餐'],
    minutes: 12,
    difficulty: '快手',
    servings: 2,
    ingredients: [['鲜虾仁', 180, '克'], ['鸡蛋', 4, '个'], ['小葱', 10, '克']],
    steps: ['虾仁挑去虾线洗净吸干。', '鸡蛋打散搅匀。', '热锅滑熟虾仁。', '倒入蛋液小火推至凝固。'],
    origin: '广府经典滑炒家常菜。',
    culture: {
      history: '粤菜滑炒代表作。',
      story: '茶餐厅与家庭餐桌常见。',
      tasting: '蛋嫩如凝脂，虾仁爽弹。',
      sources: [{ title: '广东饮食资料', url: 'https://example.org/yue13' }]
    },
    pairing: '佐白粥或丝苗米饭。',
    tip: '蛋液入锅转小火轻推。',
    source: 'https://example.org/recipe/yue13'
  }
];

test('T-012 品牌与栏目文案映射：人间有味、题句、有味印章、搜索帮助行、四方风味/今日开饭/心头好/一周食光/菜篮子/一菜一故事、页脚', () => {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const sealSvg = fs.readFileSync(SEAL_PATH, 'utf8');
  const doc = createDomFromIndex();

  // 1. 印章 SVG 校验
  assert.ok(sealSvg.includes('aria-label="有味印章"'), '印章须包含有味印章无障碍描述');
  assert.ok(sealSvg.includes('#8B3028') && sealSvg.includes('#FBF6EC'), '印章须采用枣红与米白定稿色');

  // 2. 浏览器标题、站名、题句、页脚
  assert.equal(doc.querySelector('title').textContent, '人间有味 · 四方风味');
  assert.equal(doc.querySelector('.brand-title').textContent, '人间有味', '站名不加前后缀');
  assert.equal(doc.getElementById('brand-motto').textContent, '小火慢炖，好友常来', '品牌题句不加句号');
  assert.equal(doc.querySelector('.footer-seal').textContent, '有味');
  assert.equal(doc.querySelector('.footer-motto').textContent, '日子寻常，三餐有味。');
  assert.equal(html.includes('AI 示意图'), false, '全站不再展示 AI 示意图字样');
  assert.equal(html.includes('保存在当前浏览器'), false, '页脚不再展示保存在当前浏览器旧话术');
  assert.equal(doc.getElementById('footer-storage-note').hidden, true);
  assert.equal(doc.getElementById('footer-storage-note').textContent, '');
  assert.equal(doc.getElementById('cloud-status-pill').textContent, '正在准备菜谱…');

  // 3. 搜索文案与独立帮助行（移出题句位置）
  const searchInput = doc.getElementById('search-input');
  assert.equal(searchInput.getAttribute('placeholder'), '今天吃点什么？搜搜菜名或食材');
  assert.equal(searchInput.getAttribute('aria-describedby'), 'search-help');
  assert.equal(doc.getElementById('search-help').textContent, '多种食材用空格隔开，如虾仁 鸡蛋');

  // 4. 栏目命名映射与无障碍保留
  assert.equal(doc.getElementById('tab-catalog').textContent, '四方风味');
  assert.equal(doc.getElementById('tab-planner').textContent, '一周食光');
  const favBtn = doc.getElementById('fav-filter-btn');
  assert.ok(favBtn.textContent.includes('心头好'));
  assert.ok(favBtn.getAttribute('aria-label').includes('只看收藏'), '心头好须保留“只看收藏”无障碍说明');
  assert.ok(html.includes('>一周食光</h3>'));
  assert.ok(html.includes('>菜篮子</h3>'));
  assert.equal(doc.getElementById('dish-culture').querySelector('summary').textContent, '一菜一故事');
  assert.ok(html.includes('历史渊源') && html.includes('奇闻轶事') && html.includes('品评推荐') && html.includes('出处'));

  // 5. 未授权线上能力（朋友家的饭）绝不挂空壳导航按钮
  assert.ok(!doc.querySelector('.mode-tabs').textContent.includes('朋友家的饭'), '未上线的好友分享不得挂空入口');
});

test('T-012 怎么说话与异常状态：今日开饭显隐、空心头好文案、无匹配文案、存储失败“这次的记录可能留不住”及旧键名兼容', () => {
  // 1. 保持旧存储键名不变，历史收藏与评分无缝恢复
  assert.equal(ZiweiApp.STORAGE_KEY, 'ziwei_gourmet_state_v1');

  const mem = new Map([
    ['ziwei_gourmet_state_v1', JSON.stringify({ favorites: {}, ratings: { yue13: 5 }, checkedSteps: { yue13: [0] } })]
  ]);
  const healthyStorage = {
    getItem(k) { return mem.has(k) ? mem.get(k) : null; },
    setItem(k, v) { mem.set(k, String(v)); },
    removeItem(k) { mem.delete(k); }
  };

  const doc = createDomFromIndex();
  const app = ZiweiApp.initApp({ doc, recipes: SAMPLE_RECIPES, storage: healthyStorage });

  // 今日开饭在有实际推荐结果时显示，且无存储故障时隐藏存储警告
  assert.equal(doc.getElementById('today-picks-section').hidden, false);
  assert.ok(doc.getElementById('today-picks-list').children.length >= 1);
  assert.equal(doc.getElementById('storage-warning').hidden, true);
  assert.equal(doc.getElementById('footer-storage-note').hidden, true);
  assert.equal(doc.getElementById('footer-storage-note').textContent, '');
  assert.ok(doc.getElementById('result-count').textContent.includes('四方风味'));

  // 2. 空收藏（心头好为空）文案核对
  app.toggleFavoritesOnly();
  assert.equal(doc.getElementById('empty-state').hidden, false);
  assert.equal(doc.getElementById('empty-desc').textContent, '碰到想做的菜，点一下爱心就记下了。');
  app.resetFilters();

  // 3. 搜索无匹配文案核对
  app.setSearch('火星食材 恐龙蛋');
  assert.equal(doc.getElementById('empty-state').hidden, false);
  assert.equal(doc.getElementById('empty-desc').textContent, '这几样暂时凑不到一道菜，试试少选一种食材。');
  assert.equal(doc.getElementById('empty-reset-btn').hidden, false);
  app.resetFilters();

  // 4. 异常路径：写入阶段抛出 QuotaExceededError 时立即提示“这次的记录可能留不住”，不伪装永久保存
  const writeFailStorage = {
    getItem() { return null; },
    setItem() { throw new Error('QuotaExceededError: disk full'); }
  };
  const docFail = createDomFromIndex();
  const appFail = ZiweiApp.initApp({ doc: docFail, recipes: SAMPLE_RECIPES, storage: writeFailStorage });
  assert.equal(docFail.getElementById('storage-warning').hidden, true, '尚未触发写入失败前不误报');

  appFail.toggleFavorite('yue13');
  assert.equal(appFail.getState().storageDegraded, true);
  assert.equal(docFail.getElementById('storage-warning').hidden, false);
  assert.ok(docFail.getElementById('storage-warning').textContent.includes('这次的记录可能留不住'));
  assert.equal(docFail.getElementById('footer-storage-note').hidden, false);
  assert.equal(docFail.getElementById('footer-storage-note').textContent, '这次没能保存，请先复制内容。');
});

test('T-012 视觉与无障碍硬指标：定稿纸墨枣红色板对比度均 ≥ 4.5:1，配料与步骤 ≥ 16px，禁用在线字体', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  assert.equal(/https?:\/\/fonts\./i.test(css), false, '严禁引入在线字体');
  assert.equal(/@import\s+url\(/i.test(css), false, '严禁远程样式导入');

  // 校验定稿色值在 styles.css 中生效且与米白底 #FBF6EC / 按钮白字的 WCAG AA 对比度 ≥ 4.5
  assert.ok(css.includes('--bg-paper: #FBF6EC'));
  assert.ok(css.includes('--ink-900: #302820'));
  assert.ok(css.includes('--cinnabar: #8B3028'));
  assert.ok(css.includes('--ink-500: #685846'));

  assert.ok(contrastRatio('#302820', '#FBF6EC') >= 4.5, '墨色标题对比度须 ≥ 4.5:1');
  assert.ok(contrastRatio('#4A3E33', '#FBF6EC') >= 4.5, '正文文字对比度须 ≥ 4.5:1');
  assert.ok(contrastRatio('#685846', '#FBF6EC') >= 4.5, '辅助文字对比度须 ≥ 4.5:1');
  assert.ok(contrastRatio('#FFFFFF', '#8B3028') >= 4.5, '枣红主操作按钮白字对比度须 ≥ 4.5:1');

  // 配料与步骤正文字号 ≥ 1rem (16px)
  assert.match(css, /\.ingredient-row\s*\{[\s\S]*?font-size:\s*1rem/);
  assert.match(css, /\.step-text\s*\{[\s\S]*?font-size:\s*1rem/);
});
