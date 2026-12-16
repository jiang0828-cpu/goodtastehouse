'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ZiweiApp = require('../app.js');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const INDEX_HTML_PATH = path.join(PROJECT_ROOT, 'index.html');
const STYLES_CSS_PATH = path.join(PROJECT_ROOT, 'styles.css');
const APP_JS_PATH = path.join(PROJECT_ROOT, 'app.js');

/* ==================== Lightweight Zero-Dependency MiniDOM ==================== */

const VOID_TAGS = new Set([
  'AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG',
  'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR'
]);

function camelToDataAttr(prop) {
  return 'data-' + String(prop).replace(/[A-Z]/g, function (ch) {
    return '-' + ch.toLowerCase();
  });
}

class MiniClassList {
  constructor(owner) {
    this._owner = owner;
  }

  _tokens() {
    const raw = this._owner.getAttribute('class') || '';
    return raw.split(/\s+/).filter(Boolean);
  }

  _write(list) {
    if (list.length > 0) {
      this._owner.setAttribute('class', list.join(' '));
    } else {
      this._owner.removeAttribute('class');
    }
  }

  add() {
    const set = new Set(this._tokens());
    for (let i = 0; i < arguments.length; i += 1) {
      if (arguments[i]) set.add(String(arguments[i]));
    }
    this._write(Array.from(set));
  }

  remove() {
    const set = new Set(this._tokens());
    for (let i = 0; i < arguments.length; i += 1) {
      set.delete(String(arguments[i]));
    }
    this._write(Array.from(set));
  }

  contains(token) {
    return this._tokens().includes(String(token));
  }

  toggle(token, force) {
    const name = String(token);
    const has = this.contains(name);
    const shouldAdd = typeof force === 'boolean' ? force : !has;
    if (shouldAdd) {
      this.add(name);
      return true;
    }
    this.remove(name);
    return false;
  }
}

class MiniElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.children = [];
    this._attrs = new Map();
    this._listeners = new Map();
    this._text = '';
    this.style = {};
    this.scrollTop = 0;
    this.checked = false;
    this.value = '';
    this.onerror = null;
    this.classList = new MiniClassList(this);

    const self = this;
    this.dataset = new Proxy({}, {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        const attr = camelToDataAttr(prop);
        return self._attrs.has(attr) ? self._attrs.get(attr) : undefined;
      },
      set(_target, prop, val) {
        if (typeof prop === 'string') {
          self._attrs.set(camelToDataAttr(prop), String(val));
        }
        return true;
      },
      deleteProperty(_target, prop) {
        if (typeof prop === 'string') {
          self._attrs.delete(camelToDataAttr(prop));
        }
        return true;
      }
    });
  }

  get id() {
    return this._attrs.get('id') || '';
  }

  set id(val) {
    this.setAttribute('id', String(val));
  }

  get className() {
    return this._attrs.get('class') || '';
  }

  set className(val) {
    if (val) {
      this.setAttribute('class', String(val));
    } else {
      this.removeAttribute('class');
    }
  }

  get hidden() {
    return this._attrs.has('hidden');
  }

  set hidden(val) {
    if (val) {
      this._attrs.set('hidden', '');
    } else {
      this._attrs.delete('hidden');
    }
  }

  get disabled() {
    return this._attrs.has('disabled');
  }

  set disabled(val) {
    if (val) {
      this._attrs.set('disabled', '');
    } else {
      this._attrs.delete('disabled');
    }
  }

  get type() {
    return this._attrs.get('type') || '';
  }

  set type(val) {
    this.setAttribute('type', String(val));
  }

  get src() {
    return this._attrs.get('src') || '';
  }

  set src(val) {
    this.setAttribute('src', String(val));
  }

  get alt() {
    return this._attrs.get('alt') || '';
  }

  set alt(val) {
    this.setAttribute('alt', String(val));
  }

  get title() {
    return this._attrs.get('title') || '';
  }

  set title(val) {
    this.setAttribute('title', String(val));
  }

  get href() {
    return this._attrs.get('href') || '';
  }

  set href(val) {
    this.setAttribute('href', String(val));
  }

  get target() {
    return this._attrs.get('target') || '';
  }

  set target(val) {
    this.setAttribute('target', String(val));
  }

  get rel() {
    return this._attrs.get('rel') || '';
  }

  set rel(val) {
    this.setAttribute('rel', String(val));
  }

  get isConnected() {
    let curr = this;
    while (curr) {
      if (curr === this.ownerDocument.documentElement) {
        return true;
      }
      curr = curr.parentElement;
    }
    return false;
  }

  get textContent() {
    if (this.children.length === 0) {
      return this._text;
    }
    return this._text + this.children.map(function (c) { return c.textContent; }).join('');
  }

  set textContent(val) {
    for (let i = 0; i < this.children.length; i += 1) {
      this.children[i].parentElement = null;
    }
    this.children = [];
    this._text = val == null ? '' : String(val);
  }

  get innerHTML() {
    return this.textContent;
  }

  set innerHTML(val) {
    for (let i = 0; i < this.children.length; i += 1) {
      this.children[i].parentElement = null;
    }
    this.children = [];
    this._text = val == null ? '' : String(val);
  }

  setAttribute(name, value) {
    const attrName = String(name).toLowerCase();
    const strVal = String(value);
    this._attrs.set(attrName, strVal);
    if (attrName === 'value') {
      this.value = strVal;
    }
    if (attrName === 'checked') {
      this.checked = true;
    }
  }

  getAttribute(name) {
    const attrName = String(name).toLowerCase();
    return this._attrs.has(attrName) ? this._attrs.get(attrName) : null;
  }

  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  removeAttribute(name) {
    this._attrs.delete(String(name).toLowerCase());
  }

  appendChild(child) {
    if (child.parentElement) {
      const siblings = child.parentElement.children;
      const idx = siblings.indexOf(child);
      if (idx !== -1) siblings.splice(idx, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  contains(other) {
    let node = other;
    while (node) {
      if (node === this) return true;
      node = node.parentElement;
    }
    return false;
  }

  focus() {
    if (!this.disabled) {
      this.ownerDocument.activeElement = this;
    }
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, []);
    }
    this._listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchEvent(eventObj) {
    const ev = Object.assign({
      target: this,
      currentTarget: this,
      bubbles: true,
      defaultPrevented: false,
      _stopped: false,
      stopPropagation() { this._stopped = true; },
      preventDefault() { this.defaultPrevented = true; }
    }, eventObj);

    let curr = this;
    while (curr) {
      ev.currentTarget = curr;
      const handlers = curr._listeners.get(ev.type);
      if (handlers) {
        const copy = handlers.slice();
        for (let i = 0; i < copy.length; i += 1) {
          copy[i].call(curr, ev);
        }
      }
      if (!ev.bubbles || ev._stopped) {
        break;
      }
      curr = curr.parentElement || (curr !== this.ownerDocument ? this.ownerDocument : null);
    }
    return !ev.defaultPrevented;
  }

  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.type.toLowerCase() === 'checkbox') {
      this.checked = !this.checked;
      this.dispatchEvent({ type: 'click', bubbles: true });
      this.dispatchEvent({ type: 'change', bubbles: true });
      return;
    }
    this.dispatchEvent({ type: 'click', bubbles: true });
  }

  matches(selector) {
    return matchesSelectorList(this, selector);
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (curr.matches && curr.matches(selector)) {
        return curr;
      }
      curr = curr.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = function (node) {
      for (let i = 0; i < node.children.length; i += 1) {
        const child = node.children[i];
        if (matchesSelectorList(child, selector)) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    const all = this.querySelectorAll(selector);
    return all.length > 0 ? all[0] : null;
  }
}

function splitTopLevelCommas(selector) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === '(') {
      depth += 1;
    } else if (ch === ']' || ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      parts.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(selector.slice(start).trim());
  return parts.filter(Boolean);
}

function matchesSelectorList(el, selectorList) {
  const groups = splitTopLevelCommas(selectorList);
  return groups.some(function (sel) {
    return matchesCompound(el, sel);
  });
}

function matchesCompound(el, compound) {
  let rest = compound.trim();
  if (!rest) return false;

  // Handle :not(...) clauses first
  const notClauses = [];
  rest = rest.replace(/:not\(([^)]+)\)/g, function (_full, inner) {
    notClauses.push(inner.trim());
    return '';
  });

  for (let i = 0; i < notClauses.length; i += 1) {
    if (matchesCompound(el, notClauses[i])) {
      return false;
    }
  }

  // Extract [attr] or [attr="val"]
  const attrChecks = [];
  rest = rest.replace(/\[([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g, function (_f, name, dq, sq, bare) {
    const expected = dq !== undefined ? dq : (sq !== undefined ? sq : bare);
    attrChecks.push({ name: name.toLowerCase(), expected: expected });
    return '';
  });

  for (let i = 0; i < attrChecks.length; i += 1) {
    const chk = attrChecks[i];
    if (!el.hasAttribute(chk.name)) return false;
    if (chk.expected !== undefined && el.getAttribute(chk.name) !== chk.expected) {
      return false;
    }
  }

  // Extract #id
  const idMatches = rest.match(/#[a-zA-Z0-9_-]+/g) || [];
  for (let i = 0; i < idMatches.length; i += 1) {
    if (el.id !== idMatches[i].slice(1)) return false;
  }
  rest = rest.replace(/#[a-zA-Z0-9_-]+/g, '');

  // Extract .class
  const classMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
  for (let i = 0; i < classMatches.length; i += 1) {
    if (!el.classList.contains(classMatches[i].slice(1))) return false;
  }
  rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();

  if (rest && rest !== '*') {
    if (el.tagName !== rest.toUpperCase()) return false;
  }

  return true;
}

class MiniDocument {
  constructor() {
    this._listeners = new Map();
    this.documentElement = new MiniElement('html', this);
    this.head = new MiniElement('head', this);
    this.body = new MiniElement('body', this);
    this.activeElement = this.body;
  }

  createElement(tagName) {
    return new MiniElement(tagName, this);
  }

  getElementById(id) {
    return this.documentElement.querySelector('#' + id);
  }

  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, []);
    }
    this._listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchEvent(eventObj) {
    const ev = Object.assign({
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {}
    }, eventObj);
    const list = this._listeners.get(ev.type);
    if (list) {
      const copy = list.slice();
      for (let i = 0; i < copy.length; i += 1) {
        copy[i].call(this, ev);
      }
    }
    return !ev.defaultPrevented;
  }
}

function parseAttributes(attrText, el) {
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    const name = match[1];
    const val = match[2] !== undefined
      ? match[2]
      : (match[3] !== undefined ? match[3] : (match[4] !== undefined ? match[4] : ''));
    el.setAttribute(name, val);
  }
}

function parseHtmlDocument(htmlSource) {
  const doc = new MiniDocument();
  let rootHtml = null;
  const stack = [];
  let i = 0;
  const len = htmlSource.length;

  while (i < len) {
    if (htmlSource.startsWith('<!--', i)) {
      const endComment = htmlSource.indexOf('-->', i + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }
    if (htmlSource.startsWith('<!', i)) {
      const endDecl = htmlSource.indexOf('>', i + 2);
      i = endDecl === -1 ? len : endDecl + 1;
      continue;
    }
    if (htmlSource[i] === '<') {
      let j = i + 1;
      let quote = null;
      while (j < len) {
        const ch = htmlSource[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        j += 1;
      }
      const rawTag = htmlSource.slice(i + 1, j).trim();
      i = j + 1;

      if (!rawTag) continue;

      if (rawTag.startsWith('/')) {
        const closeName = rawTag.slice(1).trim().toUpperCase();
        for (let s = stack.length - 1; s >= 0; s -= 1) {
          if (stack[s].tagName === closeName) {
            stack.length = s;
            break;
          }
        }
        continue;
      }

      const selfClosing = rawTag.endsWith('/');
      const cleaned = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
      const spaceIdx = cleaned.search(/\s/);
      const tagName = (spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx)).toUpperCase();
      const attrPart = spaceIdx === -1 ? '' : cleaned.slice(spaceIdx + 1);

      let el;
      if (tagName === 'HTML') {
        el = doc.documentElement;
        rootHtml = el;
      } else if (tagName === 'HEAD') {
        el = doc.head;
      } else if (tagName === 'BODY') {
        el = doc.body;
      } else {
        el = doc.createElement(tagName);
      }
      parseAttributes(attrPart, el);

      if (stack.length > 0 && el !== stack[stack.length - 1]) {
        stack[stack.length - 1].appendChild(el);
      }

      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        stack.push(el);
      }
    } else {
      const nextLt = htmlSource.indexOf('<', i);
      const rawText = nextLt === -1 ? htmlSource.slice(i) : htmlSource.slice(i, nextLt);
      i = nextLt === -1 ? len : nextLt;
      const trimmed = rawText.replace(/\s+/g, ' ').trim();
      if (trimmed && stack.length > 0) {
        const current = stack[stack.length - 1];
        current._text = current._text ? (current._text + ' ' + trimmed) : trimmed;
      }
    }
  }

  if (!rootHtml) {
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
  }
  doc.activeElement = doc.body;
  return doc;
}

function createMemoryStorage(initialEntries) {
  const store = new Map(Object.entries(initialEntries || {}));
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, val) {
      store.set(key, String(val));
    },
    removeItem(key) {
      store.delete(key);
    },
    _dump() {
      return Object.fromEntries(store.entries());
    }
  };
}

function buildTestDataset() {
  const recipes = [
    {
      id: 'chuan01',
      name: '麻婆豆腐',
      aliases: ['麻婆', '陈麻婆豆腐'],
      cuisine: '川菜',
      region: '成都',
      meals: ['午餐', '晚餐'],
      minutes: 25,
      difficulty: '家常',
      servings: 2,
      ingredients: [['豆腐', 300, '克'], ['牛肉末', 80, '克'], ['郫县豆瓣酱', 15, '克'], ['花椒粉', 1, '克'], ['小葱', '少许', '']],
      steps: ['豆腐切块焯水去豆腥。', '炒香牛肉末与郫县豆瓣酱出红油。', '下豆腐小火烧透，分次勾芡撒花椒粉。'],
      origin: '始创于清同治年间成都万福桥陈兴盛饭铺。',
      pairing: '趁热拌白米饭食用最佳。',
      tip: '勾芡分两次能让汤汁紧裹豆腐。',
      source: 'https://example.com/recipes/mapo-tofu'
    },
    {
      id: 'lu01',
      name: '葱烧海参',
      aliases: ['京葱海参'],
      cuisine: '鲁菜',
      region: '济南',
      meals: ['晚餐'],
      minutes: 45,
      difficulty: '进阶',
      servings: 2,
      ingredients: [['水发海参', 250, '克'], ['大葱', 120, '克'], ['老抽', 8, '毫升']],
      steps: ['章丘大葱炸至金黄熬葱油。', '海参入高汤煨透收浓汁。'],
      origin: '山东胶东与济南传统宴席名馔。',
      pairing: '宜佐温黄酒或清口时蔬。',
      tip: '炸葱白切忌焦糊发苦。',
      source: 'https://example.com/recipes/braised-sea-cucumber'
    },
    {
      id: 'yue01',
      name: '番茄滑蛋牛肉饭',
      aliases: ['西红柿滑蛋'],
      cuisine: '粤菜',
      region: '广州',
      meals: ['早餐', '午餐'],
      minutes: 15,
      difficulty: '快手',
      servings: 2,
      ingredients: [['番茄', 240, '克'], ['鸡蛋', 3, '个'], ['牛里脊', 120, '克'], ['香菜', 5, '克']],
      steps: ['牛肉逆纹切片浆制滑熟。', '番茄炒出浓汁后倒入蛋液轻推凝固。'],
      origin: '粤式茶餐厅经典家常滑蛋碟头饭。',
      pairing: '浇在热丝苗米饭上拌食。',
      tip: '关火用余温推熟蛋液最滑嫩。',
      source: 'https://example.com/recipes/cantonese-tomato-egg'
    },
    {
      id: 'su01',
      name: '松鼠鳜鱼',
      aliases: ['松鼠桂鱼'],
      cuisine: '苏菜',
      region: '苏州',
      meals: ['晚餐'],
      minutes: 40,
      difficulty: '功夫菜',
      servings: 4,
      ingredients: [['鳜鱼', 750, '克'], ['松子', 20, '克'], ['香醋', 30, '毫升'], ['白糖', 40, '克']],
      steps: ['鳜鱼改麦穗花刀拍匀干淀粉。', '热油炸至外酥里嫩，浇糖醋卤汁。'],
      origin: '姑苏松鹤楼传世名菜。',
      pairing: '上桌趁酥脆即食。',
      tip: '花刀深至鱼皮但不破皮。',
      source: 'https://example.com/recipes/squirrel-fish'
    }
  ];

  const videos = {
    '麻婆豆腐': {
      url: 'https://www.bilibili.com/video/BV1xx411c7mD',
      title: '地道成都麻婆豆腐家常做法',
      cover: 'assets/covers/mapo.jpg',
      author: '川味老庖',
      bvid: 'BV1xx411c7mD'
    },
    '葱烧海参': {
      url: 'https://example.com/video/congshao',
      title: '鲁菜葱烧海参详解',
      cover: '',
      author: '齐鲁食记',
      bvid: ''
    }
  };

  return { recipes: recipes, videos: videos };
}

function mountAppFromIndexHtml(overrides) {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const doc = parseHtmlDocument(html);
  const storage = (overrides && overrides.storage) || createMemoryStorage();
  const win = {
    document: doc,
    localStorage: storage,
    RECIPES: overrides && Object.prototype.hasOwnProperty.call(overrides, 'recipes')
      ? overrides.recipes
      : undefined,
    VIDEOS: overrides && Object.prototype.hasOwnProperty.call(overrides, 'videos')
      ? overrides.videos
      : undefined
  };
  const app = ZiweiApp.initApp({
    win: win,
    doc: doc,
    storage: storage
  });
  return { doc: doc, win: win, storage: storage, app: app };
}

/* ==================== 1. 静态资源、脚本顺序与 JSDoc 契约测试 ==================== */

test('index.html 遵循无外部依赖、普通脚本依次加载 data/recipes.js、data/videos.js、app.js 且不内置样例数据', function () {
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const css = fs.readFileSync(STYLES_CSS_PATH, 'utf8');
  const appJs = fs.readFileSync(APP_JS_PATH, 'utf8');

  assert.equal(fs.existsSync(path.join(PROJECT_ROOT, 'assets', 'ui', 'seal-logo.svg')), true);
  assert.equal(fs.existsSync(path.join(PROJECT_ROOT, 'assets', 'ui', 'dish-fallback.svg')), true);

  const doc = parseHtmlDocument(html);
  const scripts = doc.querySelectorAll('script');
  assert.deepEqual(
    scripts.map(function (s) { return s.getAttribute('src'); }),
    ['data/recipes.js', 'data/videos.js', 'app.js?v=2.7.12']
  );
  assert.ok(html.includes('href="styles.css?v=2.7.12"'));
  const worker = fs.readFileSync(path.join(PROJECT_ROOT, 'sw.js'), 'utf8');
  for (const url of ['app.js?v=2.7.12', 'styles.css?v=2.7.12', 'cloud-app.js?v=2.7.12', 'data/catalog-extra.js?v=2.7.12']) {
    assert.ok(worker.includes(url), 'sw.js 须同步预缓存版本化资源: ' + url);
  }
  for (let i = 0; i < scripts.length; i += 1) {
    assert.equal(scripts[i].hasAttribute('type'), false, '普通脚本不应使用 type="module"');
    assert.equal(scripts[i].hasAttribute('async'), false, '脚本必须保证严格顺序执行');
  }

  // 验证无外部 CDN 样式或脚本依赖
  assert.equal(/https?:\/\/fonts\.googleapis\.com/i.test(html), false);
  assert.equal(/https?:\/\/cdn\./i.test(html), false);

  // 验证产品代码未硬编码样例菜谱数据到 window.RECIPES
  assert.equal(/window\.RECIPES\s*=/.test(html), false);
  assert.equal(/window\.RECIPES\s*=/.test(appJs), false);

  // 验证样式包含响应式断点与弹窗锁滚动、hidden 强约束
  assert.equal(css.includes('[hidden]'), true);
  assert.equal(css.includes('body.modal-open'), true);
  assert.equal(css.includes('@media (max-width:'), true);
});

test('app.js 所有导出的公开函数均具备完整 JSDoc 注释与 @param/@returns 类型声明', function () {
  const appSource = fs.readFileSync(APP_JS_PATH, 'utf8');
  const publicFunctions = Object.keys(ZiweiApp).filter(function (key) {
    return typeof ZiweiApp[key] === 'function';
  });
  assert.ok(publicFunctions.length >= 15, '应导出核心领域与控制器公开函数');

  for (let i = 0; i < publicFunctions.length; i += 1) {
    const fnName = publicFunctions[i];
    const pattern = new RegExp('\\/\\*\\*((?:(?!\\*\\/)[\\s\\S])*)\\*\\/\\s*function\\s+' + fnName + '\\s*\\(');
    const match = appSource.match(pattern);
    assert.ok(match, '公开函数 ' + fnName + ' 缺少紧邻的 JSDoc 注释块');
    assert.ok(/@param\s+\{.+\}/.test(match[1]), '公开函数 ' + fnName + ' 缺少 @param 类型注解');
    assert.ok(/@returns\s+\{.+\}/.test(match[1]), '公开函数 ' + fnName + ' 缺少 @returns 类型注解');
  }
});

/* ==================== 2. 空态与异常数据防护测试（异常路径） ==================== */

test('无菜谱数据（window.RECIPES 未定义或为空）时正常呈现空态，不抛错且不展示假样例', function () {
  const ctx = mountAppFromIndexHtml({});
  const grid = ctx.doc.getElementById('recipe-grid');
  const emptyState = ctx.doc.getElementById('empty-state');
  const emptyResetBtn = ctx.doc.getElementById('empty-reset-btn');
  const resultCount = ctx.doc.getElementById('result-count');

  assert.equal(grid.hidden, true);
  assert.equal(grid.children.length, 0);
  assert.equal(emptyState.hidden, false);
  assert.equal(emptyResetBtn.hidden, true);
  assert.ok(resultCount.textContent.includes('0 道'));
});

test('异常路径：损坏的 RECIPES/VIDEOS、危险脚本 URL 与非法输入参数能够被安全拦截或抛出预期异常', function () {
  // 非数组 RECIPES 输入
  assert.deepEqual(ZiweiApp.normalizeRecipes(null), []);
  assert.deepEqual(ZiweiApp.normalizeRecipes('not-an-array'), []);
  assert.deepEqual(ZiweiApp.normalizeVideos(['array-not-dict']), {});

  // 含损坏项、重复 ID、负耗时与脚本注入链接的数据清洗
  const dirtyRecipes = ZiweiApp.normalizeRecipes([
    null,
    42,
    { id: 'bad01', name: '   ' },
    { id: 'dup', name: '第一道菜', minutes: -10, servings: 0, ingredients: [['豆腐', '300', '克'], ['', 10, '克']], source: 'javascript:alert(1)' },
    { id: 'dup', name: '第二道菜', minutes: 'abc' }
  ]);
  assert.equal(dirtyRecipes.length, 2);
  assert.equal(dirtyRecipes[0].id, 'dup');
  assert.equal(dirtyRecipes[0].minutes, null);
  assert.equal(dirtyRecipes[0].servings, 2);
  assert.deepEqual(dirtyRecipes[0].ingredients, [['豆腐', 300, '克']]);
  assert.equal(dirtyRecipes[1].id, 'dup-5');

  // 危险协议拦截与 B 站链接提取
  assert.equal(ZiweiApp.sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(ZiweiApp.sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(ZiweiApp.sanitizeAssetSrc('javascript:evil()'), '');
  assert.equal(ZiweiApp.sanitizeAssetSrc('assets/covers/dish.jpg'), 'assets/covers/dish.jpg');
  assert.equal(ZiweiApp.extractBvid('BV1"><img onerror=1>'), '');
  assert.equal(
    ZiweiApp.extractBvid('https://www.bilibili.com/video/BV1Ab4y1K7z9/?spm_id_from=333.999'),
    'BV1Ab4y1K7z9'
  );

  const dirtyVideos = ZiweiApp.normalizeVideos({
    '麻婆豆腐': {
      url: 'javascript:alert(1)',
      cover: 'vbscript:msgbox(1)',
      bvid: 'BV1Ab4y1K7z9',
      title: '测试视频',
      author: '作者'
    }
  });
  assert.equal(dirtyVideos['麻婆豆腐'].cover, '');
  assert.equal(dirtyVideos['麻婆豆腐'].url, 'https://www.bilibili.com/video/BV1Ab4y1K7z9');

  // 公开写操作函数的参数越界异常测试
  assert.throws(function () {
    ZiweiApp.scaleIngredients([['豆腐', 300, '克']], 2, 0);
  }, RangeError);
  assert.throws(function () {
    ZiweiApp.scaleIngredients([['豆腐', 300, '克']], 2, -3);
  }, RangeError);
  assert.throws(function () {
    ZiweiApp.updateRating(ZiweiApp.loadUserState(null), 'chuan01', 6);
  }, RangeError);
  assert.throws(function () {
    ZiweiApp.updateRating(ZiweiApp.loadUserState(null), '', 4);
  }, TypeError);
  assert.throws(function () {
    ZiweiApp.updateCheckedStep(ZiweiApp.loadUserState(null), 'chuan01', -1);
  }, RangeError);
  assert.throws(function () {
    ZiweiApp.initApp({ doc: null });
  }, Error);
});

/* ==================== 3. 检索（同义词+多食材）、菜系三餐筛选与排序测试 ==================== */

test('支持菜名、别名、同义词与多食材交集搜索，以及鲁川粤苏、三餐筛选和清空筛选', function () {
  const dataset = buildTestDataset();
  const ctx = mountAppFromIndexHtml(dataset);
  const grid = ctx.doc.getElementById('recipe-grid');
  const searchInput = ctx.doc.getElementById('search-input');
  const searchClearBtn = ctx.doc.getElementById('search-clear-btn');
  const resultCount = ctx.doc.getElementById('result-count');

  // 初始展示全部 4 道菜
  assert.equal(grid.children.length, 4);
  assert.ok(resultCount.textContent.includes('4 道'));

  // 1. 别名搜索："陈麻婆豆腐" -> 麻婆豆腐
  searchInput.value = '陈麻婆豆腐';
  searchInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(grid.children.length, 1);
  assert.equal(grid.children[0].getAttribute('data-recipe-id'), 'chuan01');
  assert.equal(searchClearBtn.hidden, false);

  // 2. 同义词 + 多食材交集搜索："西红柿 鸡子 芫荽" -> 命中食材为 [番茄, 鸡蛋, 牛里脊, 香菜] 的番茄滑蛋牛肉饭
  searchInput.value = '西红柿 鸡子 芫荽';
  searchInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(grid.children.length, 1);
  assert.equal(grid.children[0].getAttribute('data-recipe-id'), 'yue01');

  // 3. 鱼类同义词："桂鱼" -> 命中 "松鼠鳜鱼"
  searchInput.value = '桂鱼';
  searchInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(grid.children.length, 1);
  assert.equal(grid.children[0].getAttribute('data-recipe-id'), 'su01');

  // 点击搜索框清空按钮
  searchClearBtn.click();
  assert.equal(searchInput.value, '');
  assert.equal(grid.children.length, 4);

  // 4. 菜系筛选：点选鲁菜，再点选三餐中的早餐（无交集进入筛选空态），再一键清空筛选
  const luChip = ctx.doc.querySelector('[data-cuisine="鲁菜"]');
  luChip.click();
  assert.equal(luChip.getAttribute('aria-pressed'), 'true');
  assert.equal(grid.children.length, 1);
  assert.equal(grid.children[0].getAttribute('data-recipe-id'), 'lu01');

  const breakfastChip = ctx.doc.querySelector('[data-meal="早餐"]');
  breakfastChip.click();
  assert.equal(grid.hidden, true);
  assert.equal(ctx.doc.getElementById('empty-state').hidden, false);
  assert.equal(ctx.doc.getElementById('empty-reset-btn').hidden, false);

  // 点击空态中的“清空筛选条件”恢复全部
  ctx.doc.getElementById('empty-reset-btn').click();
  assert.equal(grid.hidden, false);
  assert.equal(grid.children.length, 4);
  assert.equal(ctx.doc.querySelector('[data-cuisine=""]').getAttribute('aria-pressed'), 'true');
  assert.equal(ctx.doc.querySelector('[data-meal=""]').getAttribute('aria-pressed'), 'true');
});

test('按时间排序支持升序、降序与默认顺序切换，缺失耗时的菜谱安全排在末尾', function () {
  const dataset = buildTestDataset();
  dataset.recipes.push({
    id: 'extra01',
    name: '无耗时家常汤',
    cuisine: '粤菜',
    meals: ['晚餐'],
    minutes: null,
    servings: 2,
    ingredients: [['冬瓜', 200, '克']],
    steps: ['慢火煲煮。']
  });

  const ctx = mountAppFromIndexHtml(dataset);
  const grid = ctx.doc.getElementById('recipe-grid');
  const sortBtn = ctx.doc.getElementById('sort-time-btn');

  const visibleIds = function () {
    return grid.children.map(function (el) { return el.getAttribute('data-recipe-id'); });
  };

  // 第 1 次点击：耗时由短到长 (15 -> 25 -> 40 -> 45 -> null)
  sortBtn.click();
  assert.equal(sortBtn.getAttribute('data-sort'), 'time-asc');
  assert.deepEqual(visibleIds(), ['yue01', 'chuan01', 'su01', 'lu01', 'extra01']);

  // 第 2 次点击：耗时由长到短 (45 -> 40 -> 25 -> 15 -> null)
  sortBtn.click();
  assert.equal(sortBtn.getAttribute('data-sort'), 'time-desc');
  assert.deepEqual(visibleIds(), ['lu01', 'su01', 'chuan01', 'yue01', 'extra01']);

  // 第 3 次点击：恢复默认录入顺序
  sortBtn.click();
  assert.equal(sortBtn.getAttribute('data-sort'), 'default');
  assert.deepEqual(visibleIds(), ['chuan01', 'lu01', 'yue01', 'su01', 'extra01']);
});

/* ==================== 4. 收藏、五星评分、本机持久化与存储异常降级测试 ==================== */

test('收藏、个人五星打分与做菜步骤勾选支持本机持久化，且破损或抛错的 localStorage 自动安全降级', function () {
  const dataset = buildTestDataset();
  const sharedStorage = createMemoryStorage();

  // 会话 1：收藏麻婆豆腐、打 5 星、勾选第 1 步
  const session1 = mountAppFromIndexHtml({
    recipes: dataset.recipes,
    videos: dataset.videos,
    storage: sharedStorage
  });

  const cardFavBtn = session1.doc.querySelector('[data-fav-id="chuan01"]');
  cardFavBtn.click();
  // 点击卡片上的收藏按钮不应误打开详情弹窗
  assert.equal(session1.doc.getElementById('detail-modal').hidden, true);
  assert.equal(session1.doc.getElementById('fav-count-badge').textContent, '1');

  // 开启“只看收藏”仅显示已收藏的麻婆豆腐
  session1.doc.getElementById('fav-filter-btn').click();
  assert.equal(session1.doc.getElementById('recipe-grid').children.length, 1);

  // 打开详情并打 5 星 + 勾选第 1 步
  const openBtn = session1.doc.querySelector('[data-open-id="chuan01"]');
  openBtn.click();
  assert.equal(session1.doc.getElementById('detail-modal').hidden, false);

  const star5 = session1.doc.querySelector('[data-star="5"]');
  star5.click();
  assert.ok(session1.doc.getElementById('modal-rating-label').textContent.includes('5 星'));

  const step0Checkbox = session1.doc.querySelector('[data-step-index="0"]');
  step0Checkbox.click();
  assert.ok(session1.doc.getElementById('steps-progress').textContent.includes('1 / 3'));

  // 会话 2：模拟刷新页面，使用同一 localStorage 重新挂载
  const session2 = mountAppFromIndexHtml({
    recipes: dataset.recipes,
    videos: dataset.videos,
    storage: sharedStorage
  });
  assert.equal(session2.doc.getElementById('fav-count-badge').textContent, '1');
  const restoredRatingBadge = session2.doc.querySelector('.card-rating-pill');
  assert.ok(restoredRatingBadge && restoredRatingBadge.textContent.includes('5.0'));

  session2.app.openDetail('chuan01');
  assert.ok(session2.doc.getElementById('steps-progress').textContent.includes('1 / 3'));

  // 异常路径 A：存储中存在破损 JSON
  const corruptStorage = createMemoryStorage({
    [ZiweiApp.STORAGE_KEY]: '{broken_json_payload'
  });
  const recoveredState = ZiweiApp.loadUserState(corruptStorage);
  assert.deepEqual(recoveredState, { favorites: {}, ratings: {}, checkedSteps: {} });

  // 异常路径 B：localStorage 读写抛出 SecurityError / QuotaExceededError 时应用仍正常运行
  const throwingStorage = {
    getItem() { throw new Error('SecurityError: storage blocked on file://'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  const session3 = mountAppFromIndexHtml({
    recipes: dataset.recipes,
    videos: dataset.videos,
    storage: throwingStorage
  });
  assert.doesNotThrow(function () {
    session3.app.toggleFavorite('lu01');
    session3.app.setRating('lu01', 4);
  });
  assert.equal(session3.app.getState().userState.favorites.lu01, true);
  assert.equal(session3.app.getState().userState.ratings.lu01, 4);
});

/* ==================== 5. 详情做菜辅助、按需加载视频、破图插画与键盘焦点测试 ==================== */

test('详情弹窗支持人数换算、分步勾选重置、提示/吃法/渊源/来源、点击按需加载B站播放器与原站直达', function () {
  const dataset = buildTestDataset();
  const ctx = mountAppFromIndexHtml(dataset);

  ctx.doc.querySelector('[data-open-id="chuan01"]').click();

  // 1. 验证基准 2 人份食材及增减至 3 人份、1 人份的换算精度（含非数值“少许”保留）
  assert.equal(ctx.doc.getElementById('servings-value').textContent, '2 人份');
  ctx.doc.getElementById('servings-inc-btn').click(); // -> 3 人份
  assert.equal(ctx.doc.getElementById('servings-value').textContent, '3 人份');

  const ingTexts3 = ctx.doc.getElementById('modal-ingredients').children.map(function (li) {
    return li.textContent;
  });
  assert.ok(ingTexts3.some(function (t) { return t.includes('豆腐') && t.includes('450 克'); }));
  assert.ok(ingTexts3.some(function (t) { return t.includes('花椒粉') && t.includes('1.5 克'); }));
  assert.ok(ingTexts3.some(function (t) { return t.includes('小葱') && t.includes('少许'); }));

  // 减至 1 人份时减号按钮自动禁用
  ctx.doc.getElementById('servings-dec-btn').click(); // 2
  ctx.doc.getElementById('servings-dec-btn').click(); // 1
  assert.equal(ctx.doc.getElementById('servings-value').textContent, '1 人份');
  assert.equal(ctx.doc.getElementById('servings-dec-btn').disabled, true);

  // 点击“默认”恢复 2 人份
  ctx.doc.getElementById('servings-reset-btn').click();
  assert.equal(ctx.doc.getElementById('servings-value').textContent, '2 人份');

  // 2. 验证提示、吃法、渊源与安全来源链接均真实渲染
  assert.equal(ctx.doc.getElementById('modal-tip-block').hidden, false);
  assert.ok(ctx.doc.getElementById('modal-tip').textContent.includes('勾芡分两次'));
  assert.ok(ctx.doc.getElementById('modal-pairing').textContent.includes('白米饭'));
  assert.ok(ctx.doc.getElementById('modal-origin').textContent.includes('万福桥'));
  const sourceLink = ctx.doc.getElementById('modal-source-content').querySelector('a');
  assert.ok(sourceLink);
  assert.equal(sourceLink.getAttribute('href'), 'https://example.com/recipes/mapo-tofu');

  // 3. 验证 B 站播放器默认不自动加载，点击按钮后才按需挂载 https 播放器且带原站直达链接
  const playerMount = ctx.doc.getElementById('modal-video-player');
  const directLink = ctx.doc.getElementById('modal-video-link');
  assert.equal(playerMount.hidden, true);
  assert.equal(playerMount.querySelectorAll('iframe').length, 0);
  assert.equal(directLink.hidden, false);
  assert.equal(directLink.getAttribute('href'), 'https://www.bilibili.com/video/BV1xx411c7mD');

  const loadPlayerBtn = ctx.doc.getElementById('load-bili-player-btn');
  assert.ok(loadPlayerBtn, '有 BV 号的视频应渲染按需加载按钮');
  loadPlayerBtn.click();

  assert.equal(playerMount.hidden, false);
  const iframe = playerMount.querySelector('iframe');
  assert.ok(iframe, '点击后应动态插入 B 站 iframe');
  assert.ok(iframe.src.startsWith('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD'));

  // 4. 切换到无 BV 号但有原站链接的“葱烧海参”，应销毁旧 iframe 且仅提供原站直达
  ctx.app.closeDetail();
  assert.equal(playerMount.querySelectorAll('iframe').length, 0);

  ctx.app.openDetail('lu01');
  assert.equal(ctx.doc.getElementById('load-bili-player-btn'), null);
  assert.equal(directLink.hidden, false);
  assert.equal(directLink.getAttribute('href'), 'https://example.com/video/congshao');
});

test('破图或无封面菜品自动回退至包含菜名与菜系印章的自绘 SVG 图案，且弹窗支持锁滚动、Tab 焦点陷阱与 Escape 关闭恢复焦点', function () {
  const dataset = buildTestDataset();
  const ctx = mountAppFromIndexHtml(dataset);

  // 1. 触发首张卡片（麻婆豆腐）图片加载失败 onerror，验证切换为专属自绘 SVG Data URI
  const firstCardImg = ctx.doc.querySelector('.card-photo');
  assert.equal(firstCardImg.src, 'assets/covers/mapo.jpg');
  firstCardImg.onerror();
  assert.ok(firstCardImg.src.startsWith('data:image/svg+xml;charset=utf-8,'));
  const decodedSvg = decodeURIComponent(firstCardImg.src.split(',')[1]);
  assert.ok(decodedSvg.includes('麻婆豆腐'));
  assert.ok(decodedSvg.includes('川'));

  // 2. 连续打开两个无封面菜品（葱烧海参 -> 松鼠鳜鱼），验证详情封面各自更新为对应菜品插画
  ctx.app.openDetail('lu01');
  const modalImg = ctx.doc.getElementById('modal-cover-img');
  assert.ok(decodeURIComponent(modalImg.src).includes('葱烧海参'));
  ctx.app.closeDetail();

  const triggerBtn = ctx.doc.querySelector('[data-open-id="su01"]');
  triggerBtn.focus();
  triggerBtn.click();
  assert.ok(decodeURIComponent(modalImg.src).includes('松鼠鳜鱼'));

  // 3. 验证打开弹窗时锁定 body 滚动并将焦点移入弹窗关闭按钮
  assert.equal(ctx.doc.body.classList.contains('modal-open'), true);
  assert.equal(ctx.doc.activeElement, ctx.doc.getElementById('modal-close-btn'));

  // 4. 验证 Tab / Shift+Tab 焦点循环约束在弹窗内
  const modalDialog = ctx.doc.getElementById('modal-dialog');
  const focusables = modalDialog.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
  ).filter(function (el) {
    let curr = el;
    while (curr && curr !== ctx.doc.getElementById('detail-modal')) {
      if (curr.hidden) return false;
      curr = curr.parentElement;
    }
    return true;
  });
  assert.ok(focusables.length >= 4);
  const firstFocusable = focusables[0];
  const lastFocusable = focusables[focusables.length - 1];

  lastFocusable.focus();
  ctx.doc.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
  assert.equal(ctx.doc.activeElement, firstFocusable);

  firstFocusable.focus();
  ctx.doc.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
  assert.equal(ctx.doc.activeElement, lastFocusable);

  // 5. 按下 Escape 键关闭弹窗，解除 body 滚动锁定并将焦点归还触发按钮
  ctx.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(ctx.doc.getElementById('detail-modal').hidden, true);
  assert.equal(ctx.doc.body.classList.contains('modal-open'), false);
  assert.equal(ctx.doc.activeElement, triggerBtn);
});
