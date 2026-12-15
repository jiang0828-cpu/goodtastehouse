(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ZiweiApp = api;
    if (root.document && typeof root.document.getElementById === 'function') {
      const boot = function () {
        if (root.document.getElementById('app-root') && !root.ziweiAppInstance) {
          root.ziweiAppInstance = api.initApp({
            win: root,
            doc: root.document
          });
        }
      };
      if (root.document.readyState === 'loading') {
        root.document.addEventListener('DOMContentLoaded', boot, { once: true });
      } else {
        boot();
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  /**
   * @typedef {[string, (number|string), string]} IngredientTuple
   */

  /**
   * @typedef {Object} NormalizedRecipe
   * @property {string} id - 唯一菜谱标识
   * @property {string} name - 菜品名称
   * @property {string[]} aliases - 别名列表
   * @property {string} cuisine - 所属菜系
   * @property {string} region - 地域来源
   * @property {string[]} meals - 适餐时段（早餐/午餐/晚餐）
   * @property {number|null} minutes - 烹调耗时（分钟）
   * @property {string} difficulty - 难度标签
   * @property {number} servings - 默认基准人数
   * @property {IngredientTuple[]} ingredients - 食材三元组列表
   * @property {string[]} steps - 分步做法
   * @property {string} origin - 菜品渊源
   * @property {string} pairing - 佐餐吃法
   * @property {string} tip - 关键提示
   * @property {string} source - 食谱来源地址或文本
   */

  /**
   * @typedef {Object} NormalizedVideo
   * @property {string} url - 原站视频有效地址
   * @property {string} title - 视频标题
   * @property {string} cover - 封面图片地址或本地相对路径
   * @property {string} author - 作者或平台
   * @property {string} bvid - B站 BV 号（无则为空字符串）
   */

  /**
   * @typedef {Object} FilterCriteria
   * @property {string} [query] - 搜索词（支持空格/逗号分隔多食材与同义词）
   * @property {string} [cuisine] - 菜系筛选（'' | '鲁菜' | '川菜' | '粤菜' | '苏菜'）
   * @property {string} [meal] - 三餐筛选（'' | '早餐' | '午餐' | '晚餐'）
   * @property {boolean} [favoritesOnly] - 是否只看收藏
   * @property {'default'|'time-asc'|'time-desc'} [sortBy] - 排序模式
   */

  /**
   * @typedef {Object} UserState
   * @property {Record<string, boolean>} favorites - 收藏菜谱映射
   * @property {Record<string, number>} ratings - 个人五星评分映射（1-5）
   * @property {Record<string, number[]>} checkedSteps - 已勾选步骤下标列表
   */

  /**
   * @typedef {Object} ScaledIngredient
   * @property {string} name - 食材名
   * @property {number|string} amount - 换算后的数值或原始文本
   * @property {string} displayAmount - 格式化后的用量字符串
   * @property {string} unit - 单位
   * @property {string} text - 组合展示文本（如 "450 克"）
   */

  /**
   * @typedef {Object} StorageLike
   * @property {function(string): (string|null)} getItem - 读取键值
   * @property {function(string, string): void} setItem - 写入键值
   * @property {function(string): void} [removeItem] - 删除键值
   */

  const STORAGE_KEY = 'ziwei_gourmet_state_v1';
  const MIN_SERVINGS = 1;
  const MAX_SERVINGS = 20;

  const RATING_CAPTIONS = {
    0: '未评分',
    1: '1 星 · 偶尔尝鲜',
    2: '2 星 · 尚可一试',
    3: '3 星 · 家常顺口',
    4: '4 星 · 常做佳肴',
    5: '5 星 · 传家拿手'
  };

  /** @type {string[][]} */
  const SYNONYM_GROUPS = [
    ['番茄', '西红柿'],
    ['土豆', '马铃薯', '洋芋', '山药蛋'],
    ['红薯', '地瓜', '番薯', '山芋'],
    ['山药', '淮山', '怀山药', '铁棍山药'],
    ['芋头', '芋艿', '香芋'],
    ['玉米', '苞米', '玉蜀黍'],
    ['花生', '花生米', '落花生'],
    ['毛豆', '青豆', '枝豆'],
    ['四季豆', '芸豆', '扁豆', '豆角'],
    ['豇豆', '长豆角'],
    ['黄瓜', '青瓜', '胡瓜'],
    ['西葫芦', '角瓜', '茭瓜'],
    ['丝瓜', '水瓜', '胜瓜'],
    ['苦瓜', '凉瓜'],
    ['南瓜', '倭瓜', '金瓜'],
    ['冬瓜', '白瓜'],
    ['茄子', '落苏', '紫茄'],
    ['青椒', '柿子椒', '甜椒', '灯笼椒', '菜椒'],
    ['辣椒', '海椒', '辣子', '红椒', '小米辣', '朝天椒', '二荆条', '干辣椒'],
    ['花椒', '麻椒', '藤椒', '花椒粉', '花椒粒'],
    ['香菜', '芫荽'],
    ['小葱', '香葱', '青葱', '葱花', '细香葱'],
    ['大葱', '京葱', '葱段', '葱白'],
    ['大蒜', '蒜', '蒜瓣', '蒜末', '蒜蓉'],
    ['生姜', '姜', '老姜', '仔姜', '姜片', '姜丝', '姜末'],
    ['芹菜', '香芹', '西芹'],
    ['上海青', '小油菜', '青菜', '小白菜', '油菜', '青江菜', '菜心'],
    ['包菜', '卷心菜', '圆白菜', '甘蓝', '莲花白', '洋白菜'],
    ['白菜', '大白菜', '黄芽白', '娃娃菜'],
    ['花菜', '菜花', '花椰菜'],
    ['西兰花', '青花菜', '绿花椰'],
    ['空心菜', '蕹菜', '通菜', '竹叶菜'],
    ['莴笋', '莴苣', '青笋'],
    ['竹笋', '冬笋', '春笋', '鲜笋'],
    ['茭白', '高笋'],
    ['莲藕', '藕'],
    ['荸荠', '马蹄'],
    ['木耳', '黑木耳', '云耳'],
    ['香菇', '冬菇', '花菇'],
    ['金针菇', '金菇'],
    ['豆腐', '嫩豆腐', '老豆腐', '南豆腐', '北豆腐', '水豆腐', '内酯豆腐'],
    ['豆干', '豆腐干', '香干'],
    ['腐竹', '豆筋'],
    ['鸡蛋', '鸡子', '土鸡蛋', '鲜蛋', '鸡卵', '鸡蛋液', '蛋液', '蛋清', '蛋白', '蛋黄'],
    ['肉馅', '肉末', '肉糜', '绞肉'],
    ['皮蛋', '松花蛋', '变蛋'],
    ['咸鸭蛋', '咸蛋'],
    ['五花肉', '猪五花', '三层肉'],
    ['排骨', '猪排骨', '肋排', '小排'],
    ['猪蹄', '猪手', '猪脚'],
    ['里脊', '猪里脊', '猪柳'],
    ['牛柳', '牛里脊'],
    ['鳜鱼', '桂鱼'],
    ['巴沙鱼', '龙利鱼'],
    ['生抽', '酱油', '味极鲜'],
    ['老抽', '红烧酱油'],
    ['料酒', '黄酒', '绍兴酒', '花雕', '花雕酒'],
    ['香醋', '陈醋', '米醋', '镇江香醋', '白醋', '醋'],
    ['白糖', '白砂糖', '绵白糖', '冰糖', '糖'],
    ['淀粉', '生粉', '玉米淀粉', '水淀粉', '土豆淀粉', '芡粉'],
    ['豆瓣酱', '郫县豆瓣', '郫县豆瓣酱', '红油豆瓣'],
    ['香油', '芝麻油', '麻油'],
    ['馒头', '馍'],
    ['早餐', '早饭', '早点'],
    ['午餐', '午饭', '中餐', '中饭'],
    ['晚餐', '晚饭', '夜饭']
  ];

  /** @type {Record<string, string[]>} */
  const CATEGORY_EXPANSIONS = {
    '猪肉': ['猪肉', '五花肉', '里脊', '梅花肉', '排骨', '肋排', '肉末', '肉馅', '肉丝', '肉片', '猪蹄', '猪手', '猪后腿', '猪前腿', '肉糜', '二刀肉', '熟叉烧', '熟焖肉'],
    '肉末': ['肉末', '猪肉末', '牛肉末', '肉糜'],
    '牛肉': ['牛肉', '牛腩', '牛里脊', '牛柳', '牛腱', '肥牛', '牛肉末'],
    '羊肉': ['羊肉', '羊排', '羊腿', '肥羊', '羔羊肉'],
    '鸡肉': ['鸡肉', '鸡腿', '鸡全腿', '鸡翅', '鸡胸', '鸡丁', '鸡块', '三黄鸡', '土鸡', '仔鸡', '整鸡'],
    '鸭肉': ['鸭肉', '老鸭', '水鸭', '麻鸭', '鸭腿', '光鸭'],
    '虾': ['虾', '虾仁', '大虾', '鲜虾', '基围虾', '明虾', '对虾', '河虾', '青虾'],
    '鱼': ['鱼', '鳝', '鳗', '鲷'],
    '菌菇': ['香菇', '冬菇', '木耳', '金针菇', '杏鲍菇', '平菇', '口蘑', '茶树菇', '松茸']
  };

  const CUISINE_VARIANTS = {
    '鲁菜': ['鲁菜', '鲁', '山东', '胶东', '孔府'],
    '川菜': ['川菜', '川', '四川', '成都', '重庆', '渝'],
    '粤菜': ['粤菜', '粤', '广东', '广州', '顺德', '潮汕', '客家'],
    '苏菜': ['苏菜', '苏', '江苏', '淮扬', '淮扬菜', '金陵', '苏帮', '扬州', '南京', '苏州']
  };

  const MEAL_VARIANTS = {
    '早餐': ['早餐', '早', '早点', '早饭'],
    '午餐': ['午餐', '午', '中餐', '午饭'],
    '晚餐': ['晚餐', '晚', '晚饭', '夜宵']
  };

  /**
   * 转义 XML / HTML 特殊字符，防止 SVG 或文本注入。
   * @param {unknown} value - 待转义输入
   * @returns {string} 安全的转义字符串
   */
  function escapeXml(value) {
    const str = value == null ? '' : String(value);
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * 校验并清理外部网页链接，仅放行 http 与 https 协议。
   * @param {unknown} rawUrl - 原始链接字符串
   * @returns {string} 合法 http(s) URL；非法时返回空字符串
   */
  function sanitizeExternalUrl(rawUrl) {
    if (typeof rawUrl !== 'string') {
      return '';
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return '';
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed;
      }
      return '';
    } catch (_err) {
      return '';
    }
  }

  /**
   * 校验图片资源路径，允许本地相对路径、http(s) 与安全 data:image/svg+xml，拒绝脚本协议。
   * @param {unknown} rawSrc - 原始封面地址或本地路径
   * @returns {string} 安全的图片路径；非法时返回空字符串
   */
  function sanitizeAssetSrc(rawSrc) {
    if (typeof rawSrc !== 'string') {
      return '';
    }
    const trimmed = rawSrc.trim();
    if (!trimmed || /[\u0000-\u001F]/.test(trimmed)) {
      return '';
    }
    const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
      const proto = schemeMatch[1].toLowerCase();
      if (proto === 'http' || proto === 'https') {
        return trimmed;
      }
      if (proto === 'data' && /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)[;,]/i.test(trimmed)) {
        return trimmed;
      }
      return '';
    }
    return trimmed;
  }

  /**
   * 从 BV 字符串或 B 站视频链接中提取标准 12 位 BV 号。
   * @param {unknown} bvidOrUrl - BV 号或原站视频地址
   * @returns {string} 规范化的 BV 号（如 "BV1xx411c7mD"），无效时返回空字符串
   */
  function extractBvid(bvidOrUrl) {
    if (typeof bvidOrUrl !== 'string') {
      return '';
    }
    const trimmed = bvidOrUrl.trim();
    if (!trimmed) {
      return '';
    }
    const directMatch = trimmed.match(/^BV([0-9A-Za-z]{10})$/i);
    if (directMatch) {
      return 'BV' + directMatch[1];
    }
    if (/^https?:\/\/[^/]*bilibili\.com\//i.test(trimmed)) {
      const urlMatch = trimmed.match(/\/(?:video\/)?(BV[0-9A-Za-z]{10})(?:[/?#]|$)/i);
      if (urlMatch) {
        return 'BV' + urlMatch[1].slice(2);
      }
    }
    return '';
  }

  /**
   * 生成本地 file:// 兼容的 https B 站嵌入式播放器地址（默认不自动播放、关闭弹幕）。
   * @param {Partial<NormalizedVideo>|null|undefined} video - 视频信息对象
   * @returns {string} B 站嵌入播放器 URL；无有效 BV 号时返回空字符串
   */
  function buildBilibiliEmbedUrl(video) {
    if (!video || typeof video !== 'object') {
      return '';
    }
    const bvid = extractBvid(video.bvid) || extractBvid(video.url);
    if (!bvid) {
      return '';
    }
    return 'https://player.bilibili.com/player.html?bvid=' +
      encodeURIComponent(bvid) +
      '&page=1&high_quality=1&danmaku=0&autoplay=0';
  }

  /**
   * 规范化单条菜谱记录，过滤缺名或结构损坏的数据。
   * @param {unknown} raw - 原始菜谱项
   * @param {number} [index=0] - 数组下标（用于兜底生成唯一 ID）
   * @returns {NormalizedRecipe|null} 规范化后的菜谱对象；非法输入返回 null
   */
  function normalizeRecipe(raw, index) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const idx = typeof index === 'number' && Number.isFinite(index) ? index : 0;
    const obj = /** @type {Record<string, unknown>} */ (raw);
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) {
      return null;
    }
    const id = typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : 'recipe-' + String(idx + 1);

    const aliases = Array.isArray(obj.aliases)
      ? obj.aliases
          .filter(function (a) { return typeof a === 'string' && a.trim().length > 0; })
          .map(function (a) { return String(a).trim(); })
      : [];

    const cuisine = typeof obj.cuisine === 'string' ? obj.cuisine.trim() : '';
    const region = typeof obj.region === 'string' ? obj.region.trim() : '';
    const meals = Array.isArray(obj.meals)
      ? obj.meals
          .filter(function (m) { return typeof m === 'string' && m.trim().length > 0; })
          .map(function (m) { return String(m).trim(); })
      : [];

    let minutes = null;
    if (obj.minutes !== null && obj.minutes !== undefined && obj.minutes !== '') {
      const parsedMin = Number(obj.minutes);
      if (Number.isFinite(parsedMin) && parsedMin > 0) {
        minutes = Math.round(parsedMin * 10) / 10;
      }
    }

    const difficulty = typeof obj.difficulty === 'string' ? obj.difficulty.trim() : '';

    let servings = 2;
    if (obj.servings !== null && obj.servings !== undefined && obj.servings !== '') {
      const parsedServings = Number(obj.servings);
      if (Number.isFinite(parsedServings) && parsedServings > 0) {
        servings = Math.max(MIN_SERVINGS, Math.min(MAX_SERVINGS, Math.round(parsedServings)));
      }
    }

    /** @type {IngredientTuple[]} */
    const ingredients = [];
    if (Array.isArray(obj.ingredients)) {
      for (let i = 0; i < obj.ingredients.length; i += 1) {
        const entry = obj.ingredients[i];
        if (Array.isArray(entry)) {
          const ingName = entry[0] != null ? String(entry[0]).trim() : '';
          if (!ingName) {
            continue;
          }
          const rawAmt = entry[1];
          /** @type {number|string} */
          let amount = '';
          if (typeof rawAmt === 'number' && Number.isFinite(rawAmt) && rawAmt >= 0) {
            amount = rawAmt;
          } else if (typeof rawAmt === 'string') {
            const trimmedAmt = rawAmt.trim();
            if (/^\d+(?:\.\d+)?$/.test(trimmedAmt)) {
              amount = Number(trimmedAmt);
            } else {
              amount = trimmedAmt;
            }
          }
          const unit = entry[2] != null ? String(entry[2]).trim() : '';
          ingredients.push([ingName, amount, unit]);
        } else if (entry && typeof entry === 'object') {
          const rec = /** @type {Record<string, unknown>} */ (entry);
          const ingName = typeof rec.name === 'string' ? rec.name.trim() : '';
          if (!ingName) {
            continue;
          }
          const rawAmt = rec.amount;
          /** @type {number|string} */
          let amount = '';
          if (typeof rawAmt === 'number' && Number.isFinite(rawAmt) && rawAmt >= 0) {
            amount = rawAmt;
          } else if (typeof rawAmt === 'string') {
            amount = rawAmt.trim();
          }
          const unit = typeof rec.unit === 'string' ? rec.unit.trim() : '';
          ingredients.push([ingName, amount, unit]);
        }
      }
    }

    const steps = Array.isArray(obj.steps)
      ? obj.steps
          .filter(function (s) { return typeof s === 'string' && s.trim().length > 0; })
          .map(function (s) { return String(s).trim(); })
      : [];

    const origin = typeof obj.origin === 'string' ? obj.origin.trim() : '';
    const pairing = typeof obj.pairing === 'string' ? obj.pairing.trim() : '';
    const tip = typeof obj.tip === 'string' ? obj.tip.trim() : '';
    const source = typeof obj.source === 'string' ? obj.source.trim() : '';

    return {
      id: id,
      name: name,
      aliases: aliases,
      cuisine: cuisine,
      region: region,
      meals: meals,
      minutes: minutes,
      difficulty: difficulty,
      servings: servings,
      ingredients: ingredients,
      steps: steps,
      origin: origin,
      pairing: pairing,
      tip: tip,
      source: source
    };
  }

  /**
   * 规范化菜谱数组并确保每道菜拥有唯一 ID；无数据或异常类型时返回空数组。
   * @param {unknown} rawList - window.RECIPES 原始输入
   * @returns {NormalizedRecipe[]} 规范化后的菜谱数组
   */
  function normalizeRecipes(rawList) {
    if (!Array.isArray(rawList)) {
      return [];
    }
    /** @type {NormalizedRecipe[]} */
    const result = [];
    const seenIds = new Set();
    for (let i = 0; i < rawList.length; i += 1) {
      const normalized = normalizeRecipe(rawList[i], i);
      if (!normalized) {
        continue;
      }
      let uniqueId = normalized.id;
      if (seenIds.has(uniqueId)) {
        uniqueId = uniqueId + '-' + String(i + 1);
      }
      seenIds.add(uniqueId);
      normalized.id = uniqueId;
      result.push(normalized);
    }
    return result;
  }

  /**
   * 规范化以菜名为键的视频字典；过滤危险协议并自动补全可用的 B 站 BV 号。
   * @param {unknown} rawVideos - window.VIDEOS 原始字典
   * @returns {Record<string, NormalizedVideo>} 规范化后的视频映射表
   */
  function normalizeVideos(rawVideos) {
    /** @type {Record<string, NormalizedVideo>} */
    const map = {};
    if (!rawVideos || typeof rawVideos !== 'object' || Array.isArray(rawVideos)) {
      return map;
    }
    const entries = Object.entries(/** @type {Record<string, unknown>} */ (rawVideos));
    for (let i = 0; i < entries.length; i += 1) {
      const key = entries[i][0].trim();
      const val = entries[i][1];
      if (!key || !val || typeof val !== 'object' || Array.isArray(val)) {
        continue;
      }
      const item = /** @type {Record<string, unknown>} */ (val);
      const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
      const safeUrl = sanitizeExternalUrl(rawUrl);
      const bvid = extractBvid(item.bvid) || extractBvid(rawUrl);
      const fallbackUrl = bvid ? 'https://www.bilibili.com/video/' + bvid : '';
      map[key] = {
        url: safeUrl || fallbackUrl,
        title: typeof item.title === 'string' ? item.title.trim() : '',
        cover: sanitizeAssetSrc(item.cover),
        author: typeof item.author === 'string' ? item.author.trim() : '',
        bvid: bvid
      };
    }
    return map;
  }

  /**
   * 根据菜谱名称或别名匹配关联视频记录。
   * @param {NormalizedRecipe} recipe - 规范化菜谱
   * @param {Record<string, NormalizedVideo>} videosMap - 规范化视频字典
   * @returns {NormalizedVideo|null} 匹配的视频对象或 null
   */
  function resolveVideoForRecipe(recipe, videosMap) {
    if (!recipe || !videosMap || typeof videosMap !== 'object') {
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(videosMap, recipe.name)) {
      return videosMap[recipe.name];
    }
    for (let i = 0; i < recipe.aliases.length; i += 1) {
      const alias = recipe.aliases[i];
      if (Object.prototype.hasOwnProperty.call(videosMap, alias)) {
        return videosMap[alias];
      }
    }
    return null;
  }

  /**
   * 提取菜系单字印章文字（鲁/川/粤/苏，未知时取首字或“味”）。
   * @param {string} cuisine - 菜系名称
   * @returns {string} 单个汉字印章字符
   */
  function getCuisineSealChar(cuisine) {
    if (typeof cuisine !== 'string' || !cuisine.trim()) {
      return '味';
    }
    const text = cuisine.trim();
    if (text.includes('鲁')) return '鲁';
    if (text.includes('川') || text.includes('渝')) return '川';
    if (text.includes('粤') || text.includes('潮')) return '粤';
    if (text.includes('苏') || text.includes('淮')) return '苏';
    return text.charAt(0);
  }

  /**
   * 为缺图或破图菜品生成自绘中式美食杂志插画 SVG 字符串。
   * @param {Partial<NormalizedRecipe>|null|undefined} recipe - 菜谱信息
   * @returns {string} 完整的 SVG 标记文本
   */
  function createDishPlaceholderSvg(recipe) {
    const name = recipe && typeof recipe.name === 'string' && recipe.name.trim()
      ? recipe.name.trim().slice(0, 12)
      : '家常佳肴';
    const cuisine = recipe && typeof recipe.cuisine === 'string' ? recipe.cuisine.trim() : '';
    const region = recipe && typeof recipe.region === 'string' ? recipe.region.trim() : '';
    const sealChar = getCuisineSealChar(cuisine);
    const caption = [cuisine, region].filter(Boolean).join(' · ') || '四方家常风味';

    return [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" width="480" height="300">',
      '<defs>',
      '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
      '<stop offset="0%" stop-color="#F7F1E5"/>',
      '<stop offset="100%" stop-color="#EAE0CD"/>',
      '</linearGradient>',
      '</defs>',
      '<rect width="480" height="300" fill="url(#bg)"/>',
      '<rect x="14" y="14" width="452" height="272" fill="none" stroke="#CFC2AE" stroke-width="1.2"/>',
      '<rect x="19" y="19" width="442" height="262" fill="none" stroke="#DFD4C3" stroke-width="0.8"/>',
      '<g stroke="#B8A992" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.75">',
      '<path d="M214 96c-5-11 5-19 0-30"/>',
      '<path d="M240 90c-6-14 6-22 0-36"/>',
      '<path d="M266 96c-5-11 5-19 0-30"/>',
      '</g>',
      '<g stroke="#5C4D3C" stroke-linecap="round">',
      '<line x1="154" y1="114" x2="336" y2="101" stroke-width="3.2"/>',
      '<line x1="160" y1="122" x2="338" y2="110" stroke-width="2.8"/>',
      '</g>',
      '<ellipse cx="240" cy="132" rx="78" ry="18" fill="#FAF6EE" stroke="#3A342D" stroke-width="1.8"/>',
      '<ellipse cx="240" cy="134" rx="63" ry="11" fill="#EFE6D6" stroke="#C5B69E" stroke-width="1"/>',
      '<path d="M162 132c4 43 35 70 78 70s74-27 78-70" fill="#FAF6EE" stroke="#3A342D" stroke-width="1.8"/>',
      '<path d="M180 156c10-5 20 5 30 0s20 5 30 0 20 5 30 0 20 5 30 0" fill="none" stroke="#B8332A" stroke-width="1.4" opacity="0.76"/>',
      '<path d="M208 200h64v8c0 3-3 5-6 5h-52c-3 0-6-2-6-5z" fill="#EFE6D6" stroke="#3A342D" stroke-width="1.6"/>',
      '<g transform="translate(402, 34)">',
      '<rect width="34" height="34" rx="3" fill="#B8332A"/>',
      '<rect x="3" y="3" width="28" height="28" rx="1.5" fill="none" stroke="#FAF6EE" stroke-width="1"/>',
      '<text x="17" y="23" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="15" font-weight="700" fill="#FAF6EE">' + escapeXml(sealChar) + '</text>',
      '</g>',
      '<text x="240" y="242" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="20" font-weight="700" letter-spacing="2" fill="#1F1C18">' + escapeXml(name) + '</text>',
      '<text x="240" y="264" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="12" letter-spacing="3" fill="#766D61">' + escapeXml(caption) + '</text>',
      '</svg>'
    ].join('');
  }

  /**
   * 将自绘菜品插画编码为可直接赋给 img.src 的 Data URI。
   * @param {Partial<NormalizedRecipe>|null|undefined} recipe - 菜谱信息
   * @returns {string} data:image/svg+xml;charset=utf-8,... 格式 URI
   */
  function createDishPlaceholderDataUri(recipe) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(createDishPlaceholderSvg(recipe));
  }

  /**
   * 将用户查询字符串拆分为多词条，并为每个词条扩展同义词与食材上位分类。
   * @param {string} query - 用户输入的搜索串
   * @returns {string[][]} 二维数组：外层为 AND 词条组，内层为每个词条的 OR 同义词列表
   */
  function expandQueryTokens(query) {
    if (typeof query !== 'string') {
      return [];
    }
    const rawTokens = query
      .trim()
      .toLowerCase()
      .split(/[\s,，、;；+|/]+/)
      .flatMap(function (word) {
        return /^[葱姜蒜]{2,3}$/.test(word) ? Array.from(word) : [word];
      })
      .filter(Boolean);

    if (rawTokens.length === 0) {
      return [];
    }

    return rawTokens.map(function (token) {
      const expanded = new Set([token]);

      for (let i = 0; i < SYNONYM_GROUPS.length; i += 1) {
        const group = SYNONYM_GROUPS[i];
        const hit = group.some(function (term) {
          return term.toLowerCase() === token;
        });
        if (hit) {
          for (let j = 0; j < group.length; j += 1) {
            expanded.add(group[j].toLowerCase());
          }
        }
      }

      if (Object.prototype.hasOwnProperty.call(CATEGORY_EXPANSIONS, token)) {
        const subTerms = CATEGORY_EXPANSIONS[token];
        for (let k = 0; k < subTerms.length; k += 1) {
          expanded.add(subTerms[k].toLowerCase());
        }
      }

      return Array.from(expanded);
    });
  }

  /**
   * 判断菜谱所属菜系是否匹配目标菜系筛选值。
   * @param {string} recipeCuisine - 菜谱菜系字段
   * @param {string} targetCuisine - 选中的菜系（空串代表全部）
   * @returns {boolean} 是否命中
   */
  function matchesCuisine(recipeCuisine, targetCuisine) {
    if (!targetCuisine) {
      return true;
    }
    const rc = (recipeCuisine || '').trim();
    if (!rc) {
      return false;
    }
    if (rc === targetCuisine) {
      return true;
    }
    const variants = CUISINE_VARIANTS[targetCuisine];
    if (variants) {
      return variants.some(function (v) {
        return rc === v || rc.includes(v);
      });
    }
    return rc.includes(targetCuisine);
  }

  /**
   * 判断菜谱适餐列表是否匹配目标三餐筛选值。
   * @param {string[]} recipeMeals - 菜谱适餐列表
   * @param {string} targetMeal - 选中的餐次（空串代表全部）
   * @returns {boolean} 是否命中
   */
  function matchesMeal(recipeMeals, targetMeal) {
    if (!targetMeal) {
      return true;
    }
    if (!Array.isArray(recipeMeals) || recipeMeals.length === 0) {
      return false;
    }
    const variants = MEAL_VARIANTS[targetMeal] || [targetMeal];
    return recipeMeals.some(function (meal) {
      const m = (meal || '').trim();
      return variants.some(function (v) {
        return m === v || m.includes(v);
      });
    });
  }

  /**
   * 按搜索词（含同义词与多食材交集）、菜系、三餐、收藏夹和耗时排序过滤菜谱列表。
   * @param {NormalizedRecipe[]} recipes - 规范化菜谱数组
   * @param {FilterCriteria} [criteria] - 筛选与排序条件
   * @param {Partial<UserState>} [userState] - 用户收藏与评分状态
   * @returns {NormalizedRecipe[]} 过滤并排序后的菜谱新数组
   */
  function filterAndSortRecipes(recipes, criteria, userState) {
    if (!Array.isArray(recipes) || recipes.length === 0) {
      return [];
    }
    const opts = criteria && typeof criteria === 'object' ? criteria : {};
    const favMap = userState && userState.favorites && typeof userState.favorites === 'object'
      ? userState.favorites
      : {};
    const tokenGroups = expandQueryTokens(opts.query || '');
    const targetCuisine = typeof opts.cuisine === 'string' ? opts.cuisine.trim() : '';
    const targetMeal = typeof opts.meal === 'string' ? opts.meal.trim() : '';
    const favoritesOnly = Boolean(opts.favoritesOnly);
    const sortBy = opts.sortBy || 'default';

    const filtered = recipes.filter(function (recipe) {
      if (favoritesOnly && !favMap[recipe.id]) {
        return false;
      }
      if (!matchesCuisine(recipe.cuisine, targetCuisine)) {
        return false;
      }
      if (!matchesMeal(recipe.meals, targetMeal)) {
        return false;
      }
      if (tokenGroups.length > 0) {
        const ingredients = (recipe.ingredients || []).map(function (ing) { return ing[0]; });
        const searchFields = [
          recipe.name,
          recipe.cuisine,
          recipe.region,
          recipe.difficulty
        ]
          .concat(recipe.aliases || [])
          .concat(recipe.meals || [])
          .concat(ingredients)
          .filter(Boolean)
          .map(function (s) { return String(s).toLowerCase(); });

        const allMatched = tokenGroups.every(function (synonyms) {
          // 大类只检索实际用料，避免鱼香肉丝、蒸鱼豉油或牛里脊造成误匹配。
          const category = synonyms[0];
          if (['猪肉', '鱼', '虾', '鸡肉', '鸭肉', '牛肉', '羊肉'].includes(category)) {
            return ingredients.some(function (ingredient) {
              if (category === '猪肉' && /牛|羊|鸡|鸭|鱼|虾/.test(ingredient)) return false;
              if (category === '鱼' && /豉油|鱼露|鱼香|鱼胶/.test(ingredient)) return false;
              if (category === '虾' && /虾籽|虾酱|虾油/.test(ingredient)) return false;
              return synonyms.some(function (term) { return ingredient.includes(term); });
            });
          }
          return synonyms.some(function (term) {
            return searchFields.some(function (field) {
              return field.includes(term);
            });
          });
        });
        if (!allMatched) {
          return false;
        }
      }
      return true;
    });

    if (sortBy === 'time-asc' || sortBy === 'time-desc') {
      const indexed = filtered.map(function (item, index) {
        return { item: item, index: index };
      });
      indexed.sort(function (a, b) {
        const aValid = typeof a.item.minutes === 'number' && Number.isFinite(a.item.minutes);
        const bValid = typeof b.item.minutes === 'number' && Number.isFinite(b.item.minutes);
        if (!aValid && !bValid) return a.index - b.index;
        if (!aValid) return 1;
        if (!bValid) return -1;
        const diff = sortBy === 'time-asc'
          ? /** @type {number} */ (a.item.minutes) - /** @type {number} */ (b.item.minutes)
          : /** @type {number} */ (b.item.minutes) - /** @type {number} */ (a.item.minutes);
        return diff !== 0 ? diff : a.index - b.index;
      });
      return indexed.map(function (entry) { return entry.item; });
    }

    return filtered;
  }

  /**
   * 格式化食材换算数值，消除浮点误差并保留合理小数位。
   * @param {number|string} value - 换算后的用量
   * @returns {string} 适合界面展示的用量文本
   */
  function formatAmount(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return value == null ? '' : String(value).trim();
    }
    if (value === 0) {
      return '0';
    }
    let rounded = value >= 10
      ? Math.round(value * 10) / 10
      : Math.round(value * 100) / 100;
    if (value > 0 && rounded === 0) {
      rounded = Number(value.toPrecision(1));
    }
    return String(rounded);
  }

  /**
   * 按目标用餐人数线性换算食材清单用量，保留“适量/少许”等非数值描述。
   * @param {IngredientTuple[]} ingredients - 基准食材三元组列表
   * @param {number} baseServings - 菜谱原始基准人数（无效时按 2 人计）
   * @param {number} targetServings - 目标用餐人数（须大于 0）
   * @returns {ScaledIngredient[]} 换算后的食材明细数组
   * @throws {RangeError} 当 targetServings 不是大于 0 的有限数值时抛出
   */
  function scaleIngredients(ingredients, baseServings, targetServings) {
    if (typeof targetServings !== 'number' || !Number.isFinite(targetServings) || targetServings <= 0) {
      throw new RangeError('目标用餐人数必须为大于 0 的有效数字');
    }
    if (!Array.isArray(ingredients)) {
      return [];
    }
    const safeBase = typeof baseServings === 'number' && Number.isFinite(baseServings) && baseServings > 0
      ? baseServings
      : 2;
    const ratio = targetServings / safeBase;

    return ingredients.map(function (tuple) {
      const name = tuple[0] != null ? String(tuple[0]).trim() : '';
      const rawAmount = tuple[1];
      const unit = tuple[2] != null ? String(tuple[2]).trim() : '';

      if (typeof rawAmount === 'number' && Number.isFinite(rawAmount)) {
        const scaled = rawAmount * ratio;
        const display = formatAmount(scaled);
        return {
          name: name,
          amount: scaled,
          displayAmount: display,
          unit: unit,
          text: unit ? display + ' ' + unit : display
        };
      }

      const strAmount = rawAmount == null ? '' : String(rawAmount).trim();
      let combined = '';
      if (strAmount && unit) {
        combined = strAmount + ' ' + unit;
      } else {
        combined = strAmount || unit || '适量';
      }
      return {
        name: name,
        amount: strAmount,
        displayAmount: strAmount,
        unit: unit,
        text: combined
      };
    });
  }

  /**
   * 创建空白默认用户状态。
   * @returns {UserState} 初始化的用户状态对象
   */
  function createEmptyUserState() {
    return {
      favorites: {},
      ratings: {},
      checkedSteps: {}
    };
  }

  /**
   * 包装浏览器 localStorage 或自定义存储，遇到权限异常或配额满时自动退化到内存存储。
   * @param {StorageLike|null|undefined} rawStorage - 原始存储实例
   * @returns {StorageLike} 安全不抛错的存储适配器
   */
  function createSafeStorage(rawStorage) {
    /** @type {Record<string, string>} */
    const memoryFallback = {};
    let useMemory = !rawStorage || typeof rawStorage.getItem !== 'function' || typeof rawStorage.setItem !== 'function';

    return {
      getItem: function (key) {
        if (!useMemory && rawStorage) {
          try {
            return rawStorage.getItem(key);
          } catch (_err) {
            useMemory = true;
          }
        }
        return Object.prototype.hasOwnProperty.call(memoryFallback, key) ? memoryFallback[key] : null;
      },
      setItem: function (key, value) {
        const strVal = String(value);
        memoryFallback[key] = strVal;
        if (!useMemory && rawStorage) {
          try {
            rawStorage.setItem(key, strVal);
          } catch (_err) {
            useMemory = true;
          }
        }
      },
      removeItem: function (key) {
        delete memoryFallback[key];
        if (!useMemory && rawStorage && typeof rawStorage.removeItem === 'function') {
          try {
            rawStorage.removeItem(key);
          } catch (_err) {
            useMemory = true;
          }
        }
      }
    };
  }

  /**
   * 从本机存储加载并校验用户收藏、五星评分与步骤勾选进度；损坏 JSON 自动恢复为空状态。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @returns {UserState} 清洗后的用户状态
   */
  function loadUserState(storage) {
    const safe = createSafeStorage(storage);
    const rawText = safe.getItem(STORAGE_KEY);
    if (!rawText || typeof rawText !== 'string') {
      return createEmptyUserState();
    }
    try {
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return createEmptyUserState();
      }
      const state = createEmptyUserState();

      if (parsed.favorites && typeof parsed.favorites === 'object' && !Array.isArray(parsed.favorites)) {
        const favEntries = Object.entries(parsed.favorites);
        for (let i = 0; i < favEntries.length; i += 1) {
          const id = favEntries[i][0].trim();
          if (id && favEntries[i][1] === true) {
            state.favorites[id] = true;
          }
        }
      }

      if (parsed.ratings && typeof parsed.ratings === 'object' && !Array.isArray(parsed.ratings)) {
        const ratingEntries = Object.entries(parsed.ratings);
        for (let i = 0; i < ratingEntries.length; i += 1) {
          const id = ratingEntries[i][0].trim();
          const stars = Number(ratingEntries[i][1]);
          if (id && Number.isInteger(stars) && stars >= 1 && stars <= 5) {
            state.ratings[id] = stars;
          }
        }
      }

      if (parsed.checkedSteps && typeof parsed.checkedSteps === 'object' && !Array.isArray(parsed.checkedSteps)) {
        const stepEntries = Object.entries(parsed.checkedSteps);
        for (let i = 0; i < stepEntries.length; i += 1) {
          const id = stepEntries[i][0].trim();
          const list = stepEntries[i][1];
          if (id && Array.isArray(list)) {
            const validIdx = Array.from(new Set(
              list.filter(function (n) { return Number.isInteger(n) && n >= 0; })
            )).sort(function (a, b) { return a - b; });
            if (validIdx.length > 0) {
              state.checkedSteps[id] = validIdx;
            }
          }
        }
      }

      return state;
    } catch (_err) {
      return createEmptyUserState();
    }
  }

  /**
   * 将用户状态序列化保存到本机存储。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @param {UserState} state - 待保存的用户状态
   * @returns {boolean} 是否成功执行写入流程
   */
  function saveUserState(storage, state) {
    if (!state || typeof state !== 'object') {
      return false;
    }
    const safe = createSafeStorage(storage);
    safe.setItem(STORAGE_KEY, JSON.stringify({
      favorites: state.favorites || {},
      ratings: state.ratings || {},
      checkedSteps: state.checkedSteps || {}
    }));
    return true;
  }

  /**
   * 切换指定菜谱的收藏状态。
   * @param {UserState} state - 当前用户状态
   * @param {string} recipeId - 菜谱唯一 ID
   * @returns {{ state: UserState, favorited: boolean }} 更新后的状态与最新收藏布尔值
   * @throws {TypeError} 当 recipeId 为空或非字符串时抛出
   */
  function updateFavorite(state, recipeId) {
    if (typeof recipeId !== 'string' || !recipeId.trim()) {
      throw new TypeError('recipeId 必须为非空字符串');
    }
    const id = recipeId.trim();
    const nextFavorites = Object.assign({}, state.favorites);
    let favorited = false;
    if (nextFavorites[id]) {
      delete nextFavorites[id];
      favorited = false;
    } else {
      nextFavorites[id] = true;
      favorited = true;
    }
    return {
      state: {
        favorites: nextFavorites,
        ratings: Object.assign({}, state.ratings),
        checkedSteps: Object.assign({}, state.checkedSteps)
      },
      favorited: favorited
    };
  }

  /**
   * 设置或清除（传 0）指定菜谱的个人五星评分。
   * @param {UserState} state - 当前用户状态
   * @param {string} recipeId - 菜谱唯一 ID
   * @param {number} stars - 评分星级（0 表示清除，1-5 表示对应星级）
   * @returns {UserState} 更新后的用户状态
   * @throws {TypeError|RangeError} 当 recipeId 无效或 stars 超出 0-5 整数范围时抛出
   */
  function updateRating(state, recipeId, stars) {
    if (typeof recipeId !== 'string' || !recipeId.trim()) {
      throw new TypeError('recipeId 必须为非空字符串');
    }
    if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 0 || stars > 5) {
      throw new RangeError('评分星级必须为 0 到 5 之间的整数');
    }
    const id = recipeId.trim();
    const nextRatings = Object.assign({}, state.ratings);
    if (stars === 0) {
      delete nextRatings[id];
    } else {
      nextRatings[id] = stars;
    }
    return {
      favorites: Object.assign({}, state.favorites),
      ratings: nextRatings,
      checkedSteps: Object.assign({}, state.checkedSteps)
    };
  }

  /**
   * 切换指定菜谱某一步骤的完成勾选状态。
   * @param {UserState} state - 当前用户状态
   * @param {string} recipeId - 菜谱唯一 ID
   * @param {number} stepIndex - 步骤序号（从 0 开始）
   * @param {boolean} [forceChecked] - 可选强制指定勾选或取消
   * @returns {UserState} 更新后的用户状态
   * @throws {TypeError|RangeError} 当 recipeId 或 stepIndex 非法时抛出
   */
  function updateCheckedStep(state, recipeId, stepIndex, forceChecked) {
    if (typeof recipeId !== 'string' || !recipeId.trim()) {
      throw new TypeError('recipeId 必须为非空字符串');
    }
    if (typeof stepIndex !== 'number' || !Number.isInteger(stepIndex) || stepIndex < 0) {
      throw new RangeError('stepIndex 必须为非负整数');
    }
    const id = recipeId.trim();
    const nextStepsMap = Object.assign({}, state.checkedSteps);
    const currentSet = new Set(Array.isArray(nextStepsMap[id]) ? nextStepsMap[id] : []);
    const shouldCheck = typeof forceChecked === 'boolean' ? forceChecked : !currentSet.has(stepIndex);

    if (shouldCheck) {
      currentSet.add(stepIndex);
    } else {
      currentSet.delete(stepIndex);
    }

    const sorted = Array.from(currentSet).sort(function (a, b) { return a - b; });
    if (sorted.length > 0) {
      nextStepsMap[id] = sorted;
    } else {
      delete nextStepsMap[id];
    }

    return {
      favorites: Object.assign({}, state.favorites),
      ratings: Object.assign({}, state.ratings),
      checkedSteps: nextStepsMap
    };
  }

  /**
   * 清空指定菜谱已勾选的所有步骤进度。
   * @param {UserState} state - 当前用户状态
   * @param {string} recipeId - 菜谱唯一 ID
   * @returns {UserState} 更新后的用户状态
   */
  function clearCheckedSteps(state, recipeId) {
    if (typeof recipeId !== 'string' || !recipeId.trim()) {
      return state;
    }
    const nextStepsMap = Object.assign({}, state.checkedSteps);
    delete nextStepsMap[recipeId.trim()];
    return {
      favorites: Object.assign({}, state.favorites),
      ratings: Object.assign({}, state.ratings),
      checkedSteps: nextStepsMap
    };
  }

  /**
   * 为图片元素绑定封面源及破图自动回退自绘插画处理器。
   * @param {HTMLImageElement} imgEl - 目标 img 元素
   * @param {string} coverSrc - 首选封面地址
   * @param {NormalizedRecipe} recipe - 关联菜谱对象
   * @returns {void}
   */
  function bindDishCoverImage(imgEl, coverSrc, recipe) {
    const fallbackUri = createDishPlaceholderDataUri(recipe);
    imgEl.alt = recipe.name + '菜品图';
    imgEl.setAttribute('referrerpolicy', 'no-referrer');
    delete imgEl.dataset.fallbackApplied;

    const applyFallback = function () {
      if (imgEl.dataset.fallbackApplied === 'true') {
        return;
      }
      imgEl.dataset.fallbackApplied = 'true';
      imgEl.src = fallbackUri;
      if (imgEl.parentElement && imgEl.parentElement.classList) {
        imgEl.parentElement.classList.add('is-fallback-photo');
      }
    };

    imgEl.onerror = applyFallback;

    if (coverSrc) {
      if (imgEl.parentElement && imgEl.parentElement.classList) {
        imgEl.parentElement.classList.remove('is-fallback-photo');
      }
      imgEl.src = coverSrc;
    } else {
      applyFallback();
    }
  }

  /**
   * 初始化「滋味美食」前端界面交互与状态管理。
   * @param {Object} [options] - 启动配置项
   * @param {Window & typeof globalThis} [options.win] - 窗口对象（默认全局 window）
   * @param {Document} [options.doc] - 文档对象（默认全局 document）
   * @param {unknown} [options.recipes] - 可选注入菜谱数据（默认读取 win.RECIPES）
   * @param {unknown} [options.videos] - 可选注入视频字典（默认读取 win.VIDEOS）
   * @param {StorageLike} [options.storage] - 可选注入存储实现（默认读取 win.localStorage）
   * @returns {Object} 应用控制器实例，便于测试与外部驱动
   * @throws {Error} 当缺少有效 Document 对象时抛出
   */
  function initApp(options) {
    const opts = options || {};
    const win = opts.win || (typeof window !== 'undefined' ? window : undefined);
    const doc = opts.doc || (win && win.document ? win.document : undefined);
    if (!doc || typeof doc.getElementById !== 'function') {
      throw new Error('initApp 需要提供有效的 Document 实例');
    }

    const rawRecipes = opts.recipes !== undefined ? opts.recipes : (win ? win.RECIPES : undefined);
    const rawVideos = opts.videos !== undefined ? opts.videos : (win ? win.VIDEOS : undefined);

    let rawStorage = opts.storage;
    if (!rawStorage && win) {
      try {
        rawStorage = win.localStorage;
      } catch (_err) {
        rawStorage = undefined;
      }
    }
    const safeStorage = createSafeStorage(rawStorage);

    const recipes = normalizeRecipes(rawRecipes);
    const recipeById = new Map();
    for (let i = 0; i < recipes.length; i += 1) {
      recipeById.set(recipes[i].id, recipes[i]);
    }
    const videosMap = normalizeVideos(rawVideos);

    let userState = loadUserState(safeStorage);

    /** @type {Required<FilterCriteria>} */
    const criteria = {
      query: '',
      cuisine: '',
      meal: '',
      favoritesOnly: false,
      sortBy: 'default'
    };

    /** @type {string|null} */
    let activeRecipeId = null;
    let activeServings = 2;
    let activePlayerLoaded = false;
    /** @type {HTMLElement|null} */
    let lastTriggerElement = null;

    // 查询页面关键节点
    const searchInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('search-input'));
    const searchClearBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('search-clear-btn'));
    const cuisineGroup = doc.getElementById('cuisine-filters');
    const mealGroup = doc.getElementById('meal-filters');
    const resultCountEl = doc.getElementById('result-count');
    const favFilterBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('fav-filter-btn'));
    const favCountBadge = doc.getElementById('fav-count-badge');
    const sortTimeBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('sort-time-btn'));
    const resetFiltersBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('reset-filters-btn'));
    const recipeGrid = doc.getElementById('recipe-grid');
    const emptyState = doc.getElementById('empty-state');
    const emptyTitle = doc.getElementById('empty-title');
    const emptyDesc = doc.getElementById('empty-desc');
    const emptyResetBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('empty-reset-btn'));

    // 详情弹窗节点
    const detailModal = doc.getElementById('detail-modal');
    const modalDialog = doc.getElementById('modal-dialog');
    const modalScrollBody = doc.getElementById('modal-scroll-body');
    const modalCuisineSeal = doc.getElementById('modal-cuisine-seal');
    const modalCuisineText = doc.getElementById('modal-cuisine-text');
    const modalRegion = doc.getElementById('modal-region');
    const modalFavBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-fav-btn'));
    const modalCloseBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-close-btn'));
    const modalCoverImg = /** @type {HTMLImageElement|null} */ (doc.getElementById('modal-cover-img'));
    const modalTitle = doc.getElementById('modal-title');
    const modalAliases = doc.getElementById('modal-aliases');
    const modalMetaList = doc.getElementById('modal-meta-list');
    const modalRatingStars = doc.getElementById('modal-rating-stars');
    const modalRatingLabel = doc.getElementById('modal-rating-label');
    const modalRatingClear = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-rating-clear'));
    const servingsDecBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('servings-dec-btn'));
    const servingsValueEl = doc.getElementById('servings-value');
    const servingsIncBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('servings-inc-btn'));
    const servingsResetBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('servings-reset-btn'));
    const modalIngredients = doc.getElementById('modal-ingredients');
    const servingsNote = doc.getElementById('servings-note');
    const stepsProgressEl = doc.getElementById('steps-progress');
    const stepsResetBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('steps-reset-btn'));
    const modalSteps = doc.getElementById('modal-steps');
    const modalNotesGrid = doc.getElementById('modal-notes-grid');
    const modalTipBlock = doc.getElementById('modal-tip-block');
    const modalTip = doc.getElementById('modal-tip');
    const modalPairingBlock = doc.getElementById('modal-pairing-block');
    const modalPairing = doc.getElementById('modal-pairing');
    const modalOriginBlock = doc.getElementById('modal-origin-block');
    const modalOrigin = doc.getElementById('modal-origin');
    const modalVideoLink = /** @type {HTMLAnchorElement|null} */ (doc.getElementById('modal-video-link'));
    const modalVideoPreview = doc.getElementById('modal-video-preview');
    const modalVideoPlayer = doc.getElementById('modal-video-player');
    const videoJump = doc.getElementById('video-jump');
    const videoSection = doc.getElementById('modal-video-section');
    const videoHeading = doc.getElementById('video-heading');
    if (videoJump && videoSection && videoHeading) {
      videoJump.addEventListener('click', function () {
        videoHeading.focus({ preventScroll: true });
        videoSection.scrollIntoView({ block: 'start' });
      });
    }
    const modalSourceBlock = doc.getElementById('modal-source-block');
    const modalSourceContent = doc.getElementById('modal-source-content');

    function hasActiveFilters() {
      return Boolean(
        criteria.query.trim() ||
        criteria.cuisine ||
        criteria.meal ||
        criteria.favoritesOnly ||
        criteria.sortBy !== 'default'
      );
    }

    function countValidFavorites() {
      let count = 0;
      for (let i = 0; i < recipes.length; i += 1) {
        if (userState.favorites[recipes[i].id]) {
          count += 1;
        }
      }
      return count;
    }

    function persistState() {
      saveUserState(safeStorage, userState);
    }

    function syncToolbarControls(visibleCount) {
      if (searchInput && searchInput.value !== criteria.query) {
        searchInput.value = criteria.query;
      }
      if (searchClearBtn) {
        searchClearBtn.hidden = criteria.query.length === 0;
      }

      if (cuisineGroup) {
        const chips = cuisineGroup.querySelectorAll('[data-cuisine]');
        for (let i = 0; i < chips.length; i += 1) {
          const btn = chips[i];
          const val = btn.getAttribute('data-cuisine') || '';
          const active = val === criteria.cuisine;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }

      if (mealGroup) {
        const chips = mealGroup.querySelectorAll('[data-meal]');
        for (let i = 0; i < chips.length; i += 1) {
          const btn = chips[i];
          const val = btn.getAttribute('data-meal') || '';
          const active = val === criteria.meal;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }

      const favTotal = countValidFavorites();
      if (favCountBadge) {
        favCountBadge.textContent = String(favTotal);
      }
      if (favFilterBtn) {
        favFilterBtn.classList.toggle('is-active', criteria.favoritesOnly);
        favFilterBtn.setAttribute('aria-pressed', criteria.favoritesOnly ? 'true' : 'false');
        const glyph = favFilterBtn.querySelector('.fav-glyph');
        if (glyph) {
          glyph.textContent = criteria.favoritesOnly ? '♥' : '♡';
        }
      }

      if (sortTimeBtn) {
        sortTimeBtn.setAttribute('data-sort', criteria.sortBy);
        sortTimeBtn.classList.toggle('is-active', criteria.sortBy !== 'default');
        if (criteria.sortBy === 'time-asc') {
          sortTimeBtn.textContent = '耗时：由短到长 ↑';
        } else if (criteria.sortBy === 'time-desc') {
          sortTimeBtn.textContent = '耗时：由长到短 ↓';
        } else {
          sortTimeBtn.textContent = '按时间排序';
        }
      }

      const filtered = hasActiveFilters();
      if (resetFiltersBtn) {
        resetFiltersBtn.classList.toggle('has-active-filters', filtered);
      }

      if (resultCountEl) {
        if (recipes.length === 0) {
          resultCountEl.textContent = '当前共 0 道佳肴';
        } else if (filtered) {
          resultCountEl.textContent = '寻得 ' + String(visibleCount) + ' 道佳肴（共 ' + String(recipes.length) + ' 道）';
        } else {
          resultCountEl.textContent = '共收录 ' + String(recipes.length) + ' 道家常佳肴';
        }
      }
    }

    function createRecipeCardElement(recipe) {
      const video = resolveVideoForRecipe(recipe, videosMap);
      const isFav = Boolean(userState.favorites[recipe.id]);
      const rating = userState.ratings[recipe.id] || 0;

      const card = doc.createElement('article');
      card.className = 'recipe-card';
      card.setAttribute('role', 'listitem');
      card.setAttribute('data-recipe-id', recipe.id);

      const media = doc.createElement('div');
      media.className = 'card-media';

      const img = /** @type {HTMLImageElement} */ (doc.createElement('img'));
      img.className = 'card-photo';
      img.setAttribute('loading', 'lazy');
      bindDishCoverImage(img, video ? video.cover : '', recipe);
      media.appendChild(img);

      const badgeBar = doc.createElement('div');
      badgeBar.className = 'card-badge-bar';
      const cuisinePill = doc.createElement('span');
      cuisinePill.className = 'card-cuisine-pill';

      const sealSpan = doc.createElement('span');
      sealSpan.className = 'card-cuisine-seal';
      sealSpan.textContent = getCuisineSealChar(recipe.cuisine);
      cuisinePill.appendChild(sealSpan);

      const regionText = doc.createElement('span');
      regionText.textContent = [recipe.cuisine || '家常', recipe.region].filter(Boolean).join(' · ');
      cuisinePill.appendChild(regionText);
      badgeBar.appendChild(cuisinePill);
      media.appendChild(badgeBar);

      const favBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
      favBtn.type = 'button';
      favBtn.className = 'card-fav-btn' + (isFav ? ' is-favorited' : '');
      favBtn.setAttribute('data-fav-id', recipe.id);
      favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      favBtn.setAttribute('aria-label', (isFav ? '取消收藏 ' : '收藏 ') + recipe.name);
      favBtn.textContent = isFav ? '♥' : '♡';
      favBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        handleToggleFavorite(recipe.id);
      });
      media.appendChild(favBtn);
      card.appendChild(media);

      const body = doc.createElement('div');
      body.className = 'card-body';

      const headerLine = doc.createElement('div');
      headerLine.className = 'card-header-line';

      const openBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
      openBtn.type = 'button';
      openBtn.className = 'card-open-btn';
      openBtn.setAttribute('data-open-id', recipe.id);
      openBtn.textContent = recipe.name;
      openBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openDetail(recipe.id, openBtn);
      });
      headerLine.appendChild(openBtn);

      if (rating >= 1 && rating <= 5) {
        const ratingPill = doc.createElement('span');
        ratingPill.className = 'card-rating-pill';
        ratingPill.setAttribute('aria-label', '个人评分 ' + String(rating) + ' 星');
        ratingPill.textContent = '★ ' + String(rating) + '.0';
        headerLine.appendChild(ratingPill);
      }
      body.appendChild(headerLine);

      const metaLine = doc.createElement('div');
      metaLine.className = 'card-meta-line';

      const metaParts = [];
      if (recipe.minutes !== null) {
        metaParts.push(String(recipe.minutes) + ' 分钟');
      }
      if (recipe.difficulty) {
        metaParts.push(recipe.difficulty);
      }
      if (recipe.meals.length > 0) {
        metaParts.push(recipe.meals.join(' / '));
      }

      for (let i = 0; i < metaParts.length; i += 1) {
        const span = doc.createElement('span');
        if (i > 0) {
          span.className = 'card-meta-dot';
        }
        span.textContent = metaParts[i];
        metaLine.appendChild(span);
      }
      body.appendChild(metaLine);

      if (recipe.ingredients.length > 0) {
        const ingLine = doc.createElement('p');
        ingLine.className = 'card-ingredients-line';
        const topNames = recipe.ingredients.slice(0, 5).map(function (ing) { return ing[0]; });
        ingLine.textContent = '食材：' + topNames.join(' · ');
        body.appendChild(ingLine);
      }

      card.appendChild(body);
      card.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        if (target && typeof target.closest === 'function' && target.closest('.card-fav-btn')) {
          return;
        }
        openDetail(recipe.id, openBtn);
      });

      return card;
    }

    function renderGrid() {
      const visible = filterAndSortRecipes(recipes, criteria, userState);
      syncToolbarControls(visible.length);

      if (!recipeGrid) {
        return visible;
      }

      recipeGrid.innerHTML = '';

      if (visible.length === 0) {
        recipeGrid.hidden = true;
        if (emptyState) {
          emptyState.hidden = false;
        }
        if (recipes.length === 0) {
          if (emptyTitle) emptyTitle.textContent = '食单尚待载入';
          if (emptyDesc) emptyDesc.textContent = '当前尚未读取到菜谱数据，待食单就绪后即可检索四方家常风味。';
          if (emptyResetBtn) emptyResetBtn.hidden = true;
        } else {
          if (emptyTitle) emptyTitle.textContent = '未寻得相合佳肴';
          if (emptyDesc) emptyDesc.textContent = '未找到同时满足当前搜索词与筛选条件的菜品，不妨换个食材词或清空筛选。';
          if (emptyResetBtn) emptyResetBtn.hidden = !hasActiveFilters();
        }
        return visible;
      }

      recipeGrid.hidden = false;
      if (emptyState) {
        emptyState.hidden = true;
      }

      for (let i = 0; i < visible.length; i += 1) {
        recipeGrid.appendChild(createRecipeCardElement(visible[i]));
      }
      return visible;
    }

    function renderModalFavoriteState(recipe) {
      if (!modalFavBtn) return;
      const isFav = Boolean(userState.favorites[recipe.id]);
      modalFavBtn.classList.toggle('is-active', isFav);
      modalFavBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
      modalFavBtn.textContent = isFav ? '♥ 已收藏' : '♡ 收藏';
    }

    function renderModalRatingState(recipe) {
      const current = userState.ratings[recipe.id] || 0;
      if (modalRatingStars) {
        const btns = modalRatingStars.querySelectorAll('[data-star]');
        for (let i = 0; i < btns.length; i += 1) {
          const btn = btns[i];
          const val = Number(btn.getAttribute('data-star'));
          const lit = val <= current;
          btn.classList.toggle('is-lit', lit);
          btn.setAttribute('aria-pressed', val === current ? 'true' : 'false');
        }
      }
      if (modalRatingLabel) {
        modalRatingLabel.textContent = RATING_CAPTIONS[current] || RATING_CAPTIONS[0];
      }
      if (modalRatingClear) {
        modalRatingClear.hidden = current === 0;
      }
    }

    function renderModalIngredients(recipe) {
      if (servingsValueEl) {
        servingsValueEl.textContent = String(activeServings) + ' 人份';
      }
      if (servingsDecBtn) {
        servingsDecBtn.disabled = activeServings <= MIN_SERVINGS;
      }
      if (servingsIncBtn) {
        servingsIncBtn.disabled = activeServings >= MAX_SERVINGS;
      }
      if (servingsResetBtn) {
        servingsResetBtn.hidden = activeServings === recipe.servings;
      }
      if (servingsNote) {
        servingsNote.hidden = activeServings === recipe.servings;
      }
      if (!modalIngredients) {
        return;
      }
      modalIngredients.innerHTML = '';
      const scaled = scaleIngredients(recipe.ingredients, recipe.servings, activeServings);
      if (scaled.length === 0) {
        const emptyItem = doc.createElement('li');
        emptyItem.className = 'ingredient-row';
        emptyItem.textContent = '暂无食材明细';
        modalIngredients.appendChild(emptyItem);
        return;
      }
      for (let i = 0; i < scaled.length; i += 1) {
        const item = scaled[i];
        const li = doc.createElement('li');
        li.className = 'ingredient-row';

        const nameSpan = doc.createElement('span');
        nameSpan.className = 'ingredient-name';
        nameSpan.textContent = item.name;

        const amtSpan = doc.createElement('span');
        amtSpan.className = 'ingredient-amount';
        amtSpan.textContent = item.text;

        li.appendChild(nameSpan);
        li.appendChild(amtSpan);
        modalIngredients.appendChild(li);
      }
    }

    function renderModalSteps(recipe) {
      if (!modalSteps) {
        return;
      }
      modalSteps.innerHTML = '';
      const checkedList = userState.checkedSteps[recipe.id] || [];
      const checkedSet = new Set(checkedList);
      const total = recipe.steps.length;
      let validDoneCount = 0;

      for (let i = 0; i < total; i += 1) {
        if (checkedSet.has(i)) {
          validDoneCount += 1;
        }
      }

      if (stepsProgressEl) {
        stepsProgressEl.textContent = '已完成 ' + String(validDoneCount) + ' / ' + String(total) + ' 步';
      }
      if (stepsResetBtn) {
        stepsResetBtn.hidden = validDoneCount === 0;
      }

      if (total === 0) {
        const emptyStep = doc.createElement('li');
        emptyStep.className = 'step-item';
        const inner = doc.createElement('div');
        inner.className = 'step-label';
        inner.textContent = '暂无烹调步骤记录';
        emptyStep.appendChild(inner);
        modalSteps.appendChild(emptyStep);
        return;
      }

      for (let i = 0; i < total; i += 1) {
        const isDone = checkedSet.has(i);
        const li = doc.createElement('li');
        li.className = 'step-item' + (isDone ? ' is-done' : '');

        const label = doc.createElement('label');
        label.className = 'step-label';

        const checkbox = /** @type {HTMLInputElement} */ (doc.createElement('input'));
        checkbox.type = 'checkbox';
        checkbox.className = 'step-checkbox';
        checkbox.checked = isDone;
        checkbox.setAttribute('data-step-index', String(i));
        checkbox.addEventListener('change', function () {
          handleToggleStep(recipe.id, i, checkbox.checked);
        });

        const numSpan = doc.createElement('span');
        numSpan.className = 'step-num';
        numSpan.textContent = i + 1 < 10 ? '0' + String(i + 1) : String(i + 1);

        const textSpan = doc.createElement('span');
        textSpan.className = 'step-text';
        textSpan.textContent = recipe.steps[i];

        label.appendChild(checkbox);
        label.appendChild(numSpan);
        label.appendChild(textSpan);
        li.appendChild(label);
        modalSteps.appendChild(li);
      }
    }

    function unmountVideoPlayer() {
      activePlayerLoaded = false;
      if (modalVideoPlayer) {
        modalVideoPlayer.innerHTML = '';
        modalVideoPlayer.hidden = true;
      }
    }

    function mountBilibiliPlayer(recipe, video) {
      const embedUrl = buildBilibiliEmbedUrl(video);
      if (!embedUrl || !modalVideoPlayer) {
        return false;
      }
      modalVideoPlayer.innerHTML = '';

      const frameBox = doc.createElement('div');
      frameBox.className = 'bili-frame-box';

      const iframe = /** @type {HTMLIFrameElement} */ (doc.createElement('iframe'));
      iframe.className = 'bili-iframe';
      iframe.src = embedUrl;
      iframe.title = (video.title || recipe.name) + ' B站教学视频播放器';
      iframe.setAttribute('allowfullscreen', 'true');
      iframe.setAttribute('allow', 'fullscreen');
      iframe.setAttribute('scrolling', 'no');
      iframe.setAttribute('frameborder', '0');

      frameBox.appendChild(iframe);
      modalVideoPlayer.appendChild(frameBox);

      const hintRow = doc.createElement('p');
      hintRow.className = 'video-player-hint';
      hintRow.textContent = '如无法播放，请选「原站直达」或「搜同名视频」。';
      modalVideoPlayer.appendChild(hintRow);

      modalVideoPlayer.hidden = false;
      activePlayerLoaded = true;
      return true;
    }

    function renderModalVideo(recipe) {
      unmountVideoPlayer();
      const video = resolveVideoForRecipe(recipe, videosMap);
      if (videoJump) videoJump.hidden = !video;

      if (modalVideoLink) {
        if (video && video.url) {
          modalVideoLink.href = video.url;
          modalVideoLink.hidden = false;
        } else {
          modalVideoLink.removeAttribute('href');
          modalVideoLink.hidden = true;
        }
      }

      if (!modalVideoPreview) {
        return;
      }
      modalVideoPreview.innerHTML = '';

      if (!video) {
        const emptyNote = doc.createElement('p');
        emptyNote.className = 'video-empty-note';
        emptyNote.textContent = '暂未收录该菜品的配套教学视频。';
        modalVideoPreview.appendChild(emptyNote);
        return;
      }

      const card = doc.createElement('div');
      card.className = 'video-preview-card';

      const thumbWrap = doc.createElement('div');
      thumbWrap.className = 'video-thumb-wrap';
      const thumbImg = /** @type {HTMLImageElement} */ (doc.createElement('img'));
      thumbImg.className = 'video-thumb-img';
      bindDishCoverImage(thumbImg, video.cover, recipe);
      thumbWrap.appendChild(thumbImg);
      card.appendChild(thumbWrap);

      const info = doc.createElement('div');
      info.className = 'video-info';

      const vTitle = doc.createElement('h4');
      vTitle.className = 'video-title';
      vTitle.textContent = video.title || (recipe.name + ' 做法演示');
      info.appendChild(vTitle);

      if (video.author || video.bvid) {
        const vAuthor = doc.createElement('p');
        vAuthor.className = 'video-author';
        vAuthor.textContent = [
          video.author,
          video.bvid
        ].filter(Boolean).join(' · ');
        info.appendChild(vAuthor);
      }

      const actions = doc.createElement('div');
      actions.className = 'video-actions';

      const embedUrl = buildBilibiliEmbedUrl(video);
      if (embedUrl) {
        const loadBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        loadBtn.type = 'button';
        loadBtn.id = 'load-bili-player-btn';
        loadBtn.className = 'primary-btn';
        loadBtn.style.marginTop = '0';
        loadBtn.textContent = '加载 B 站视频';
        loadBtn.addEventListener('click', function () {
          if (!activePlayerLoaded) {
            mountBilibiliPlayer(recipe, video);
            if (modalVideoPlayer && modalVideoPlayer.scrollIntoView) {
              modalVideoPlayer.scrollIntoView({ block: 'nearest' });
            }
            loadBtn.textContent = '收起 B 站播放器';
          } else {
            unmountVideoPlayer();
            loadBtn.textContent = '加载 B 站视频';
          }
        });
        actions.appendChild(loadBtn);
      } else {
        const noBvHint = doc.createElement('span');
        noBvHint.className = 'video-author';
        noBvHint.textContent = '请用「原站直达」观看央视视频';
        actions.appendChild(noBvHint);
      }

      const backup = /** @type {HTMLAnchorElement} */ (doc.createElement('a'));
      backup.className = 'direct-link-btn';
      backup.href = 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(recipe.name + ' 做法');
      backup.target = '_blank';
      backup.rel = 'noopener noreferrer';
      backup.textContent = '搜同名视频 ↗';
      actions.appendChild(backup);

      info.appendChild(actions);
      card.appendChild(info);
      modalVideoPreview.appendChild(card);
    }

    function openDetail(recipeId, triggerEl) {
      const recipe = recipeById.get(recipeId);
      if (!recipe || !detailModal) {
        return false;
      }

      lastTriggerElement = triggerEl || /** @type {HTMLElement|null} */ (doc.activeElement) || null;
      activeRecipeId = recipe.id;
      activeServings = recipe.servings;

      const video = resolveVideoForRecipe(recipe, videosMap);

      if (modalCuisineSeal) modalCuisineSeal.textContent = getCuisineSealChar(recipe.cuisine);
      if (modalCuisineText) modalCuisineText.textContent = recipe.cuisine || '家常风味';
      if (modalRegion) modalRegion.textContent = recipe.region ? '· ' + recipe.region : '';

      renderModalFavoriteState(recipe);

      if (modalCoverImg) {
        bindDishCoverImage(modalCoverImg, video ? video.cover : '', recipe);
      }
      if (modalTitle) {
        modalTitle.textContent = recipe.name;
      }
      if (modalAliases) {
        if (recipe.aliases.length > 0) {
          modalAliases.textContent = '又名：' + recipe.aliases.join('、');
          modalAliases.hidden = false;
        } else {
          modalAliases.textContent = '';
          modalAliases.hidden = true;
        }
      }

      if (modalMetaList) {
        modalMetaList.innerHTML = '';
        const pills = [];
        if (recipe.minutes !== null) pills.push('耗时 ' + String(recipe.minutes) + ' 分钟');
        if (recipe.difficulty) pills.push('难度 · ' + recipe.difficulty);
        if (recipe.meals.length > 0) pills.push('适餐 · ' + recipe.meals.join(' / '));
        pills.push('基准 ' + String(recipe.servings) + ' 人份');
        for (let i = 0; i < pills.length; i += 1) {
          const span = doc.createElement('span');
          span.className = 'meta-pill';
          span.textContent = pills[i];
          modalMetaList.appendChild(span);
        }
      }

      renderModalRatingState(recipe);
      renderModalIngredients(recipe);
      renderModalSteps(recipe);

      const hasTip = Boolean(recipe.tip);
      const hasPairing = Boolean(recipe.pairing);
      const hasOrigin = Boolean(recipe.origin);
      if (modalTipBlock && modalTip) {
        modalTip.textContent = recipe.tip;
        modalTipBlock.hidden = !hasTip;
      }
      if (modalPairingBlock && modalPairing) {
        modalPairing.textContent = recipe.pairing;
        modalPairingBlock.hidden = !hasPairing;
      }
      if (modalOriginBlock && modalOrigin) {
        modalOrigin.textContent = recipe.origin;
        modalOriginBlock.hidden = !hasOrigin;
      }
      if (modalNotesGrid) {
        modalNotesGrid.hidden = !(hasTip || hasPairing || hasOrigin);
      }

      renderModalVideo(recipe);

      if (modalSourceBlock && modalSourceContent) {
        modalSourceContent.innerHTML = '';
        if (recipe.source) {
          const safeSourceUrl = sanitizeExternalUrl(recipe.source);
          if (safeSourceUrl) {
            const link = /** @type {HTMLAnchorElement} */ (doc.createElement('a'));
            link.href = safeSourceUrl;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = new URL(safeSourceUrl).hostname.replace(/^www\./, '') + ' ↗';
            modalSourceContent.appendChild(link);
          } else {
            modalSourceContent.textContent = recipe.source;
          }
          modalSourceBlock.hidden = false;
        } else {
          modalSourceBlock.hidden = true;
        }
      }

      detailModal.hidden = false;
      if (doc.body && doc.body.classList) {
        doc.body.classList.add('modal-open');
      }
      if (modalScrollBody) {
        modalScrollBody.scrollTop = 0;
      }
      if (modalCloseBtn && typeof modalCloseBtn.focus === 'function') {
        modalCloseBtn.focus();
      } else if (modalDialog && typeof modalDialog.focus === 'function') {
        modalDialog.focus();
      }

      return true;
    }

    function closeDetail() {
      if (!detailModal || detailModal.hidden) {
        return false;
      }
      unmountVideoPlayer();
      detailModal.hidden = true;
      activeRecipeId = null;

      if (doc.body && doc.body.classList) {
        doc.body.classList.remove('modal-open');
      }

      const toFocus = lastTriggerElement;
      lastTriggerElement = null;
      if (toFocus && typeof toFocus.focus === 'function') {
        if (toFocus.isConnected !== false) {
          toFocus.focus();
        }
      }
      return true;
    }

    function handleToggleFavorite(recipeId) {
      const updated = updateFavorite(userState, recipeId);
      userState = updated.state;
      persistState();
      renderGrid();
      if (activeRecipeId === recipeId) {
        const recipe = recipeById.get(recipeId);
        if (recipe) {
          renderModalFavoriteState(recipe);
        }
      }
      return updated.favorited;
    }

    function handleSetRating(recipeId, stars) {
      userState = updateRating(userState, recipeId, stars);
      persistState();
      renderGrid();
      if (activeRecipeId === recipeId) {
        const recipe = recipeById.get(recipeId);
        if (recipe) {
          renderModalRatingState(recipe);
        }
      }
    }

    function handleAdjustServings(nextServings) {
      if (!activeRecipeId) return;
      const recipe = recipeById.get(activeRecipeId);
      if (!recipe) return;
      const clamped = Math.max(MIN_SERVINGS, Math.min(MAX_SERVINGS, Math.round(nextServings)));
      activeServings = clamped;
      renderModalIngredients(recipe);
    }

    function handleToggleStep(recipeId, stepIndex, forceChecked) {
      userState = updateCheckedStep(userState, recipeId, stepIndex, forceChecked);
      persistState();
      if (activeRecipeId === recipeId) {
        const recipe = recipeById.get(recipeId);
        if (recipe) {
          renderModalSteps(recipe);
        }
      }
    }

    function resetFilters() {
      criteria.query = '';
      criteria.cuisine = '';
      criteria.meal = '';
      criteria.favoritesOnly = false;
      criteria.sortBy = 'default';
      renderGrid();
    }

    function cycleSortByTime() {
      if (criteria.sortBy === 'default') {
        criteria.sortBy = 'time-asc';
      } else if (criteria.sortBy === 'time-asc') {
        criteria.sortBy = 'time-desc';
      } else {
        criteria.sortBy = 'default';
      }
      renderGrid();
      return criteria.sortBy;
    }

    // 绑定顶部搜索与筛选控件事件
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        criteria.query = searchInput.value;
        renderGrid();
      });
    }

    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', function () {
        criteria.query = '';
        renderGrid();
        if (searchInput && typeof searchInput.focus === 'function') {
          searchInput.focus();
        }
      });
    }

    if (cuisineGroup) {
      cuisineGroup.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-cuisine]')
          : null;
        if (!btn) return;
        const selected = btn.getAttribute('data-cuisine') || '';
        criteria.cuisine = (selected && criteria.cuisine === selected) ? '' : selected;
        renderGrid();
      });
    }

    if (mealGroup) {
      mealGroup.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-meal]')
          : null;
        if (!btn) return;
        const selected = btn.getAttribute('data-meal') || '';
        criteria.meal = (selected && criteria.meal === selected) ? '' : selected;
        renderGrid();
      });
    }

    if (favFilterBtn) {
      favFilterBtn.addEventListener('click', function () {
        criteria.favoritesOnly = !criteria.favoritesOnly;
        renderGrid();
      });
    }

    if (sortTimeBtn) {
      sortTimeBtn.addEventListener('click', function () {
        cycleSortByTime();
      });
    }

    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener('click', function () {
        resetFilters();
      });
    }

    if (emptyResetBtn) {
      emptyResetBtn.addEventListener('click', function () {
        resetFilters();
      });
    }

    // 绑定详情弹窗内部事件
    if (modalCloseBtn) {
      modalCloseBtn.addEventListener('click', function () {
        closeDetail();
      });
    }

    if (detailModal) {
      detailModal.addEventListener('click', function (ev) {
        if (ev.target === detailModal) {
          closeDetail();
        }
      });
    }

    if (modalFavBtn) {
      modalFavBtn.addEventListener('click', function () {
        if (activeRecipeId) {
          handleToggleFavorite(activeRecipeId);
        }
      });
    }

    if (modalRatingStars) {
      modalRatingStars.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-star]')
          : null;
        if (!btn || !activeRecipeId) return;
        const stars = Number(btn.getAttribute('data-star'));
        if (Number.isInteger(stars) && stars >= 1 && stars <= 5) {
          handleSetRating(activeRecipeId, stars);
        }
      });
    }

    if (modalRatingClear) {
      modalRatingClear.addEventListener('click', function () {
        if (activeRecipeId) {
          handleSetRating(activeRecipeId, 0);
        }
      });
    }

    if (servingsDecBtn) {
      servingsDecBtn.addEventListener('click', function () {
        handleAdjustServings(activeServings - 1);
      });
    }

    if (servingsIncBtn) {
      servingsIncBtn.addEventListener('click', function () {
        handleAdjustServings(activeServings + 1);
      });
    }

    if (servingsResetBtn) {
      servingsResetBtn.addEventListener('click', function () {
        if (!activeRecipeId) return;
        const recipe = recipeById.get(activeRecipeId);
        if (recipe) {
          handleAdjustServings(recipe.servings);
        }
      });
    }

    if (stepsResetBtn) {
      stepsResetBtn.addEventListener('click', function () {
        if (!activeRecipeId) return;
        userState = clearCheckedSteps(userState, activeRecipeId);
        persistState();
        const recipe = recipeById.get(activeRecipeId);
        if (recipe) {
          renderModalSteps(recipe);
        }
      });
    }

    const onKeyDown = function (ev) {
      if (!detailModal || detailModal.hidden) {
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeDetail();
        return;
      }
      if (ev.key === 'Tab' && modalDialog) {
        const selector = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const candidates = Array.from(modalDialog.querySelectorAll(selector)).filter(function (el) {
          let node = /** @type {HTMLElement|null} */ (el);
          while (node && node !== detailModal) {
            if (node.hidden) return false;
            node = node.parentElement;
          }
          return true;
        });
        if (candidates.length === 0) {
          ev.preventDefault();
          modalDialog.focus();
          return;
        }
        const first = /** @type {HTMLElement} */ (candidates[0]);
        const last = /** @type {HTMLElement} */ (candidates[candidates.length - 1]);
        const active = doc.activeElement;
        if (ev.shiftKey) {
          if (active === first || active === modalDialog || !modalDialog.contains(active)) {
            ev.preventDefault();
            last.focus();
          }
        } else if (active === last || !modalDialog.contains(active)) {
          ev.preventDefault();
          first.focus();
        }
      }
    };

    doc.addEventListener('keydown', onKeyDown);

    // 首次渲染
    renderGrid();

    return {
      getState: function () {
        return {
          recipesCount: recipes.length,
          criteria: Object.assign({}, criteria),
          userState: {
            favorites: Object.assign({}, userState.favorites),
            ratings: Object.assign({}, userState.ratings),
            checkedSteps: Object.assign({}, userState.checkedSteps)
          },
          activeRecipeId: activeRecipeId,
          activeServings: activeServings,
          activePlayerLoaded: activePlayerLoaded
        };
      },
      setSearch: function (query) {
        criteria.query = typeof query === 'string' ? query : '';
        return renderGrid();
      },
      setCuisine: function (cuisine) {
        criteria.cuisine = typeof cuisine === 'string' ? cuisine : '';
        return renderGrid();
      },
      setMeal: function (meal) {
        criteria.meal = typeof meal === 'string' ? meal : '';
        return renderGrid();
      },
      toggleFavoritesOnly: function () {
        criteria.favoritesOnly = !criteria.favoritesOnly;
        return renderGrid();
      },
      cycleSortByTime: cycleSortByTime,
      resetFilters: resetFilters,
      toggleFavorite: handleToggleFavorite,
      setRating: handleSetRating,
      openDetail: openDetail,
      closeDetail: closeDetail,
      adjustServings: handleAdjustServings,
      toggleStep: handleToggleStep,
      loadVideoPlayer: function () {
        if (!activeRecipeId) return false;
        const recipe = recipeById.get(activeRecipeId);
        if (!recipe) return false;
        const video = resolveVideoForRecipe(recipe, videosMap);
        if (!video) return false;
        return mountBilibiliPlayer(recipe, video);
      },
      destroy: function () {
        doc.removeEventListener('keydown', onKeyDown);
        closeDetail();
      }
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    escapeXml: escapeXml,
    sanitizeExternalUrl: sanitizeExternalUrl,
    sanitizeAssetSrc: sanitizeAssetSrc,
    extractBvid: extractBvid,
    buildBilibiliEmbedUrl: buildBilibiliEmbedUrl,
    normalizeRecipe: normalizeRecipe,
    normalizeRecipes: normalizeRecipes,
    normalizeVideos: normalizeVideos,
    resolveVideoForRecipe: resolveVideoForRecipe,
    getCuisineSealChar: getCuisineSealChar,
    createDishPlaceholderSvg: createDishPlaceholderSvg,
    createDishPlaceholderDataUri: createDishPlaceholderDataUri,
    expandQueryTokens: expandQueryTokens,
    matchesCuisine: matchesCuisine,
    matchesMeal: matchesMeal,
    filterAndSortRecipes: filterAndSortRecipes,
    formatAmount: formatAmount,
    scaleIngredients: scaleIngredients,
    createSafeStorage: createSafeStorage,
    loadUserState: loadUserState,
    saveUserState: saveUserState,
    updateFavorite: updateFavorite,
    updateRating: updateRating,
    updateCheckedStep: updateCheckedStep,
    clearCheckedSteps: clearCheckedSteps,
    bindDishCoverImage: bindDishCoverImage,
    initApp: initApp
  };
});
