(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RenjianCloudApp = api;
    if (root.document && typeof root.document.getElementById === 'function' && root.document.getElementById('app-root')) {
      const mount = function () {
        if (!root.renjianCloudInstance) {
          root.renjianCloudInstance = api.initCloudExtension({
            win: root,
            doc: root.document,
            coreApp: root.ziweiAppInstance || null
          });
        }
      };
      if (root.document.readyState === 'loading') {
        root.document.addEventListener('DOMContentLoaded', mount, { once: true });
      } else {
        mount();
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const KITCHEN_PREFS_KEY = 'ziwei_kitchen_prefs_v2';
  const LOCAL_BASKET_KEY = 'ziwei_basket_collab_v2';

  const CN_NUM_MAP = {
    '半': 0.5,
    '一': 1,
    '二': 2,
    '两': 2,
    '三': 3,
    '四': 4,
    '五': 5,
    '六': 6,
    '七': 7,
    '八': 8,
    '九': 9,
    '十': 10,
    '十五': 15,
    '二十': 20,
    '三十': 30,
    '四十': 40,
    '四十五': 45
  };

  /**
   * 从烹调步骤文本数组中自动提取可用的灶台倒计时快捷项。
   * @param {string[]} steps - 菜谱步骤数组
   * @returns {Array<{ label: string, seconds: number, stepIndex: number }>} 提取的快捷计时列表
   */
  function extractStepTimers(steps) {
    if (!Array.isArray(steps)) {
      return [];
    }
    const results = [];
    const seenKeys = new Set();
    const regex = /(?:(\d+(?:\.\d+)?)\s*(?:[-~～至到]\s*(\d+(?:\.\d+)?))?|(半|十五|二十|三十|四十|四十五|[一二两三四五六七八九十]))\s*(小时|钟头|分钟|分|秒|刻钟)/g;

    for (let i = 0; i < steps.length && results.length < 6; i += 1) {
      const line = typeof steps[i] === 'string' ? steps[i] : '';
      if (!line) continue;
      regex.lastIndex = 0;
      let m = regex.exec(line);
      while (m && results.length < 6) {
        let num = 0;
        if (m[2]) {
          num = Number(m[2]);
        } else if (m[1]) {
          num = Number(m[1]);
        } else if (m[3] && Object.prototype.hasOwnProperty.call(CN_NUM_MAP, m[3])) {
          num = CN_NUM_MAP[m[3]];
        }
        const unit = m[4];
        let sec = 0;
        let unitText = '';
        if (unit === '小时' || unit === '钟头') {
          sec = Math.round(num * 3600);
          unitText = String(num) + '小时';
        } else if (unit === '刻钟') {
          sec = Math.round(num * 900);
          unitText = String(Math.round(num * 15)) + '分';
        } else if (unit === '分钟' || unit === '分') {
          // 排除“分次/分成/分两半”等非时间语义
          const afterChar = line.slice(m.index + m[0].length, m.index + m[0].length + 1);
          if (unit === '分' && /^[次成两三批步层段份]/.test(afterChar)) {
            m = regex.exec(line);
            continue;
          }
          sec = Math.round(num * 60);
          unitText = String(num) + '分';
        } else if (unit === '秒') {
          sec = Math.round(num);
          unitText = String(num) + '秒';
        }

        if (sec >= 10 && sec <= 14400) {
          const key = String(i) + ':' + String(sec);
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            results.push({
              label: '步骤' + String(i + 1) + ' · ' + unitText,
              seconds: sec,
              stepIndex: i
            });
          }
        }
        m = regex.exec(line);
      }
    }
    return results;
  }

  /**
   * 将剩余秒数格式化为 MM:SS 或 H:MM:SS。
   * @param {number} totalSeconds - 剩余秒数
   * @returns {string} 倒计时字符串
   */
  function formatCountdown(totalSeconds) {
    const clamped = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    const mm = mins < 10 ? ('0' + String(mins)) : String(mins);
    const ss = secs < 10 ? ('0' + String(secs)) : String(secs);
    if (hrs > 0) {
      return String(hrs) + ':' + mm + ':' + ss;
    }
    return mm + ':' + ss;
  }

  /**
   * 创建基于真实时钟时间戳（防手机锁屏与微信后台漂移）的灶台多路倒计时管理器。
   * @param {() => number} [nowFn] - 返回当前毫秒时间戳的函数
   * @returns {{ start: (label: string, seconds: number) => string, togglePause: (id: string) => boolean, remove: (id: string) => boolean, tick: () => { items: Array<{ id: string, label: string, remainingSec: number, paused: boolean, done: boolean }>, newlyFinished: Array<{ id: string, label: string }> } }} 计时器存储对象
   */
  function createKitchenTimerStore(nowFn) {
    const clock = typeof nowFn === 'function' ? nowFn : function () { return Date.now(); };
    /** @type {Array<{ id: string, label: string, endMs: number, pausedRemainingMs: number, paused: boolean, doneNotified: boolean }>} */
    const timers = [];
    let seq = 0;

    return {
      start: function (label, seconds) {
        const durSec = Math.max(1, Math.min(28800, Math.round(Number(seconds) || 60)));
        seq += 1;
        const id = 'tm_' + String(seq);
        timers.push({
          id: id,
          label: String(label || (String(Math.round(durSec / 60)) + '分钟计时')),
          endMs: clock() + durSec * 1000,
          pausedRemainingMs: 0,
          paused: false,
          doneNotified: false
        });
        return id;
      },
      togglePause: function (id) {
        const t = timers.find(function (x) { return x.id === id; });
        if (!t) return false;
        const now = clock();
        if (!t.paused) {
          t.pausedRemainingMs = Math.max(0, t.endMs - now);
          t.paused = true;
        } else {
          t.endMs = now + t.pausedRemainingMs;
          t.paused = false;
        }
        return t.paused;
      },
      remove: function (id) {
        const idx = timers.findIndex(function (x) { return x.id === id; });
        if (idx === -1) return false;
        timers.splice(idx, 1);
        return true;
      },
      tick: function () {
        const now = clock();
        const newlyFinished = [];
        const items = timers.map(function (t) {
          const remMs = t.paused ? t.pausedRemainingMs : Math.max(0, t.endMs - now);
          const remSec = Math.ceil(remMs / 1000);
          const done = remMs <= 0 && !t.paused;
          if (done && !t.doneNotified) {
            t.doneNotified = true;
            newlyFinished.push({ id: t.id, label: t.label });
          }
          return {
            id: t.id,
            label: t.label,
            remainingSec: remSec,
            paused: t.paused,
            done: done
          };
        });
        return { items: items, newlyFinished: newlyFinished };
      }
    };
  }

  /**
   * 识别当前运行终端（微信内置浏览器、iOS Safari、已安装桌面模式、本地双击离线版或支持原生安装提示的浏览器）。
   * @param {{ userAgent?: string, protocol?: string, isStandalone?: boolean, hasPrompt?: boolean }} env - 环境特征
   * @returns {{ mode: 'file'|'standalone'|'wechat'|'ios'|'prompt'|'manual', guideText: string }} 安装引导模式与提示语
   */
  function detectInstallEnvironment(env) {
    const info = env || {};
    const ua = String(info.userAgent || '').toLowerCase();
    const proto = String(info.protocol || '').toLowerCase();
    if (proto === 'file:') {
      return {
        mode: 'file',
        guideText: '当前为本地双击离线版（file://），无需联网即可使用全部菜谱与厨房工具。'
      };
    }
    if (info.isStandalone) {
      return {
        mode: 'standalone',
        guideText: '「人间有味」已安装为独立桌面/手机应用，支持离线查菜。'
      };
    }
    if (ua.includes('micromessenger')) {
      return {
        mode: 'wechat',
        guideText: '当前在微信内浏览：点右上角「···」选择「浮窗」方便做菜随时切回，或选「在默认浏览器打开」添加到手机桌面。'
      };
    }
    if (info.hasPrompt) {
      return {
        mode: 'prompt',
        guideText: '正在调起系统「安装到桌面 / 主屏幕」确认框…'
      };
    }
    if (/iphone|ipad|ipod/.test(ua)) {
      return {
        mode: 'ios',
        guideText: 'iPhone / iPad 安装方法：点 Safari 底部「分享」图标，向上滑选择「添加到主屏幕」，即可像独立 App 一样全屏查菜。'
      };
    }
    return {
      mode: 'manual',
      guideText: '安装到桌面方法：点击浏览器地址栏右侧「安装」图标，或浏览器右上角菜单中的「安装应用 / 添加到主屏幕」。'
    };
  }

  /**
   * 解析 `#share=<token>` 好友分享锚点。
   * @param {string} hashStr - location.hash
   * @returns {string} 提取出的 share token；不匹配时返回空字符串
   */
  function parseShareHash(hashStr) {
    if (typeof hashStr !== 'string') return '';
    const m = hashStr.trim().match(/^#share=([A-Za-z0-9_-]{6,80})$/);
    return m ? m[1] : '';
  }

  /**
   * 解析 `#invite=<code>` 免手填注册请柬锚点。
   * @param {string} hashStr - location.hash
   * @returns {string} 大写规范化邀请码；不匹配时返回空字符串
   */
  function parseInviteHash(hashStr) {
    if (typeof hashStr !== 'string') return '';
    const m = hashStr.trim().match(/^#invite=([A-Za-z0-9_-]{4,40})$/);
    return m ? m[1].toUpperCase() : '';
  }

  /**
   * 生成带 `#invite=<code>` 的免填码注册分享链接。
   * @param {string} currentHref - 当前页面 URL
   * @param {string} inviteCode - 邀请码
   * @returns {string} 完整分享 URL
   */
  function buildInviteShareUrl(currentHref, inviteCode) {
    const code = String(inviteCode || '').trim().toUpperCase();
    if (!code) return '';
    const raw = typeof currentHref === 'string' && currentHref.trim()
      ? currentHref.trim()
      : 'https://food.trialmatch.xin/';
    const base = raw.split('#')[0].split('?')[0];
    const cleanBase = (!base || base.startsWith('file:')) ? 'https://food.trialmatch.xin/' : base;
    return cleanBase + '#invite=' + encodeURIComponent(code);
  }

  /**
   * 零外部依赖 ISO/IEC 18004 二维码矩阵编码器（Byte 模式，ECC Level L，Version 1–5，Mask 0）。
   * 绝不向任何第三方二维码网站外发邀请链接。
   * @param {string} text - 待编码文本（UTF-8 最长 106 字节）
   * @returns {number[][]} N×N 矩阵（1 为深色模块，0 为浅色模块）
   */
  function encodeQrMatrix(text) {
    let bytes = [];
    if (typeof TextEncoder !== 'undefined') {
      bytes = Array.from((new TextEncoder()).encode(String(text || '')));
    } else {
      const s = unescape(encodeURIComponent(String(text || '')));
      for (let i = 0; i < s.length; i += 1) bytes.push(s.charCodeAt(i));
    }

    const VERSIONS = [
      null,
      { v: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] },
      { v: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
      { v: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
      { v: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
      { v: 5, size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] }
    ];

    let spec = null;
    for (let v = 1; v < VERSIONS.length; v += 1) {
      if (bytes.length + 2 <= VERSIONS[v].dataBytes) {
        spec = VERSIONS[v];
        break;
      }
    }
    if (!spec) {
      throw new RangeError('二维码文本超出本地编码容量上限（106 字节）');
    }

    const bits = [];
    const pushBits = function (val, len) {
      for (let i = len - 1; i >= 0; i -= 1) {
        bits.push((val >>> i) & 1);
      }
    };
    pushBits(0x4, 4); // Byte mode 0100
    pushBits(bytes.length, 8);
    for (let i = 0; i < bytes.length; i += 1) {
      pushBits(bytes[i], 8);
    }
    const maxDataBits = spec.dataBytes * 8;
    const termLen = Math.min(4, maxDataBits - bits.length);
    for (let i = 0; i < termLen; i += 1) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
      dataCw.push(b);
    }
    const pads = [0xEC, 0x11];
    let pIdx = 0;
    while (dataCw.length < spec.dataBytes) {
      dataCw.push(pads[pIdx % 2]);
      pIdx += 1;
    }

    // GF(256) with primitive polynomial 0x11D
    const EXP = new Array(512);
    const LOG = new Array(256);
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
    const gfMul = function (a, b) {
      if (a === 0 || b === 0) return 0;
      return EXP[LOG[a] + LOG[b]];
    };

    let gen = [1];
    for (let i = 0; i < spec.ecBytes; i += 1) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j += 1) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], EXP[i]);
      }
      gen = next;
    }

    const rem = new Array(spec.ecBytes).fill(0);
    for (let i = 0; i < dataCw.length; i += 1) {
      const factor = dataCw[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      for (let j = 0; j < spec.ecBytes; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }

    const allCw = dataCw.concat(rem);
    const streamBits = [];
    for (let i = 0; i < allCw.length; i += 1) {
      for (let b = 7; b >= 0; b -= 1) streamBits.push((allCw[i] >>> b) & 1);
    }
    const remBits = spec.v >= 2 ? 7 : 0;
    for (let i = 0; i < remBits; i += 1) streamBits.push(0);

    const N = spec.size;
    const grid = Array.from({ length: N }, function () { return new Array(N).fill(0); });
    const reserved = Array.from({ length: N }, function () { return new Array(N).fill(false); });
    const setFn = function (r, c, dark) {
      if (r < 0 || r >= N || c < 0 || c >= N) return;
      grid[r][c] = dark ? 1 : 0;
      reserved[r][c] = true;
    };

    const placeFinder = function (tr, tc) {
      for (let dr = -1; dr <= 7; dr += 1) {
        for (let dc = -1; dc <= 7; dc += 1) {
          const r = tr + dr;
          const c = tc + dc;
          if (r < 0 || r >= N || c < 0 || c >= N) continue;
          const onOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          const inBounds = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          setFn(r, c, inBounds && (onOuter || inCore));
        }
      }
    };
    placeFinder(0, 0);
    placeFinder(0, N - 7);
    placeFinder(N - 7, 0);

    for (let i = 8; i < N - 8; i += 1) {
      if (!reserved[6][i]) setFn(6, i, i % 2 === 0);
      if (!reserved[i][6]) setFn(i, 6, i % 2 === 0);
    }

    for (let ai = 0; ai < spec.align.length; ai += 1) {
      for (let aj = 0; aj < spec.align.length; aj += 1) {
        const cr = spec.align[ai];
        const cc = spec.align[aj];
        if (reserved[cr][cc]) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFn(cr + dr, cc + dc, dark);
          }
        }
      }
    }

    // Dark module & reserve format slots
    setFn(4 * spec.v + 9, 8, true);
    for (let i = 0; i < 9; i += 1) {
      if (!reserved[8][i]) reserved[8][i] = true;
      if (!reserved[i][8]) reserved[i][8] = true;
    }
    for (let i = 0; i < 8; i += 1) {
      reserved[8][N - 1 - i] = true;
      if (i < 7) reserved[N - 1 - i][8] = true;
    }

    // Zig-zag bit placement with Mask 0: (r + c) % 2 === 0
    let bitIdx = 0;
    let upward = true;
    for (let col = N - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (let step = 0; step < N; step += 1) {
        const r = upward ? (N - 1 - step) : step;
        for (let dx = 0; dx < 2; dx += 1) {
          const c = col - dx;
          if (!reserved[r][c]) {
            let bit = bitIdx < streamBits.length ? streamBits[bitIdx] : 0;
            bitIdx += 1;
            if ((r + c) % 2 === 0) bit ^= 1;
            grid[r][c] = bit;
          }
        }
      }
      upward = !upward;
    }

    // Format Info for ECC Level L (01) + Mask 0 (000) => data = 0b01000 = 8
    const fmtData = 0x08;
    let bch = fmtData << 10;
    for (let i = 14; i >= 10; i -= 1) {
      if ((bch >>> i) & 1) bch ^= (0x537 << (i - 10));
    }
    const fmtWord = ((fmtData << 10) | bch) ^ 0x5412;
    const fBit = function (idx) { return (fmtWord >>> idx) & 1; };

    const tlCols = [0, 1, 2, 3, 4, 5, 7, 8];
    for (let i = 0; i < 8; i += 1) grid[8][tlCols[i]] = fBit(14 - i);
    const tlRows = [7, 5, 4, 3, 2, 1, 0];
    for (let i = 0; i < 7; i += 1) grid[tlRows[i]][8] = fBit(6 - i);
    for (let i = 0; i < 7; i += 1) grid[N - 1 - i][8] = fBit(14 - i);
    for (let i = 0; i < 8; i += 1) grid[8][N - 8 + i] = fBit(7 - i);

    return grid;
  }

  /**
   * 解析管理员在表单中输入的配料多行文本（每行：食材名 数量 单位）。
   * @param {string} rawText - 多行配料文本
   * @returns {Array<[string, number|string, string]>} 三元组数组
   */
  function parseAdminIngredientsText(rawText) {
    if (typeof rawText !== 'string') return [];
    const lines = rawText.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const parts = lines[i].split(/\s+/);
      const name = parts[0] || '';
      if (!name) continue;
      if (parts.length === 1) {
        out.push([name, '适量', '']);
      } else {
        const maybeNum = Number(parts[1]);
        const amount = Number.isFinite(maybeNum) && maybeNum > 0 ? maybeNum : parts[1];
        const unit = parts.slice(2).join('');
        out.push([name, amount, unit]);
      }
    }
    return out;
  }

  /**
   * 格式化字节大小为易读的 KB / MB / GB。
   * @param {number} bytes - 字节数
   * @returns {string} 易读容量字符串
   */
  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return String(n) + ' B';
  }

  /**
   * 初始化 v2.1–v2.6 前端增强控制器（PWA、厨房烹饪模式、邀请制登录、多端同步、好友可控分享、家庭协作与轻量管理后台）。
   * @param {{ win?: any, doc?: Document, coreApp?: any, fetchImpl?: typeof fetch }} [options] - 注入上下文
   * @returns {Object} 增强控制器实例
   */
  function initCloudExtension(options) {
    const opts = options || {};
    const win = opts.win || (typeof window !== 'undefined' ? window : null);
    const doc = opts.doc || (win ? win.document : null);
    const coreApp = opts.coreApp || (win ? win.ziweiAppInstance : null);
    const fetchFn = opts.fetchImpl || (win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);

    if (!doc) {
      throw new TypeError('initCloudExtension 需要有效的 document 对象');
    }

    const protocol = win && win.location ? String(win.location.protocol || '') : 'file:';
    const isHttpOrigin = protocol === 'http:' || protocol === 'https:';

    // 核心状态
    let serverReachable = false;
    let currentUser = null;
    let currentHousehold = null;
    let deferredInstallPrompt = null;
    let waitingServiceWorker = null;
    let wakeLockSentinel = null;
    let bigFontEnabled = false;
    /** @type {string[]} */
    const pendingDeletedJournalIds = [];
    let syncDebounceTimer = null;
    let pendingShareTokenForCode = '';

    // 本地菜篮子勾选状态（未加入家庭时存本机，加入家庭后与 household.shoppingChecks & extraItems 同步）
    let shoppingChecks = {};
    let extraBasketItems = [];

    try {
      if (win && win.localStorage) {
        const rawPrefs = win.localStorage.getItem(KITCHEN_PREFS_KEY);
        if (rawPrefs) {
          const parsed = JSON.parse(rawPrefs);
          bigFontEnabled = Boolean(parsed && parsed.bigFont);
        }
        const rawBasket = win.localStorage.getItem(LOCAL_BASKET_KEY);
        if (rawBasket) {
          const pb = JSON.parse(rawBasket);
          if (pb && typeof pb.checks === 'object') shoppingChecks = pb.checks;
          if (pb && Array.isArray(pb.extras)) extraBasketItems = pb.extras;
        }
      }
    } catch (_err) {
      // ignore storage access issues
    }

    function saveLocalPrefs() {
      try {
        if (win && win.localStorage) {
          win.localStorage.setItem(KITCHEN_PREFS_KEY, JSON.stringify({ bigFont: bigFontEnabled }));
        }
      } catch (_err) {}
    }

    function saveLocalBasket() {
      try {
        if (win && win.localStorage) {
          win.localStorage.setItem(LOCAL_BASKET_KEY, JSON.stringify({
            checks: shoppingChecks,
            extras: extraBasketItems
          }));
        }
      } catch (_err) {}
    }

    // DOM 节点引用
    const brandSeal = doc.getElementById('brand-seal');
    const detailModal = doc.getElementById('detail-modal');
    const tabAdmin = doc.getElementById('tab-admin');
    const cloudStatusPill = doc.getElementById('cloud-status-pill');
    const cloudSyncNowBtn = doc.getElementById('cloud-sync-now-btn');
    const utilityTimerBtn = doc.getElementById('utility-timer-btn');
    const pwaInstallBtn = doc.getElementById('pwa-install-btn');
    const openSharesHubBtn = doc.getElementById('open-shares-hub-btn');
    const receivedSharesBadge = doc.getElementById('received-shares-badge');
    const openAccountBtn = doc.getElementById('open-account-btn');

    const pwaUpdateBanner = doc.getElementById('pwa-update-banner');
    const pwaUpdateApplyBtn = doc.getElementById('pwa-update-apply-btn');
    const timerAlarmBanner = doc.getElementById('timer-alarm-banner');
    const timerAlarmText = doc.getElementById('timer-alarm-text');
    const timerAlarmDismissBtn = doc.getElementById('timer-alarm-dismiss-btn');

    // v2.1 厨房工具栏节点
    const kitchenCookModeBtn = doc.getElementById('kitchen-cookmode-btn');
    const kitchenBigFontBtn = doc.getElementById('kitchen-bigfont-btn');
    const kitchenWakeLockBtn = doc.getElementById('kitchen-wakelock-btn');
    const kitchenWakeStatus = doc.getElementById('kitchen-wake-status');
    const kitchenStepTimers = doc.getElementById('kitchen-step-timers');
    const kitchenCustomMin = /** @type {HTMLInputElement|null} */ (doc.getElementById('kitchen-custom-min'));
    const kitchenCustomTimerBtn = doc.getElementById('kitchen-custom-timer-btn');
    const kitchenActiveTimers = doc.getElementById('kitchen-active-timers');
    const kitchenAssistBar = doc.getElementById('kitchen-assist-bar');

    // v2.7.13 请柬二维码弹窗与首次收藏轻提示节点
    const inviteCardModal = doc.getElementById('invite-card-modal');
    const inviteCardCloseBtn = doc.getElementById('invite-card-close-btn');
    const inviteCardImg = /** @type {HTMLImageElement|null} */ (doc.getElementById('invite-card-img'));
    const inviteCardCopyLinkBtn = doc.getElementById('invite-card-copy-link-btn');
    const inviteCardDownloadBtn = /** @type {HTMLAnchorElement|null} */ (doc.getElementById('invite-card-download-btn'));
    const inviteCardStatus = doc.getElementById('invite-card-status');
    const bookmarkNudgeBar = doc.getElementById('bookmark-nudge-bar');
    const bookmarkNudgeText = doc.getElementById('bookmark-nudge-text');
    const bookmarkNudgeInstallBtn = doc.getElementById('bookmark-nudge-install-btn');
    const bookmarkNudgeCloseBtn = doc.getElementById('bookmark-nudge-close-btn');

    // v2.2 & v2.3 账号与同步弹窗节点
    const accountModal = doc.getElementById('account-modal');
    const accountModalTitle = doc.getElementById('account-modal-title');
    const accountModalCloseBtn = doc.getElementById('account-modal-close-btn');
    const accountStatusMsg = doc.getElementById('account-status-msg');
    const pwaGuideDetails = /** @type {HTMLDetailsElement|null} */ (doc.getElementById('pwa-guide-details'));
    const pwaGuideBox = doc.getElementById('pwa-guide-box');
    const accountGuestView = doc.getElementById('account-guest-view');
    const authLeadNote = doc.getElementById('auth-lead-note');
    const accountUserView = doc.getElementById('account-user-view');
    const accountProfileHeading = doc.getElementById('account-profile-heading');
    const accountSyncSummary = doc.getElementById('account-sync-summary');
    const loginForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('login-form'));
    const loginSubmitBtn = doc.getElementById('login-submit-btn');
    const loginSwitchRow = doc.getElementById('login-switch-row');
    const registerForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('register-form'));
    const switchToRegisterBtn = doc.getElementById('switch-to-register-btn');
    const switchToLoginBtn = doc.getElementById('switch-to-login-btn');
    const loginPwToggleBtn = doc.getElementById('login-pw-toggle');
    const regPwToggleBtn = doc.getElementById('reg-pw-toggle');
    const regInviteCodeInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('reg-invite-code'));
    const regInviteHintEl = doc.getElementById('reg-invite-hint');
    const regVerifyInviteBtn = doc.getElementById('reg-verify-invite-btn');
    const accountMergeSyncBtn = doc.getElementById('account-merge-sync-btn');
    const accountPullSyncBtn = doc.getElementById('account-pull-sync-btn');
    const accountPwDetails = /** @type {HTMLDetailsElement|null} */ (doc.getElementById('account-pw-details'));
    const accountChangePwForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('account-change-pw-form'));
    const logoutClearLocalChk = /** @type {HTMLInputElement|null} */ (doc.getElementById('logout-clear-local-chk'));
    const accountLogoutBtn = doc.getElementById('account-logout-btn');

    // v2.4 好友分享节点
    const cloudShareForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('cloud-share-form'));
    const cloudShareEntrySelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('cloud-share-entry-select'));
    const cloudShareVisibility = /** @type {HTMLSelectElement|null} */ (doc.getElementById('cloud-share-visibility'));
    const cloudShareRecipientsWrap = doc.getElementById('cloud-share-recipients-wrap');
    const cloudShareRecipients = /** @type {HTMLInputElement|null} */ (doc.getElementById('cloud-share-recipients'));
    const cloudShareCodeWrap = doc.getElementById('cloud-share-code-wrap');
    const cloudShareCode = /** @type {HTMLInputElement|null} */ (doc.getElementById('cloud-share-code'));
    const cloudShareExpiry = /** @type {HTMLSelectElement|null} */ (doc.getElementById('cloud-share-expiry'));
    const cloudShareIncNote = /** @type {HTMLInputElement|null} */ (doc.getElementById('cloud-share-inc-note'));
    const cloudShareIncPhotos = /** @type {HTMLInputElement|null} */ (doc.getElementById('cloud-share-inc-photos'));
    const cloudShareIncAuthor = /** @type {HTMLInputElement|null} */ (doc.getElementById('cloud-share-inc-author'));
    const cloudShareFieldPreview = doc.getElementById('cloud-share-field-preview');
    const cloudShareStatus = doc.getElementById('cloud-share-status');
    const myCloudSharesList = doc.getElementById('my-cloud-shares-list');
    const receivedCloudSharesList = doc.getElementById('received-cloud-shares-list');

    const friendShareModal = doc.getElementById('friend-share-modal');
    const friendShareCloseBtn = doc.getElementById('friend-share-close-btn');
    const friendShareCodeGate = doc.getElementById('friend-share-code-gate');
    const friendShareCodeInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('friend-share-code-input'));
    const friendShareCodeSubmit = doc.getElementById('friend-share-code-submit');
    const friendShareCardMount = doc.getElementById('friend-share-card-mount');

    // v2.5 家庭共享与菜篮子勾选节点
    const householdJoinBox = doc.getElementById('household-join-box');
    const householdActiveBox = doc.getElementById('household-active-box');
    const householdCreateName = /** @type {HTMLInputElement|null} */ (doc.getElementById('household-create-name'));
    const householdCreateBtn = doc.getElementById('household-create-btn');
    const householdJoinCode = /** @type {HTMLInputElement|null} */ (doc.getElementById('household-join-code'));
    const householdJoinBtn = doc.getElementById('household-join-btn');
    const householdActiveTitle = doc.getElementById('household-active-title');
    const householdActiveCode = doc.getElementById('household-active-code');
    const householdActiveMeta = doc.getElementById('household-active-meta');
    const householdSyncBtn = doc.getElementById('household-sync-btn');
    const householdGenInviteBtn = doc.getElementById('household-gen-invite-btn');
    const householdLeaveBtn = doc.getElementById('household-leave-btn');
    const shoppingListMount = doc.getElementById('shopping-list-mount');
    const basketExtraInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('basket-extra-input'));
    const basketExtraAddBtn = doc.getElementById('basket-extra-add-btn');
    const basketExtraList = doc.getElementById('basket-extra-list');
    const basketCollabStatus = doc.getElementById('basket-collab-status');

    // v2.6 & v2.7 管理后台与超级管理员总控节点
    const adminExitBtn = doc.getElementById('admin-exit-btn');
    const adminRefreshBtn = doc.getElementById('admin-refresh-btn');
    const adminBackupCreateBtn = doc.getElementById('admin-backup-create-btn');
    const adminActionMsg = doc.getElementById('admin-action-msg');
    const adminStatsMount = doc.getElementById('admin-stats-mount');
    const adminBackupsList = doc.getElementById('admin-backups-list');
    const adminInviteForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('admin-invite-form'));
    const adminInvitesList = doc.getElementById('admin-invites-list');
    const adminCreateUserWrap = /** @type {HTMLDetailsElement|null} */ (doc.getElementById('admin-create-user-wrap'));
    const adminCreateUserForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('admin-create-user-form'));
    const adminUsersList = doc.getElementById('admin-users-list');
    const adminRecipeForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('admin-recipe-form'));
    const adminRecipesList = doc.getElementById('admin-recipes-list');
    const adminSharesList = doc.getElementById('admin-shares-list');
    const adminHouseholdsList = doc.getElementById('admin-households-list');
    const adminAuditList = doc.getElementById('admin-audit-list');

    // ==================== HTTP API 辅助 ====================

    async function apiFetch(urlPath, reqOpts) {
      if (!fetchFn || !isHttpOrigin) {
        throw new Error('当前处于本地离线模式，未连接云端服务');
      }
      const o = reqOpts || {};
      const headers = Object.assign({ 'X-Requested-With': 'RenjianYouwei' }, o.headers || {});
      if (o.json !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const resp = await fetchFn(urlPath, {
        method: o.method || 'GET',
        headers: headers,
        credentials: 'same-origin',
        body: o.json !== undefined ? JSON.stringify(o.json) : o.body
      });
      let data = null;
      const ctype = resp.headers && typeof resp.headers.get === 'function' ? (resp.headers.get('content-type') || '') : '';
      if (ctype.includes('application/json')) {
        data = await resp.json();
      }
      if (!resp.ok) {
        const msg = (data && data.detail) ? String(data.detail) : ('请求失败 (' + String(resp.status) + ')');
        const err = new Error(msg);
        /** @type {any} */ (err).status = resp.status;
        throw err;
      }
      return data;
    }

    function showBannerMessage(el, text) {
      if (!el) return;
      el.textContent = text;
      el.hidden = !text;
    }

    // ==================== v2.1 厨房大字模式、计时器、常亮与 PWA ====================

    function syncCookModeButtonState() {
      if (!kitchenCookModeBtn) return;
      const active = Boolean(bigFontEnabled);
      kitchenCookModeBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      kitchenCookModeBtn.textContent = active
        ? (wakeLockSentinel ? '✓ 做菜模式已开启（大字 · 常亮）' : '✓ 做菜大字已开启')
        : '开始做菜（大字防熄屏）';
    }

    function applyBigFontState() {
      if (detailModal && detailModal.classList) {
        detailModal.classList.toggle('is-kitchen-large', bigFontEnabled);
      }
      if (kitchenBigFontBtn) {
        kitchenBigFontBtn.setAttribute('aria-pressed', bigFontEnabled ? 'true' : 'false');
        kitchenBigFontBtn.textContent = bigFontEnabled ? '大字模式：已开' : '大字模式';
      }
      syncCookModeButtonState();
    }
    applyBigFontState();

    if (kitchenBigFontBtn) {
      kitchenBigFontBtn.addEventListener('click', function () {
        bigFontEnabled = !bigFontEnabled;
        applyBigFontState();
        saveLocalPrefs();
      });
    }

    if (kitchenCookModeBtn) {
      kitchenCookModeBtn.addEventListener('click', async function () {
        const nextOn = !bigFontEnabled;
        bigFontEnabled = nextOn;
        applyBigFontState();
        saveLocalPrefs();
        await toggleWakeLock(nextOn);
        syncCookModeButtonState();
      });
    }

    async function toggleWakeLock(forceEnable) {
      const nav = win && win.navigator ? win.navigator : null;
      const shouldEnable = typeof forceEnable === 'boolean' ? forceEnable : !wakeLockSentinel;
      if (!shouldEnable) {
        if (wakeLockSentinel && typeof wakeLockSentinel.release === 'function') {
          try { await wakeLockSentinel.release(); } catch (_e) {}
        }
        wakeLockSentinel = null;
        if (kitchenWakeLockBtn) {
          kitchenWakeLockBtn.setAttribute('aria-pressed', 'false');
          kitchenWakeLockBtn.textContent = '屏幕常亮';
        }
        if (kitchenWakeStatus) kitchenWakeStatus.textContent = '已恢复正常锁屏';
        syncCookModeButtonState();
        return false;
      }
      if (!nav || !nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
        if (kitchenWakeStatus) {
          kitchenWakeStatus.textContent = '当前浏览器不支持自动常亮，做菜时可在系统设置延长锁屏时间';
        }
        return false;
      }
      try {
        wakeLockSentinel = await nav.wakeLock.request('screen');
        if (kitchenWakeLockBtn) {
          kitchenWakeLockBtn.setAttribute('aria-pressed', 'true');
          kitchenWakeLockBtn.textContent = '屏幕常亮：已开';
        }
        if (kitchenWakeStatus) kitchenWakeStatus.textContent = '做菜期间保持屏幕不灭';
        syncCookModeButtonState();
        if (wakeLockSentinel && typeof wakeLockSentinel.addEventListener === 'function') {
          wakeLockSentinel.addEventListener('release', function () {
            wakeLockSentinel = null;
            if (kitchenWakeLockBtn) {
              kitchenWakeLockBtn.setAttribute('aria-pressed', 'false');
              kitchenWakeLockBtn.textContent = '屏幕常亮';
            }
            syncCookModeButtonState();
          });
        }
        return true;
      } catch (_err) {
        if (kitchenWakeStatus) {
          kitchenWakeStatus.textContent = '未能开启屏幕常亮（电量低或页面在后台）';
        }
        return false;
      }
    }

    if (kitchenWakeLockBtn) {
      kitchenWakeLockBtn.addEventListener('click', function () {
        toggleWakeLock();
      });
    }

    // 灶台倒计时器实例
    const timerStore = createKitchenTimerStore();
    let timerIntervalId = null;

    function playKitchenChime() {
      try {
        const AudioCtx = win && (win.AudioContext || win.webkitAudioContext);
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const notes = [523.25, 659.25, 783.99];
        for (let i = 0; i < notes.length; i += 1) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = notes[i];
          gain.gain.setValueAtTime(0.14, ctx.currentTime + i * 0.18);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.35);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(ctx.currentTime + i * 0.18);
          osc.stop(ctx.currentTime + i * 0.18 + 0.36);
        }
      } catch (_err) {}
    }

    function renderActiveTimers() {
      const snap = timerStore.tick();
      if (snap.newlyFinished.length > 0) {
        playKitchenChime();
        const names = snap.newlyFinished.map(function (f) { return f.label; }).join('、');
        if (timerAlarmBanner && timerAlarmText) {
          timerAlarmText.textContent = '⏰ 灶台提醒：「' + names + '」计时到点啦，请查看火候！';
          timerAlarmBanner.hidden = false;
        }
      }

      if (utilityTimerBtn) {
        const running = snap.items.filter(function (x) { return !x.done; });
        if (running.length > 0) {
          utilityTimerBtn.hidden = false;
          utilityTimerBtn.textContent = '⏱ ' + running[0].label + ' ' + formatCountdown(running[0].remainingSec) +
            (running.length > 1 ? (' (+' + String(running.length - 1) + ')') : '');
        } else {
          utilityTimerBtn.hidden = snap.items.length === 0;
          if (snap.items.length > 0) utilityTimerBtn.textContent = '⏱ 计时到点';
        }
      }

      if (kitchenActiveTimers) {
        kitchenActiveTimers.innerHTML = '';
        for (let i = 0; i < snap.items.length; i += 1) {
          const item = snap.items[i];
          const pill = doc.createElement('div');
          pill.className = 'timer-pill' + (item.done ? ' is-done' : '');

          const txt = doc.createElement('span');
          txt.textContent = item.label + ' · ' + (item.done ? '已到点' : formatCountdown(item.remainingSec));
          pill.appendChild(txt);

          if (!item.done) {
            const pauseBtn = doc.createElement('button');
            pauseBtn.type = 'button';
            pauseBtn.className = 'mini-btn';
            pauseBtn.textContent = item.paused ? '继续' : '暂停';
            pauseBtn.addEventListener('click', function () {
              timerStore.togglePause(item.id);
              renderActiveTimers();
            });
            pill.appendChild(pauseBtn);
          }

          const closeBtn = doc.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'mini-btn';
          closeBtn.textContent = '×';
          closeBtn.setAttribute('aria-label', '关闭计时 ' + item.label);
          closeBtn.addEventListener('click', function () {
            timerStore.remove(item.id);
            renderActiveTimers();
          });
          pill.appendChild(closeBtn);
          kitchenActiveTimers.appendChild(pill);
        }
      }

      if (snap.items.length === 0 && timerIntervalId && win && typeof win.clearInterval === 'function') {
        win.clearInterval(timerIntervalId);
        timerIntervalId = null;
      }
    }

    function startKitchenTimer(label, seconds) {
      timerStore.start(label, seconds);
      renderActiveTimers();
      if (!timerIntervalId && win && typeof win.setInterval === 'function') {
        timerIntervalId = win.setInterval(renderActiveTimers, 1000);
      }
    }

    function renderDishStepTimers(recipe) {
      if (!kitchenStepTimers) return;
      kitchenStepTimers.innerHTML = '';
      const extracted = recipe ? extractStepTimers(recipe.steps || []) : [];
      for (let i = 0; i < extracted.length; i += 1) {
        const item = extracted[i];
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-btn';
        btn.textContent = '⏱ ' + item.label;
        btn.addEventListener('click', function () {
          startKitchenTimer((recipe ? recipe.name + ' ' : '') + item.label, item.seconds);
        });
        kitchenStepTimers.appendChild(btn);
      }
    }

    if (kitchenAssistBar) {
      kitchenAssistBar.addEventListener('click', function (ev) {
        const t = /** @type {HTMLElement|null} */ (ev.target);
        const btn = t && typeof t.closest === 'function' ? t.closest('[data-timer-preset]') : null;
        if (!btn) return;
        const mins = Number(btn.getAttribute('data-timer-preset') || '0');
        if (mins > 0) {
          startKitchenTimer(String(mins) + '分钟计时', mins * 60);
        }
      });
    }

    if (kitchenCustomTimerBtn && kitchenCustomMin) {
      kitchenCustomTimerBtn.addEventListener('click', function () {
        const mins = Number(kitchenCustomMin.value || '0');
        if (mins > 0 && mins <= 240) {
          startKitchenTimer(String(mins) + '分钟计时', Math.round(mins * 60));
          kitchenCustomMin.value = '';
        }
      });
    }

    if (timerAlarmDismissBtn && timerAlarmBanner) {
      timerAlarmDismissBtn.addEventListener('click', function () {
        timerAlarmBanner.hidden = true;
      });
    }

    if (utilityTimerBtn) {
      utilityTimerBtn.addEventListener('click', function () {
        const st = coreApp ? coreApp.getState() : null;
        if (st && !st.activeRecipeId) {
          coreApp.openDetail('a101', utilityTimerBtn);
        }
      });
    }

    // PWA 安装事件与 Service Worker 注册
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault();
        deferredInstallPrompt = e;
      });
    }

    if (pwaInstallBtn) {
      pwaInstallBtn.addEventListener('click', async function () {
        const isStandalone = Boolean(
          win && win.matchMedia && win.matchMedia('(display-mode: standalone)').matches
        );
        const info = detectInstallEnvironment({
          userAgent: win && win.navigator ? win.navigator.userAgent : '',
          protocol: protocol,
          isStandalone: isStandalone,
          hasPrompt: Boolean(deferredInstallPrompt)
        });
        if (info.mode === 'prompt' && deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          deferredInstallPrompt = null;
          return;
        }
        if (pwaGuideBox) {
          pwaGuideBox.textContent = info.guideText;
        }
        if (pwaGuideDetails) {
          pwaGuideDetails.open = true;
        }
        openAccountModal();
      });
    }

    if (isHttpOrigin && win && win.navigator && win.navigator.serviceWorker && typeof win.navigator.serviceWorker.register === 'function') {
      win.navigator.serviceWorker.register('./sw.js?v=2.7.13').then(function (reg) {
        if (reg.waiting) {
          waitingServiceWorker = reg.waiting;
          if (pwaUpdateBanner) pwaUpdateBanner.hidden = false;
        }
        reg.addEventListener('updatefound', function () {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && win.navigator.serviceWorker.controller) {
              waitingServiceWorker = nw;
              if (pwaUpdateBanner) pwaUpdateBanner.hidden = false;
            }
          });
        });
      }).catch(function () {});
    }

    if (pwaUpdateApplyBtn) {
      pwaUpdateApplyBtn.addEventListener('click', function () {
        if (waitingServiceWorker && typeof waitingServiceWorker.postMessage === 'function') {
          waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
        }
        if (win && win.location && typeof win.location.reload === 'function') {
          win.location.reload();
        }
      });
    }

    // ==================== v2.2 & v2.3 账号状态、云端同步与照片迁移 ====================

    function roleLabelOf(role, isSuperAdmin) {
      if (isSuperAdmin) return '超级管理员';
      if (role === 'admin') return '管理员';
      if (role === 'family_member') return '家庭成员';
      if (role === 'user') return '厨友';
      return '游客';
    }

    let guestAuthMode = 'login';
    let pendingAdminEntry = false;
    const DEFAULT_AUTH_LEAD_TEXT = '不登录也可免费看全部菜谱；登录后可跨手机与电脑同步记录。首次注册需要邀请码。';

    function resetPasswordVisibility() {
      const pairs = [
        ['login-password', loginPwToggleBtn],
        ['reg-password', regPwToggleBtn]
      ];
      for (let i = 0; i < pairs.length; i += 1) {
        const input = /** @type {HTMLInputElement|null} */ (doc.getElementById(pairs[i][0]));
        const btn = pairs[i][1];
        if (input) input.type = 'password';
        if (btn) btn.textContent = '显示';
      }
    }

    function setGuestAuthMode(mode) {
      guestAuthMode = mode === 'register' ? 'register' : 'login';
      resetPasswordVisibility();
      if (loginForm) loginForm.hidden = guestAuthMode !== 'login';
      if (registerForm) registerForm.hidden = guestAuthMode !== 'register';
      if (accountStatusMsg) accountStatusMsg.hidden = true;
      if (authLeadNote) {
        authLeadNote.textContent = (pendingAdminEntry && guestAuthMode === 'login')
          ? '请输入管理员账号与密码，验证通过后将直接进入后台管理模式。'
          : DEFAULT_AUTH_LEAD_TEXT;
      }
      if (loginSubmitBtn) {
        loginSubmitBtn.textContent = (pendingAdminEntry && guestAuthMode === 'login')
          ? '验证并进入后台'
          : '进入厨房';
      }
      if (loginSwitchRow) {
        loginSwitchRow.hidden = Boolean(pendingAdminEntry && guestAuthMode === 'login');
      }
      if (!currentUser && accountModalTitle) {
        if (pendingAdminEntry && guestAuthMode === 'login') {
          accountModalTitle.textContent = '进入后台管理';
        } else {
          accountModalTitle.textContent = guestAuthMode === 'register' ? '凭邀请码加入' : '登录厨房';
        }
      }
    }

    function bindPasswordToggle(btn, inputId) {
      if (!btn) return;
      btn.addEventListener('click', function () {
        const input = /** @type {HTMLInputElement|null} */ (doc.getElementById(inputId));
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.textContent = showing ? '显示' : '隐藏';
      });
    }

    bindPasswordToggle(loginPwToggleBtn, 'login-password');
    bindPasswordToggle(regPwToggleBtn, 'reg-password');

    if (switchToRegisterBtn) {
      switchToRegisterBtn.addEventListener('click', function () {
        setGuestAuthMode('register');
        if (regInviteCodeInput && typeof regInviteCodeInput.focus === 'function') {
          regInviteCodeInput.focus();
        }
      });
    }
    if (switchToLoginBtn) {
      switchToLoginBtn.addEventListener('click', function () {
        setGuestAuthMode('login');
        const loginUserEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('login-username'));
        if (loginUserEl && typeof loginUserEl.focus === 'function') {
          loginUserEl.focus();
        }
      });
    }

    function setAccountButtonGuestLabel() {
      if (!openAccountBtn) return;
      openAccountBtn.textContent = '登录';
      openAccountBtn.setAttribute('aria-label', '登录或注册');
    }

    function updateIdentityBar(receivedCount) {
      if (!isHttpOrigin || !serverReachable) {
        if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
          coreApp.setRuntimeStatus({ catalogLoading: false, browseMode: 'local', userLabel: '' });
        } else if (cloudStatusPill) {
          cloudStatusPill.textContent = '正在准备菜谱…';
        }
        if (cloudSyncNowBtn) cloudSyncNowBtn.hidden = true;
        if (openSharesHubBtn) openSharesHubBtn.hidden = true;
        if (tabAdmin) tabAdmin.hidden = true;
        setAccountButtonGuestLabel();
        renderHouseholdBox();
        populateCloudShareJournalSelect();
        return;
      }

      if (!currentUser) {
        if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
          coreApp.setRuntimeStatus({ catalogLoading: false, browseMode: 'guest', userLabel: '', cloudSyncState: 'none' });
        } else if (cloudStatusPill) {
          cloudStatusPill.textContent = '正在准备菜谱…';
        }
        if (cloudSyncNowBtn) {
          cloudSyncNowBtn.hidden = true;
          cloudSyncNowBtn.textContent = '同步云端';
        }
        if (openSharesHubBtn) openSharesHubBtn.hidden = true;
        setAccountButtonGuestLabel();
        if (tabAdmin) tabAdmin.hidden = true;
        if (accountGuestView) accountGuestView.hidden = false;
        if (accountUserView) accountUserView.hidden = true;
      } else {
        const hhText = currentHousehold ? (' · 家庭：' + currentHousehold.name) : '';
        const rLabel = roleLabelOf(currentUser.role, Boolean(currentUser.isSuperAdmin));
        const label = currentUser.displayName === rLabel
          ? rLabel
          : (currentUser.displayName + '（' + rLabel + '）') + hhText;
        if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
          coreApp.setRuntimeStatus({ catalogLoading: false, browseMode: 'user', userLabel: label });
        } else if (cloudStatusPill) {
          cloudStatusPill.textContent = label;
        }
        if (cloudSyncNowBtn) cloudSyncNowBtn.hidden = false;
        if (openSharesHubBtn) openSharesHubBtn.hidden = false;
        if (receivedSharesBadge) {
          const cnt = Number(receivedCount || 0);
          receivedSharesBadge.textContent = String(cnt);
          receivedSharesBadge.hidden = cnt <= 0;
        }
        if (openAccountBtn) {
          openAccountBtn.textContent = '我的厨房';
          openAccountBtn.setAttribute('aria-label', '我的厨房与同步');
        }
        if (accountModalTitle) {
          accountModalTitle.textContent = '我的厨房';
        }
        if (tabAdmin) {
          const inAdmin = Boolean(coreApp && coreApp.getState().activeMode === 'admin' && currentUser.role === 'admin');
          tabAdmin.hidden = !inAdmin;
        }
        if (adminCreateUserWrap) adminCreateUserWrap.hidden = !Boolean(currentUser.isSuperAdmin);
        if (accountGuestView) accountGuestView.hidden = true;
        if (accountUserView) accountUserView.hidden = false;
        if (accountProfileHeading) {
          accountProfileHeading.textContent = currentUser.displayName === rLabel
            ? ('@' + currentUser.username + '（' + rLabel + '）')
            : (currentUser.displayName + '（' + rLabel + '）');
        }
      }
      renderHouseholdBox();
      populateCloudShareJournalSelect();
    }

    function enterAdminConsoleMode() {
      if (!coreApp || !currentUser || currentUser.role !== 'admin') return false;
      if (tabAdmin) tabAdmin.hidden = false;
      coreApp.switchMode('admin');
      if (win && typeof win.scrollTo === 'function') {
        try {
          win.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
        } catch (_err) {
          win.scrollTo(0, 0);
        }
      }
      return true;
    }

    function openAccountModal(modalOpts) {
      if (!accountModal) return;
      const wantAdmin = Boolean(modalOpts && modalOpts.intentAdmin === true);
      pendingAdminEntry = wantAdmin && !currentUser;
      if (!currentUser) {
        setGuestAuthMode('login');
      } else if (accountModalTitle) {
        accountModalTitle.textContent = '我的厨房';
      }
      accountModal.hidden = false;
      if (!currentUser) {
        const loginUserEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('login-username'));
        if (loginUserEl && typeof loginUserEl.focus === 'function') {
          loginUserEl.focus();
        }
      }
    }

    function closeAccountModal() {
      if (!accountModal) return;
      pendingAdminEntry = false;
      accountModal.hidden = true;
    }

    function handleSealAdminTrigger() {
      if (!isHttpOrigin || !serverReachable) {
        openAccountModal({ intentAdmin: false });
        showBannerMessage(accountStatusMsg, '后台管理模式需连接本地或云端服务运行后使用。');
        return;
      }
      if (currentUser && currentUser.role === 'admin') {
        if (coreApp && coreApp.getState().activeMode === 'admin') {
          coreApp.switchMode('catalog');
        } else {
          enterAdminConsoleMode();
        }
        return;
      }
      if (currentUser && currentUser.role !== 'admin') {
        openAccountModal({ intentAdmin: false });
        showBannerMessage(accountStatusMsg, '当前账号无后台管理权限，请先退出并登录管理员账号。');
        return;
      }
      openAccountModal({ intentAdmin: true });
    }

    if (brandSeal) {
      let lastTapAt = 0;
      let lastTriggeredAt = 0;
      const tryTriggerOnce = function () {
        const now = Date.now();
        if (now - lastTriggeredAt < 500) return;
        lastTriggeredAt = now;
        lastTapAt = 0;
        handleSealAdminTrigger();
      };
      brandSeal.addEventListener('dblclick', function (ev) {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        tryTriggerOnce();
      });
      brandSeal.addEventListener('click', function () {
        const now = Date.now();
        if (lastTapAt > 0 && now - lastTapAt <= 380) {
          tryTriggerOnce();
        } else {
          lastTapAt = now;
        }
      });
    }

    if (adminExitBtn) {
      adminExitBtn.addEventListener('click', function () {
        if (coreApp) coreApp.switchMode('catalog');
      });
    }

    if (openAccountBtn) {
      openAccountBtn.addEventListener('click', function () {
        openAccountModal({ intentAdmin: false });
      });
    }
    if (accountModalCloseBtn) accountModalCloseBtn.addEventListener('click', closeAccountModal);
    if (accountModal) {
      accountModal.addEventListener('click', function (ev) {
        if (ev.target === accountModal) closeAccountModal();
      });
    }

    if (openSharesHubBtn) {
      openSharesHubBtn.addEventListener('click', function () {
        if (coreApp) coreApp.switchMode('journal');
        refreshCloudShares();
      });
    }

    async function pushAndMergeCloudSync(opts) {
      if (!currentUser || !coreApp) return null;
      const o = opts || {};
      const st = coreApp.getState();
      const idsToDelete = pendingDeletedJournalIds.slice();
      const payload = {
        mode: o.mode || 'merge',
        authoritativeUserState: Boolean(o.authoritative),
        userState: st.userState,
        familyState: st.familyState,
        plannerState: st.plannerState,
        journalEntries: st.journalEntries,
        deletedJournalIds: idsToDelete
      };
      try {
        const res = await apiFetch('/api/sync/push', { method: 'POST', json: payload });
        pendingDeletedJournalIds.splice(0, idsToDelete.length);
        if (res && res.sync) {
          coreApp.applyCloudSyncState(res.sync, {
            preserveHouseholdWorkspace: Boolean(currentHousehold)
          });
          if (typeof coreApp.setRuntimeStatus === 'function') {
            coreApp.setRuntimeStatus({ cloudSyncState: 'synced' });
          }
          const timeStr = (new Date()).toTimeString().slice(0, 5);
          if (cloudSyncNowBtn) cloudSyncNowBtn.textContent = '已同步 ' + timeStr;
          if (accountSyncSummary) {
            accountSyncSummary.textContent = '云端同步版本 v' + String(res.sync.revision) +
              ' · 小记 ' + String((res.sync.journalEntries || []).length) + ' 篇（照片已安全存入服务器私有目录）';
          }
          populateCloudShareJournalSelect();
        }
        return res;
      } catch (err) {
        if (typeof coreApp.setRuntimeStatus === 'function') {
          coreApp.setRuntimeStatus({ cloudSyncState: 'failed' });
        }
        if (cloudSyncNowBtn) cloudSyncNowBtn.textContent = '重试同步';
        throw err;
      }
    }

    async function pullCloudSync() {
      if (!currentUser || !coreApp) return null;
      try {
        const res = await apiFetch('/api/sync/pull');
        if (res && res.sync) {
          coreApp.applyCloudSyncState(res.sync, {
            preserveHouseholdWorkspace: Boolean(currentHousehold)
          });
          if (typeof coreApp.setRuntimeStatus === 'function') {
            coreApp.setRuntimeStatus({ cloudSyncState: 'synced' });
          }
          if (accountSyncSummary) {
            accountSyncSummary.textContent = '已从云端拉取版本 v' + String(res.sync.revision);
          }
          populateCloudShareJournalSelect();
        }
        return res;
      } catch (err) {
        if (typeof coreApp.setRuntimeStatus === 'function') {
          coreApp.setRuntimeStatus({ cloudSyncState: 'failed' });
        }
        if (cloudSyncNowBtn) cloudSyncNowBtn.textContent = '重试同步';
        throw err;
      }
    }

    function scheduleAutoCloudSync() {
      if (!currentUser || !serverReachable) return;
      if (syncDebounceTimer && win && typeof win.clearTimeout === 'function') {
        win.clearTimeout(syncDebounceTimer);
      }
      const run = function () {
        pushAndMergeCloudSync({ mode: 'merge', authoritative: true }).catch(function () {});
        if (currentHousehold) {
          pushHouseholdWorkspace().catch(function () {});
        }
      };
      if (win && typeof win.setTimeout === 'function') {
        syncDebounceTimer = win.setTimeout(run, 450);
      } else {
        run();
      }
    }

    if (cloudSyncNowBtn) {
      cloudSyncNowBtn.addEventListener('click', function () {
        pushAndMergeCloudSync({ mode: 'merge', authoritative: false }).catch(function (err) {
          showBannerMessage(accountStatusMsg, err.message);
        });
      });
    }

    if (accountMergeSyncBtn) {
      accountMergeSyncBtn.addEventListener('click', function () {
        pushAndMergeCloudSync({ mode: 'merge', authoritative: false }).then(function () {
          showBannerMessage(accountStatusMsg, '已完成本机与云端记录去重合并（本地附图已加密上传至服务器私有库）。');
        }).catch(function (err) {
          showBannerMessage(accountStatusMsg, err.message);
        });
      });
    }

    if (accountPullSyncBtn) {
      accountPullSyncBtn.addEventListener('click', function () {
        pullCloudSync().then(function () {
          showBannerMessage(accountStatusMsg, '已从云端刷新当前设备记录。');
        }).catch(function (err) {
          showBannerMessage(accountStatusMsg, err.message);
        });
      });
    }

    async function checkInviteCodeHint(rawCode) {
      const code = String(rawCode || '').trim();
      if (!regInviteHintEl) return;
      if (!code) {
        regInviteHintEl.textContent = '';
        regInviteHintEl.className = 'auth-inline-hint';
        return;
      }
      if (!isHttpOrigin || !serverReachable) return;
      try {
        const res = await apiFetch('/api/invites/verify', { method: 'POST', json: { code: code } });
        const hhTip = res.householdName ? (' · 将加入「' + res.householdName + '」') : '';
        regInviteHintEl.textContent = '✓ 邀请码有效（' + roleLabelOf(res.targetRole) + hhTip + '）';
        regInviteHintEl.className = 'auth-inline-hint is-valid';
      } catch (err) {
        regInviteHintEl.textContent = err && err.message ? err.message : '邀请码无效';
        regInviteHintEl.className = 'auth-inline-hint is-error';
      }
    }

    if (regInviteCodeInput) {
      regInviteCodeInput.addEventListener('blur', function () {
        checkInviteCodeHint(regInviteCodeInput.value);
      });
      regInviteCodeInput.addEventListener('change', function () {
        checkInviteCodeHint(regInviteCodeInput.value);
      });
    }

    if (regVerifyInviteBtn) {
      regVerifyInviteBtn.addEventListener('click', async function () {
        const codeEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('reg-invite-code'));
        const code = codeEl ? codeEl.value.trim() : '';
        try {
          const res = await apiFetch('/api/invites/verify', { method: 'POST', json: { code: code } });
          const hhTip = res.householdName ? ('（将自动加入家庭厨房：' + res.householdName + '）') : '';
          showBannerMessage(accountStatusMsg, '邀请码有效！角色：' + roleLabelOf(res.targetRole) + hhTip);
        } catch (err) {
          showBannerMessage(accountStatusMsg, err.message);
        }
      });
    }

    if (registerForm) {
      registerForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const code = /** @type {HTMLInputElement} */ (doc.getElementById('reg-invite-code')).value.trim();
        const username = /** @type {HTMLInputElement} */ (doc.getElementById('reg-username')).value.trim();
        const dispEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('reg-display-name'));
        const displayName = dispEl && dispEl.value.trim() ? dispEl.value.trim() : username;
        const password = /** @type {HTMLInputElement} */ (doc.getElementById('reg-password')).value;
        try {
          const res = await apiFetch('/api/auth/register', {
            method: 'POST',
            json: { inviteCode: code, username: username, displayName: displayName, password: password }
          });
          currentUser = res.user;
          if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
            coreApp.setRuntimeStatus({ cloudSyncState: 'none' });
          }
          updateIdentityBar(0);
          if (typeof registerForm.reset === 'function') registerForm.reset();
          if (regInviteHintEl) {
            regInviteHintEl.textContent = '';
            regInviteHintEl.className = 'auth-inline-hint';
          }
          if (win && win.history && typeof win.history.replaceState === 'function' && win.location && parseInviteHash(win.location.hash || '')) {
            win.history.replaceState(null, '', win.location.pathname + win.location.search);
          }
          try {
            await refreshFamilyWorkspace();
            await pushAndMergeCloudSync({ mode: 'merge', authoritative: false });
            await refreshCloudShares();
            updateIdentityBar(0);
            showBannerMessage(accountStatusMsg, '注册成功，已同步到账号。');
            closeAccountModal();
          } catch (_syncErr) {
            if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
              coreApp.setRuntimeStatus({ cloudSyncState: 'failed' });
            }
            showBannerMessage(accountStatusMsg, '账号已注册并登录，但同步没成功，请稍后点「重试同步」再试。');
          }
        } catch (err) {
          showBannerMessage(accountStatusMsg, err.message);
        }
      });
    }

    if (loginForm) {
      loginForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const username = /** @type {HTMLInputElement} */ (doc.getElementById('login-username')).value.trim();
        const password = /** @type {HTMLInputElement} */ (doc.getElementById('login-password')).value;
        try {
          const res = await apiFetch('/api/auth/login', {
            method: 'POST',
            json: { username: username, password: password }
          });
          currentUser = res.user;
          if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
            coreApp.setRuntimeStatus({ cloudSyncState: 'none' });
          }
          updateIdentityBar(0);
          if (typeof loginForm.reset === 'function') loginForm.reset();
          const shouldEnterAdmin = pendingAdminEntry;
          try {
            await refreshFamilyWorkspace();
            await pushAndMergeCloudSync({ mode: 'merge', authoritative: false });
            await refreshCloudShares();
            updateIdentityBar(0);
            if (shouldEnterAdmin && currentUser.role !== 'admin') {
              pendingAdminEntry = false;
              showBannerMessage(accountStatusMsg, '已登录账号，但该账号不是管理员，无法进入后台管理模式。');
            } else {
              showBannerMessage(accountStatusMsg, '欢迎回来，' + currentUser.displayName + '！已同步到账号。');
              closeAccountModal();
              if (shouldEnterAdmin && currentUser.role === 'admin') {
                enterAdminConsoleMode();
              }
            }
          } catch (_syncErr) {
            if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
              coreApp.setRuntimeStatus({ cloudSyncState: 'failed' });
            }
            if (shouldEnterAdmin && currentUser.role === 'admin') {
              closeAccountModal();
              enterAdminConsoleMode();
            } else {
              showBannerMessage(accountStatusMsg, '已登录账号，但同步没成功，请稍后点「重试同步」再试。');
            }
          }
        } catch (err) {
          showBannerMessage(accountStatusMsg, err.message);
        }
      });
    }

    if (accountChangePwForm) {
      accountChangePwForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const oldEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('account-old-pw'));
        const newEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('account-new-pw'));
        const oldPassword = oldEl ? oldEl.value : '';
        const newPassword = newEl ? newEl.value : '';
        try {
          await apiFetch('/api/auth/password', {
            method: 'POST',
            json: { oldPassword: oldPassword, newPassword: newPassword }
          });
          if (typeof accountChangePwForm.reset === 'function') accountChangePwForm.reset();
          if (accountPwDetails) accountPwDetails.open = false;
          showBannerMessage(accountStatusMsg, '密码已更新，其他设备上的旧登录会话已自动下线。');
        } catch (err) {
          showBannerMessage(accountStatusMsg, err.message);
        }
      });
    }

    if (accountLogoutBtn) {
      accountLogoutBtn.addEventListener('click', async function () {
        try {
          await apiFetch('/api/auth/logout', { method: 'POST' });
        } catch (_err) {}
        currentUser = null;
        currentHousehold = null;
        if (logoutClearLocalChk && logoutClearLocalChk.checked && coreApp) {
          coreApp.clearLocalPersonalState();
          shoppingChecks = {};
          extraBasketItems = [];
          saveLocalBasket();
        }
        if (coreApp && coreApp.getState().activeMode === 'admin') {
          coreApp.switchMode('catalog');
        }
        setGuestAuthMode('login');
        updateIdentityBar(0);
        renderBasketCollab();
        showBannerMessage(accountStatusMsg, '已安全退出登录。');
      });
    }

    // ==================== v2.4 朋友家的饭：云端指定好友分享与撤回 ====================

    function renderCloudShareFieldPreview() {
      if (!cloudShareFieldPreview) return;
      const entries = coreApp ? (coreApp.getState().journalEntries || []) : [];
      const selectedId = cloudShareEntrySelect ? cloudShareEntrySelect.value : '';
      const entry = entries.find(function (e) { return e.id === selectedId; }) || null;
      if (!entry) {
        cloudShareFieldPreview.textContent = '本次可见字段预览：先在上方记一篇灶边小记，选好后这里会列出对方能看到的全部内容。家庭成员忌口与原图定位信息永远不会随分享发出。';
        return;
      }
      const incNote = cloudShareIncNote ? Boolean(cloudShareIncNote.checked) : true;
      const incPhotos = cloudShareIncPhotos ? Boolean(cloudShareIncPhotos.checked) : true;
      const incAuthor = cloudShareIncAuthor ? Boolean(cloudShareIncAuthor.checked) : true;
      const photoCount = Array.isArray(entry.photos) ? entry.photos.length : 0;
      const visibleFields = ['菜名与日期（' + entry.dishName + ' · ' + entry.cookedDate + '）'];
      if (incNote) {
        visibleFields.push(entry.note ? '灶边心得文字' : '灶边心得（本篇未写文字）');
      }
      if (incPhotos && photoCount > 0) {
        visibleFields.push('做菜照片（' + String(photoCount) + ' 张）');
      }
      visibleFields.push(
        incAuthor
          ? ('署名（' + (currentUser ? currentUser.displayName : '我的餐桌称呼') + '）')
          : '署名（匿名显示为“一位好友”）'
      );
      const vis = cloudShareVisibility ? cloudShareVisibility.value : 'specified_users';
      const recips = cloudShareRecipients && cloudShareRecipients.value
        ? cloudShareRecipients.value.split(/[\s,，、;；]+/).filter(Boolean)
        : [];
      const hasCode = Boolean(cloudShareCode && cloudShareCode.value.trim());
      const expiryHours = Number(cloudShareExpiry ? cloudShareExpiry.value : 168);
      const expiryLabel = expiryHours === 24 ? '24 小时' : (expiryHours === 720 ? '30 天' : '7 天');
      const whoText = vis === 'specified_users'
        ? ('仅指定好友（' + (recips.length ? recips.join('、') : '待填好友用户名') + '）')
        : ('持专属链接' + (hasCode ? '及访问口令' : '') + '的人');
      cloudShareFieldPreview.textContent =
        '分享前预览｜可见范围：' + whoText + '（有效期 ' + expiryLabel + '）；对方可见字段：' +
        visibleFields.join('、') + '。不会包含任何家庭成员忌口、一周食光或原图定位信息。';
    }

    function populateCloudShareJournalSelect() {
      if (!cloudShareEntrySelect || !coreApp) return;
      const entries = coreApp.getState().journalEntries || [];
      const prevVal = cloudShareEntrySelect.value;
      cloudShareEntrySelect.innerHTML = '';
      if (entries.length === 0) {
        const opt = doc.createElement('option');
        opt.value = '';
        opt.textContent = '请先在上方保存一篇灶边小记';
        cloudShareEntrySelect.appendChild(opt);
        renderCloudShareFieldPreview();
        return;
      }
      for (let i = 0; i < entries.length; i += 1) {
        const opt = doc.createElement('option');
        opt.value = entries[i].id;
        opt.textContent = entries[i].dishName + ' · ' + entries[i].cookedDate;
        cloudShareEntrySelect.appendChild(opt);
      }
      if (prevVal && entries.some(function (e) { return e.id === prevVal; })) {
        cloudShareEntrySelect.value = prevVal;
      } else {
        cloudShareEntrySelect.value = entries[0].id;
      }
      renderCloudShareFieldPreview();
    }

    if (cloudShareVisibility) {
      cloudShareVisibility.addEventListener('change', function () {
        const isSpec = cloudShareVisibility.value === 'specified_users';
        if (cloudShareRecipientsWrap) cloudShareRecipientsWrap.hidden = !isSpec;
        if (cloudShareCodeWrap) cloudShareCodeWrap.hidden = isSpec;
        renderCloudShareFieldPreview();
      });
    }
    [cloudShareEntrySelect, cloudShareExpiry, cloudShareIncNote, cloudShareIncPhotos, cloudShareIncAuthor].forEach(function (ctrl) {
      if (ctrl) ctrl.addEventListener('change', renderCloudShareFieldPreview);
    });
    [cloudShareRecipients, cloudShareCode].forEach(function (inp) {
      if (inp) inp.addEventListener('input', renderCloudShareFieldPreview);
    });

    async function refreshCloudShares() {
      if (!currentUser || !myCloudSharesList || !receivedCloudSharesList) return;
      try {
        const res = await apiFetch('/api/shares/mine');
        const created = res.created || [];
        const received = res.received || [];
        updateIdentityBar(received.length);

        myCloudSharesList.innerHTML = '';
        if (created.length === 0) {
          const li = doc.createElement('li');
          li.className = 'union-summary-box';
          li.textContent = '暂未发出过云端分享。';
          myCloudSharesList.appendChild(li);
        } else {
          for (let i = 0; i < created.length; i += 1) {
            const item = created[i];
            const li = doc.createElement('li');
            li.className = 'member-card';

            const main = doc.createElement('div');
            main.className = 'member-card-main';
            const title = doc.createElement('div');
            title.className = 'member-card-title';
            const statusText = item.status === 'active' ? '生效中' : (item.status === 'revoked' ? '已撤回' : '已过期');
            title.textContent = item.dishName + '（' + statusText + ' · 已读 ' + String(item.viewCount) + ' 次）';
            main.appendChild(title);

            const sub = doc.createElement('div');
            sub.className = 'member-card-tags';
            const targetDesc = item.visibility === 'specified_users'
              ? ('指定好友：' + item.recipients.join('、'))
              : ('链接分享' + (item.hasAccessCode ? '（含口令）' : ''));
            sub.textContent = targetDesc + ' ｜ 有效期至 ' + String(item.expiresAt).slice(0, 16).replace('T', ' ');
            main.appendChild(sub);

            const acts = doc.createElement('div');
            acts.className = 'plan-slot-actions';
            if (item.status === 'active') {
              const viewBtn = doc.createElement('button');
              viewBtn.type = 'button';
              viewBtn.className = 'mini-btn';
              viewBtn.textContent = '预览/复制链接';
              viewBtn.addEventListener('click', function () {
                const base = win && win.location ? win.location.href.split('#')[0].split('?')[0] : '';
                const link = base + '#share=' + item.token;
                if (win && win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) {
                  win.navigator.clipboard.writeText(link).catch(function () {});
                }
                showBannerMessage(cloudShareStatus, '分享链接已复制：' + link);
                openFriendShareViewer(item.token, '');
              });
              acts.appendChild(viewBtn);

              const revBtn = doc.createElement('button');
              revBtn.type = 'button';
              revBtn.className = 'mini-btn';
              revBtn.textContent = '撤回分享';
              revBtn.addEventListener('click', async function () {
                await apiFetch('/api/shares/' + encodeURIComponent(item.token) + '/revoke', { method: 'POST' });
                showBannerMessage(cloudShareStatus, '已撤回「' + item.dishName + '」分享：原链接与线上附图已无法再打开，已保存的副本不会被收回。');
                refreshCloudShares();
              });
              acts.appendChild(revBtn);
            }
            li.appendChild(main);
            li.appendChild(acts);
            myCloudSharesList.appendChild(li);
          }
        }

        receivedCloudSharesList.innerHTML = '';
        if (received.length === 0) {
          const li = doc.createElement('li');
          li.className = 'union-summary-box';
          li.textContent = '暂时还没有收到好友定向分享的饭菜。';
          receivedCloudSharesList.appendChild(li);
        } else {
          for (let i = 0; i < received.length; i += 1) {
            const r = received[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const main = doc.createElement('div');
            main.className = 'member-card-main';
            const t = doc.createElement('div');
            t.className = 'member-card-title';
            t.textContent = r.authorName + ' 分享了：' + r.dishName + ' · ' + r.cookedDate;
            main.appendChild(t);
            const openBtn = doc.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'mini-btn';
            openBtn.textContent = '查看朋友家的饭';
            openBtn.addEventListener('click', function () {
              openFriendShareViewer(r.token, '');
            });
            li.appendChild(main);
            li.appendChild(openBtn);
            receivedCloudSharesList.appendChild(li);
          }
        }
      } catch (_err) {}
    }

    if (cloudShareForm) {
      cloudShareForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        if (!currentUser) {
          openAccountModal();
          showBannerMessage(accountStatusMsg, '请先登录账号，即可向好友发出可控可撤回的「朋友家的饭」分享。');
          return;
        }
        try {
          await pushAndMergeCloudSync({ mode: 'merge', authoritative: false });
          const entryId = cloudShareEntrySelect ? cloudShareEntrySelect.value : '';
          const visibility = cloudShareVisibility ? cloudShareVisibility.value : 'specified_users';
          const recips = cloudShareRecipients && cloudShareRecipients.value
            ? cloudShareRecipients.value.split(/[\s,，、;；]+/).filter(Boolean)
            : [];
          const res = await apiFetch('/api/shares', {
            method: 'POST',
            json: {
              entryId: entryId,
              visibility: visibility,
              recipientUsernames: recips,
              accessCode: cloudShareCode ? cloudShareCode.value.trim() : '',
              expiresInHours: Number(cloudShareExpiry ? cloudShareExpiry.value : 168),
              includeNote: cloudShareIncNote ? cloudShareIncNote.checked : true,
              includePhotos: cloudShareIncPhotos ? cloudShareIncPhotos.checked : true,
              includeAuthorName: cloudShareIncAuthor ? cloudShareIncAuthor.checked : true
            }
          });
          const base = win && win.location ? win.location.href.split('#')[0].split('?')[0] : '';
          const shareUrl = base + res.share.shareHash;
          showBannerMessage(cloudShareStatus, '已生成可控分享链接：' + shareUrl + '（可随时在下方列表一键撤回）');
          await refreshCloudShares();
        } catch (err) {
          showBannerMessage(cloudShareStatus, err.message);
        }
      });
    }

    async function openFriendShareViewer(token, code) {
      if (!friendShareModal || !friendShareCardMount) return;
      friendShareModal.hidden = false;
      friendShareCardMount.innerHTML = '';
      if (friendShareCodeGate) friendShareCodeGate.hidden = true;

      try {
        const qs = code ? ('?code=' + encodeURIComponent(code)) : '';
        const res = await apiFetch('/api/shares/' + encodeURIComponent(token) + qs);
        const sh = res.share;

        const heading = doc.createElement('h3');
        heading.className = 'section-heading';
        heading.textContent = sh.dishName + ' · ' + sh.cookedDate;
        friendShareCardMount.appendChild(heading);

        const meta = doc.createElement('p');
        meta.className = 'steps-progress';
        meta.textContent = '来自：' + sh.authorName + ' ｜ 分享有效至 ' + String(sh.expiresAt).slice(0, 16).replace('T', ' ');
        friendShareCardMount.appendChild(meta);

        if (Array.isArray(sh.photos) && sh.photos.length > 0) {
          const gallery = doc.createElement('div');
          gallery.className = 'friend-share-photos';
          for (let i = 0; i < sh.photos.length; i += 1) {
            const img = doc.createElement('img');
            img.src = sh.photos[i];
            img.alt = sh.dishName + ' 分享照片';
            gallery.appendChild(img);
          }
          friendShareCardMount.appendChild(gallery);
        }

        if (sh.note) {
          const noteP = doc.createElement('p');
          noteP.className = 'note-body';
          noteP.textContent = sh.note;
          friendShareCardMount.appendChild(noteP);
        }

        if (sh.dishId && coreApp && coreApp.getRecipeById(sh.dishId)) {
          const dishBtn = doc.createElement('button');
          dishBtn.type = 'button';
          dishBtn.className = 'primary-btn';
          dishBtn.textContent = '查看这道菜的完整定量做法';
          dishBtn.addEventListener('click', function () {
            friendShareModal.hidden = true;
            coreApp.openDetail(sh.dishId, dishBtn);
          });
          friendShareCardMount.appendChild(dishBtn);
        }
      } catch (err) {
        if (err.message && err.message.includes('访问口令')) {
          pendingShareTokenForCode = token;
          if (friendShareCodeGate) friendShareCodeGate.hidden = false;
        }
        const errBox = doc.createElement('p');
        errBox.className = 'safety-notice-box';
        errBox.textContent = err.message || '无法打开该分享';
        friendShareCardMount.appendChild(errBox);
      }
    }

    if (friendShareCloseBtn && friendShareModal) {
      friendShareCloseBtn.addEventListener('click', function () {
        friendShareModal.hidden = true;
      });
    }
    if (friendShareCodeSubmit && friendShareCodeInput) {
      friendShareCodeSubmit.addEventListener('click', function () {
        if (pendingShareTokenForCode) {
          openFriendShareViewer(pendingShareTokenForCode, friendShareCodeInput.value.trim());
        }
      });
    }

    // ==================== v2.5 家庭厨房共享与菜篮子勾选协作 ====================

    function renderHouseholdBox() {
      if (!householdJoinBox || !householdActiveBox) return;
      if (!currentHousehold) {
        householdJoinBox.hidden = false;
        householdActiveBox.hidden = true;
        return;
      }
      householdJoinBox.hidden = true;
      householdActiveBox.hidden = false;
      if (householdActiveTitle) householdActiveTitle.textContent = currentHousehold.name;
      if (householdActiveCode) householdActiveCode.textContent = '家庭加入口令：' + currentHousehold.joinCode;
      if (householdActiveMeta) {
        const names = (currentHousehold.members || []).map(function (m) {
          return m.displayName + (m.memberRole === 'owner' ? '（创建者）' : '');
        }).join('、');
        householdActiveMeta.textContent = '共餐成员账号：' + names +
          ' ｜ 版本 v' + String(currentHousehold.revision) +
          (currentHousehold.updatedByName ? ('（最近由 ' + currentHousehold.updatedByName + ' 同步）') : '');
      }
    }

    async function refreshFamilyWorkspace() {
      if (!currentUser || !coreApp) return;
      const res = await apiFetch('/api/family');
      if (res.hasHousehold && res.household) {
        currentHousehold = res.household;
        shoppingChecks = res.household.shoppingChecks || {};
        extraBasketItems = Array.isArray(res.household.extraItems) ? res.household.extraItems : [];
        coreApp.applyHouseholdWorkspace(res.household);
      } else {
        currentHousehold = null;
      }
      renderHouseholdBox();
      renderBasketCollab();
    }

    async function pushHouseholdWorkspace(extraPatch) {
      if (!currentUser || !currentHousehold || !coreApp) return null;
      const st = coreApp.getState();
      const payload = Object.assign({
        dietaryProfiles: st.familyState,
        sharedPlanner: st.plannerState,
        shoppingChecks: shoppingChecks,
        extraItems: extraBasketItems
      }, extraPatch || {});
      const res = await apiFetch('/api/family/state', { method: 'PUT', json: payload });
      if (res && res.household) {
        currentHousehold = res.household;
        shoppingChecks = res.household.shoppingChecks || {};
        extraBasketItems = Array.isArray(res.household.extraItems) ? res.household.extraItems : [];
        renderHouseholdBox();
        renderBasketCollab();
      }
      return res;
    }

    if (householdCreateBtn) {
      householdCreateBtn.addEventListener('click', async function () {
        if (!currentUser) {
          openAccountModal();
          showBannerMessage(accountStatusMsg, '请先登录后再创建多端共享家庭厨房。');
          return;
        }
        try {
          const st = coreApp ? coreApp.getState() : {};
          const res = await apiFetch('/api/family/create', {
            method: 'POST',
            json: {
              name: householdCreateName ? householdCreateName.value.trim() : '我们家的厨房',
              dietaryProfiles: st.familyState,
              sharedPlanner: st.plannerState
            }
          });
          currentHousehold = res.household;
          updateIdentityBar();
          renderBasketCollab();
        } catch (err) {
          openAccountModal();
          showBannerMessage(accountStatusMsg, err.message);
        }
      });
    }

    if (householdJoinBtn) {
      householdJoinBtn.addEventListener('click', async function () {
        if (!currentUser) {
          openAccountModal();
          showBannerMessage(accountStatusMsg, '请先登录后再输入家庭口令加入。');
          return;
        }
        try {
          const res = await apiFetch('/api/family/join', {
            method: 'POST',
            json: { joinCode: householdJoinCode ? householdJoinCode.value.trim() : '' }
          });
          currentHousehold = res.household;
          if (coreApp) coreApp.applyHouseholdWorkspace(currentHousehold);
          shoppingChecks = currentHousehold.shoppingChecks || {};
          extraBasketItems = currentHousehold.extraItems || [];
          updateIdentityBar();
          renderBasketCollab();
        } catch (err) {
          if (householdActiveMeta) householdActiveMeta.textContent = err.message;
        }
      });
    }

    if (householdSyncBtn) {
      householdSyncBtn.addEventListener('click', function () {
        pushHouseholdWorkspace().catch(function () {});
      });
    }

    // ==================== v2.7.13 厨房请柬二维码海报与免填码邀请链接 ====================

    let activeInviteCardUrl = '';

    function renderInvitePosterDataUrl(inviteCode, roleLabel, noteText) {
      const href = win && win.location ? String(win.location.href || '') : 'https://food.trialmatch.xin/';
      const shareUrl = buildInviteShareUrl(href, inviteCode);
      const matrix = encodeQrMatrix(shareUrl);
      const N = matrix.length;

      if (doc && typeof doc.createElement === 'function') {
        const canvas = /** @type {HTMLCanvasElement} */ (doc.createElement('canvas'));
        if (canvas && typeof canvas.getContext === 'function') {
          const W = 680;
          const H = 880;
          canvas.width = W;
          canvas.height = H;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            // 宣纸暖白底色与双线边框
            ctx.fillStyle = '#FBF6EC';
            ctx.fillRect(0, 0, W, H);
            ctx.strokeStyle = '#D6C7B2';
            ctx.lineWidth = 2;
            ctx.strokeRect(24, 24, W - 48, H - 48);
            ctx.strokeStyle = '#E5D8C3';
            ctx.lineWidth = 1;
            ctx.strokeRect(32, 32, W - 64, H - 64);

            // 顶部「有味」红印章
            ctx.fillStyle = '#8B3028';
            ctx.fillRect(306, 66, 68, 68);
            ctx.strokeStyle = '#FBF6EC';
            ctx.lineWidth = 2;
            ctx.strokeRect(312, 72, 56, 56);
            ctx.fillStyle = '#FBF6EC';
            ctx.font = 'bold 28px "Songti SC", "STSong", "SimSun", serif';
            ctx.textAlign = 'center';
            ctx.fillText('有味', 340, 111);

            // 标题与题句
            ctx.fillStyle = '#302820';
            ctx.font = 'bold 40px "Songti SC", "STSong", "SimSun", serif';
            ctx.fillText('人间有味 · 厨房请柬', 340, 192);
            ctx.fillStyle = '#8B3028';
            ctx.font = '22px "Songti SC", "STSong", "SimSun", serif';
            ctx.fillText('小火慢炖，好友常来', 340, 232);

            // 二维码白底托盘
            const quiet = 4;
            const totalMods = N + quiet * 2;
            const cell = Math.floor(360 / totalMods);
            const qrBoxSize = cell * totalMods;
            const qrX = Math.floor((W - qrBoxSize) / 2);
            const qrY = 268;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(qrX - 10, qrY - 10, qrBoxSize + 20, qrBoxSize + 20);
            ctx.strokeStyle = '#E5D8C3';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(qrX - 10, qrY - 10, qrBoxSize + 20, qrBoxSize + 20);

            ctx.fillStyle = '#2B231C';
            for (let r = 0; r < N; r += 1) {
              for (let c = 0; c < N; c += 1) {
                if (matrix[r][c]) {
                  ctx.fillRect(qrX + (c + quiet) * cell, qrY + (r + quiet) * cell, cell, cell);
                }
              }
            }

            const afterQrY = qrY + qrBoxSize + 58;
            ctx.fillStyle = '#685846';
            ctx.font = '20px "PingFang SC", "Microsoft YaHei", sans-serif';
            ctx.fillText('专属邀请码（扫码自动填入，免手抄）', 340, afterQrY);

            ctx.fillStyle = '#8B3028';
            ctx.font = 'bold 30px "Courier New", monospace';
            ctx.fillText(inviteCode, 340, afterQrY + 44);

            const subDesc = (roleLabel ? ('身份：' + roleLabel) : '') + (noteText ? (' · ' + noteText) : '');
            if (subDesc) {
              ctx.fillStyle = '#685846';
              ctx.font = '19px "PingFang SC", "Microsoft YaHei", sans-serif';
              ctx.fillText(subDesc.slice(0, 28), 340, afterQrY + 84);
            }

            ctx.fillStyle = '#302820';
            ctx.font = '20px "Songti SC", "STSong", "SimSun", serif';
            ctx.fillText('微信长按识别二维码，填名字即可入厨', 340, H - 64);

            return { shareUrl: shareUrl, dataUrl: canvas.toDataURL('image/png') };
          }
        }
      }
      return { shareUrl: shareUrl, dataUrl: '' };
    }

    function openInviteCardModal(inviteCode, roleLabel, noteText) {
      if (!inviteCardModal) return;
      const rendered = renderInvitePosterDataUrl(inviteCode, roleLabel, noteText);
      activeInviteCardUrl = rendered.shareUrl;
      if (inviteCardImg && rendered.dataUrl) {
        inviteCardImg.src = rendered.dataUrl;
      }
      if (inviteCardDownloadBtn && rendered.dataUrl) {
        inviteCardDownloadBtn.href = rendered.dataUrl;
        inviteCardDownloadBtn.download = '人间有味-请柬-' + inviteCode + '.png';
      }
      if (inviteCardStatus) {
        inviteCardStatus.hidden = true;
        inviteCardStatus.textContent = '';
      }
      inviteCardModal.hidden = false;
    }

    async function copyInviteDirectLink(inviteCode, feedbackEl) {
      const href = win && win.location ? String(win.location.href || '') : 'https://food.trialmatch.xin/';
      const url = buildInviteShareUrl(href, inviteCode);
      if (win && win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
        try { await win.navigator.clipboard.writeText(url); } catch (_e) {}
      }
      if (feedbackEl) {
        feedbackEl.textContent = '✓ 已复制免填码邀请链接：' + url;
        feedbackEl.hidden = false;
      }
      return url;
    }

    if (inviteCardCloseBtn && inviteCardModal) {
      inviteCardCloseBtn.addEventListener('click', function () {
        inviteCardModal.hidden = true;
      });
      inviteCardModal.addEventListener('click', function (ev) {
        if (ev.target === inviteCardModal) inviteCardModal.hidden = true;
      });
    }
    if (inviteCardCopyLinkBtn) {
      inviteCardCopyLinkBtn.addEventListener('click', async function () {
        if (!activeInviteCardUrl) return;
        if (win && win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
          try { await win.navigator.clipboard.writeText(activeInviteCardUrl); } catch (_e) {}
        }
        if (inviteCardStatus) {
          inviteCardStatus.textContent = '✓ 免填码链接已复制，可直接粘贴发给微信好友！';
          inviteCardStatus.hidden = false;
        }
      });
    }

    if (householdGenInviteBtn) {
      householdGenInviteBtn.addEventListener('click', async function () {
        try {
          const res = await apiFetch('/api/family/invite', { method: 'POST', json: { expiresDays: 14 } });
          const directUrl = await copyInviteDirectLink(res.inviteCode, null);
          if (householdActiveMeta) {
            householdActiveMeta.textContent = '已生成并复制家人免填码链接：' + directUrl + '（同时已打开二维码请柬卡）';
          }
          openInviteCardModal(
            res.inviteCode,
            '家庭成员',
            currentHousehold ? ('加入「' + currentHousehold.name + '」') : ''
          );
        } catch (err) {
          if (householdActiveMeta) householdActiveMeta.textContent = err.message;
        }
      });
    }

    if (householdLeaveBtn) {
      householdLeaveBtn.addEventListener('click', async function () {
        await apiFetch('/api/family/leave', { method: 'POST' });
        currentHousehold = null;
        updateIdentityBar();
      });
    }

    function decorateGeneratedShoppingItems() {
      if (!shoppingListMount) return;
      const items = shoppingListMount.querySelectorAll('li');
      for (let i = 0; i < items.length; i += 1) {
        const li = items[i];
        const nameEl = li.querySelector('span');
        const key = nameEl ? String(nameEl.textContent || '').trim() : String(li.textContent || '').trim();
        if (!key) continue;
        li.classList.add('shopping-check-item');
        li.setAttribute('data-shopping-key', key);
        const state = shoppingChecks[key];
        li.classList.toggle('is-checked', Boolean(state && state.checked));
      }
    }

    function renderBasketCollab() {
      decorateGeneratedShoppingItems();
      if (basketCollabStatus) {
        basketCollabStatus.textContent = currentHousehold
          ? ('家庭共享菜篮子 · 与 ' + currentHousehold.name + ' 成员实时同步已买状态')
          : '点击上方待买食材或下方添购项即可勾选“已买”';
      }
      if (!basketExtraList) return;
      basketExtraList.innerHTML = '';
      for (let i = 0; i < extraBasketItems.length; i += 1) {
        const item = extraBasketItems[i];
        const li = doc.createElement('li');
        li.className = 'member-card shopping-check-item' + (item.checked ? ' is-checked' : '');
        const txt = doc.createElement('span');
        txt.textContent = (item.checked ? '✓ ' : '☐ ') + item.text + (item.by ? ('（' + item.by + '）') : '');
        txt.addEventListener('click', function () {
          item.checked = !item.checked;
          item.by = currentUser ? currentUser.displayName : '';
          saveLocalBasket();
          renderBasketCollab();
          if (currentHousehold) pushHouseholdWorkspace().catch(function () {});
        });
        const del = doc.createElement('button');
        del.type = 'button';
        del.className = 'mini-btn';
        del.textContent = '移除';
        del.addEventListener('click', function () {
          extraBasketItems.splice(i, 1);
          saveLocalBasket();
          renderBasketCollab();
          if (currentHousehold) pushHouseholdWorkspace().catch(function () {});
        });
        li.appendChild(txt);
        li.appendChild(del);
        basketExtraList.appendChild(li);
      }
    }

    if (shoppingListMount) {
      shoppingListMount.addEventListener('click', function (ev) {
        const t = /** @type {HTMLElement|null} */ (ev.target);
        const li = t && typeof t.closest === 'function' ? t.closest('[data-shopping-key]') : null;
        if (!li) return;
        const key = li.getAttribute('data-shopping-key') || '';
        if (!key) return;
        const prev = shoppingChecks[key];
        shoppingChecks[key] = {
          checked: !(prev && prev.checked),
          by: currentUser ? currentUser.displayName : '本机',
          at: (new Date()).toISOString()
        };
        saveLocalBasket();
        decorateGeneratedShoppingItems();
        if (currentHousehold) {
          pushHouseholdWorkspace().catch(function () {});
        }
      });
    }

    if (basketExtraAddBtn && basketExtraInput) {
      basketExtraAddBtn.addEventListener('click', function () {
        const txt = basketExtraInput.value.trim();
        if (!txt) return;
        extraBasketItems.push({
          id: 'ex_' + String(Date.now()),
          text: txt,
          checked: false,
          by: currentUser ? currentUser.displayName : ''
        });
        basketExtraInput.value = '';
        saveLocalBasket();
        renderBasketCollab();
        if (currentHousehold) pushHouseholdWorkspace().catch(function () {});
      });
    }

    // ==================== v2.6 轻量管理后台 ====================

    async function refreshAdminConsole() {
      if (!currentUser || currentUser.role !== 'admin') return;
      const isSuper = Boolean(currentUser.isSuperAdmin);
      if (adminCreateUserWrap) adminCreateUserWrap.hidden = !isSuper;
      try {
        const [statsRes, invRes, usrRes, recRes, bakRes, govRes] = await Promise.all([
          apiFetch('/api/admin/stats'),
          apiFetch('/api/admin/invites'),
          apiFetch('/api/admin/users'),
          apiFetch('/api/admin/recipes'),
          apiFetch('/api/admin/backups'),
          apiFetch('/api/admin/governance').catch(function () { return { activeShares: [], households: [] }; })
        ]);

        if (adminStatsMount) {
          const c = statsRes.counts;
          const s = statsRes.storage;
          adminStatsMount.textContent =
            '版本 v' + statsRes.appVersion + ' ｜ 注册用户 ' + String(c.users) + ' 人（活跃会话 ' + String(c.activeSessions) +
            '）｜ 家庭厨房 ' + String(c.households) + ' 个 ｜ 云端小记 ' + String(c.journals) + ' 篇 ｜ 私有照片 ' +
            String(c.photos) + ' 张（' + formatBytes(s.photoBytes) + '）｜ SQLite ' + formatBytes(s.dbBytes) +
            '（WAL ' + formatBytes(s.walBytes) + '）｜ 磁盘可用 ' + formatBytes(s.diskFreeBytes);
        }

        if (adminBackupsList) {
          adminBackupsList.innerHTML = '';
          const baks = bakRes.backups || [];
          for (let i = 0; i < baks.length; i += 1) {
            const b = baks[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const span = doc.createElement('span');
            span.textContent = b.filename + '（' + formatBytes(b.bytes) + '）';
            const link = doc.createElement('a');
            link.className = 'mini-btn';
            link.href = '/api/admin/backups/' + encodeURIComponent(b.filename);
            link.textContent = '下载异地备份';
            li.appendChild(span);
            li.appendChild(link);
            adminBackupsList.appendChild(li);
          }
        }

        if (adminInvitesList) {
          adminInvitesList.innerHTML = '';
          const invs = invRes.invites || [];
          for (let i = 0; i < invs.slice(0, 20).length; i += 1) {
            const inv = invs[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const st = inv.revokedAt ? '已撤回' : (inv.usedCount >= inv.maxUses ? '已用完' : '可用');
            const info = doc.createElement('span');
            info.textContent = inv.code + ' · ' + roleLabelOf(inv.targetRole) + ' · ' +
              String(inv.usedCount) + '/' + String(inv.maxUses) + '（' + st + (inv.note ? ' · ' + inv.note : '') + '）';
            li.appendChild(info);
            if (!inv.revokedAt && inv.usedCount < inv.maxUses) {
              const acts = doc.createElement('div');
              acts.className = 'plan-slot-actions';

              const linkBtn = doc.createElement('button');
              linkBtn.type = 'button';
              linkBtn.className = 'mini-btn';
              linkBtn.textContent = '复制请柬链接';
              linkBtn.addEventListener('click', async function () {
                const url = await copyInviteDirectLink(inv.code, null);
                showBannerMessage(adminActionMsg, '已复制免填码请柬链接（发微信点开即自动填码）：' + url);
              });
              acts.appendChild(linkBtn);

              const qrBtn = doc.createElement('button');
              qrBtn.type = 'button';
              qrBtn.className = 'mini-btn';
              qrBtn.textContent = '二维码请柬';
              qrBtn.addEventListener('click', function () {
                openInviteCardModal(inv.code, roleLabelOf(inv.targetRole, false), inv.note || '');
              });
              acts.appendChild(qrBtn);

              const rev = doc.createElement('button');
              rev.type = 'button';
              rev.className = 'mini-btn';
              rev.textContent = '撤回';
              rev.addEventListener('click', async function () {
                await apiFetch('/api/admin/invites/' + encodeURIComponent(inv.code) + '/revoke', { method: 'POST' });
                refreshAdminConsole();
              });
              acts.appendChild(rev);
              li.appendChild(acts);
            }
            adminInvitesList.appendChild(li);
          }
        }

        if (adminUsersList) {
          adminUsersList.innerHTML = '';
          const usrs = usrRes.users || [];
          for (let i = 0; i < usrs.length; i += 1) {
            const u = usrs[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            li.style.flexWrap = 'wrap';
            const info = doc.createElement('div');
            info.className = 'member-card-main';
            const title = doc.createElement('div');
            title.className = 'member-card-title';
            title.textContent = u.displayName + ' (@' + u.username + ') · ' + roleLabelOf(u.role, Boolean(u.isSuperAdmin)) +
              (u.status === 'disabled' ? ' [已停用]' : '');
            const sub = doc.createElement('div');
            sub.className = 'member-card-tags';
            sub.textContent = '小记 ' + String(u.journalCount) + ' 篇 · 照片 ' + String(u.photoCount) + ' 张';
            info.appendChild(title);
            info.appendChild(sub);

            const acts = doc.createElement('div');
            acts.className = 'plan-slot-actions';
            const canManageTarget = !u.isSuperAdmin && u.id !== currentUser.id && (isSuper || u.role !== 'admin');

            if (canManageTarget) {
              const roleSel = doc.createElement('select');
              roleSel.className = 'select-field';
              roleSel.style.width = 'auto';
              roleSel.style.padding = '4px 8px';
              roleSel.style.fontSize = '13px';
              roleSel.setAttribute('aria-label', '修改角色 ' + u.username);
              const roleOpts = isSuper
                ? [['user', '厨友'], ['family_member', '家庭成员'], ['admin', '管理员']]
                : [['user', '厨友'], ['family_member', '家庭成员']];
              for (let rIdx = 0; rIdx < roleOpts.length; rIdx += 1) {
                const opt = doc.createElement('option');
                opt.value = roleOpts[rIdx][0];
                opt.textContent = roleOpts[rIdx][1];
                if (u.role === roleOpts[rIdx][0]) opt.selected = true;
                roleSel.appendChild(opt);
              }
              roleSel.addEventListener('change', async function () {
                try {
                  await apiFetch('/api/admin/users/' + encodeURIComponent(u.id), {
                    method: 'PATCH',
                    json: { role: roleSel.value }
                  });
                  showBannerMessage(adminActionMsg, '已将 @' + u.username + ' 角色更新为「' + roleLabelOf(roleSel.value, false) + '」。');
                  refreshAdminConsole();
                } catch (err) {
                  showBannerMessage(adminActionMsg, err.message);
                  refreshAdminConsole();
                }
              });
              acts.appendChild(roleSel);

              const toggleBtn = doc.createElement('button');
              toggleBtn.type = 'button';
              toggleBtn.className = 'mini-btn';
              toggleBtn.textContent = u.status === 'active' ? '停用' : '启用';
              toggleBtn.addEventListener('click', async function () {
                const nextSt = u.status === 'active' ? 'disabled' : 'active';
                try {
                  await apiFetch('/api/admin/users/' + encodeURIComponent(u.id), {
                    method: 'PATCH',
                    json: { status: nextSt }
                  });
                  refreshAdminConsole();
                } catch (err) {
                  showBannerMessage(adminActionMsg, err.message);
                }
              });
              acts.appendChild(toggleBtn);

              const pwRow = doc.createElement('div');
              pwRow.style.width = '100%';
              pwRow.style.marginTop = '8px';
              pwRow.style.display = 'flex';
              pwRow.style.gap = '6px';
              pwRow.hidden = true;

              const pwInput = doc.createElement('input');
              pwInput.type = 'password';
              pwInput.className = 'text-field';
              pwInput.placeholder = '输入新密码（至少 8 位）';
              pwInput.style.padding = '5px 10px';
              pwInput.style.fontSize = '13px';

              const pwConfirmBtn = doc.createElement('button');
              pwConfirmBtn.type = 'button';
              pwConfirmBtn.className = 'mini-btn';
              pwConfirmBtn.textContent = '确认重置';
              pwConfirmBtn.addEventListener('click', async function () {
                try {
                  await apiFetch('/api/admin/users/' + encodeURIComponent(u.id), {
                    method: 'PATCH',
                    json: { resetPassword: pwInput.value }
                  });
                  pwInput.value = '';
                  pwRow.hidden = true;
                  showBannerMessage(adminActionMsg, '已重置 @' + u.username + ' 的登录密码并下线旧会话。');
                } catch (err) {
                  showBannerMessage(adminActionMsg, err.message);
                }
              });
              pwRow.appendChild(pwInput);
              pwRow.appendChild(pwConfirmBtn);

              const resetPwBtn = doc.createElement('button');
              resetPwBtn.type = 'button';
              resetPwBtn.className = 'mini-btn';
              resetPwBtn.textContent = '重置密码';
              resetPwBtn.addEventListener('click', function () {
                pwRow.hidden = !pwRow.hidden;
                if (!pwRow.hidden && typeof pwInput.focus === 'function') pwInput.focus();
              });
              acts.appendChild(resetPwBtn);

              if (isSuper) {
                let confirmArmed = false;
                const delUserBtn = doc.createElement('button');
                delUserBtn.type = 'button';
                delUserBtn.className = 'mini-btn';
                delUserBtn.textContent = '删除';
                delUserBtn.addEventListener('click', async function () {
                  if (!confirmArmed) {
                    confirmArmed = true;
                    delUserBtn.textContent = '确认删除？';
                    return;
                  }
                  try {
                    await apiFetch('/api/admin/users/' + encodeURIComponent(u.id), { method: 'DELETE' });
                    showBannerMessage(adminActionMsg, '已彻底删除账号 @' + u.username + '。');
                    refreshAdminConsole();
                  } catch (err) {
                    showBannerMessage(adminActionMsg, err.message);
                  }
                });
                acts.appendChild(delUserBtn);
              }

              li.appendChild(info);
              li.appendChild(acts);
              li.appendChild(pwRow);
            } else {
              if (u.isSuperAdmin) {
                const badge = doc.createElement('span');
                badge.className = 'meta-pill';
                badge.textContent = '最高权限保护';
                acts.appendChild(badge);
              }
              li.appendChild(info);
              li.appendChild(acts);
            }
            adminUsersList.appendChild(li);
          }
        }

        if (adminRecipesList) {
          adminRecipesList.innerHTML = '';
          const rlist = recRes.items || [];
          for (let i = 0; i < rlist.length; i += 1) {
            const r = rlist[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const span = doc.createElement('span');
            span.textContent = r.id + ' · ' + (r.recipe && r.recipe.name ? r.recipe.name : '') +
              (r.isOverride ? '（覆写）' : '（新增）');
            const del = doc.createElement('button');
            del.type = 'button';
            del.className = 'mini-btn';
            del.textContent = r.isOverride ? '恢复基线' : '删除';
            del.addEventListener('click', async function () {
              await apiFetch('/api/admin/recipes/' + encodeURIComponent(r.id), { method: 'DELETE' });
              refreshAdminConsole();
            });
            li.appendChild(span);
            li.appendChild(del);
            adminRecipesList.appendChild(li);
          }
        }

        if (adminSharesList) {
          adminSharesList.innerHTML = '';
          const sList = (govRes && govRes.activeShares) || [];
          if (sList.length === 0) {
            const emptyLi = doc.createElement('li');
            emptyLi.className = 'member-card';
            emptyLi.textContent = '当前全站暂无活跃的「朋友家的饭」分享链接。';
            adminSharesList.appendChild(emptyLi);
          }
          for (let i = 0; i < sList.length; i += 1) {
            const sh = sList[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const span = doc.createElement('span');
            span.textContent = sh.dishName + ' · @' + sh.ownerUsername + ' · 浏览 ' + String(sh.viewCount) + ' 次';
            const acts = doc.createElement('div');
            acts.className = 'plan-slot-actions';
            if (isSuper) {
              const viewBtn = doc.createElement('button');
              viewBtn.type = 'button';
              viewBtn.className = 'mini-btn';
              viewBtn.textContent = '巡检查看';
              viewBtn.addEventListener('click', function () {
                openFriendShareViewer(sh.token, '');
              });
              acts.appendChild(viewBtn);
            }
            const revBtn = doc.createElement('button');
            revBtn.type = 'button';
            revBtn.className = 'mini-btn';
            revBtn.textContent = '强制撤回';
            revBtn.addEventListener('click', async function () {
              await apiFetch('/api/shares/' + encodeURIComponent(sh.token) + '/revoke', { method: 'POST' });
              showBannerMessage(adminActionMsg, '已强制撤回分享：' + sh.dishName);
              refreshAdminConsole();
            });
            acts.appendChild(revBtn);
            li.appendChild(span);
            li.appendChild(acts);
            adminSharesList.appendChild(li);
          }
        }

        if (adminHouseholdsList) {
          adminHouseholdsList.innerHTML = '';
          const hList = (govRes && govRes.households) || [];
          if (hList.length === 0) {
            const emptyLi = doc.createElement('li');
            emptyLi.className = 'member-card';
            emptyLi.textContent = '当前全站暂无已建立的共享家庭厨房。';
            adminHouseholdsList.appendChild(emptyLi);
          }
          for (let i = 0; i < hList.length; i += 1) {
            const hh = hList[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            const span = doc.createElement('span');
            span.textContent = hh.name + '（口令 ' + hh.joinCode + ' · ' + String(hh.memberCount) + ' 人）';
            li.appendChild(span);
            if (isSuper) {
              let hhArmed = false;
              const disBtn = doc.createElement('button');
              disBtn.type = 'button';
              disBtn.className = 'mini-btn';
              disBtn.textContent = '解散空间';
              disBtn.addEventListener('click', async function () {
                if (!hhArmed) {
                  hhArmed = true;
                  disBtn.textContent = '确认解散？';
                  return;
                }
                await apiFetch('/api/admin/households/' + encodeURIComponent(hh.id), { method: 'DELETE' });
                showBannerMessage(adminActionMsg, '已解散家庭厨房空间：' + hh.name);
                refreshAdminConsole();
              });
              li.appendChild(disBtn);
            }
            adminHouseholdsList.appendChild(li);
          }
        }

        if (adminAuditList) {
          adminAuditList.innerHTML = '';
          const logs = statsRes.recentAuditLogs || [];
          for (let i = 0; i < logs.slice(0, 20).length; i += 1) {
            const lg = logs[i];
            const li = doc.createElement('li');
            li.className = 'member-card';
            li.textContent = lg.createdAt.slice(0, 19).replace('T', ' ') + ' ｜ ' + lg.actor + ' → ' + lg.action + ' (' + lg.targetId + ')';
            adminAuditList.appendChild(li);
          }
        }
      } catch (err) {
        showBannerMessage(adminActionMsg, err.message);
      }
    }

    if (adminRefreshBtn) adminRefreshBtn.addEventListener('click', refreshAdminConsole);

    if (adminBackupCreateBtn) {
      adminBackupCreateBtn.addEventListener('click', async function () {
        try {
          const res = await apiFetch('/api/admin/backups', { method: 'POST' });
          showBannerMessage(
            adminActionMsg,
            '一致性备份已生成：' + res.backup.archiveName + '（SHA-256: ' + res.backup.archiveSha256.slice(0, 16) + '…）'
          );
          refreshAdminConsole();
        } catch (err) {
          showBannerMessage(adminActionMsg, err.message);
        }
      });
    }

    if (adminCreateUserForm) {
      adminCreateUserForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        try {
          const uname = /** @type {HTMLInputElement} */ (doc.getElementById('admin-new-username')).value.trim();
          const roleVal = /** @type {HTMLSelectElement} */ (doc.getElementById('admin-new-role')).value;
          const pwVal = /** @type {HTMLInputElement} */ (doc.getElementById('admin-new-password')).value;
          const res = await apiFetch('/api/admin/users', {
            method: 'POST',
            json: { username: uname, displayName: uname, role: roleVal, password: pwVal }
          });
          if (typeof adminCreateUserForm.reset === 'function') adminCreateUserForm.reset();
          if (adminCreateUserWrap) adminCreateUserWrap.open = false;
          showBannerMessage(adminActionMsg, '已直接开通账号 @' + res.user.username + '（' + roleLabelOf(res.user.role, false) + '）。');
          refreshAdminConsole();
        } catch (err) {
          showBannerMessage(adminActionMsg, err.message);
        }
      });
    }

    if (adminInviteForm) {
      adminInviteForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        try {
          const res = await apiFetch('/api/admin/invites', {
            method: 'POST',
            json: {
              targetRole: /** @type {HTMLSelectElement} */ (doc.getElementById('admin-invite-role')).value,
              maxUses: Number(/** @type {HTMLInputElement} */ (doc.getElementById('admin-invite-uses')).value || 1),
              expiresDays: Number(/** @type {HTMLInputElement} */ (doc.getElementById('admin-invite-days')).value || 30),
              count: Number(/** @type {HTMLInputElement} */ (doc.getElementById('admin-invite-count')).value || 1),
              note: /** @type {HTMLInputElement} */ (doc.getElementById('admin-invite-note')).value.trim()
            }
          });
          showBannerMessage(adminActionMsg, '已签发新邀请码：' + res.codes.join('、'));
          refreshAdminConsole();
        } catch (err) {
          showBannerMessage(adminActionMsg, err.message);
        }
      });
    }

    if (adminRecipeForm) {
      adminRecipeForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        try {
          const id = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-id')).value.trim();
          const name = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-name')).value.trim();
          const cuisine = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-cuisine')).value.trim() || '家常';
          const minutes = Number(/** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-minutes')).value || 25);
          const videoUrl = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-video')).value.trim();
          const ingText = /** @type {HTMLTextAreaElement} */ (doc.getElementById('admin-rec-ingredients')).value;
          const stepText = /** @type {HTMLTextAreaElement} */ (doc.getElementById('admin-rec-steps')).value;
          const isOverride = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-override')).checked;
          const isPublished = /** @type {HTMLInputElement} */ (doc.getElementById('admin-rec-published')).checked;

          const ingredients = parseAdminIngredientsText(ingText);
          const steps = stepText.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
          const recObj = {
            id: id,
            name: name,
            cuisine: cuisine,
            region: cuisine,
            categories: ['家常菜'],
            meals: ['午餐', '晚餐'],
            minutes: minutes,
            difficulty: '家常',
            servings: 2,
            ingredients: ingredients,
            steps: steps
          };
          const vidObj = videoUrl ? { url: videoUrl, title: name + ' 教学视频', author: '管理员补充' } : {};
          await apiFetch('/api/admin/recipes', {
            method: 'POST',
            json: { recipe: recObj, video: vidObj, isOverride: isOverride, isPublished: isPublished }
          });
          const customData = await apiFetch('/api/recipes/custom');
          if (coreApp) coreApp.applyCustomCatalog(customData);
          showBannerMessage(adminActionMsg, '菜谱「' + name + '」已保存并即时生效。');
          refreshAdminConsole();
        } catch (err) {
          showBannerMessage(adminActionMsg, err.message);
        }
      });
    }

    // ==================== 与核心食单引擎联动与启动探测 ====================

    // 首次点红心收藏时的不打扰「留住入口」轻提示
    const BOOKMARK_NUDGE_KEY = 'renjian_nudge_dismissed_v1';
    let lastKnownFavCount = coreApp
      ? Object.keys((coreApp.getState().userState && coreApp.getState().userState.favorites) || {}).length
      : 0;

    function maybeShowBookmarkNudge() {
      if (!bookmarkNudgeBar || !bookmarkNudgeText || !coreApp) return;
      const curFavs = Object.keys((coreApp.getState().userState && coreApp.getState().userState.favorites) || {}).length;
      const grewFromZero = lastKnownFavCount === 0 && curFavs > 0;
      lastKnownFavCount = curFavs;
      if (!grewFromZero) return;
      try {
        if (win && win.localStorage && win.localStorage.getItem(BOOKMARK_NUDGE_KEY) === '1') return;
      } catch (_e) {}
      const isStandalone = Boolean(
        win && win.matchMedia && win.matchMedia('(display-mode: standalone)').matches
      );
      if (isStandalone) return;
      const envInfo = detectInstallEnvironment({
        userAgent: win && win.navigator ? win.navigator.userAgent : '',
        protocol: protocol,
        isStandalone: false,
        hasPrompt: Boolean(deferredInstallPrompt)
      });
      if (envInfo.mode === 'installed' || envInfo.mode === 'file') return;
      if (envInfo.mode === 'wechat') {
        bookmarkNudgeText.textContent = '已收入心头好 · 点右上角「··· → 浮窗 / 收藏」，下次做菜一秒找回。';
        if (bookmarkNudgeInstallBtn) bookmarkNudgeInstallBtn.hidden = true;
      } else if (envInfo.mode === 'ios') {
        bookmarkNudgeText.textContent = '已收入心头好 · 点底部「分享 → 添加到主屏幕」，手机桌面生成「有味」图标。';
        if (bookmarkNudgeInstallBtn) bookmarkNudgeInstallBtn.hidden = true;
      } else if (envInfo.mode === 'prompt') {
        bookmarkNudgeText.textContent = '已收入心头好 · 把「人间有味」放到手机/电脑桌面，下次做菜点开即用。';
        if (bookmarkNudgeInstallBtn) bookmarkNudgeInstallBtn.hidden = false;
      } else {
        bookmarkNudgeText.textContent = '已收入心头好 · 可通过浏览器菜单「添加到主屏幕 / 收藏书签」，下次做菜一秒打开。';
        if (bookmarkNudgeInstallBtn) bookmarkNudgeInstallBtn.hidden = true;
      }
      bookmarkNudgeBar.hidden = false;
    }

    if (bookmarkNudgeCloseBtn && bookmarkNudgeBar) {
      bookmarkNudgeCloseBtn.addEventListener('click', function () {
        bookmarkNudgeBar.hidden = true;
        try {
          if (win && win.localStorage) win.localStorage.setItem(BOOKMARK_NUDGE_KEY, '1');
        } catch (_e) {}
      });
    }
    if (bookmarkNudgeInstallBtn) {
      bookmarkNudgeInstallBtn.addEventListener('click', function () {
        if (bookmarkNudgeBar) bookmarkNudgeBar.hidden = true;
        try {
          if (win && win.localStorage) win.localStorage.setItem(BOOKMARK_NUDGE_KEY, '1');
        } catch (_e) {}
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          deferredInstallPrompt = null;
        }
      });
    }

    if (coreApp && typeof coreApp.onStateChange === 'function') {
      coreApp.onStateChange(function (ev) {
        if (ev.kind === 'detailOpen') {
          renderDishStepTimers(ev.payload ? ev.payload.recipe : null);
          applyBigFontState();
        } else if (ev.kind === 'adminTabOpen') {
          refreshAdminConsole();
        } else if (ev.kind === 'journalDelete' && ev.payload && ev.payload.deletedId) {
          pendingDeletedJournalIds.push(ev.payload.deletedId);
          populateCloudShareJournalSelect();
          scheduleAutoCloudSync();
        } else if (ev.kind === 'journalUpsert' || ev.kind === 'userState' || ev.kind === 'backupRestore') {
          if (ev.kind === 'userState') {
            maybeShowBookmarkNudge();
          }
          populateCloudShareJournalSelect();
          scheduleAutoCloudSync();
        }
      });
    }

    // 监听家庭面板与排餐面板操作，自动刷新菜篮子勾选状态并在家庭共享模式下同步
    const panelPlannerEl = doc.getElementById('panel-planner');
    const panelFamilyEl = doc.getElementById('panel-family');
    if (panelPlannerEl) {
      panelPlannerEl.addEventListener('click', function () {
        if (win && typeof win.setTimeout === 'function') {
          win.setTimeout(function () {
            decorateGeneratedShoppingItems();
            scheduleAutoCloudSync();
          }, 30);
        }
      });
    }
    if (panelFamilyEl) {
      panelFamilyEl.addEventListener('submit', function () {
        scheduleAutoCloudSync();
      });
    }

    function checkHashForFriendShare() {
      if (!win || !win.location) return;
      const rawHash = win.location.hash || '';
      const shToken = parseShareHash(rawHash);
      if (shToken && serverReachable) {
        openFriendShareViewer(shToken, '');
        return;
      }
      const invCode = parseInviteHash(rawHash);
      if (invCode && !currentUser) {
        pendingAdminEntry = false;
        openAccountModal({ intentAdmin: false });
        setGuestAuthMode('register');
        if (regInviteCodeInput) {
          regInviteCodeInput.value = invCode;
          checkInviteCodeHint(invCode);
        }
        const regUserEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('reg-username'));
        if (regUserEl && typeof regUserEl.focus === 'function') {
          regUserEl.focus();
        }
      }
    }

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('hashchange', checkHashForFriendShare);
    }

    async function bootstrapServerConnection() {
      renderBasketCollab();
      populateCloudShareJournalSelect();
      if (!isHttpOrigin || !fetchFn) {
        updateIdentityBar(0);
        return;
      }
      try {
        const [meRes, customRes] = await Promise.all([
          apiFetch('/api/auth/me'),
          apiFetch('/api/recipes/custom').catch(function () { return null; })
        ]);
        serverReachable = true;
        if (customRes && coreApp) {
          coreApp.applyCustomCatalog(customRes);
        }
        if (meRes && meRes.authenticated && meRes.user) {
          currentUser = meRes.user;
          updateIdentityBar(meRes.receivedSharesCount || 0);
          try {
            await refreshFamilyWorkspace();
            await pullCloudSync();
            await refreshCloudShares();
            updateIdentityBar(meRes.receivedSharesCount || 0);
          } catch (_syncErr) {
            if (coreApp && typeof coreApp.setRuntimeStatus === 'function') {
              coreApp.setRuntimeStatus({ cloudSyncState: 'failed' });
            }
          }
        } else {
          currentUser = null;
          currentHousehold = null;
          updateIdentityBar(0);
        }
        checkHashForFriendShare();
      } catch (_err) {
        serverReachable = false;
        updateIdentityBar(0);
      }
    }

    const readyPromise = bootstrapServerConnection();

    return {
      ready: readyPromise,
      extractStepTimers: extractStepTimers,
      startKitchenTimer: startKitchenTimer,
      toggleWakeLock: toggleWakeLock,
      getTimerSnapshot: function () { return timerStore.tick(); },
      getCurrentUser: function () { return currentUser; },
      getCurrentHousehold: function () { return currentHousehold; },
      pushAndMergeCloudSync: pushAndMergeCloudSync,
      pullCloudSync: pullCloudSync,
      openFriendShareViewer: openFriendShareViewer
    };
  }

  return {
    KITCHEN_PREFS_KEY: KITCHEN_PREFS_KEY,
    extractStepTimers: extractStepTimers,
    formatCountdown: formatCountdown,
    createKitchenTimerStore: createKitchenTimerStore,
    detectInstallEnvironment: detectInstallEnvironment,
    parseShareHash: parseShareHash,
    parseInviteHash: parseInviteHash,
    buildInviteShareUrl: buildInviteShareUrl,
    encodeQrMatrix: encodeQrMatrix,
    parseAdminIngredientsText: parseAdminIngredientsText,
    formatBytes: formatBytes,
    initCloudExtension: initCloudExtension
  };
});
