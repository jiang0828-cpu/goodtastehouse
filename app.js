(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ZiweiApp = api;
    if (root.document && typeof root.document.getElementById === 'function') {
      const APP_ASSET_VERSION = '2.7.13';
      const loadCloudExtension = function () {
        if (root.RenjianCloudApp || !root.location || !root.document.head) {
          return;
        }
        const cloudScript = root.document.createElement('script');
        cloudScript.src = 'cloud-app.js?v=' + APP_ASSET_VERSION;
        cloudScript.onerror = function () {
          if (root.ziweiAppInstance && typeof root.ziweiAppInstance.setRuntimeStatus === 'function') {
            root.ziweiAppInstance.setRuntimeStatus({ catalogLoading: false, browseMode: 'local' });
          }
        };
        root.document.head.appendChild(cloudScript);
      };
      const boot = function () {
        const isHttpBoot = Boolean(
          root.location && /^https?:$/i.test(String(root.location.protocol || ''))
        );
        if (root.document.getElementById('app-root') && !root.ziweiAppInstance) {
          root.ziweiAppInstance = api.initApp({
            win: root,
            doc: root.document,
            awaitCloudProbe: isHttpBoot && !root.RenjianCloudApp
          });
        }
        loadCloudExtension();
      };
      const loadExtraAndBoot = function () {
        if (root.RECIPES_EXTRA !== undefined || !root.location || !root.document.head) {
          boot();
          return;
        }
        const extraScript = root.document.createElement('script');
        extraScript.src = 'data/catalog-extra.js?v=' + APP_ASSET_VERSION;
        extraScript.onload = boot;
        extraScript.onerror = boot;
        root.document.head.appendChild(extraScript);
      };
      if (root.document.readyState === 'loading') {
        root.document.addEventListener('DOMContentLoaded', loadExtraAndBoot, { once: true });
      } else {
        loadExtraAndBoot();
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  /**
   * @typedef {[string, (number|string), string]} IngredientTuple
   */

  /**
   * @typedef {Object} DishCulture
   * @property {string} history - 可核查的历史与地域背景
   * @property {string} story - 菜名掌故或饮食故事
   * @property {string} tasting - 品尝建议
   * @property {{title: string, url: string}[]} sources - 可访问的参考网页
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
   * @property {DishCulture|null} culture - 新版菜品文化与品评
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
  // 每行依次为场景名、建议人数、简述、备餐提示和按上桌顺序排列的候选菜。
  const occasions = [
    ['一人食', 1, '一个人，也好好吃饭', '一个人吃饭也不设限：忙时简简单单一碗面饭，闲时可自由搭几道小菜、主菜、好汤与甜点，还能从全库 230 道里随心添菜慢慢品。', [
      '清爽小菜 凯撒沙拉 荷塘小炒 四喜烤麸 清炒山药木耳 擂辣椒皮蛋 蒜蓉西兰花 桂花糯米藕',
      '独享主菜 香煎牛排 蒜香黄油煎三文鱼 龙井虾仁 厚烧玉子 番茄炒蛋 家常豆腐 葱油鸡腿 红烧素鸡',
      '一盅好汤 日式味噌汤 奶油蘑菇汤 海派罗宋汤 竹荪菌菇素高汤 紫菜蛋花汤 菌菇豆腐汤 西湖莼菜汤',
      '一人主食 日式照烧鸡腿饭 日式咖喱猪排饭 亲子丼 韩式石锅拌饭 意式肉酱面 培根奶油意面 芝士海鲜焗饭 番茄鸡蛋面 葱油拌面 扬州炒饭 煲仔饭 杭州片儿川',
      '餐后甜点 法式吐司 杨枝甘露 双皮奶 酒酿小圆子 桂花糖芋苗 葡式蛋挞 芋圆烧仙草',
      '佐餐饮品 桂花乌龙茶 酸梅汤 鲜橙气泡水 百香果柠檬饮 港式奶茶 芒果酸奶饮 玉米汁']],
    ['快手应急', 2, '约 15 分钟，快手成餐', '每道菜原方均不超过 15 分钟，优先匹配冰箱里已有的食材。一边煮面烙饼，一边快炒或滚碗热汤，一刻钟就能热腾腾开饭。', [
      '快手主食 葱花鸡蛋饼 阳春面 扬州干拌面 拌面（沙县） 葱包桧',
      '一刻快菜 番茄炒蛋 厚烧玉子 辣椒炒肉 手撕包菜 松仁玉米 蚝油杏鲍菇 青椒土豆丝 湘西外婆菜炒蛋 香干炒肉 芹菜炒香干',
      '快手汤饮 紫菜蛋花汤 日式味噌汤 西湖莼菜汤 鲜橙气泡水 黄瓜柠檬水']],
    ['家常便饭', 3, '两菜一汤，趁热吃', '先煮饭，再烧汤，最后炒菜。荤菜、素肴与热汤已融入中西日韩家常新选，米饭或主食按平时另备。', [
      '下饭主菜 土豆烧鸡 回锅肉 鱼香肉丝 小炒黄牛肉 洋葱炒牛肉 蒜香黄油煎三文鱼 韩式烤五花肉 青椒肉丝 肉末蒸蛋 香煎带鱼',
      '时令素肴 地三鲜 家常豆腐 荷塘小炒 红烧素鸡 干锅花菜 手撕包菜 香菇青菜 蒜蓉西兰花 醋溜白菜 清炒丝瓜',
      '日常汤羹 紫菜蛋花汤 菌菇豆腐汤 日式味噌汤 韩式泡菜豆腐汤 奶油蘑菇汤 海派罗宋汤 冬瓜丸子汤 玉米排骨汤']],
    ['亲友聚会', 5, '有凉有热，边吃边聊', '冷盘、沙拉和饮品可提前备好；寿喜烧、红酒炖牛肉或酸菜鱼端上桌最有聚会气氛，最后上主食与甜品。', [
      '开席冷菜 口水鸡 夫妻肺片 凯撒沙拉 白切鸡 盐水鸭 四喜烤麸',
      '聚会大菜 寿喜烧 匈牙利红酒炖牛肉 酸菜鱼 剁椒鱼头 徐州地锅鸡 番茄牛腩 口味虾',
      '风味肉禽 香煎牛排 韩式烤五花肉 宫保鸡丁 辣子鸡 糖醋里脊 菠萝咕咾肉 荔枝肉',
      '河海鲜味 蒜香黄油煎三文鱼 油焖大虾 白灼虾 滑蛋虾仁 海蛎煎',
      '素雅解腻 罗汉斋 荷塘小炒 干锅花菜 地三鲜 松仁玉米 蚝油生菜',
      '暖胃靓汤 海派罗宋汤 奶油蘑菇汤 韩式泡菜豆腐汤 竹荪菌菇素高汤 玉米排骨汤',
      '分享主食 芝士海鲜焗饭 韩式辣炒年糕 韩式石锅拌饭 意式肉酱面 干炒牛河 鲜肉锅贴',
      '甜品茶饮 杨枝甘露 芋圆烧仙草 酸梅汤 鲜橙气泡水 百香果柠檬饮 桂花乌龙茶']],
    ['商务宴请', 6, '先问忌口，分道上桌', '先问清宾客的忌口（含海鲜、牛羊或素食需求）。双冷盘先上，热菜分道奉席，主食和甜品分两次收尾。', [
      '迎宾冷盘 盐水鸭 白切鸡 绍兴醉鸡 蜜汁叉烧 徽州刀板香',
      '素雅冷碟 桂花糯米藕 四喜烤麸 凯撒沙拉 南京烤鸭 广式烧鸭',
      '头道汤 文思豆腐 宋嫂鱼羹 开水白菜 竹荪菌菇素高汤 西湖莼菜汤 奶油蘑菇汤',
      '招牌菜 葱烧海参 清炖狮子头 东坡肉 匈牙利红酒炖牛肉 同安封肉',
      '席面鲜鱼 清蒸鲈鱼 松鼠桂鱼 西湖醋鱼 蒜香黄油煎三文鱼 雪菜大黄鱼',
      '清鲜虾肴 龙井虾仁 清炒虾仁 油焖大虾 白灼虾 冬瓜虾仁',
      '风味热菜 香煎牛排 无锡酱排骨 徽州蒸鸡 响油鳝糊 糖醋小排',
      '上素时蔬 罗汉斋 荷塘小炒 油焖春笋 清炒山药木耳 问政山笋 蒜蓉西兰花',
      '席间主食 扬州炒饭 芝士海鲜焗饭 苏式汤面 虾饺 鸡汁汤包',
      '席尾甜品 杨枝甘露 双皮奶 芋泥 桂花糖芋苗 桂花乌龙茶']],
    ['节庆家宴', 8, '提前炖好，团圆开席', '烧腊、烤麸和慢炖大菜提前备好，整鱼临开席现蒸，兼顾长辈清淡素斋与孩子喜爱的酸甜虾肉，最后端一碗团圆甜汤。', [
      '迎春冷碟 桂花糯米藕 四喜烤麸 绍兴醉鸡 口水鸡 夫妻肺片',
      '开席卤味 盐水鸭 蜜汁叉烧 广式烧鸭 南京烤鸭 徽州刀板香',
      '合家团圆 四喜丸子 清炖狮子头 福州鱼丸 福州肉燕',
      '有余 糖醋鲤鱼 松鼠桂鱼 清蒸鲈鱼 雪菜大黄鱼 徽州臭鳜鱼',
      '富贵虾肴 油焖大虾 白灼虾 龙井虾仁 滑蛋虾仁',
      '大吉大利 白切鸡 豉油鸡 徽州蒸鸡 姜母鸭 黄焖鸡',
      '压桌大菜 苏式红烧肉 东坡肉 梅菜扣肉 同安封肉 胡适一品锅 匈牙利红酒炖牛肉 寿喜烧',
      '老少皆喜 松仁玉米 糖醋里脊 菠萝咕咾肉 糖醋小排 荔枝肉 香煎牛排',
      '吉祥素斋 罗汉斋 荷塘小炒 清炒山药木耳 油焖春笋 蒜蓉西兰花',
      '团圆暖汤 玉米排骨汤 五指毛桃煲鸡汤 黄山炖鸽 竹荪菌菇素高汤 冬瓜丸子汤 菌菇豆腐汤',
      '迎新主食 韭菜鸡蛋水饺 鲅鱼水饺 宁波年糕汤 扬州炒饭 芝士海鲜焗饭',
      '团圆甜汤 黑芝麻汤圆 赤豆元宵 酒酿小圆子 桂花糖芋苗 花生汤']]
  ];

  /**
   * 按在席限制筛选各道菜，保留空位以免用不合适的菜补齐。
   * @param {NormalizedRecipe[]} recipes 菜库
   * @param {number} scene 场景序号
   * @param {object[]} members 在席资料
   * @param {string} avoid 本餐临时关键词
   * @param {object[]} pantry 食材库存
   * @returns {Array<{label:string, choices:NormalizedRecipe[]}>} 各道的可选菜
   */
  function occasionCourses(recipes, scene, members, avoid, pantry) {
    const byName = new Map(recipes.map(r => [r.name, r]));
    const omit = avoid.trim().split(/[\s,，、;；]+/).filter(Boolean);
    const stock = new Set(pantry.map(p => p.canonical));
    return occasions[scene][4].map(row => {
      const [label, ...names] = row.split(' ');
      const choices = [];
      for (const name of names) {
        const dish = byName.get(name);
        if (!dish || (scene === 1 && !(dish.minutes > 0 && dish.minutes <= 15))) continue;
        const verdict = evaluateRecipeForFamily(dish, members);
        const ingredients = dish.ingredients.map(i => i[0]);
        const text = [name, ...dish.aliases, ...ingredients].join(' ');
        if (verdict.excluded || omit.some(word => text.includes(word))) continue;
        const hits = scene === 1 ? ingredients.filter(i => stock.has(canonicalizeIngredientName(i))).length : 0;
        choices.push({ dish, rank: hits * 4 + verdict.preferenceScore });
      }
      return { label, choices: choices.sort((a,b) => b.rank - a.rank).map(c => c.dish) };
    });
  }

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
    ['海蛎', '牡蛎', '生蚝'],
    ['扁肉', '小馄饨', '馄饨', '抄手', '云吞'],
    ['面线', '龙须面'],
    ['雪菜', '雪里蕻', '雪里红'],
    ['年糕', '水磨年糕', '宁波年糕'],
    ['桃脂', '桃胶'],
    ['苞芦', '玉米面'],
    ['仙草', '烧仙草', '黑凉粉'],
    ['螺丝椒', '线椒', '青椒'],
    ['剁椒', '剁辣椒'],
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
    '家常': ['家常', '家常菜'],
    '鲁菜': ['鲁菜', '鲁', '山东', '胶东', '孔府'],
    '川菜': ['川菜', '川', '四川', '成都', '重庆', '渝'],
    '粤菜': ['粤菜', '粤', '广东', '广州', '顺德', '潮汕', '客家'],
    '苏菜': ['苏菜', '苏', '江苏', '淮扬', '淮扬菜', '金陵', '苏帮', '扬州', '南京', '苏州'],
    '浙菜': ['浙菜', '浙', '浙江', '杭州', '杭帮', '宁波', '绍兴', '温州'],
    '闽菜': ['闽菜', '闽', '福建', '福州', '厦门', '闽南', '泉州', '沙县'],
    '湘菜': ['湘菜', '湘', '湖南', '长沙', '湘西', '永州', '浏阳'],
    '徽菜': ['徽菜', '徽', '安徽', '徽州', '黄山', '绩溪', '歙县', '祁门'],
    '西餐': ['西餐', '意式', '法式', '欧陆', '西式', '意大利', '法国'],
    '日韩料理': ['日韩料理', '料理', '日式', '韩式', '日式料理', '韩式料理', '和风', '日本', '韩国'],
    '素菜': ['素菜', '素食', '斋菜', '纯素', '素肴']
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
   * 保留有完整正文和安全出处的记录，旧数据或损坏的数据回退到原渊源。
   * @param {unknown} raw - 该菜的文化资料
   * @returns {DishCulture|null} 经过校验的纯文本和链接
   */
  function normalizeCulture(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const entry = /** @type {Partial<DishCulture>} */ (raw);
    const passages = [entry.history, entry.story, entry.tasting].map(function (s) {
      return typeof s === 'string' ? s.trim() : '';
    });
    if (!passages.every(Boolean) || new Set(passages).size !== 3 ||
        !Array.isArray(entry.sources) || !entry.sources.length || entry.sources.length > 3) {
      return null;
    }
    const sources = [];
    const seen = new Set();
    for (const item of entry.sources) {
      if (!item || typeof item.title !== 'string' || !item.title.trim()) return null;
      const url = sanitizeExternalUrl(item.url);
      if (!/^https?:\/\//i.test(url) || /[\\\s\x00-\x1f\x7f]/.test(url) || seen.has(url)) return null;
      const parsed = new URL(url);
      if (parsed.username || parsed.password || parsed.port === '0') return null;
      seen.add(url);
      sources.push({ title: item.title.trim(), url: url });
    }
    return { history: passages[0], story: passages[1], tasting: passages[2], sources: sources };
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
    const batch = typeof obj.batch === 'string' ? obj.batch.trim() : '';
    const heat = typeof obj.heat === 'string' ? obj.heat.trim() : '';
    const doneness = typeof obj.doneness === 'string' ? obj.doneness.trim() : '';
    const remedy = typeof obj.remedy === 'string' ? obj.remedy.trim() : '';
    const verifiedDate = typeof obj.verifiedDate === 'string' ? obj.verifiedDate.trim() : '';
    const categories = Array.isArray(obj.categories)
      ? obj.categories
          .filter(function (c) { return typeof c === 'string' && c.trim().length > 0; })
          .map(function (c) { return String(c).trim(); })
      : [];
    const drinkMeta = obj.drinkMeta && typeof obj.drinkMeta === 'object' && !Array.isArray(obj.drinkMeta)
      ? Object.assign({}, obj.drinkMeta)
      : null;
    const pastryMeta = obj.pastryMeta && typeof obj.pastryMeta === 'object' && !Array.isArray(obj.pastryMeta)
      ? Object.assign({}, obj.pastryMeta)
      : null;
    const childGuide = obj.childGuide && typeof obj.childGuide === 'object' && !Array.isArray(obj.childGuide)
      ? Object.assign({}, obj.childGuide)
      : null;

    return {
      id: id,
      batch: batch,
      name: name,
      aliases: aliases,
      cuisine: cuisine,
      categories: categories,
      region: region,
      meals: meals,
      minutes: minutes,
      difficulty: difficulty,
      servings: servings,
      ingredients: ingredients,
      steps: steps,
      heat: heat,
      doneness: doneness,
      remedy: remedy,
      origin: origin,
      culture: normalizeCulture(obj.culture),
      pairing: pairing,
      tip: tip,
      source: source,
      verifiedDate: verifiedDate,
      drinkMeta: drinkMeta,
      pastryMeta: pastryMeta,
      childGuide: childGuide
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
   * 判断一个外部链接是否为搜索结果兜底页（禁止把搜索页标成直达视频）。
   * @param {unknown} rawUrl - 待检测链接
   * @returns {boolean} 是否为搜索页地址
   */
  function isSearchFallbackVideoUrl(rawUrl) {
    const safe = sanitizeExternalUrl(rawUrl);
    if (!safe) {
      return false;
    }
    try {
      const parsed = new URL(safe);
      const host = parsed.hostname.toLowerCase();
      const pathname = parsed.pathname.toLowerCase();
      const search = parsed.search.toLowerCase();
      if (host.startsWith('search.') || pathname === '/search' || pathname.startsWith('/search/') || pathname.includes('/all')) {
        if (host.includes('search') || /[?&](?:keyword|wd|query|q|search_query)=/.test(search)) {
          return true;
        }
      }
      return /[?&](?:keyword|wd|search_query)=/.test(search);
    } catch (_err) {
      return false;
    }
  }

  /**
   * 按视频核验与匹配度区分三类视频入口文案（同菜、相关技法、未核实搜索），绝不把搜索页标成直达视频。
   * @param {Partial<NormalizedVideo>|null|undefined} video - 规范化视频记录
   * @returns {{ tier: 'exact'|'related'|'search', actionLabel: string, jumpLabel: string, hasDirectUrl: boolean }} 视频匹配分级与展示文案
   */
  function classifyVideoEntry(video) {
    if (!video || typeof video !== 'object') {
      return {
        tier: 'search',
        actionLabel: '搜同名做法',
        jumpLabel: '▶ 搜同名做法',
        hasDirectUrl: false
      };
    }
    const safeUrl = sanitizeExternalUrl(video.url);
    const hasDirect = Boolean(safeUrl && !isSearchFallbackVideoUrl(safeUrl));
    const level = typeof video.matchLevel === 'string' ? video.matchLevel.trim() : '';
    if (!hasDirect || /待核验|未核实|搜索/.test(level)) {
      return {
        tier: 'search',
        actionLabel: '搜同名做法',
        jumpLabel: '▶ 搜同名做法',
        hasDirectUrl: false
      };
    }
    if (/相关/.test(level)) {
      return {
        tier: 'related',
        actionLabel: '看相关技法',
        jumpLabel: '▶ 看相关技法',
        hasDirectUrl: true
      };
    }
    return {
      tier: 'exact',
      actionLabel: '看这道菜的做法',
      jumpLabel: '▶ 看这道菜的做法',
      hasDirectUrl: true
    };
  }

  /**
   * 规范化以菜名为键的视频字典；过滤危险协议、拒绝将搜索页冒充直达链接，并自动补全可用的 B 站 BV 号。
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
      const isSearchUrl = isSearchFallbackVideoUrl(safeUrl);
      const bvid = isSearchUrl ? '' : (extractBvid(item.bvid) || extractBvid(rawUrl));
      const fallbackUrl = bvid ? 'https://www.bilibili.com/video/' + bvid : '';
      const directUrl = isSearchUrl ? '' : (safeUrl || fallbackUrl);
      const rawLevel = typeof item.matchLevel === 'string' ? item.matchLevel.trim() : '';
      const matchLevel = rawLevel || (directUrl ? '与本菜一致' : '待核验');
      const backupSearchUrl = sanitizeExternalUrl(item.backupSearchUrl) ||
        (isSearchUrl ? safeUrl : '') ||
        ('https://search.bilibili.com/all?keyword=' + encodeURIComponent(key + ' 做法'));
      map[key] = {
        url: directUrl,
        title: typeof item.title === 'string' ? item.title.trim() : '',
        cover: sanitizeAssetSrc(item.cover),
        author: typeof item.author === 'string' ? item.author.trim() : '',
        bvid: bvid,
        matchLevel: matchLevel,
        titleVerified: Boolean(item.titleVerified),
        playbackVerified: Boolean(item.playbackVerified),
        backupSearchUrl: backupSearchUrl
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
    if (text.includes('浙') || text.includes('杭')) return '浙';
    if (text.includes('闽')) return '闽';
    if (text.includes('湘')) return '湘';
    if (text.includes('徽')) return '徽';
    if (text.includes('西')) return '西';
    if (text.includes('料理') || text.includes('日韩')) return '料';
    if (text.includes('素')) return '素';
    if (text.includes('家')) return '家';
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
    const caption = [cuisine, region].filter(Boolean).join(' · ') || '四方风味';

    return [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" width="480" height="300">',
      '<defs>',
      '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
      '<stop offset="0%" stop-color="#FBF6EC"/>',
      '<stop offset="100%" stop-color="#EFE4D0"/>',
      '</linearGradient>',
      '</defs>',
      '<rect width="480" height="300" fill="url(#bg)"/>',
      '<rect x="14" y="14" width="452" height="272" fill="none" stroke="#D6C7B2" stroke-width="1.2"/>',
      '<rect x="19" y="19" width="442" height="262" fill="none" stroke="#E5D8C3" stroke-width="0.8"/>',
      '<g stroke="#B8A992" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.75">',
      '<path d="M214 96c-5-11 5-19 0-30"/>',
      '<path d="M240 90c-6-14 6-22 0-36"/>',
      '<path d="M266 96c-5-11 5-19 0-30"/>',
      '</g>',
      '<g stroke="#5C4D3C" stroke-linecap="round">',
      '<line x1="154" y1="114" x2="336" y2="101" stroke-width="3.2"/>',
      '<line x1="160" y1="122" x2="338" y2="110" stroke-width="2.8"/>',
      '</g>',
      '<ellipse cx="240" cy="132" rx="78" ry="18" fill="#FBF6EC" stroke="#302820" stroke-width="1.8"/>',
      '<ellipse cx="240" cy="134" rx="63" ry="11" fill="#EFE6D6" stroke="#C5B69E" stroke-width="1"/>',
      '<path d="M162 132c4 43 35 70 78 70s74-27 78-70" fill="#FBF6EC" stroke="#302820" stroke-width="1.8"/>',
      '<path d="M180 156c10-5 20 5 30 0s20 5 30 0 20 5 30 0 20 5 30 0" fill="none" stroke="#8B3028" stroke-width="1.4" opacity="0.76"/>',
      '<path d="M208 200h64v8c0 3-3 5-6 5h-52c-3 0-6-2-6-5z" fill="#EFE6D6" stroke="#302820" stroke-width="1.6"/>',
      '<g transform="translate(402, 34)">',
      '<rect width="34" height="34" rx="3" fill="#8B3028"/>',
      '<rect x="3" y="3" width="28" height="28" rx="1.5" fill="none" stroke="#FBF6EC" stroke-width="1"/>',
      '<text x="17" y="23" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="15" font-weight="700" fill="#FBF6EC">' + escapeXml(sealChar) + '</text>',
      '</g>',
      '<text x="240" y="242" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="20" font-weight="700" letter-spacing="2" fill="#302820">' + escapeXml(name) + '</text>',
      '<text x="240" y="264" text-anchor="middle" font-family="Songti SC, Noto Serif SC, SimSun, serif" font-size="12" letter-spacing="3" fill="#685846">' + escapeXml(caption) + '</text>',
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
      .split(/[\s,，、;；+＋|/]+/)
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

  const FAMILY_STORAGE_KEY = 'ziwei_family_kitchen_v1';
  const PLANNER_STORAGE_KEY = 'ziwei_meal_planner_v1';
  const JOURNAL_STORAGE_KEY = 'ziwei_journal_v1';
  const BACKUP_FORMAT_VERSION = '1.0';
  const DEFAULT_STAPLE_SEASONINGS = [
    '盐', '白糖', '冰糖', '生抽', '老抽', '蚝油', '米醋', '香醋', '白醋',
    '料酒', '黄酒', '食用油', '花生油', '香油', '玉米淀粉', '葱', '姜', '蒜', '白胡椒粉', '花椒', '干辣椒', '八角'
  ];

  const COMMON_PANTRY_CATEGORIES = [
    {
      key: 'veg',
      label: '时令蔬菜',
      items: [
        '番茄', '土豆', '胡萝卜', '洋葱', '青椒', '白菜', '青菜', '包菜',
        '西兰花', '花菜', '黄瓜', '茄子', '冬瓜', '丝瓜', '南瓜', '山药',
        '莲藕', '玉米', '春笋', '芹菜', '菠菜', '生菜', '豆芽', '四季豆'
      ]
    },
    {
      key: 'egg_dairy_soy',
      label: '蛋奶豆品',
      items: ['鸡蛋', '豆腐', '豆干', '豆腐皮', '素鸡', '烤麸', '牛奶', '黄油', '淡奶油', '芝士']
    },
    {
      key: 'meat',
      label: '猪牛鸡鸭',
      items: ['五花肉', '里脊', '肉末', '排骨', '培根', '牛肉', '牛腩', '肥牛', '牛排', '鸡腿', '鸡胸', '鸡肉', '鸭肉']
    },
    {
      key: 'seafood',
      label: '鱼虾水产',
      items: ['虾仁', '大虾', '鲈鱼', '三文鱼', '草鱼', '带鱼', '黄鱼', '海蛎']
    },
    {
      key: 'mushroom_nut',
      label: '菌菇干货',
      items: ['香菇', '木耳', '口蘑', '杏鲍菇', '竹荪', '紫菜', '裙带菜', '花生', '松仁']
    },
    {
      key: 'staple',
      label: '米面主食',
      items: ['米饭', '大米', '面条', '意面', '面粉', '吐司', '年糕', '糯米', '粉丝']
    }
  ];

  const CHILD_STAGE_MONTHS = {
    '7-9m': 9,
    '10-12m': 12,
    '13-24m': 24,
    '25-36m': 36,
    '3y+': 72
  };

  /**
   * 判断菜谱是否属于“无额外加糖”（饮品依据 drinkMeta.addedSugar，菜肴检查配料表不含添加糖与蜂蜜炼乳）。
   * @param {NormalizedRecipe} recipe - 规范化菜谱对象
   * @returns {boolean} 是否无额外加糖
   */
  function isRecipeNoAddedSugar(recipe) {
    if (!recipe || typeof recipe !== 'object') {
      return false;
    }
    if (recipe.drinkMeta && typeof recipe.drinkMeta.addedSugar === 'string') {
      return recipe.drinkMeta.addedSugar === '无额外加糖';
    }
    const sugarPattern = /白糖|白砂糖|绵白糖|冰糖|红糖|黑糖|黄糖|蜂蜜|炼乳|麦芽糖|糖浆|果糖/;
    return !(recipe.ingredients || []).some(function (ing) {
      return sugarPattern.test(String(ing[0] || ''));
    });
  }

  /**
   * 判断菜谱是否“不用烤箱”（点心依据 pastryMeta.usesOven，其余检查设备与步骤不含烤箱）。
   * @param {NormalizedRecipe} recipe - 规范化菜谱对象
   * @returns {boolean} 是否无需烤箱即可制作
   */
  function isRecipeNoOven(recipe) {
    if (!recipe || typeof recipe !== 'object') {
      return false;
    }
    if (recipe.pastryMeta && typeof recipe.pastryMeta.usesOven === 'boolean') {
      return !recipe.pastryMeta.usesOven;
    }
    const stepText = (recipe.steps || []).join(' ');
    return !/烤箱/.test(stepText);
  }

  /**
   * 从儿童分餐参考阶段描述中提取最低起始月龄整数。
   * @param {string} minStageText - 如 "9-12月龄起" 或 "12月龄以上"
   * @returns {number} 最低月龄（无法解析时返回 36）
   */
  function parseMinChildMonths(minStageText) {
    if (typeof minStageText !== 'string') {
      return 36;
    }
    const m = minStageText.match(/(\d+)\s*(?:[-~～]\s*\d+\s*)?月龄/);
    if (m) {
      return Number(m[1]);
    }
    const y = minStageText.match(/(\d+)\s*岁/);
    if (y) {
      return Number(y[1]) * 12;
    }
    return 36;
  }

  /**
   * 按家庭同桌成员的过敏原、忌口、儿童月龄阶段及口味偏好评估单道菜谱（先排除禁忌并集，再计算偏好得分）。
   * @param {NormalizedRecipe} recipe - 待评估菜谱
   * @param {Array<Record<string, unknown>>} members - 家庭成员列表
   * @returns {{ excluded: boolean, reasons: string[], manualCheckNotes: string[], childStatus: string, preferenceScore: number, matchedTastes: string[] }} 评估结果
   */
  function evaluateRecipeForFamily(recipe, members) {
    const emptyResult = {
      excluded: false,
      reasons: [],
      manualCheckNotes: [],
      childStatus: '',
      preferenceScore: 0,
      matchedTastes: []
    };
    if (!recipe || !Array.isArray(members) || members.length === 0) {
      return emptyResult;
    }

    const activeMembers = members.filter(function (m) {
      return m && typeof m === 'object' && m.active !== false;
    });
    if (activeMembers.length === 0) {
      return emptyResult;
    }

    const ingNames = (recipe.ingredients || []).map(function (ing) { return String(ing[0] || ''); });
    const ingBlob = ingNames.join(' | ');
    const fullBlob = [recipe.name].concat(recipe.aliases || []).concat(ingNames).join(' | ');
    const stepsBlob = (recipe.steps || []).join(' ');

    const reasons = [];
    const manualSet = new Set();

    // 检查复合调料或半成品，提示人工核对配料表（绝不宣称无过敏原）
    const compoundMatches = ingNames.filter(function (n) {
      return /蚝油|素蚝油|沙茶|豆瓣酱|黄豆酱|甜面酱|叉烧酱|番茄酱|花生酱|外婆菜|梅菜|酸菜|雪菜|咖喱|味噌|味增|韩式辣酱|大酱|泡菜|辣白菜|沙拉酱|凯撒酱|肉燕皮|鱼丸|鱼饼|培根|意面|意大利面|挂面|年糕|蛋挞皮|炼乳|仙草/.test(n);
    });
    if (compoundMatches.length > 0) {
      manualSet.add('含复合调料或市售制品（' + compoundMatches.slice(0, 3).join('、') + '），请人工核对实物配料表过敏原');
    }

    const allergenRules = {
      '鸡蛋': function () { return /蛋|鸡子|鸡卵/.test(ingBlob) || /蛋|玉子|亲子丼/.test(recipe.name); },
      '牛奶': function () { return /牛奶|鲜奶|奶粉|奶油|黄油|炼乳|酸奶|芝士|奶酪|帕玛森|马苏里拉/.test(ingBlob) || /双皮奶|奶昔|奶茶|奶香|奶油/.test(recipe.name); },
      '大豆': function () { return /豆腐|素鸡|豆浆|黄豆|黑豆|毛豆|腐竹|豆皮|千张|百叶|豆干|香干|豆瓣酱|黄豆酱|甜面酱|味噌|味增|大酱|素蚝油|豆豉|生抽|老抽|酱油|豉油/.test(ingBlob); },
      '小麦': function () { return /面粉|意面|意大利面|挂面|细面|面条|鲜面|面线|馄饨皮|饺子皮|吐司|面包|面包糠|烤麸|油条|馒头|花卷|烧饼|蛋挞皮|生抽|老抽|酱油|甜面酱/.test(ingBlob); },
      '花生': function () { return /花生/.test(fullBlob); },
      '坚果': function () { return /核桃|松子|松仁|白果|银杏|杏仁|腰果|巴旦木|榛子|栗子|坚果/.test(fullBlob); },
      '鱼类': function () {
        return ingNames.some(function (n) {
          if (/蒸鱼豉油/.test(n)) return false;
          return /鱼|三文鱼|鲑鱼|鱼饼|木鱼花|鲣鱼|海参|黄鳝|鳝|鳅/.test(n);
        });
      },
      '虾蟹贝类': function () { return /虾|蟹|海蛎|牡蛎|生蚝|蛤|扇贝|干贝|瑶柱|鱿鱼|墨鱼|海鲜/.test(fullBlob); },
      '芝麻': function () { return /芝麻|香油|麻油/.test(ingBlob); }
    };

    const tabooRules = {
      '不吃辣': function () {
        return /辣椒|小米辣|朝天椒|干辣椒|剁椒|泡椒|豆瓣酱|韩式辣酱|泡菜|辣白菜|花椒|藤椒|辣油|红油|沙茶/.test(ingBlob) ||
          /辣|麻婆|水煮|口味虾|燃面|泡菜/.test(recipe.name);
      },
      '忌酒': function () {
        return /黄酒|料酒|绍兴酒|花雕|红酒|葡萄酒|味醂|清酒|白酒|啤酒|米酒|酒酿|醪糟/.test(ingBlob) || /醉|酒酿|红酒/.test(recipe.name);
      },
      '忌香菜': function () { return /香菜|芫荽/.test(ingBlob); },
      '忌葱蒜': function () { return /葱|蒜|韭/.test(ingBlob); },
      '忌猪肉': function () {
        return ingNames.some(function (n) {
          if (/牛肉|羊肉|鸡肉|鸭肉|鱼肉/.test(n)) return false;
          return /猪|五花肉|培根|猪排|里脊|排骨|肋排|肉末|肉糜|肉馅|肉丝|肉片|火腿|叉烧|腊肉|刀板香|肉燕|大肠/.test(n);
        });
      },
      '忌牛羊': function () { return /牛|羊/.test(fullBlob); },
      '忌内脏血': function () { return /猪腰|大肠|肚|鸭血|猪血|鸡杂|鱼杂|鱼籽|鱼泡|肝/.test(fullBlob); }
    };

    const unionTastes = new Set();
    let hasChild = false;
    let hasUnknownChildStage = false;
    let youngestChildMonths = Infinity;

    for (let i = 0; i < activeMembers.length; i += 1) {
      const m = activeMembers[i];
      const who = typeof m.nickname === 'string' && m.nickname.trim() ? m.nickname.trim() : '成员';
      const allergens = Array.isArray(m.allergens) ? m.allergens : [];
      for (let a = 0; a < allergens.length; a += 1) {
        const alg = String(allergens[a] || '').trim();
        if (!alg) continue;
        const hit = allergenRules[alg] ? allergenRules[alg]() : fullBlob.includes(alg);
        if (hit) {
          reasons.push(who + '过敏原排除：' + alg);
        }
      }

      const taboos = Array.isArray(m.taboos) ? m.taboos : [];
      for (let t = 0; t < taboos.length; t += 1) {
        const tb = String(taboos[t] || '').trim();
        if (!tb) continue;
        const hit = tabooRules[tb] ? tabooRules[tb]() : fullBlob.includes(tb);
        if (hit) {
          reasons.push(who + '忌口排除：' + tb);
        }
      }

      const tastes = Array.isArray(m.tastes) ? m.tastes : [];
      for (let k = 0; k < tastes.length; k += 1) {
        if (tastes[k]) unionTastes.add(String(tastes[k]));
      }

      if (m.role === 'child') {
        hasChild = true;
        const st = typeof m.childStage === 'string' ? m.childStage : 'unknown';
        if (!CHILD_STAGE_MONTHS[st]) {
          hasUnknownChildStage = true;
        } else if (CHILD_STAGE_MONTHS[st] < youngestChildMonths) {
          youngestChildMonths = CHILD_STAGE_MONTHS[st];
        }
      }
    }

    let childStatus = '';
    if (hasChild) {
      const hasAlcohol = /黄酒|料酒|绍兴酒|花雕|白酒|啤酒|米酒|酒酿|醪糟/.test(ingBlob) || /醉|酒酿/.test(recipe.name);
      const hasCaffeine = (recipe.drinkMeta && recipe.drinkMeta.caffeine === '含咖啡因') ||
        /乌龙茶|红茶|绿茶|龙井|茶叶|抹茶|咖啡|奶茶/.test(fullBlob);
      const hasWholeNuts = /花生仁|花生米|熟花生|松子|核桃|整粒/.test(ingBlob) || /花生汤|核桃酥/.test(recipe.name);
      const hasHoney = /蜂蜜/.test(ingBlob);
      const hasHeavySpiceOrCenturyEgg = /小米辣|朝天椒|剁椒|泡椒|干辣椒|豆瓣酱|花椒|皮蛋|松花蛋/.test(ingBlob);

      // 整粒坚果、茶/咖啡因始终不自动推荐给儿童；无儿童分餐方案时含酒/重辣/蜂蜜（低龄或未知）亦严格排除
      if (hasCaffeine) {
        reasons.push('儿童安全排除：含茶或咖啡因');
      }
      if (hasWholeNuts && (hasUnknownChildStage || youngestChildMonths <= 36)) {
        reasons.push('儿童安全排除：含整粒坚果/花生呛噎风险');
      }
      if (hasHoney && (hasUnknownChildStage || youngestChildMonths <= 12)) {
        reasons.push('儿童安全排除：1岁内或未知月龄禁食蜂蜜');
      }

      if (recipe.childGuide) {
        const reqMonths = parseMinChildMonths(String(recipe.childGuide.minStage || ''));
        if (hasUnknownChildStage) {
          childStatus = '儿童阶段未填：不默认适龄，请家长对照同锅分餐指引人工核对';
          manualSet.add('同桌含未填月龄儿童，系统不默认适龄，请结合分餐卡人工确认');
        } else if (youngestChildMonths < reqMonths) {
          reasons.push('儿童月龄排除：需达 ' + String(recipe.childGuide.minStage));
        } else {
          childStatus = '已核对儿童同锅分餐版（' + String(recipe.childGuide.minStage) + '）';
        }
      } else {
        if (hasAlcohol) {
          reasons.push('儿童安全排除：含酒类/酒酿且无同锅分餐方案');
        }
        if (hasHeavySpiceOrCenturyEgg) {
          reasons.push('儿童安全排除：含辛辣刺激或皮蛋且无分餐方案');
        }
        if (reasons.length === 0) {
          childStatus = hasUnknownChildStage
            ? '儿童阶段未填：不默认适龄，请家长人工核对去骨与减盐'
            : '未设儿童专项分餐卡：请人工核对去刺去骨、剪碎与减盐';
        }
      }
    }

    const uniqueReasons = Array.from(new Set(reasons));
    if (uniqueReasons.length > 0) {
      return {
        excluded: true,
        reasons: uniqueReasons,
        manualCheckNotes: Array.from(manualSet),
        childStatus: childStatus,
        preferenceScore: 0,
        matchedTastes: []
      };
    }

    // 仅在禁忌全部通过后评估口味偏好加分
    const matchedTastes = [];
    if (unionTastes.has('清淡') && !/辣椒|豆瓣酱|花椒|重油/.test(ingBlob)) {
      matchedTastes.push('清淡');
    }
    if (unionTastes.has('酸甜') && (/糖醋|番茄|西红柿|菠萝|荔枝肉|松鼠/.test(fullBlob) || (/醋/.test(ingBlob) && /糖/.test(ingBlob)))) {
      matchedTastes.push('酸甜');
    }
    if (unionTastes.has('鲜香') && /虾|鱼|菇|笋|鸡汤|海参|豆腐|蛤|海蛎/.test(ingBlob)) {
      matchedTastes.push('鲜香');
    }
    if (unionTastes.has('软烂') && (/炖|煨|焖|粥|羹|蒸|汤|豆腐/.test(recipe.name + ' ' + stepsBlob))) {
      matchedTastes.push('软烂');
    }
    if (unionTastes.has('快手') && typeof recipe.minutes === 'number' && recipe.minutes <= 25) {
      matchedTastes.push('快手');
    }

    return {
      excluded: false,
      reasons: [],
      manualCheckNotes: Array.from(manualSet),
      childStatus: childStatus,
      preferenceScore: matchedTastes.length,
      matchedTastes: matchedTastes
    };
  }

  /**
   * 从本机存储加载家庭厨房成员配置与过滤开关。
   * @param {StorageLike|null|undefined} storage - 存储实例
   * @returns {{ members: Array<Record<string, unknown>>, applyFilter: boolean }} 家庭厨房状态
   */
  function loadFamilyState(storage) {
    const safe = createSafeStorage(storage);
    const raw = safe.getItem(FAMILY_STORAGE_KEY);
    if (!raw) {
      return { members: [], applyFilter: false };
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.members)) {
        return { members: [], applyFilter: false };
      }
      const cleanMembers = parsed.members
        .filter(function (m) { return m && typeof m === 'object' && typeof m.nickname === 'string' && m.nickname.trim(); })
        .map(function (m, idx) {
          return {
            id: typeof m.id === 'string' && m.id ? m.id : 'm-' + String(idx + 1),
            nickname: m.nickname.trim().slice(0, 20),
            role: m.role === 'child' ? 'child' : 'adult',
            childStage: typeof m.childStage === 'string' ? m.childStage : 'unknown',
            allergens: Array.isArray(m.allergens) ? m.allergens.map(String).filter(Boolean) : [],
            taboos: Array.isArray(m.taboos) ? m.taboos.map(String).filter(Boolean) : [],
            tastes: Array.isArray(m.tastes) ? m.tastes.map(String).filter(Boolean) : [],
            active: m.active !== false
          };
        });
      return {
        members: cleanMembers,
        applyFilter: Boolean(parsed.applyFilter)
      };
    } catch (_err) {
      return { members: [], applyFilter: false };
    }
  }

  /**
   * 保存家庭厨房成员与开关到本机存储。
   * @param {StorageLike|null|undefined} storage - 存储实例
   * @param {{ members: Array<Record<string, unknown>>, applyFilter: boolean }} familyState - 待保存状态
   * @returns {boolean} 是否写入成功
   */
  function saveFamilyState(storage, familyState) {
    if (!familyState || typeof familyState !== 'object') {
      return false;
    }
    const safe = createSafeStorage(storage);
    safe.setItem(FAMILY_STORAGE_KEY, JSON.stringify({
      members: Array.isArray(familyState.members) ? familyState.members : [],
      applyFilter: Boolean(familyState.applyFilter)
    }));
    return true;
  }

  /**
   * 将食材名称归一化为标准采购主词，使“西红柿/番茄”“洋芋/土豆”“鸡蛋液/鸡蛋”可准确匹配库存。
   * @param {string} rawName - 原始食材名
   * @returns {string} 归一化后的标准食材名
   */
  function canonicalizeIngredientName(rawName) {
    const rawTrimmed = typeof rawName === 'string' ? rawName.trim() : '';
    if (!rawTrimmed) return '';
    const clean = rawTrimmed.replace(/[（(][^）)]*[）)]/g, '').trim() || rawTrimmed;
    const directMap = {
      '西红柿': '番茄',
      '熟透番茄': '番茄',
      '马铃薯': '土豆',
      '洋芋': '土豆',
      '鸡子': '鸡蛋',
      '土鸡蛋': '鸡蛋',
      '鲜蛋': '鸡蛋',
      '鸡蛋液': '鸡蛋',
      '蛋液': '鸡蛋',
      '生姜': '姜',
      '老姜': '姜',
      '姜片': '姜',
      '姜丝': '姜',
      '姜末': '姜',
      '大蒜': '蒜',
      '蒜瓣': '蒜',
      '蒜末': '蒜',
      '蒜蓉': '蒜',
      '小葱': '小葱',
      '香葱': '小葱',
      '葱花': '小葱',
      '葱末': '小葱',
      '葱段': '大葱',
      '葱白': '大葱',
      '京葱': '大葱',
      '北豆腐': '豆腐',
      '南豆腐': '豆腐',
      '嫩豆腐': '豆腐',
      '老豆腐': '豆腐',
      '内酯豆腐': '豆腐',
      '水豆腐': '豆腐',
      '徽州盐卤白豆腐': '豆腐',
      '细砂糖': '白糖',
      '冰糖碎': '冰糖',
      '黄冰糖': '冰糖',
      '干红辣椒': '干辣椒',
      '绍兴黄酒': '黄酒',
      '高度米酒': '料酒',
      '玉米淀粉': '玉米淀粉',
      '生粉': '玉米淀粉',
      '淀粉': '玉米淀粉',
      '芫荽': '香菜',
      '青瓜': '黄瓜',
      '荸荠': '马蹄',
      '桂鱼': '鳜鱼',
      '海蛎': '海蛎',
      '牡蛎': '海蛎'
    };
    if (Object.prototype.hasOwnProperty.call(directMap, clean)) {
      return directMap[clean];
    }
    for (let i = 0; i < SYNONYM_GROUPS.length; i += 1) {
      const grp = SYNONYM_GROUPS[i];
      if (grp.includes(clean)) {
        return grp[0];
      }
    }
    return clean;
  }

  /**
   * 归一化数量与单位，仅对可精确换算的质量（千克/克）与体积（升/毫升）统一单位，其余异单位分列。
   * @param {number|null} amount - 数值（未知时为 null）
   * @param {string} unit - 原始单位
   * @returns {{ amount: number|null, unit: string, unitKey: string }} 换算后的标准量与单位分组键
   */
  function normalizeUnitAndAmount(amount, unit) {
    const u = typeof unit === 'string' ? unit.trim() : '';
    if (amount === null || typeof amount !== 'number' || !Number.isFinite(amount)) {
      return { amount: null, unit: u, unitKey: 'raw:' + (u || '无单位') };
    }
    if (u === '千克' || u === '公斤' || u.toLowerCase() === 'kg') {
      return { amount: amount * 1000, unit: '克', unitKey: 'mass:克' };
    }
    if (u === '克' || u.toLowerCase() === 'g') {
      return { amount: amount, unit: '克', unitKey: 'mass:克' };
    }
    if (u === '升' || u.toLowerCase() === 'l') {
      return { amount: amount * 1000, unit: '毫升', unitKey: 'vol:毫升' };
    }
    if (u === '毫升' || u.toLowerCase() === 'ml') {
      return { amount: amount, unit: '毫升', unitKey: 'vol:毫升' };
    }
    return { amount: amount, unit: u || '份', unitKey: 'unit:' + (u || '份') };
  }

  /**
   * 解析用户输入的库存食材文本（如 "番茄 500克, 鸡蛋 6个, 土豆"）为结构化库存条目数组。
   * @param {string} inputText - 库存输入字符串
   * @returns {Array<{ name: string, canonical: string, amount: number|null, unit: string, unitKey: string }>} 库存条目列表
   */
  function parsePantryInput(inputText) {
    if (typeof inputText !== 'string' || !inputText.trim()) {
      return [];
    }
    const parts = inputText.split(/[,，;；\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    const items = [];
    for (let i = 0; i < parts.length; i += 1) {
      const seg = parts[i];
      const match = seg.match(/^([^\d\s]+)\s*(\d+(?:\.\d+)?)\s*([^\d\s]*)$/);
      if (match) {
        const rawName = match[1].trim();
        const num = Number(match[2]);
        const norm = normalizeUnitAndAmount(num, match[3].trim());
        items.push({
          name: rawName,
          canonical: canonicalizeIngredientName(rawName),
          amount: norm.amount,
          unit: norm.unit,
          unitKey: norm.unitKey
        });
      } else {
        const bareName = seg.replace(/\s+/g, '');
        if (bareName) {
          items.push({
            name: bareName,
            canonical: canonicalizeIngredientName(bareName),
            amount: null,
            unit: '',
            unitKey: 'raw:不限'
          });
        }
      }
    }
    return items;
  }

  /**
   * 判断某配料是否属于日常饮用水或用户已勾选的家中常备调料。
   * @param {string} ingredientName - 配料名称
   * @param {string[]} checkedSeasonings - 已勾选的常备调料列表
   * @returns {boolean} 是否免计入缺料与采购单
   */
  function isWaterOrCheckedSeasoning(ingredientName, checkedSeasonings) {
    const name = typeof ingredientName === 'string' ? ingredientName.trim() : '';
    if (!name) return true;
    const baseName = name.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (
      !/气泡水|苏打水|牛奶|鸡汤|高汤|泡椒|椰子水/.test(name) &&
      (/^(?:水|清水|温水|温开水|热水|沸水|开水|滚开水|滚沸开水|冷水|凉水|凉开水|凉白开|冰水|冰块|食用冰块|饮用水|纯净水|煮锅水|蒸锅水|焯水与蒸锅水)$/.test(baseName) ||
        /(?:清水|温水|温开水|热水|沸水|开水|冷水|凉白开|锅水|浸泡水)$/.test(baseName))
    ) {
      return true;
    }
    const checked = Array.isArray(checkedSeasonings) ? checkedSeasonings : [];
    const canon = canonicalizeIngredientName(name);
    return checked.some(function (s) {
      const sc = canonicalizeIngredientName(s);
      if (s === '葱' && /^(?:葱|小葱|大葱|香葱|葱花|葱段|葱白|葱末)$/.test(baseName)) return true;
      if (s === '姜' && /^(?:姜|生姜|老姜|姜片|姜丝|姜末)$/.test(baseName)) return true;
      if (s === '蒜' && /^(?:蒜|大蒜|蒜末|蒜瓣|蒜蓉|蒜片)$/.test(baseName)) return true;
      if (s === '食用油' && /^(?:食用油|植物油|菜籽油|花生油)$/.test(baseName)) return true;
      return name === s || baseName === s || canon === sc;
    });
  }

  /**
   * 基于手头食材、常备调料和家庭限制，将可选菜谱分为“现在能做”“缺一种”“30分钟内”三组。
   * @param {NormalizedRecipe[]} recipes - 全量菜谱
   * @param {Array<{ name: string, canonical: string, amount: number|null, unit: string, unitKey: string }>} pantryItems - 当前库存
   * @param {string[]} checkedSeasonings - 已勾选常备调料
   * @param {Array<Record<string, unknown>>} [familyMembers] - 在席家庭成员（严格遵守禁忌）
   * @returns {{ canCookNow: NormalizedRecipe[], missingOne: Array<{ recipe: NormalizedRecipe, missing: string }>, under30Min: Array<{ recipe: NormalizedRecipe, missing: string }> }} 三组匹配结果
   */
  function classifyRecipesByPantry(recipes, pantryItems, checkedSeasonings, familyMembers) {
    const empty = { canCookNow: [], missingOne: [], under30Min: [] };
    if (!Array.isArray(recipes) || !Array.isArray(pantryItems) || pantryItems.length === 0) {
      return empty;
    }
    const pantryCanonSet = new Set(pantryItems.map(function (p) { return p.canonical; }));
    const pantryTermsSet = new Set();
    for (let pi = 0; pi < pantryItems.length; pi += 1) {
      const pItem = pantryItems[pi];
      if (pItem.name) pantryTermsSet.add(pItem.name);
      if (pItem.canonical) pantryTermsSet.add(pItem.canonical);
      for (let gi = 0; gi < SYNONYM_GROUPS.length; gi += 1) {
        const grp = SYNONYM_GROUPS[gi];
        if (grp.includes(pItem.name) || grp.includes(pItem.canonical)) {
          for (let wi = 0; wi < grp.length; wi += 1) {
            pantryTermsSet.add(grp[wi]);
          }
        }
      }
    }
    const pantryRawNames = Array.from(pantryTermsSet);

    const hasPantryMatch = function (ingName) {
      const c = canonicalizeIngredientName(ingName);
      if (pantryCanonSet.has(c)) return true;
      return pantryRawNames.some(function (pn) {
        return ingName.includes(pn) || pn.includes(ingName);
      });
    };

    const canCookNow = [];
    const missingOne = [];
    const under30Min = [];

    for (let i = 0; i < recipes.length; i += 1) {
      const recipe = recipes[i];
      const evalRes = evaluateRecipeForFamily(recipe, familyMembers || []);
      if (evalRes.excluded) {
        continue;
      }

      const requiredIngs = [];
      let hitPantryCount = 0;
      for (let j = 0; j < recipe.ingredients.length; j += 1) {
        const ingName = recipe.ingredients[j][0];
        if (isWaterOrCheckedSeasoning(ingName, checkedSeasonings)) {
          continue;
        }
        if (hasPantryMatch(ingName)) {
          hitPantryCount += 1;
        } else {
          requiredIngs.push(ingName);
        }
      }

      if (hitPantryCount === 0 && requiredIngs.length > 0) {
        continue;
      }

      if (requiredIngs.length === 0) {
        canCookNow.push(recipe);
        if (typeof recipe.minutes === 'number' && recipe.minutes <= 30) {
          under30Min.push({ recipe: recipe, missing: '' });
        }
      } else if (requiredIngs.length === 1) {
        const item = { recipe: recipe, missing: requiredIngs[0] };
        missingOne.push(item);
        if (typeof recipe.minutes === 'number' && recipe.minutes <= 30) {
          under30Min.push(item);
        }
      }
    }

    return {
      canCookNow: canCookNow,
      missingOne: missingOne,
      under30Min: under30Min
    };
  }

  /**
   * 判断某菜谱是否可作为早/中/晚正餐主槽位候选（饮品和纯甜点点心仅作搭配，不占正餐主位）。
   * @param {NormalizedRecipe} recipe - 菜谱对象
   * @param {string} mealSlot - '早餐' | '午餐' | '晚餐'
   * @returns {boolean} 是否可排入该正餐主槽位
   */
  function isMainMealCandidate(recipe, mealSlot) {
    if (!recipe || !matchesMeal(recipe.meals, mealSlot)) {
      return false;
    }
    const cats = Array.isArray(recipe.categories) ? recipe.categories : [];
    if (cats.includes('饮品')) {
      return false;
    }
    if (cats.includes('点心') && !cats.includes('主食')) {
      return false;
    }
    return true;
  }

  /**
   * 按天数（1或7天）、人数、单餐限时和家庭禁忌生成或重排餐单；保留已锁定餐次，避免连续重复，无可选菜时明示缺口且绝不放宽禁忌。
   * @param {NormalizedRecipe[]} recipes - 全量菜谱
   * @param {Object} config - 排餐配置
   * @param {number} [config.days=1] - 排餐天数（1 或 7）
   * @param {number} [config.servings=2] - 用餐人数
   * @param {number} [config.maxMinutes=0] - 单餐限时（0 表示不限）
   * @param {Array<Record<string, unknown>>} [config.familyMembers] - 在席家庭成员
   * @param {Array<{ name: string, canonical: string }>} [config.pantryItems] - 库存食材
   * @param {Object|null} [existingPlan] - 既有排餐结果（用于保留 locked 槽位）
   * @returns {{ days: number, servings: number, maxMinutes: number, schedule: Array<{ day: number, slots: Record<string, { recipeId: string|null, locked: boolean, pairingName: string, gapReason: string }> }> }} 完整排餐计划
   */
  function generateMealPlan(recipes, config, existingPlan) {
    const cfg = config || {};
    const days = cfg.days === 7 ? 7 : 1;
    const servings = typeof cfg.servings === 'number' && cfg.servings >= 1
      ? Math.min(MAX_SERVINGS, Math.round(cfg.servings))
      : 2;
    const maxMinutes = typeof cfg.maxMinutes === 'number' && cfg.maxMinutes > 0 ? cfg.maxMinutes : 0;
    const members = Array.isArray(cfg.familyMembers) ? cfg.familyMembers : [];
    const pantryCanon = new Set(
      (Array.isArray(cfg.pantryItems) ? cfg.pantryItems : []).map(function (p) { return p.canonical; })
    );

    const safePool = (Array.isArray(recipes) ? recipes : []).filter(function (r) {
      if (maxMinutes > 0 && (typeof r.minutes !== 'number' || r.minutes > maxMinutes)) {
        return false;
      }
      return !evaluateRecipeForFamily(r, members).excluded;
    });

    const pairingDrinksOrSnacks = safePool.filter(function (r) {
      const cats = r.categories || [];
      return cats.includes('饮品') || (cats.includes('点心') && !cats.includes('主食'));
    });

    const scoreCandidate = function (r) {
      let score = evaluateRecipeForFamily(r, members).preferenceScore * 3;
      if (pantryCanon.size > 0) {
        const hits = r.ingredients.filter(function (ing) {
          return pantryCanon.has(canonicalizeIngredientName(ing[0]));
        }).length;
        score += hits * 2;
      }
      return score;
    };

    const mealOrder = ['早餐', '午餐', '晚餐'];
    const prevSchedule = existingPlan && Array.isArray(existingPlan.schedule) ? existingPlan.schedule : [];
    const recipeById = new Map((Array.isArray(recipes) ? recipes : []).map(function (r) { return [r.id, r]; }));

    const schedule = [];
    const usageCounts = new Map();

    for (let d = 0; d < days; d += 1) {
      const prevDayObj = prevSchedule[d];
      /** @type {Record<string, { recipeId: string|null, locked: boolean, pairingName: string, gapReason: string }>} */
      const daySlots = {};

      // 先登记当天已锁定且仍存在的餐次
      for (let m = 0; m < mealOrder.length; m += 1) {
        const slotName = mealOrder[m];
        const oldSlot = prevDayObj && prevDayObj.slots ? prevDayObj.slots[slotName] : null;
        if (oldSlot && oldSlot.locked && oldSlot.recipeId && recipeById.has(oldSlot.recipeId)) {
          daySlots[slotName] = {
            recipeId: oldSlot.recipeId,
            locked: true,
            pairingName: oldSlot.pairingName || '',
            gapReason: ''
          };
          usageCounts.set(oldSlot.recipeId, (usageCounts.get(oldSlot.recipeId) || 0) + 1);
        }
      }

      for (let m = 0; m < mealOrder.length; m += 1) {
        const slotName = mealOrder[m];
        if (daySlots[slotName] && daySlots[slotName].locked) {
          continue;
        }

        const candidates = safePool
          .filter(function (r) { return isMainMealCandidate(r, slotName); })
          .sort(function (a, b) {
            const diff = scoreCandidate(b) - scoreCandidate(a);
            return diff !== 0 ? diff : a.id.localeCompare(b.id);
          });

        if (candidates.length === 0) {
          const reasonParts = [];
          if (maxMinutes > 0) reasonParts.push('限时≤' + String(maxMinutes) + '分钟');
          if (members.length > 0) reasonParts.push('严格遵守家庭过敏原与忌口（未放宽限制）');
          daySlots[slotName] = {
            recipeId: null,
            locked: false,
            pairingName: '',
            gapReason: '无可选' + slotName + '正餐' + (reasonParts.length ? '（约束：' + reasonParts.join('、') + '）' : '')
          };
          continue;
        }

        // 防连续重复：避开昨天同餐次、今天已选餐次及下一天已锁定的同餐次
        const forbiddenIds = new Set();
        if (d > 0 && schedule[d - 1].slots[slotName] && schedule[d - 1].slots[slotName].recipeId) {
          forbiddenIds.add(schedule[d - 1].slots[slotName].recipeId);
        }
        const nextDayOld = prevSchedule[d + 1];
        if (nextDayOld && nextDayOld.slots && nextDayOld.slots[slotName] && nextDayOld.slots[slotName].locked && nextDayOld.slots[slotName].recipeId) {
          forbiddenIds.add(nextDayOld.slots[slotName].recipeId);
        }
        for (let pm = 0; pm < mealOrder.length; pm += 1) {
          const existingSameDay = daySlots[mealOrder[pm]];
          if (existingSameDay && existingSameDay.recipeId) {
            forbiddenIds.add(existingSameDay.recipeId);
          }
        }

        let nonAdjacent = candidates.filter(function (r) { return !forbiddenIds.has(r.id); });
        if (nonAdjacent.length === 0) {
          nonAdjacent = candidates;
        }

        nonAdjacent.sort(function (a, b) {
          const ua = usageCounts.get(a.id) || 0;
          const ub = usageCounts.get(b.id) || 0;
          if (ua !== ub) return ua - ub;
          return scoreCandidate(b) - scoreCandidate(a);
        });

        const chosen = nonAdjacent[0];
        usageCounts.set(chosen.id, (usageCounts.get(chosen.id) || 0) + 1);

        let pairingName = '';
        if (pairingDrinksOrSnacks.length > 0 && (slotName === '早餐' || slotName === '晚餐')) {
          const pairItem = pairingDrinksOrSnacks[(d * 3 + m) % pairingDrinksOrSnacks.length];
          pairingName = pairItem ? pairItem.name : '';
        }

        daySlots[slotName] = {
          recipeId: chosen.id,
          locked: false,
          pairingName: pairingName,
          gapReason: ''
        };
      }

      schedule.push({ day: d + 1, slots: daySlots });
    }

    return {
      days: days,
      servings: servings,
      maxMinutes: maxMinutes,
      schedule: schedule
    };
  }

  /**
   * 单独更换排餐表中指定某天某餐的菜品，避开当前菜与相邻餐次重复，并联动触发采购单重算。
   * @param {NormalizedRecipe[]} recipes - 全量菜谱
   * @param {ReturnType<typeof generateMealPlan>} plan - 当前排餐计划
   * @param {number} dayIndex - 日期下标（从 0 开始）
   * @param {string} mealSlot - '早餐' | '午餐' | '晚餐'
   * @param {Object} [config] - 家庭成员与限时约束
   * @returns {{ plan: ReturnType<typeof generateMealPlan>, swapped: boolean, message: string }} 换菜结果
   */
  function swapMealPlanSlot(recipes, plan, dayIndex, mealSlot, config) {
    if (!plan || !Array.isArray(plan.schedule) || !plan.schedule[dayIndex] || !plan.schedule[dayIndex].slots[mealSlot]) {
      return { plan: plan, swapped: false, message: '未找到对应餐次槽位' };
    }
    const cfg = config || {};
    const maxMinutes = plan.maxMinutes || 0;
    const members = Array.isArray(cfg.familyMembers) ? cfg.familyMembers : [];

    const candidates = (Array.isArray(recipes) ? recipes : []).filter(function (r) {
      if (maxMinutes > 0 && (typeof r.minutes !== 'number' || r.minutes > maxMinutes)) {
        return false;
      }
      if (evaluateRecipeForFamily(r, members).excluded) {
        return false;
      }
      return isMainMealCandidate(r, mealSlot);
    });

    const nextSchedule = plan.schedule.map(function (dayObj) {
      const clonedSlots = {};
      const keys = Object.keys(dayObj.slots);
      for (let i = 0; i < keys.length; i += 1) {
        clonedSlots[keys[i]] = Object.assign({}, dayObj.slots[keys[i]]);
      }
      return { day: dayObj.day, slots: clonedSlots };
    });

    const targetSlot = nextSchedule[dayIndex].slots[mealSlot];
    const currentId = targetSlot.recipeId;

    const otherCandidates = candidates.filter(function (r) { return r.id !== currentId; });
    if (otherCandidates.length === 0) {
      return {
        plan: Object.assign({}, plan, { schedule: nextSchedule }),
        swapped: false,
        message: '在当前时长与家庭禁忌限制下无其他可替换菜谱'
      };
    }

    const neighborIds = new Set();
    if (dayIndex > 0 && nextSchedule[dayIndex - 1].slots[mealSlot].recipeId) {
      neighborIds.add(nextSchedule[dayIndex - 1].slots[mealSlot].recipeId);
    }
    if (dayIndex + 1 < nextSchedule.length && nextSchedule[dayIndex + 1].slots[mealSlot].recipeId) {
      neighborIds.add(nextSchedule[dayIndex + 1].slots[mealSlot].recipeId);
    }
    const sameDayMeals = ['早餐', '午餐', '晚餐'];
    for (let i = 0; i < sameDayMeals.length; i += 1) {
      const sid = nextSchedule[dayIndex].slots[sameDayMeals[i]].recipeId;
      if (sid && sameDayMeals[i] !== mealSlot) neighborIds.add(sid);
    }

    const preferredPool = otherCandidates.filter(function (r) { return !neighborIds.has(r.id); });
    const pool = preferredPool.length > 0 ? preferredPool : otherCandidates;
    const currIdx = candidates.findIndex(function (r) { return r.id === currentId; });
    const pick = pool[(currIdx + 1) % pool.length];

    targetSlot.recipeId = pick.id;
    targetSlot.gapReason = '';

    return {
      plan: Object.assign({}, plan, { schedule: nextSchedule }),
      swapped: true,
      message: '已更换为 ' + pick.name
    };
  }

  /**
   * 按排餐计划与用餐人数合并采购清单，自动扣减同单位库存并对无法换算的不同单位分列展示。
   * @param {ReturnType<typeof generateMealPlan>|null} plan - 排餐计划
   * @param {NormalizedRecipe[]} recipes - 全量菜谱
   * @param {Array<{ name: string, canonical: string, amount: number|null, unit: string, unitKey: string }>} pantryItems - 手头库存
   * @param {string[]} checkedSeasonings - 已勾选免购常备调料
   * @returns {{ toBuy: Array<{ name: string, neededText: string, totalAmount: number, buyAmount: number, deductedAmount: number, unit: string, note: string }>, covered: Array<{ name: string, text: string }>, unquantifiedNotes: string[] }} 采购清单汇总
   */
  function buildShoppingList(plan, recipes, pantryItems, checkedSeasonings) {
    const empty = { toBuy: [], covered: [], unquantifiedNotes: [] };
    if (!plan || !Array.isArray(plan.schedule) || !Array.isArray(recipes)) {
      return empty;
    }
    const recipeById = new Map(recipes.map(function (r) { return [r.id, r]; }));
    const targetServings = plan.servings || 2;

    /** @type {Map<string, { canonical: string, displayName: string, amount: number, unit: string, unitKey: string }>} */
    const aggregated = new Map();

    for (let d = 0; d < plan.schedule.length; d += 1) {
      const slots = plan.schedule[d].slots || {};
      const mealKeys = ['早餐', '午餐', '晚餐'];
      for (let m = 0; m < mealKeys.length; m += 1) {
        const slot = slots[mealKeys[m]];
        if (!slot || !slot.recipeId) continue;
        const recipe = recipeById.get(slot.recipeId);
        if (!recipe) continue;
        const scaled = scaleIngredients(recipe.ingredients, recipe.servings, targetServings);
        for (let i = 0; i < scaled.length; i += 1) {
          const ing = scaled[i];
          if (isWaterOrCheckedSeasoning(ing.name, checkedSeasonings)) {
            continue;
          }
          const canon = canonicalizeIngredientName(ing.name);
          const numVal = typeof ing.amount === 'number' && Number.isFinite(ing.amount) ? ing.amount : null;
          const norm = normalizeUnitAndAmount(numVal, ing.unit);
          const groupKey = canon + '||' + norm.unitKey;

          if (!aggregated.has(groupKey)) {
            aggregated.set(groupKey, {
              canonical: canon,
              displayName: canon,
              amount: norm.amount || 0,
              unit: norm.unit,
              unitKey: norm.unitKey
            });
          } else if (norm.amount !== null) {
            aggregated.get(groupKey).amount += norm.amount;
          }
        }
      }
    }

    // 建立可扣减库存池（按 canonical||unitKey 汇总数值库存，同时记录无数量或异单位库存提示）
    const stockPool = new Map();
    const pantryByCanon = new Map();
    const safePantry = Array.isArray(pantryItems) ? pantryItems : [];
    for (let i = 0; i < safePantry.length; i += 1) {
      const p = safePantry[i];
      if (!pantryByCanon.has(p.canonical)) {
        pantryByCanon.set(p.canonical, []);
      }
      pantryByCanon.get(p.canonical).push(p);
      if (typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0) {
        const skey = p.canonical + '||' + p.unitKey;
        stockPool.set(skey, (stockPool.get(skey) || 0) + p.amount);
      }
    }

    const toBuy = [];
    const covered = [];
    const unquantifiedNotes = [];

    const entries = Array.from(aggregated.values()).sort(function (a, b) {
      const c = a.displayName.localeCompare(b.displayName, 'zh-CN');
      return c !== 0 ? c : a.unit.localeCompare(b.unit, 'zh-CN');
    });

    for (let i = 0; i < entries.length; i += 1) {
      const row = entries[i];
      const skey = row.canonical + '||' + row.unitKey;
      const available = stockPool.get(skey) || 0;
      const deducted = Math.min(row.amount, available);
      if (deducted > 0) {
        stockPool.set(skey, available - deducted);
      }
      const remaining = Math.max(0, row.amount - deducted);

      let note = '';
      const otherStock = pantryByCanon.get(row.canonical) || [];
      if (deducted > 0) {
        note = '总需 ' + formatAmount(row.amount) + row.unit + '，已扣库存 ' + formatAmount(deducted) + row.unit;
      } else if (otherStock.length > 0) {
        note = '库存已登记该食材（未填数量或单位不同，请核对实物后酌减）';
        unquantifiedNotes.push(row.displayName + '：需求单位为「' + row.unit + '」，与库存登记单位不同或未填量，已分列保留');
      }

      if (remaining <= 0.0001 && row.amount > 0) {
        covered.push({
          name: row.displayName,
          text: '已备齐（需 ' + formatAmount(row.amount) + ' ' + row.unit + '，库存足额抵扣）'
        });
      } else {
        const buyDisp = formatAmount(remaining);
        toBuy.push({
          name: row.displayName,
          neededText: buyDisp + ' ' + row.unit,
          totalAmount: row.amount,
          buyAmount: remaining,
          deductedAmount: deducted,
          unit: row.unit,
          note: note
        });
      }
    }

    return {
      toBuy: toBuy,
      covered: covered,
      unquantifiedNotes: unquantifiedNotes
    };
  }

  /**
   * 从本机存储读取智能配餐状态（库存、常备调料勾选及已保存的排餐表）。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @returns {{ pantryText: string, pantryItems: Array<any>, checkedSeasonings: string[], plan: any }} 配餐持久化状态
   */
  function loadPlannerState(storage) {
    const safe = createSafeStorage(storage);
    const raw = safe.getItem(PLANNER_STORAGE_KEY);
    if (!raw) {
      return {
        pantryText: '',
        pantryItems: [],
        checkedSeasonings: DEFAULT_STAPLE_SEASONINGS.slice(),
        plan: null
      };
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('invalid');
      }
      return {
        pantryText: typeof parsed.pantryText === 'string' ? parsed.pantryText : '',
        pantryItems: Array.isArray(parsed.pantryItems) ? parsed.pantryItems : [],
        checkedSeasonings: Array.isArray(parsed.checkedSeasonings)
          ? parsed.checkedSeasonings.map(String)
          : DEFAULT_STAPLE_SEASONINGS.slice(),
        plan: parsed.plan && typeof parsed.plan === 'object' ? parsed.plan : null
      };
    } catch (_err) {
      return {
        pantryText: '',
        pantryItems: [],
        checkedSeasonings: DEFAULT_STAPLE_SEASONINGS.slice(),
        plan: null
      };
    }
  }

  /**
   * 将智能配餐状态写入本机存储以支持页面刷新后完整恢复锁定餐次与库存扣减。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @param {Object} plannerState - 待保存状态
   * @returns {boolean} 是否保存成功
   */
  function savePlannerState(storage, plannerState) {
    if (!plannerState || typeof plannerState !== 'object') {
      return false;
    }
    const safe = createSafeStorage(storage);
    safe.setItem(PLANNER_STORAGE_KEY, JSON.stringify(plannerState));
    return true;
  }

  /**
   * 按搜索词（含同义词与多食材交集）、菜系、类型、三餐、耗时、无糖/免烤箱、家庭禁忌和排序过滤菜谱列表。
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
    const targetCategory = typeof opts.category === 'string' ? opts.category.trim() : '';
    const targetMeal = typeof opts.meal === 'string' ? opts.meal.trim() : '';
    const maxMinutes = typeof opts.maxMinutes === 'number' && opts.maxMinutes > 0 ? opts.maxMinutes : 0;
    const noAddedSugar = Boolean(opts.noAddedSugar);
    const noOven = Boolean(opts.noOven);
    const familySafe = Boolean(opts.familySafe);
    const familyMembers = Array.isArray(opts.familyMembers) ? opts.familyMembers : [];
    const favoritesOnly = Boolean(opts.favoritesOnly);
    const sortBy = opts.sortBy || 'default';

    const filtered = recipes.filter(function (recipe) {
      if (favoritesOnly && !favMap[recipe.id]) {
        return false;
      }
      if (!matchesCuisine(recipe.cuisine, targetCuisine)) {
        return false;
      }
      if (targetCategory) {
        const cats = Array.isArray(recipe.categories) ? recipe.categories : [];
        if (!cats.includes(targetCategory)) {
          return false;
        }
      }
      if (!matchesMeal(recipe.meals, targetMeal)) {
        return false;
      }
      if (maxMinutes > 0) {
        if (typeof recipe.minutes !== 'number' || !Number.isFinite(recipe.minutes) || recipe.minutes > maxMinutes) {
          return false;
        }
      }
      if (noAddedSugar && !isRecipeNoAddedSugar(recipe)) {
        return false;
      }
      if (noOven && !isRecipeNoOven(recipe)) {
        return false;
      }
      if (familySafe && familyMembers.length > 0) {
        if (evaluateRecipeForFamily(recipe, familyMembers).excluded) {
          return false;
        }
      }
      if (tokenGroups.length > 0) {
        const ingredients = (recipe.ingredients || []).map(function (ing) { return ing[0]; });
        const searchFields = [
          recipe.name,
          recipe.cuisine,
          recipe.region,
          recipe.difficulty,
          isRecipeNoAddedSugar(recipe) ? '无额外加糖 无糖' : '',
          isRecipeNoOven(recipe) ? '不用烤箱 免烤箱' : ''
        ]
          .concat(recipe.aliases || [])
          .concat(recipe.categories || [])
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

    if (familySafe && familyMembers.length > 0 && sortBy === 'default') {
      return filtered
        .map(function (item, idx) {
          return {
            item: item,
            idx: idx,
            pref: evaluateRecipeForFamily(item, familyMembers).preferenceScore
          };
        })
        .sort(function (a, b) {
          return b.pref !== a.pref ? b.pref - a.pref : a.idx - b.idx;
        })
        .map(function (entry) { return entry.item; });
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
   * 按当前时段（早/午/晚）与在席家庭禁忌，从真实菜库挑选“今日开饭”每日推荐列表。
   * @param {NormalizedRecipe[]} recipes - 规范化菜谱数组
   * @param {{ hour?: number, familySafe?: boolean, familyMembers?: Array<Record<string, unknown>>, limit?: number }} [options] - 推荐选项
   * @returns {{ mealSlot: string, picks: NormalizedRecipe[] }} 推荐时段与推荐菜谱
   */
  function selectTodayPicks(recipes, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const hour = typeof opts.hour === 'number' && Number.isFinite(opts.hour)
      ? opts.hour
      : (new Date()).getHours();
    const mealSlot = hour < 10 ? '早餐' : (hour < 16 ? '午餐' : '晚餐');
    if (!Array.isArray(recipes) || recipes.length === 0) {
      return { mealSlot: mealSlot, picks: [] };
    }
    const limit = typeof opts.limit === 'number' && opts.limit > 0 ? Math.floor(opts.limit) : 4;
    const members = opts.familySafe && Array.isArray(opts.familyMembers) ? opts.familyMembers : [];

    const eligible = recipes.filter(function (r) {
      if (members.length > 0 && evaluateRecipeForFamily(r, members).excluded) {
        return false;
      }
      return true;
    });
    const slotMain = eligible.filter(function (r) {
      return isMainMealCandidate(r, mealSlot);
    });
    const pool = slotMain.length > 0 ? slotMain : eligible;

    const picked = [];
    const seenCuisines = new Set();
    for (let i = 0; i < pool.length && picked.length < limit; i += 1) {
      const c = pool[i].cuisine || '家常';
      if (!seenCuisines.has(c)) {
        seenCuisines.add(c);
        picked.push(pool[i]);
      }
    }
    for (let i = 0; i < pool.length && picked.length < limit; i += 1) {
      if (!picked.includes(pool[i])) {
        picked.push(pool[i]);
      }
    }
    return { mealSlot: mealSlot, picks: picked };
  }

  /**
   * 包装浏览器 localStorage 或自定义存储，区分访问受限（SecurityError）与容量超限（QuotaExceededError），确保大体积图片超限时小体积文字仍能写入持久存储。
   * @param {StorageLike|null|undefined} rawStorage - 原始存储实例
   * @returns {StorageLike & { isDegraded: function(): boolean, trySetItem: function(string, string): { ok: boolean, quotaExceeded: boolean } }} 安全不抛错的存储适配器
   */
  function createSafeStorage(rawStorage) {
    if (rawStorage && typeof (/** @type {any} */ (rawStorage)).isDegraded === 'function' && typeof (/** @type {any} */ (rawStorage)).trySetItem === 'function') {
      return /** @type {any} */ (rawStorage);
    }
    /** @type {Record<string, string>} */
    const memoryFallback = {};
    let accessBlocked = !rawStorage || typeof rawStorage.getItem !== 'function' || typeof rawStorage.setItem !== 'function';
    let lastQuotaExceeded = false;

    const isQuotaError = function (err) {
      const msg = err && (err.name || err.message) ? String(err.name || '') + ' ' + String(err.message || '') : '';
      return /quota|exceeded|space|full/i.test(msg);
    };

    const tryWrite = function (key, value) {
      const strVal = String(value);
      memoryFallback[key] = strVal;
      if (accessBlocked || !rawStorage) {
        return { ok: false, quotaExceeded: false };
      }
      try {
        rawStorage.setItem(key, strVal);
        lastQuotaExceeded = false;
        return { ok: true, quotaExceeded: false };
      } catch (err) {
        if (isQuotaError(err)) {
          lastQuotaExceeded = true;
          return { ok: false, quotaExceeded: true };
        }
        accessBlocked = true;
        return { ok: false, quotaExceeded: false };
      }
    };

    return {
      isDegraded: function () {
        return accessBlocked || lastQuotaExceeded;
      },
      trySetItem: tryWrite,
      getItem: function (key) {
        if (!accessBlocked && rawStorage) {
          try {
            return rawStorage.getItem(key);
          } catch (_err) {
            accessBlocked = true;
          }
        }
        return Object.prototype.hasOwnProperty.call(memoryFallback, key) ? memoryFallback[key] : null;
      },
      setItem: function (key, value) {
        tryWrite(key, value);
      },
      removeItem: function (key) {
        delete memoryFallback[key];
        if (!accessBlocked && rawStorage && typeof rawStorage.removeItem === 'function') {
          try {
            rawStorage.removeItem(key);
          } catch (_err) {
            accessBlocked = true;
          }
        }
      }
    };
  }

  /**
   * 规范化单条「灶边小记」美食日记记录，支持可空菜号（菜库外的家常饭）并过滤非法图片协议与超量照片（最多 3 张）。
   * @param {unknown} raw - 原始小记输入
   * @param {number} [index=0] - 数组下标（用于兜底生成 ID）
   * @returns {{ id: string, dishId: string|null, dishName: string, cookedDate: string, note: string, photos: Array<{ id: string, dataUrl: string, width: number, height: number, originalBytes: number, compressedBytes: number }>, updatedAt: string, version: number }|null} 清洗后的小记对象；无菜名时返回 null
   */
  function normalizeJournalEntry(raw, index) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const obj = /** @type {Record<string, unknown>} */ (raw);
    const dishName = typeof obj.dishName === 'string' ? obj.dishName.trim().slice(0, 60) : '';
    if (!dishName) {
      return null;
    }
    const idx = typeof index === 'number' && Number.isFinite(index) ? index : 0;
    const id = typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : 'j-' + String(Date.now()) + '-' + String(idx + 1);
    const dishId = typeof obj.dishId === 'string' && obj.dishId.trim()
      ? obj.dishId.trim()
      : null;
    const todayStr = (new Date()).toISOString().slice(0, 10);
    const cookedDate = typeof obj.cookedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.cookedDate.trim())
      ? obj.cookedDate.trim()
      : todayStr;
    const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 1000) : '';
    const updatedAt = typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : (new Date()).toISOString();
    const rawVer = Number(obj.version);
    const version = Number.isInteger(rawVer) && rawVer >= 1 ? rawVer : 1;

    const photos = [];
    if (Array.isArray(obj.photos)) {
      for (let i = 0; i < obj.photos.length && photos.length < 3; i += 1) {
        const p = obj.photos[i];
        if (!p || typeof p !== 'object') continue;
        const rec = /** @type {Record<string, unknown>} */ (p);
        const safeDataUrl = sanitizeAssetSrc(rec.dataUrl);
        const isAllowedInline = /^data:image\/(?:jpeg|jpg|png|webp|svg\+xml)[;,]/i.test(safeDataUrl);
        const isAllowedVaultUrl = /^\/api\/photos\/ph_[a-f0-9]{16,40}$/i.test(safeDataUrl);
        if (!safeDataUrl || (!isAllowedInline && !isAllowedVaultUrl)) {
          continue;
        }
        photos.push({
          id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : ('p-' + String(i + 1)),
          dataUrl: safeDataUrl,
          width: typeof rec.width === 'number' && rec.width > 0 ? Math.round(rec.width) : 0,
          height: typeof rec.height === 'number' && rec.height > 0 ? Math.round(rec.height) : 0,
          originalBytes: typeof rec.originalBytes === 'number' && rec.originalBytes >= 0 ? Math.round(rec.originalBytes) : 0,
          compressedBytes: typeof rec.compressedBytes === 'number' && rec.compressedBytes >= 0
            ? Math.round(rec.compressedBytes)
            : safeDataUrl.length
        });
      }
    }

    return {
      id: id,
      dishId: dishId,
      dishName: dishName,
      cookedDate: cookedDate,
      note: note,
      photos: photos,
      updatedAt: updatedAt,
      version: version
    };
  }

  /**
   * 从本机存储加载并清洗「灶边小记」列表，按日记 ID 去重并按更新时间倒序排列。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @returns {Array<NonNullable<ReturnType<typeof normalizeJournalEntry>>>} 小记列表
   */
  function loadJournalEntries(storage) {
    const safe = createSafeStorage(storage);
    const raw = safe.getItem(JOURNAL_STORAGE_KEY);
    if (!raw || typeof raw !== 'string') {
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      const byId = new Map();
      for (let i = 0; i < parsed.length; i += 1) {
        const clean = normalizeJournalEntry(parsed[i], i);
        if (!clean) continue;
        const prev = byId.get(clean.id);
        if (!prev || clean.version >= prev.version) {
          byId.set(clean.id, clean);
        }
      }
      return Array.from(byId.values()).sort(function (a, b) {
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    } catch (_err) {
      return [];
    }
  }

  /**
   * 将「灶边小记」列表保存至本机存储；若因图片体积触发配额空间不足（QuotaExceededError），自动剥离超限图片并优先把文字心得写入持久存储，绝不丢字。
   * @param {StorageLike|null|undefined} storage - 存储对象
   * @param {Array<unknown>} entries - 待保存小记数组
   * @returns {{ saved: boolean, photoDroppedOnQuota: boolean, entries: Array<NonNullable<ReturnType<typeof normalizeJournalEntry>>> }} 保存结果
   */
  function saveJournalEntries(storage, entries) {
    const safe = createSafeStorage(storage);
    const cleanList = [];
    if (Array.isArray(entries)) {
      for (let i = 0; i < entries.length; i += 1) {
        const clean = normalizeJournalEntry(entries[i], i);
        if (clean) cleanList.push(clean);
      }
    }
    const fullAttempt = safe.trySetItem(JOURNAL_STORAGE_KEY, JSON.stringify(cleanList));
    if (fullAttempt.ok) {
      return { saved: true, photoDroppedOnQuota: false, entries: cleanList };
    }
    const hasPhotos = cleanList.some(function (e) { return e.photos.length > 0; });
    if (fullAttempt.quotaExceeded && hasPhotos) {
      const textPreserved = cleanList.map(function (e) {
        return Object.assign({}, e, { photos: [] });
      });
      const retry = safe.trySetItem(JOURNAL_STORAGE_KEY, JSON.stringify(textPreserved));
      return {
        saved: retry.ok,
        photoDroppedOnQuota: true,
        entries: textPreserved
      };
    }
    return { saved: false, photoDroppedOnQuota: false, entries: cleanList };
  }

  /**
   * 为单条「灶边小记」生成可自选字段的「朋友家的饭」离线 SVG 分享卡，严格隔离家庭成员禁忌与原图定位信息。
   * @param {NonNullable<ReturnType<typeof normalizeJournalEntry>>} entry - 规范化小记条目
   * @param {{ includeTitle?: boolean, includeNote?: boolean, includePhoto?: boolean }} [options] - 字段勾选配置
   * @returns {string} 自包含的分享卡 SVG 字符串
   */
  function buildJournalShareCardSvg(entry, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const showTitle = opts.includeTitle !== false;
    const showNote = opts.includeNote !== false;
    const hasPhoto = Boolean(entry && Array.isArray(entry.photos) && entry.photos.length > 0);
    const showPhoto = opts.includePhoto !== false && hasPhoto;

    const titleText = showTitle && entry ? entry.dishName : '家常一餐';
    const dateText = showTitle && entry && entry.cookedDate ? entry.cookedDate : '';
    const rawNote = showNote && entry && entry.note ? entry.note.trim() : '';
    const noteLines = [];
    if (rawNote) {
      for (let i = 0; i < rawNote.length && noteLines.length < 4; i += 20) {
        let slice = rawNote.slice(i, i + 20);
        if (noteLines.length === 3 && i + 20 < rawNote.length) {
          slice = slice.slice(0, 19) + '…';
        }
        noteLines.push(slice);
      }
    } else if (showNote) {
      noteLines.push('小火慢炖，记下一餐寻常滋味。');
    }

    const height = showPhoto ? 480 : 280;
    const textStartY = showPhoto ? 330 : 124;

    const parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 ' + String(height) + '" width="440" height="' + String(height) + '">',
      '<rect width="440" height="' + String(height) + '" fill="#FBF6EC"/>',
      '<rect x="14" y="14" width="412" height="' + String(height - 28) + '" fill="none" stroke="#D6C7B2" stroke-width="1.2"/>',
      '<rect x="28" y="28" width="40" height="22" rx="3" fill="#8B3028"/>',
      '<text x="48" y="43" text-anchor="middle" font-family="Songti SC, STSong, SimSun, serif" font-size="12" font-weight="700" fill="#FBF6EC">有味</text>',
      '<text x="76" y="44" font-family="Songti SC, STSong, SimSun, serif" font-size="14" font-weight="700" fill="#302820">人间有味 · 朋友家的饭</text>'
    ];

    if (dateText) {
      parts.push('<text x="408" y="43" text-anchor="end" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="12" fill="#685846">' + escapeXml(dateText) + '</text>');
    }

    if (showPhoto) {
      const safeImg = sanitizeAssetSrc(entry.photos[0].dataUrl);
      parts.push('<rect x="28" y="62" width="384" height="224" rx="6" fill="#EFE6D6" stroke="#E5D8C3"/>');
      parts.push('<image href="' + escapeXml(safeImg) + '" x="28" y="62" width="384" height="224" preserveAspectRatio="xMidYMid slice"/>');
    } else {
      parts.push('<line x1="28" y1="62" x2="412" y2="62" stroke="#E5D8C3" stroke-width="1"/>');
    }

    parts.push('<text x="28" y="' + String(textStartY) + '" font-family="Songti SC, STSong, SimSun, serif" font-size="22" font-weight="700" fill="#302820">' + escapeXml(titleText) + '</text>');

    for (let i = 0; i < noteLines.length; i += 1) {
      parts.push(
        '<text x="28" y="' + String(textStartY + 34 + i * 24) + '" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="14" fill="#4A3E33">' +
        escapeXml(noteLines[i]) +
        '</text>'
      );
    }

    parts.push('<text x="28" y="' + String(height - 28) + '" font-family="Songti SC, STSong, SimSun, serif" font-size="12" fill="#685846">日子寻常，三餐有味。</text>');
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * 计算备份载荷的确定性 FNV-1a 校验摘要，支持 file:// 离线环境下的完整性核验。
   * @param {unknown} dataObj - 备份核心数据对象
   * @returns {string} 形如 "fnv1a-xxxxxxxx" 的校验字符串
   */
  function computeBackupChecksum(dataObj) {
    const str = JSON.stringify(dataObj == null ? null : dataObj);
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return 'fnv1a-' + hash.toString(16).padStart(8, '0');
  }

  /**
   * 导出全站本机个人记录为带格式版本（v1.0）与校验摘要的可移植备份对象。
   * @param {{ userState?: Partial<UserState>, familyState?: any, plannerState?: any, journalEntries?: Array<any>, exportedAt?: string }} bundle - 当前本机状态集合
   * @returns {{ app: string, formatVersion: string, exportedAt: string, checksum: string, counts: Record<string, number|boolean>, data: { userState: UserState, familyState: any, plannerState: any, journalEntries: Array<any> } }} 完整备份包
   */
  function exportLocalBackupPayload(bundle) {
    const b = bundle && typeof bundle === 'object' ? bundle : {};
    const tmpStore = createSafeStorage({
      _m: {},
      getItem: function (k) { return this._m[k] || null; },
      setItem: function (k, v) { this._m[k] = v; }
    });
    if (b.userState) saveUserState(tmpStore, b.userState);
    if (b.familyState) saveFamilyState(tmpStore, b.familyState);
    if (b.plannerState) savePlannerState(tmpStore, b.plannerState);
    const cleanUser = loadUserState(tmpStore);
    const cleanFamily = loadFamilyState(tmpStore);
    const cleanPlanner = loadPlannerState(tmpStore);
    const cleanJournal = [];
    if (Array.isArray(b.journalEntries)) {
      for (let i = 0; i < b.journalEntries.length; i += 1) {
        const cj = normalizeJournalEntry(b.journalEntries[i], i);
        if (cj) cleanJournal.push(cj);
      }
    }

    const data = {
      userState: cleanUser,
      familyState: cleanFamily,
      plannerState: cleanPlanner,
      journalEntries: cleanJournal
    };
    const checksum = computeBackupChecksum(data);
    const counts = {
      favorites: Object.keys(cleanUser.favorites).length,
      ratings: Object.keys(cleanUser.ratings).length,
      checkedDishes: Object.keys(cleanUser.checkedSteps).length,
      familyMembers: cleanFamily.members.length,
      pantryItems: cleanPlanner.pantryItems.length,
      hasMealPlan: Boolean(cleanPlanner.plan),
      journalEntries: cleanJournal.length
    };
    return {
      app: '人间有味',
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: typeof b.exportedAt === 'string' && b.exportedAt ? b.exportedAt : (new Date()).toISOString(),
      checksum: checksum,
      counts: counts,
      data: data
    };
  }

  /**
   * 在写入本机存储前校验备份文件格式版本、JSON 结构与校验值，并计算与现有日记的重复/新增预览摘要。
   * @param {string|Record<string, unknown>} rawInput - 原始 JSON 文本或解析对象
   * @param {Array<{ id: string, version?: number }>} [existingJournal] - 当前本机已有小记（用于统计重复项）
   * @returns {{ ok: boolean, error?: string, formatVersion?: string, counts?: Record<string, number|boolean>, summaryText?: string, data?: { userState: UserState, familyState: any, plannerState: any, journalEntries: Array<any> } }} 校验与预览结果
   */
  function inspectBackupPayload(rawInput, existingJournal) {
    let parsed;
    if (typeof rawInput === 'string') {
      const trimmed = rawInput.trim();
      if (!trimmed) {
        return { ok: false, error: '备份内容为空，请选择或粘贴备份 .json 文件。' };
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch (_err) {
        return { ok: false, error: '备份文件 JSON 格式损坏，无法解析。已保留本机现有数据不变。' };
      }
    } else if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
      parsed = rawInput;
    } else {
      return { ok: false, error: '无效的备份数据格式。' };
    }

    if (parsed.formatVersion !== BACKUP_FORMAT_VERSION) {
      return {
        ok: false,
        error: '不支持的备份格式版本（' + String(parsed.formatVersion || '未知') + '），当前支持 v' + BACKUP_FORMAT_VERSION + '。'
      };
    }
    if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      return { ok: false, error: '备份文件缺少核心 data 字段。' };
    }
    const expectedChecksum = computeBackupChecksum(parsed.data);
    if (typeof parsed.checksum !== 'string' || parsed.checksum !== expectedChecksum) {
      return {
        ok: false,
        error: '备份校验值不匹配（可能文件损坏或传输不完整），已拒绝导入以保护现有记录。'
      };
    }

    const normalizedExport = exportLocalBackupPayload(parsed.data);
    const cleanData = normalizedExport.data;
    const existIds = new Set(
      (Array.isArray(existingJournal) ? existingJournal : []).map(function (e) { return e && e.id; }).filter(Boolean)
    );
    let journalNew = 0;
    let journalDuplicate = 0;
    for (let i = 0; i < cleanData.journalEntries.length; i += 1) {
      if (existIds.has(cleanData.journalEntries[i].id)) {
        journalDuplicate += 1;
      } else {
        journalNew += 1;
      }
    }

    const counts = {
      favorites: Object.keys(cleanData.userState.favorites).length,
      ratings: Object.keys(cleanData.userState.ratings).length,
      checkedDishes: Object.keys(cleanData.userState.checkedSteps).length,
      familyMembers: cleanData.familyState.members.length,
      pantryItems: cleanData.plannerState.pantryItems.length,
      hasMealPlan: Boolean(cleanData.plannerState.plan),
      journalTotal: cleanData.journalEntries.length,
      journalNew: journalNew,
      journalDuplicate: journalDuplicate
    };

    const summaryText =
      '备份校验通过（格式 v' + BACKUP_FORMAT_VERSION + '）：含心头好 ' + String(counts.favorites) +
      ' 道、五星评分 ' + String(counts.ratings) + ' 条、家庭成员 ' + String(counts.familyMembers) +
      ' 位、库存食材 ' + String(counts.pantryItems) + ' 项、灶边小记 ' + String(counts.journalTotal) +
      ' 篇（新增 ' + String(journalNew) + ' 篇，同 ID 去重 ' + String(journalDuplicate) + ' 篇）。';

    return {
      ok: true,
      formatVersion: BACKUP_FORMAT_VERSION,
      counts: counts,
      summaryText: summaryText,
      data: cleanData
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
   * 合并基线 80 道菜谱与增量批次数据，同时附加基线菜品补充元数据与儿童分餐指引，不改变基线 ID 顺序。
   * @param {unknown} baseRecipes - window.RECIPES 基线数组
   * @param {unknown} extraRecipes - window.RECIPES_EXTRA 增量数组
   * @param {unknown} enrichments - window.BASE_ENRICHMENTS 基线补充属性表
   * @param {unknown} childGuides - window.CHILD_GUIDES 儿童分餐指引表
   * @returns {unknown} 合并后的原始菜谱列表（若无增量且无有效基线则原样返回）
   */
  function mergeCatalogRecipes(baseRecipes, extraRecipes, enrichments, childGuides) {
    const hasExtra = Array.isArray(extraRecipes) && extraRecipes.length > 0;
    const enrichMap = enrichments && typeof enrichments === 'object' && !Array.isArray(enrichments)
      ? /** @type {Record<string, Record<string, unknown>>} */ (enrichments)
      : null;
    const childMap = childGuides && typeof childGuides === 'object' && !Array.isArray(childGuides)
      ? /** @type {Record<string, Record<string, unknown>>} */ (childGuides)
      : null;

    if (!Array.isArray(baseRecipes)) {
      return hasExtra ? extraRecipes.slice() : baseRecipes;
    }
    if (!hasExtra && !enrichMap && !childMap) {
      return baseRecipes;
    }

    const merged = baseRecipes.map(function (item) {
      if (!item || typeof item !== 'object') return item;
      const copy = Object.assign({}, item);
      const id = typeof copy.id === 'string' ? copy.id : '';
      if (id && enrichMap && enrichMap[id]) {
        Object.assign(copy, enrichMap[id], { id: copy.id, name: copy.name });
      }
      if (id && childMap && childMap[id]) {
        copy.childGuide = childMap[id];
      }
      return copy;
    });

    if (hasExtra) {
      for (let i = 0; i < extraRecipes.length; i += 1) {
        const extra = extraRecipes[i];
        if (!extra || typeof extra !== 'object') continue;
        const copy = Object.assign({}, extra);
        const id = typeof copy.id === 'string' ? copy.id : '';
        if (id && childMap && childMap[id]) {
          copy.childGuide = childMap[id];
        }
        merged.push(copy);
      }
    }
    return merged;
  }

  /**
   * 从浏览器地址栏 hash 中解析稳定公开菜号（如 "#dish=lu01"），非法或非 dish 锚点返回对象标记。
   * @param {unknown} rawHash - location.hash 字符串
   * @returns {{ hasDishParam: boolean, dishId: string }} 解析结果
   */
  function parseDishHash(rawHash) {
    if (typeof rawHash !== 'string') {
      return { hasDishParam: false, dishId: '' };
    }
    const trimmed = rawHash.trim().replace(/^#/, '');
    if (!trimmed.startsWith('dish=')) {
      return { hasDishParam: false, dishId: '' };
    }
    let val = '';
    try {
      val = decodeURIComponent(trimmed.slice(5)).trim();
    } catch (_err) {
      val = trimmed.slice(5).trim();
    }
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(val)) {
      return { hasDishParam: true, dishId: '' };
    }
    return { hasDishParam: true, dishId: val };
  }

  /**
   * 生成仅包含公开稳定菜号锚点的纯净分享链接，剥离任何查询串或个人隐私参数。
   * @param {unknown} currentHref - 当前页面 URL（支持 file:// 或 https://）
   * @param {string} dishId - 稳定菜号（如 "lu01"、"a101"）
   * @returns {string} 形如 ".../index.html#dish=lu01" 的公开分享链接
   */
  function buildCleanDishShareUrl(currentHref, dishId) {
    const cleanId = typeof dishId === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(dishId.trim())
      ? dishId.trim()
      : '';
    if (!cleanId) {
      return '';
    }
    const raw = typeof currentHref === 'string' && currentHref.trim() ? currentHref.trim() : 'index.html';
    const base = raw.split('#')[0].split('?')[0] || 'index.html';
    return base + '#dish=' + encodeURIComponent(cleanId);
  }

  /**
   * 合并基线视频索引与增量批次视频索引。
   * @param {unknown} baseVideos - window.VIDEOS 基线视频字典
   * @param {unknown} extraVideos - window.VIDEOS_EXTRA 增量视频字典
   * @returns {unknown} 合并后的视频字典
   */
  function mergeCatalogVideos(baseVideos, extraVideos) {
    const hasExtra = extraVideos && typeof extraVideos === 'object' && !Array.isArray(extraVideos);
    if (!hasExtra) {
      return baseVideos;
    }
    const baseObj = baseVideos && typeof baseVideos === 'object' && !Array.isArray(baseVideos)
      ? baseVideos
      : {};
    return Object.assign({}, baseObj, extraVideos);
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

    const rawRecipes = opts.recipes !== undefined
      ? opts.recipes
      : mergeCatalogRecipes(
          win ? win.RECIPES : undefined,
          win ? win.RECIPES_EXTRA : undefined,
          win ? win.BASE_ENRICHMENTS : undefined,
          win ? win.CHILD_GUIDES : undefined
        );
    const rawVideos = opts.videos !== undefined
      ? opts.videos
      : mergeCatalogVideos(win ? win.VIDEOS : undefined, win ? win.VIDEOS_EXTRA : undefined);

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
    let familyState = loadFamilyState(safeStorage);
    let plannerState = loadPlannerState(safeStorage);
    let journalEntries = loadJournalEntries(safeStorage);
    /** @type {Array<{ id: string, dataUrl: string, width: number, height: number, originalBytes: number, compressedBytes: number }>} */
    let draftJournalPhotos = [];
    /** @type {string|null} */
    let activeShareEntryId = null;
    /** @type {string|null} */
    let lastInspectedBackupRaw = null;

    let activeMode = 'catalog';

    /** @type {Record<string, any>} */
    const criteria = {
      query: '',
      cuisine: '',
      category: '',
      meal: '',
      maxMinutes: 0,
      noAddedSugar: false,
      noOven: false,
      familySafe: Boolean(familyState.applyFilter),
      familyMembers: familyState.members,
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
    const tabCatalog = doc.getElementById('tab-catalog');
    const tabFamily = doc.getElementById('tab-family');
    const tabPlanner = doc.getElementById('tab-planner');
    const tabJournal = doc.getElementById('tab-journal');
    const tabAdmin = doc.getElementById('tab-admin');
    const familyTabBadge = doc.getElementById('family-tab-badge');
    const journalTabBadge = doc.getElementById('journal-tab-badge');
    const panelCatalog = doc.getElementById('panel-catalog');
    const panelFamily = doc.getElementById('panel-family');
    const panelPlanner = doc.getElementById('panel-planner');
    const panelJournal = doc.getElementById('panel-journal');
    const panelAdmin = doc.getElementById('panel-admin');

    /** @type {Array<(ev: { kind: string, payload?: any }) => void>} */
    const stateChangeListeners = [];
    let suppressStateEvents = false;
    function emitStateChange(kind, payload) {
      if (suppressStateEvents) return;
      for (let i = 0; i < stateChangeListeners.length; i += 1) {
        try {
          stateChangeListeners[i]({ kind: kind, payload: payload });
        } catch (_err) {
          // ignore listener exception to protect core UI
        }
      }
    }

    const searchInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('search-input'));
    const searchClearBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('search-clear-btn'));
    const catalogControlRibbon = doc.getElementById('catalog-control-ribbon');
    const mobileFilterToggleBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('mobile-filter-toggle-btn'));
    const mobileFilterBadge = doc.getElementById('mobile-filter-badge');
    const cuisineGroup = doc.getElementById('cuisine-filters');
    const categoryGroup = doc.getElementById('category-filters');
    const mealGroup = doc.getElementById('meal-filters');
    const timeGroup = doc.getElementById('time-filters');
    const featureGroup = doc.getElementById('feature-filters');
    const resultCountEl = doc.getElementById('result-count');
    const favFilterBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('fav-filter-btn'));
    const favCountBadge = doc.getElementById('fav-count-badge');
    const sortTimeBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('sort-time-btn'));
    const resetFiltersBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('reset-filters-btn'));
    const recipeGrid = doc.getElementById('recipe-grid');
    const todayPicksSection = doc.getElementById('today-picks-section');
    const todayPicksMeta = doc.getElementById('today-picks-meta');
    const todayPicksList = doc.getElementById('today-picks-list');
    const cloudStatusPillEl = doc.getElementById('cloud-status-pill');
    const storageWarningEl = doc.getElementById('storage-warning');
    const deeplinkNoticeEl = doc.getElementById('deeplink-notice');
    const footerStorageNoteEl = doc.getElementById('footer-storage-note');
    const emptyState = doc.getElementById('empty-state');
    const emptyTitle = doc.getElementById('empty-title');
    const emptyDesc = doc.getElementById('empty-desc');
    const emptyResetBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('empty-reset-btn'));
    const backToTopBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('back-to-top-btn'));

    // 详情弹窗节点
    const detailModal = doc.getElementById('detail-modal');
    const modalDialog = doc.getElementById('modal-dialog');
    const modalScrollBody = doc.getElementById('modal-scroll-body');
    const modalCuisineSeal = doc.getElementById('modal-cuisine-seal');
    const modalCuisineText = doc.getElementById('modal-cuisine-text');
    const modalRegion = doc.getElementById('modal-region');
    const modalFavBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-fav-btn'));
    const modalCopyLinkBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-copy-link-btn'));
    const modalJournalBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('modal-journal-btn'));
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
    const modalFamilyAlert = doc.getElementById('modal-family-alert');
    const modalSpecBanner = doc.getElementById('modal-spec-banner');
    const modalChildGuide = doc.getElementById('modal-child-guide');
    const childGuideStage = doc.getElementById('child-guide-stage');
    const childGuideSplit = doc.getElementById('child-guide-split');
    const childGuideDebone = doc.getElementById('child-guide-debone');
    const childGuideTexture = doc.getElementById('child-guide-texture');
    const childGuideSeasoning = doc.getElementById('child-guide-seasoning');
    const childGuideSource = /** @type {HTMLAnchorElement|null} */ (doc.getElementById('child-guide-source'));
    const modalHeatBlock = doc.getElementById('modal-heat-block');
    const modalHeat = doc.getElementById('modal-heat');
    const modalRemedyBlock = doc.getElementById('modal-remedy-block');
    const modalRemedy = doc.getElementById('modal-remedy');
    const modalTipBlock = doc.getElementById('modal-tip-block');
    const modalTip = doc.getElementById('modal-tip');
    const modalPairingBlock = doc.getElementById('modal-pairing-block');
    const modalPairing = doc.getElementById('modal-pairing');
    const modalOriginBlock = doc.getElementById('modal-origin-block');
    const modalOrigin = doc.getElementById('modal-origin');
    const culturePanel = /** @type {HTMLDetailsElement|null} */ (doc.getElementById('dish-culture'));
    const cultureHistory = doc.getElementById('dish-history');
    const cultureStory = doc.getElementById('dish-story');
    const cultureTasting = doc.getElementById('dish-tasting');
    const cultureSources = doc.getElementById('dish-sources');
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

    // v1.4 家庭厨房节点
    const familyApplyToggle = /** @type {HTMLInputElement|null} */ (doc.getElementById('family-apply-toggle'));
    const familyClearAllBtn = doc.getElementById('family-clear-all-btn');
    const familyMemberForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('family-member-form'));
    const memberNameInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('member-name-input'));
    const memberRoleSelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('member-role-select'));
    const memberStageWrap = doc.getElementById('member-stage-wrap');
    const memberStageSelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('member-stage-select'));
    const memberAllergenChecks = doc.getElementById('member-allergen-checks');
    const memberCustomAllergen = /** @type {HTMLInputElement|null} */ (doc.getElementById('member-custom-allergen'));
    const memberTabooChecks = doc.getElementById('member-taboo-checks');
    const memberCustomTaboo = /** @type {HTMLInputElement|null} */ (doc.getElementById('member-custom-taboo'));
    const memberTasteChecks = doc.getElementById('member-taste-checks');
    const familyMemberCountEl = doc.getElementById('family-member-count');
    const familyUnionSummaryEl = doc.getElementById('family-union-summary');
    const familyMemberListEl = doc.getElementById('family-member-list');
    const childGuideQuicklistEl = doc.getElementById('child-guide-quicklist');

    // v1.5 智能配餐节点
    const plannerResetAllBtn = doc.getElementById('planner-reset-all-btn');
    const pantryTextInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('pantry-text-input'));
    const pantryAddBtn = doc.getElementById('pantry-add-btn');
    const pantryItemListEl = doc.getElementById('pantry-item-list');
    const pantryQuickCatsEl = doc.getElementById('pantry-quick-cats');
    const pantryQuickItemsEl = doc.getElementById('pantry-quick-items');
    const pantrySeasoningPaneEl = doc.getElementById('pantry-seasoning-pane');
    const pantryClearItemsBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('pantry-clear-items-btn'));
    let activePantryCatKey = 'veg';
    const seasoningAllBtn = doc.getElementById('seasoning-all-btn');
    const seasoningNoneBtn = doc.getElementById('seasoning-none-btn');
    const stapleSeasoningChecksEl = doc.getElementById('staple-seasoning-checks');
    const matchNowCountEl = doc.getElementById('match-now-count');
    const matchNowListEl = doc.getElementById('match-now-list');
    const matchOneCountEl = doc.getElementById('match-one-count');
    const matchOneListEl = doc.getElementById('match-one-list');
    const matchFastCountEl = doc.getElementById('match-fast-count');
    const matchFastListEl = doc.getElementById('match-fast-list');
    const planDaysSelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('plan-days-select'));
    const planServingsInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('plan-servings-input'));
    const planTimeSelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('plan-time-select'));
    const planGenerateBtn = doc.getElementById('plan-generate-btn');
    const planTableMountEl = doc.getElementById('plan-table-mount');
    const shoppingSummaryMetaEl = doc.getElementById('shopping-summary-meta');
    const shoppingListMountEl = doc.getElementById('shopping-list-mount');

    // T-013 灶边小记与备份恢复节点
    const journalForm = /** @type {HTMLFormElement|null} */ (doc.getElementById('journal-form'));
    const journalFormHeading = doc.getElementById('journal-form-heading');
    const journalEditIdInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('journal-edit-id'));
    const journalDishSelect = /** @type {HTMLSelectElement|null} */ (doc.getElementById('journal-dish-select'));
    const journalDishNameInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('journal-dish-name'));
    const journalDateInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('journal-date-input'));
    const journalNoteInput = /** @type {HTMLTextAreaElement|null} */ (doc.getElementById('journal-note-input'));
    const journalPhotoInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('journal-photo-input'));
    const journalPhotoPreviewEl = doc.getElementById('journal-photo-preview');
    const journalStatusMsgEl = doc.getElementById('journal-status-msg');
    const journalCancelEditBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('journal-cancel-edit-btn'));
    const journalCountLabelEl = doc.getElementById('journal-count-label');
    const journalEntryListEl = doc.getElementById('journal-entry-list');
    const journalShareBoxEl = doc.getElementById('journal-share-box');
    const shareCloseBtn = doc.getElementById('share-close-btn');
    const shareOptTitle = /** @type {HTMLInputElement|null} */ (doc.getElementById('share-opt-title'));
    const shareOptNote = /** @type {HTMLInputElement|null} */ (doc.getElementById('share-opt-note'));
    const shareOptPhoto = /** @type {HTMLInputElement|null} */ (doc.getElementById('share-opt-photo'));
    const shareCardPreviewEl = doc.getElementById('share-card-preview');
    const shareDownloadLink = /** @type {HTMLAnchorElement|null} */ (doc.getElementById('share-download-link'));
    const backupExportBtn = doc.getElementById('backup-export-btn');
    const backupFileInput = /** @type {HTMLInputElement|null} */ (doc.getElementById('backup-file-input'));
    const backupJsonTextarea = /** @type {HTMLTextAreaElement|null} */ (doc.getElementById('backup-json-textarea'));
    const backupPreviewBoxEl = doc.getElementById('backup-preview-box');
    const backupInspectBtn = doc.getElementById('backup-inspect-btn');
    const backupRestoreMergeBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('backup-restore-merge-btn'));
    const backupRestoreReplaceBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('backup-restore-replace-btn'));

    function hasActiveFilters() {
      return Boolean(
        criteria.query.trim() ||
        criteria.cuisine ||
        criteria.category ||
        criteria.meal ||
        criteria.maxMinutes > 0 ||
        criteria.noAddedSugar ||
        criteria.noOven ||
        criteria.familySafe ||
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

    const isHttpProtocol = Boolean(
      win && win.location && /^https?:$/i.test(String(win.location.protocol || ''))
    );
    const hasInitialPersistedData = Boolean(
      safeStorage.getItem(STORAGE_KEY) ||
      safeStorage.getItem(FAMILY_STORAGE_KEY) ||
      safeStorage.getItem(PLANNER_STORAGE_KEY) ||
      safeStorage.getItem(JOURNAL_STORAGE_KEY)
    );
    const runtimeStatus = {
      catalogLoading: Boolean(opts.awaitCloudProbe),
      browseMode: isHttpProtocol ? 'guest' : 'local', // 'local' | 'guest' | 'user'
      userLabel: '',
      localWriteState: safeStorage.isDegraded() ? 'failed' : (hasInitialPersistedData ? 'saved' : 'idle'), // 'idle' | 'saved' | 'failed'
      cloudSyncState: 'none' // 'none' | 'synced' | 'failed'
    };

    function syncRuntimeStatus() {
      if (cloudStatusPillEl) {
        if (runtimeStatus.catalogLoading || recipes.length === 0) {
          cloudStatusPillEl.textContent = '正在准备菜谱…';
        } else if (runtimeStatus.browseMode === 'user' && runtimeStatus.userLabel) {
          cloudStatusPillEl.textContent = runtimeStatus.userLabel + ' · ' + String(recipes.length) + ' 道菜谱';
        } else if (runtimeStatus.browseMode === 'guest') {
          cloudStatusPillEl.textContent = '游客浏览 · ' + String(recipes.length) + ' 道菜谱';
        } else {
          cloudStatusPillEl.textContent = '本机浏览 · ' + String(recipes.length) + ' 道菜谱';
        }
      }

      const degraded = safeStorage.isDegraded() || runtimeStatus.localWriteState === 'failed';
      if (storageWarningEl) {
        storageWarningEl.hidden = !degraded;
      }
      if (footerStorageNoteEl) {
        let alertNote = '';
        if (degraded) {
          alertNote = '这次没能保存，请先复制内容。';
        } else if (runtimeStatus.cloudSyncState === 'failed') {
          alertNote = runtimeStatus.localWriteState === 'saved'
            ? '已存到这台设备。同步没成功，请稍后重试。'
            : '同步没成功，请稍后重试。';
        }
        footerStorageNoteEl.textContent = alertNote;
        footerStorageNoteEl.hidden = !alertNote;
      }
    }

    function syncStorageHealth() {
      syncRuntimeStatus();
    }

    function recordLocalWrite(ok, writeOpts) {
      const fromCloud = Boolean(writeOpts && writeOpts.fromCloudSync);
      runtimeStatus.localWriteState = (safeStorage.isDegraded() || ok === false) ? 'failed' : 'saved';
      if (!fromCloud && runtimeStatus.cloudSyncState === 'synced') {
        runtimeStatus.cloudSyncState = 'none';
      }
      syncRuntimeStatus();
    }

    function persistState() {
      saveUserState(safeStorage, userState);
      recordLocalWrite(!safeStorage.isDegraded());
      emitStateChange('userState', { userState: userState });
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

      if (categoryGroup) {
        const chips = categoryGroup.querySelectorAll('[data-category]');
        for (let i = 0; i < chips.length; i += 1) {
          const btn = chips[i];
          const val = btn.getAttribute('data-category') || '';
          const active = val === criteria.category;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }

      if (timeGroup) {
        const chips = timeGroup.querySelectorAll('[data-max-minutes]');
        for (let i = 0; i < chips.length; i += 1) {
          const btn = chips[i];
          const val = Number(btn.getAttribute('data-max-minutes') || '0');
          const active = val === criteria.maxMinutes;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
      }

      if (featureGroup) {
        const chips = featureGroup.querySelectorAll('[data-feature]');
        for (let i = 0; i < chips.length; i += 1) {
          const btn = chips[i];
          const feat = btn.getAttribute('data-feature');
          const active = Boolean(feat && criteria[feat]);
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

      if (mobileFilterBadge) {
        let secActive = 0;
        if (criteria.category) secActive += 1;
        if (criteria.meal) secActive += 1;
        if (criteria.maxMinutes > 0) secActive += 1;
        if (criteria.noAddedSugar) secActive += 1;
        if (criteria.noOven) secActive += 1;
        if (criteria.familySafe) secActive += 1;
        mobileFilterBadge.textContent = String(secActive);
        mobileFilterBadge.hidden = secActive === 0;
      }

      if (resultCountEl) {
        if (recipes.length === 0) {
          resultCountEl.textContent = '四方风味 · 当前共 0 道';
        } else if (filtered) {
          resultCountEl.textContent = '四方风味 · 寻得 ' + String(visibleCount) + ' 道（共 ' + String(recipes.length) + ' 道）';
        } else {
          resultCountEl.textContent = '四方风味 · 共收录 ' + String(recipes.length) + ' 道';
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
      favBtn.setAttribute('aria-label', (isFav ? '移出心头好（取消收藏） ' : '加入心头好（收藏） ') + recipe.name);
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

    function renderTodayPicks() {
      if (!todayPicksSection || !todayPicksList) {
        return;
      }
      const userSearchingOrFiltering = Boolean(
        criteria.query.trim() ||
        criteria.cuisine ||
        criteria.category ||
        criteria.meal ||
        criteria.maxMinutes > 0 ||
        criteria.noAddedSugar ||
        criteria.noOven ||
        criteria.favoritesOnly
      );
      if (recipes.length === 0 || userSearchingOrFiltering) {
        todayPicksSection.hidden = true;
        todayPicksList.innerHTML = '';
        return;
      }
      const recResult = selectTodayPicks(recipes, {
        familySafe: Boolean(criteria.familySafe),
        familyMembers: criteria.familyMembers,
        limit: 4
      });
      if (recResult.picks.length === 0) {
        todayPicksSection.hidden = true;
        todayPicksList.innerHTML = '';
        return;
      }
      todayPicksSection.hidden = false;
      if (todayPicksMeta) {
        todayPicksMeta.textContent = '当餐推荐（' + recResult.mealSlot + '）· 点选即看做法';
      }
      todayPicksList.innerHTML = '';
      for (let i = 0; i < recResult.picks.length; i += 1) {
        const dish = recResult.picks[i];
        const btn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        btn.type = 'button';
        btn.className = 'today-pick-btn';
        btn.setAttribute('role', 'listitem');
        btn.setAttribute('data-pick-id', dish.id);
        const nameSpan = doc.createElement('span');
        nameSpan.textContent = dish.name;
        btn.appendChild(nameSpan);
        if (dish.minutes !== null) {
          const subSpan = doc.createElement('span');
          subSpan.className = 'today-pick-sub';
          subSpan.textContent = String(dish.minutes) + '分';
          btn.appendChild(subSpan);
        }
        btn.addEventListener('click', function () {
          openDetail(dish.id, btn);
        });
        todayPicksList.appendChild(btn);
      }
    }

    function renderGrid() {
      const visible = filterAndSortRecipes(recipes, criteria, userState);
      syncToolbarControls(visible.length);
      syncStorageHealth();
      renderTodayPicks();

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
          if (emptyTitle) emptyTitle.textContent = '四方风味尚待载入';
          if (emptyDesc) emptyDesc.textContent = '当前尚未读取到菜谱数据，待食单就绪后即可检索四方风味。';
          if (emptyResetBtn) emptyResetBtn.hidden = true;
        } else if (criteria.favoritesOnly && countValidFavorites() === 0) {
          if (emptyTitle) emptyTitle.textContent = '心头好还是空的';
          if (emptyDesc) emptyDesc.textContent = '碰到想做的菜，点一下爱心就记下了。';
          if (emptyResetBtn) {
            emptyResetBtn.textContent = '清空筛选';
            emptyResetBtn.hidden = !hasActiveFilters();
          }
        } else {
          if (emptyTitle) emptyTitle.textContent = '未寻得相合菜式';
          if (emptyDesc) emptyDesc.textContent = '这几样暂时凑不到一道菜，试试少选一种食材。';
          if (emptyResetBtn) {
            emptyResetBtn.textContent = '清空筛选';
            emptyResetBtn.hidden = !hasActiveFilters();
          }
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
      modalFavBtn.setAttribute('aria-label', isFav ? '移出心头好（已收藏）' : '加入心头好（收藏）');
      modalFavBtn.textContent = isFav ? '♥ 已入心头好' : '♡ 心头好';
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
      const vClass = classifyVideoEntry(video);
      const embedUrl = vClass.hasDirectUrl ? buildBilibiliEmbedUrl(video) : '';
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
      hintRow.textContent = '如无法播放，请点右上角「' + vClass.actionLabel + '」或下方「搜同名做法」。';
      modalVideoPlayer.appendChild(hintRow);

      modalVideoPlayer.hidden = false;
      activePlayerLoaded = true;
      return true;
    }

    function renderModalVideo(recipe) {
      unmountVideoPlayer();
      const video = resolveVideoForRecipe(recipe, videosMap);
      const vClass = classifyVideoEntry(video);
      if (videoJump) {
        videoJump.hidden = false;
        videoJump.textContent = vClass.jumpLabel;
      }

      if (modalVideoLink) {
        if (vClass.hasDirectUrl && video && video.url) {
          modalVideoLink.href = video.url;
          modalVideoLink.textContent = vClass.actionLabel + ' ↗';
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

      const fallbackSearchHref = (video && video.backupSearchUrl) ||
        ('https://search.bilibili.com/all?keyword=' + encodeURIComponent(recipe.name + ' 做法'));

      if (!video || !vClass.hasDirectUrl) {
        const card = doc.createElement('div');
        card.className = 'video-preview-card';
        const info = doc.createElement('div');
        info.className = 'video-info';
        const emptyNote = doc.createElement('p');
        emptyNote.className = 'video-empty-note';
        emptyNote.style.margin = '0';
        emptyNote.textContent = '暂未收录核实过的同菜视频，可先搜同名做法参考。';
        info.appendChild(emptyNote);
        const actions = doc.createElement('div');
        actions.className = 'video-actions';
        const backup = /** @type {HTMLAnchorElement} */ (doc.createElement('a'));
        backup.className = 'direct-link-btn';
        backup.href = fallbackSearchHref;
        backup.target = '_blank';
        backup.rel = 'noopener noreferrer';
        backup.textContent = '搜同名做法 ↗';
        actions.appendChild(backup);
        info.appendChild(actions);
        card.appendChild(info);
        modalVideoPreview.appendChild(card);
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

      if (video.author || video.bvid || video.matchLevel) {
        const vAuthor = doc.createElement('p');
        vAuthor.className = 'video-author';
        vAuthor.textContent = [
          video.matchLevel ? '[' + video.matchLevel + ']' : '',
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
        loadBtn.textContent = vClass.actionLabel;
        loadBtn.addEventListener('click', function () {
          if (!activePlayerLoaded) {
            mountBilibiliPlayer(recipe, video);
            if (modalVideoPlayer && modalVideoPlayer.scrollIntoView) {
              modalVideoPlayer.scrollIntoView({ block: 'nearest' });
            }
            loadBtn.textContent = '收起视频';
          } else {
            unmountVideoPlayer();
            loadBtn.textContent = vClass.actionLabel;
          }
        });
        actions.appendChild(loadBtn);
      } else {
        const noBvHint = doc.createElement('span');
        noBvHint.className = 'video-author';
        noBvHint.textContent = '请点右上角「' + vClass.actionLabel + '」前往原站观看';
        actions.appendChild(noBvHint);
      }

      const backup = /** @type {HTMLAnchorElement} */ (doc.createElement('a'));
      backup.className = 'direct-link-btn';
      backup.href = fallbackSearchHref;
      backup.target = '_blank';
      backup.rel = 'noopener noreferrer';
      backup.textContent = '搜同名做法 ↗';
      actions.appendChild(backup);

      info.appendChild(actions);
      card.appendChild(info);
      modalVideoPreview.appendChild(card);
    }

    /**
     * 切换菜谱时默认折叠「一菜一故事」（点击后展开）并更新正文与出处，任何内容均按纯文本呈现。
     * @param {DishCulture|null} culture - 当前菜的资料
     * @returns {boolean} 是否展示新资料
     */
    function renderCulture(culture) {
      if (!culturePanel || !cultureHistory || !cultureStory || !cultureTasting || !cultureSources) {
        return false;
      }
      culturePanel.hidden = !culture;
      culturePanel.open = false;
      cultureHistory.textContent = culture ? culture.history : '';
      cultureStory.textContent = culture ? culture.story : '';
      cultureTasting.textContent = culture ? culture.tasting : '';
      cultureSources.textContent = '';
      if (!culture) return false;
      for (const source of culture.sources) {
        const anchor = doc.createElement('a');
        anchor.href = source.url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = source.title + ' ↗';
        cultureSources.appendChild(anchor);
      }
      return true;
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

      if (modalSpecBanner) {
        modalSpecBanner.innerHTML = '';
        const specItems = [];
        if (recipe.drinkMeta) {
          const dm = recipe.drinkMeta;
          if (dm.volumeMl) specItems.push(['成品容量', String(dm.volumeMl) + ' 毫升（约 ' + String(dm.cups || 1) + ' 杯）']);
          if (dm.temperature) specItems.push(['冷热', String(dm.temperature)]);
          if (dm.addedSugar) specItems.push(['额外加糖', String(dm.addedSugar)]);
          if (dm.caffeine) specItems.push(['咖啡因', String(dm.caffeine)]);
        }
        if (recipe.pastryMeta) {
          const pm = recipe.pastryMeta;
          if (pm.pieces) specItems.push(['成品件数', String(pm.pieces) + ' 件']);
          if (pm.equipment) specItems.push(['模具设备', String(pm.equipment)]);
          if (pm.proofing) specItems.push(['醒发', String(pm.proofing)]);
          if (pm.baking) specItems.push(['熟制条件', String(pm.baking)]);
        }
        for (let i = 0; i < specItems.length; i += 1) {
          const span = doc.createElement('span');
          span.className = 'spec-item';
          const strong = doc.createElement('strong');
          strong.textContent = specItems[i][0] + '：';
          span.appendChild(strong);
          const valNode = doc.createElement('span');
          valNode.textContent = specItems[i][1];
          span.appendChild(valNode);
          modalSpecBanner.appendChild(span);
        }
        modalSpecBanner.hidden = specItems.length === 0;
      }

      if (modalFamilyAlert) {
        const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
        if (activeMembers.length > 0) {
          const evalInfo = evaluateRecipeForFamily(recipe, activeMembers);
          const msgs = [];
          if (evalInfo.excluded) {
            msgs.push('同桌禁忌提示：' + evalInfo.reasons.join('；'));
          } else if (evalInfo.matchedTastes.length > 0) {
            msgs.push('契合家庭口味偏好：' + evalInfo.matchedTastes.join('、'));
          }
          if (evalInfo.childStatus) {
            msgs.push(evalInfo.childStatus);
          }
          if (evalInfo.manualCheckNotes.length > 0) {
            msgs.push(evalInfo.manualCheckNotes.join('；'));
          }
          msgs.push('请逐项核对配料和调料，给孩子分餐前再确认一遍（本页仅按文字匹配，不作无过敏原保证）。');
          modalFamilyAlert.textContent = msgs.join(' ｜ ');
          modalFamilyAlert.hidden = false;
        } else {
          modalFamilyAlert.textContent = '';
          modalFamilyAlert.hidden = true;
        }
      }

      if (modalChildGuide) {
        if (recipe.childGuide) {
          const cg = recipe.childGuide;
          if (childGuideStage) childGuideStage.textContent = String(cg.minStage || '');
          if (childGuideSplit) childGuideSplit.textContent = String(cg.splitStep || '');
          if (childGuideDebone) childGuideDebone.textContent = String(cg.deboneNote || '');
          if (childGuideTexture) childGuideTexture.textContent = String(cg.textureNote || '');
          if (childGuideSeasoning) childGuideSeasoning.textContent = String(cg.seasoningNote || '');
          if (childGuideSource) {
            const safeCgUrl = sanitizeExternalUrl(cg.sourceUrl);
            childGuideSource.textContent = String(cg.sourceTitle || '权威喂养指南') + ' ↗';
            if (safeCgUrl) {
              childGuideSource.href = safeCgUrl;
            }
          }
          modalChildGuide.hidden = false;
        } else {
          modalChildGuide.hidden = true;
        }
      }

      const heatAndDoneness = [
        recipe.heat ? '火候：' + recipe.heat : '',
        recipe.doneness ? '熟度：' + recipe.doneness : ''
      ].filter(Boolean).join(' ');
      const hasHeat = Boolean(heatAndDoneness);
      const hasRemedy = Boolean(recipe.remedy);
      const hasTip = Boolean(recipe.tip);
      const hasPairing = Boolean(recipe.pairing);
      const hasOrigin = !renderCulture(recipe.culture) && Boolean(recipe.origin);
      if (modalHeatBlock && modalHeat) {
        modalHeat.textContent = heatAndDoneness;
        modalHeatBlock.hidden = !hasHeat;
      }
      if (modalRemedyBlock && modalRemedy) {
        modalRemedy.textContent = recipe.remedy;
        modalRemedyBlock.hidden = !hasRemedy;
      }
      if (modalTipBlock && modalTip) {
        modalTip.textContent = recipe.tip;
        modalTipBlock.hidden = !hasTip;
      }
      if (modalPairingBlock && modalPairing) {
        modalPairing.textContent = recipe.pairing;
        modalPairingBlock.hidden = !hasPairing;
      }
      if (modalOriginBlock && modalOrigin) {
        modalOrigin.textContent = hasOrigin ? recipe.origin : '';
        modalOriginBlock.hidden = !hasOrigin;
      }
      if (modalNotesGrid) {
        modalNotesGrid.hidden = !(hasHeat || hasRemedy || hasTip || hasPairing || hasOrigin);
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

      emitStateChange('detailOpen', { recipeId: recipe.id, recipe: recipe });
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
      criteria.category = '';
      criteria.meal = '';
      criteria.maxMinutes = 0;
      criteria.noAddedSugar = false;
      criteria.noOven = false;
      criteria.familySafe = Boolean(familyState.applyFilter);
      criteria.favoritesOnly = false;
      criteria.sortBy = 'default';
      renderGrid();
    }

    function switchMode(nextMode) {
      activeMode = (nextMode === 'family' || nextMode === 'planner' || nextMode === 'journal' || nextMode === 'admin')
        ? nextMode
        : 'catalog';
      const tabPairs = [
        [tabCatalog, panelCatalog, 'catalog'],
        [tabFamily, panelFamily, 'family'],
        [tabPlanner, panelPlanner, 'planner'],
        [tabJournal, panelJournal, 'journal'],
        [tabAdmin, panelAdmin, 'admin']
      ];
      for (let i = 0; i < tabPairs.length; i += 1) {
        const tabEl = tabPairs[i][0];
        const panelEl = tabPairs[i][1];
        const isCurrent = tabPairs[i][2] === activeMode;
        if (tabEl) {
          tabEl.classList.toggle('is-active', isCurrent);
          tabEl.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        }
        if (panelEl) {
          panelEl.hidden = !isCurrent;
        }
      }
      if (tabAdmin) {
        tabAdmin.hidden = activeMode !== 'admin';
      }
      if (activeMode === 'family') {
        renderFamilyPanel();
      } else if (activeMode === 'planner') {
        renderPlannerPanel();
      } else if (activeMode === 'journal') {
        renderJournalPanel();
      } else if (activeMode === 'admin') {
        emitStateChange('adminTabOpen', {});
      } else {
        renderGrid();
      }
      emitStateChange('modeChange', { mode: activeMode });
    }

    function syncFamilyCriteria() {
      criteria.familyMembers = familyState.members;
      if (familyTabBadge) {
        const activeCnt = familyState.members.filter(function (m) { return m.active !== false; }).length;
        familyTabBadge.textContent = String(activeCnt);
        familyTabBadge.hidden = activeCnt === 0;
      }
      if (familyApplyToggle) {
        familyApplyToggle.checked = Boolean(familyState.applyFilter);
      }
    }

    const occasionRoot = doc.getElementById('occasion');
    const byOccasion = key => doc.getElementById('occasion-' + key);
    const soloComposerEl = /** @type {HTMLDetailsElement|null} */ (doc.getElementById('occasion-solo-composer'));
    const soloComposerSummaryEl = doc.getElementById('solo-composer-summary');
    const soloPresetBarEl = doc.getElementById('solo-preset-bar');
    const soloCourseTogglesEl = doc.getElementById('solo-course-toggles');
    const soloCustomSearchEl = /** @type {HTMLInputElement|null} */ (doc.getElementById('solo-custom-search'));
    const soloCustomClearBtn = /** @type {HTMLButtonElement|null} */ (doc.getElementById('solo-custom-clear-btn'));
    const soloCustomCandidatesEl = doc.getElementById('solo-custom-candidates');

    const SOLO_PRESETS = [
      { key: 'simple', label: '简简单单（1道）', mask: [false, false, false, true, false, false] },
      { key: 'balanced', label: '一菜一汤（3道）', mask: [false, true, true, true, false, false] },
      { key: 'leisurely', label: '细品慢酌（5道）', mask: [true, true, true, true, true, false] },
      { key: 'full', label: '全席慢享（6道）', mask: [true, true, true, true, true, true] }
    ];
    const SOLO_CURATED_SUGGESTIONS = [
      '寿喜烧', '东坡肉', '松鼠桂鱼', '匈牙利红酒炖牛肉', '罗汉斋',
      '日式咖喱猪排饭', '清蒸鲈鱼', '韩式辣炒年糕', '油焖春笋', '黑芝麻汤圆'
    ];

    const sceneDrafts = occasions.map((scene, sIdx) => ({
      count: scene[1],
      avoid: '',
      pickedIds: [],
      checked: new Set(),
      enabledCourses: sIdx === 0 ? [false, false, false, true, false, false] : null,
      customIds: [],
      soloQuery: ''
    }));
    let sceneIndex = 2;
    const makePart = (tag, text) => {
      const part = doc.createElement(tag);
      part.textContent = text;
      return part;
    };

    function isDishAllowedForOccasion(dish, activeMembers, avoidText) {
      if (!dish) return false;
      const verdict = evaluateRecipeForFamily(dish, activeMembers);
      if (verdict.excluded) return false;
      const omit = String(avoidText || '').trim().split(/[\s,，、;；]+/).filter(Boolean);
      if (omit.length > 0) {
        const ingredients = (dish.ingredients || []).map(i => i[0]);
        const text = [dish.name].concat(dish.aliases || []).concat(ingredients).join(' ');
        if (omit.some(word => text.includes(word))) return false;
      }
      return true;
    }

    function buildOccasionShoppingKey(item) {
      const amt = formatAmount(item.buyAmount);
      const unit = String(item.unit || '').trim();
      return item.name + '|' + amt + '|' + unit;
    }

    function computeOccasionShopping(selected, count) {
      const portions = Math.ceil(count * Math.min(1, 3 / Math.max(1, selected.length)));
      if (!selected.length) {
        return {
          portions: portions,
          list: { toBuy: [], covered: [], unquantifiedNotes: [] },
          activeKeys: new Set()
        };
      }
      const list = buildShoppingList({
        servings: portions,
        schedule: selected.map(d => ({ slots: { '晚餐': { recipeId: d.id } } }))
      }, recipes, plannerState.pantryItems, plannerState.checkedSeasonings);
      const activeKeys = new Set(list.toBuy.map(buildOccasionShoppingKey));
      return { portions: portions, list: list, activeKeys: activeKeys };
    }

    function reconcileAllOccasionDrafts() {
      const activeMembers = familyState.members.filter(m => m.active !== false);
      for (let s = 0; s < occasions.length; s += 1) {
        const d = sceneDrafts[s];
        if (s === 0) d.count = 1;
        const courses = occasionCourses(recipes, s, activeMembers, d.avoid, plannerState.pantryItems);
        const selected = [];
        courses.forEach(({ choices }, idx) => {
          if (!choices.length) {
            d.pickedIds[idx] = null;
            return;
          }
          const kept = d.pickedIds[idx] ? choices.find(c => c.id === d.pickedIds[idx]) : null;
          const chosen = kept || choices[0];
          d.pickedIds[idx] = chosen.id;
          if (s !== 0 || !d.enabledCourses || d.enabledCourses[idx]) {
            selected.push(chosen);
          }
        });
        d.pickedIds.length = courses.length;
        if (s === 0 && Array.isArray(d.customIds)) {
          const selectedIdSet = new Set(selected.map(item => item.id));
          const cleanCustom = [];
          for (let ci = 0; ci < d.customIds.length; ci += 1) {
            const cDish = recipeById.get(d.customIds[ci]);
            if (cDish && !selectedIdSet.has(cDish.id) && isDishAllowedForOccasion(cDish, activeMembers, d.avoid)) {
              cleanCustom.push(cDish.id);
              selectedIdSet.add(cDish.id);
              selected.push(cDish);
            }
          }
          d.customIds = cleanCustom;
        }
        const { activeKeys } = computeOccasionShopping(selected, d.count);
        d.checked = new Set([...d.checked].filter(k => activeKeys.has(k)));
      }
    }

    function persistFamilyState(writeOpts) {
      saveFamilyState(safeStorage, familyState);
      recordLocalWrite(!safeStorage.isDegraded(), writeOpts);
      reconcileAllOccasionDrafts();
      if (occasionRoot && activeMode === 'family') {
        renderOccasion();
      }
    }

    function persistPlannerState(writeOpts) {
      savePlannerState(safeStorage, plannerState);
      recordLocalWrite(!safeStorage.isDegraded(), writeOpts);
      reconcileAllOccasionDrafts();
      if (occasionRoot && activeMode === 'family') {
        renderOccasion();
      }
    }

    if (occasionRoot) {
      occasions.forEach(([name, , note], index) => {
        const choice = makePart('button', '');
        choice.type = 'button';
        choice.appendChild(makePart('strong', name));
        choice.appendChild(makePart('span', note));
        choice.addEventListener('click', () => {
          sceneIndex = index;
          const avoidEl = byOccasion('avoid');
          if (avoidEl) avoidEl.value = sceneDrafts[sceneIndex].avoid;
          renderOccasion();
        });
        byOccasion('choices').appendChild(choice);
      });
      const count = byOccasion('count');
      for (let i = 1; i <= MAX_SERVINGS; i++) {
        const opt = makePart('option', i + ' 人');
        opt.value = String(i);
        count.appendChild(opt);
      }
      count.addEventListener('change', () => {
        if (sceneIndex !== 0) {
          sceneDrafts[sceneIndex].count = Math.max(MIN_SERVINGS, Math.min(MAX_SERVINGS, Number(count.value) || occasions[sceneIndex][1]));
        }
        renderOccasion();
      });
      byOccasion('avoid').addEventListener('input', () => {
        const currentDraft = sceneDrafts[sceneIndex];
        currentDraft.avoid = byOccasion('avoid').value;
        currentDraft.pickedIds = [];
        renderOccasion();
      });
      byOccasion('settings').addEventListener('click', () => {
        byOccasion('members').focus();
        if (byOccasion('members').scrollIntoView) {
          byOccasion('members').scrollIntoView({ block: 'start' });
        }
      });
      byOccasion('back').addEventListener('click', () => {
        byOccasion('choices').children[sceneIndex].focus();
        if (occasionRoot.scrollIntoView) {
          occasionRoot.scrollIntoView({ block: 'start' });
        }
      });
      if (soloCustomSearchEl) {
        soloCustomSearchEl.addEventListener('input', () => {
          sceneDrafts[0].soloQuery = soloCustomSearchEl.value;
          renderSoloCustomCandidates(
            familyState.members.filter(m => m.active !== false),
            sceneDrafts[0]
          );
        });
      }
      if (soloCustomClearBtn) {
        soloCustomClearBtn.addEventListener('click', () => {
          sceneDrafts[0].customIds = [];
          renderOccasion();
        });
      }
    }

    function renderSoloCustomCandidates(activeMembers, soloDraft) {
      if (!soloCustomCandidatesEl) return;
      soloCustomCandidatesEl.innerHTML = '';
      if (soloCustomClearBtn) {
        soloCustomClearBtn.hidden = soloDraft.customIds.length === 0;
      }

      const activeCourseIds = new Set();
      if (soloDraft.enabledCourses) {
        for (let i = 0; i < soloDraft.enabledCourses.length; i += 1) {
          if (soloDraft.enabledCourses[i] && soloDraft.pickedIds[i]) {
            activeCourseIds.add(soloDraft.pickedIds[i]);
          }
        }
      }
      const customSet = new Set(soloDraft.customIds);

      const q = String(soloDraft.soloQuery || '').trim();
      let pool = [];
      if (q) {
        pool = filterAndSortRecipes(recipes, {
          query: q,
          familySafe: activeMembers.length > 0,
          familyMembers: activeMembers
        }).filter(r => isDishAllowedForOccasion(r, activeMembers, soloDraft.avoid));
      } else {
        const byName = new Map(recipes.map(r => [r.name, r]));
        for (let i = 0; i < SOLO_CURATED_SUGGESTIONS.length; i += 1) {
          const d = byName.get(SOLO_CURATED_SUGGESTIONS[i]);
          if (d && isDishAllowedForOccasion(d, activeMembers, soloDraft.avoid)) {
            pool.push(d);
          }
        }
      }

      const candidates = pool.filter(r => !activeCourseIds.has(r.id) && !customSet.has(r.id)).slice(0, 10);
      if (candidates.length === 0) {
        const hint = makePart('span', q ? '没有找到可添入的其他菜品，换个关键词试试。' : '推荐菜均已在桌上，可在搜索框搜任意其他菜名。');
        hint.className = 'steps-progress';
        soloCustomCandidatesEl.appendChild(hint);
        return;
      }

      for (let i = 0; i < candidates.length; i += 1) {
        const dish = candidates[i];
        const btn = makePart('button', '+ ' + dish.name);
        btn.type = 'button';
        btn.className = 'pantry-quick-chip';
        btn.setAttribute('data-solo-add', dish.id);
        btn.addEventListener('click', () => {
          if (!soloDraft.customIds.includes(dish.id)) {
            soloDraft.customIds.push(dish.id);
          }
          renderOccasion();
        });
        soloCustomCandidatesEl.appendChild(btn);
      }
    }

    function renderSoloComposer(courses, members, draft) {
      if (!soloComposerEl) return;
      soloComposerEl.hidden = sceneIndex !== 0;
      if (sceneIndex !== 0) return;

      if (!Array.isArray(draft.enabledCourses) || draft.enabledCourses.length !== courses.length) {
        draft.enabledCourses = courses.map((_, idx) => Boolean([false, false, false, true, false, false][idx]));
      }

      if (soloComposerSummaryEl) {
        const enabledCnt = draft.enabledCourses.filter(Boolean).length + draft.customIds.length;
        soloComposerSummaryEl.textContent = enabledCnt <= 1
          ? '自由组餐与随心加菜（默认 1 道简餐，想慢慢组、细细品可点此展开）'
          : ('自由组餐与随心加菜 · 当前已组 ' + String(enabledCnt) + ' 道');
      }

      if (soloPresetBarEl) {
        soloPresetBarEl.innerHTML = '';
        for (let p = 0; p < SOLO_PRESETS.length; p += 1) {
          const preset = SOLO_PRESETS[p];
          const matchesMask = preset.mask.length === draft.enabledCourses.length &&
            preset.mask.every((val, idx) => Boolean(draft.enabledCourses[idx]) === val);
          const btn = makePart('button', preset.label);
          btn.type = 'button';
          btn.className = 'pantry-cat-tab' + (matchesMask ? ' is-active' : '');
          btn.setAttribute('data-solo-preset', preset.key);
          btn.setAttribute('aria-pressed', matchesMask ? 'true' : 'false');
          btn.addEventListener('click', () => {
            draft.enabledCourses = preset.mask.slice();
            renderOccasion();
          });
          soloPresetBarEl.appendChild(btn);
        }
      }

      if (soloCourseTogglesEl) {
        soloCourseTogglesEl.innerHTML = '';
        courses.forEach(({ label }, idx) => {
          const on = Boolean(draft.enabledCourses[idx]);
          const chip = makePart('button', (on ? '✓ ' : '+ ') + label);
          chip.type = 'button';
          chip.className = 'pantry-quick-chip' + (on ? ' is-picked' : '');
          chip.setAttribute('data-solo-course', String(idx));
          chip.setAttribute('aria-pressed', on ? 'true' : 'false');
          chip.addEventListener('click', () => {
            draft.enabledCourses[idx] = !draft.enabledCourses[idx];
            renderOccasion();
          });
          soloCourseTogglesEl.appendChild(chip);
        });
      }

      if (soloCustomSearchEl && soloCustomSearchEl.value !== draft.soloQuery) {
        soloCustomSearchEl.value = draft.soloQuery;
      }
      renderSoloCustomCandidates(members, draft);
    }

    function renderOccasion() {
      const [name, , , tip] = occasions[sceneIndex];
      const draft = sceneDrafts[sceneIndex];
      if (sceneIndex === 0) {
        draft.count = 1;
      }
      const avoidEl = byOccasion('avoid');
      if (avoidEl && avoidEl.value !== draft.avoid) {
        avoidEl.value = draft.avoid;
      }
      const members = familyState.members.filter(m => m.active !== false);
      const courses = occasionCourses(recipes, sceneIndex, members, draft.avoid, plannerState.pantryItems);
      Array.from(byOccasion('choices').children).forEach((el, i) => {
        el.setAttribute('aria-pressed', String(i === sceneIndex));
      });
      byOccasion('count').value = String(draft.count);
      byOccasion('count').disabled = sceneIndex === 0;
      byOccasion('tip').textContent = tip;

      if (sceneIndex === 0 && (!Array.isArray(draft.enabledCourses) || draft.enabledCourses.length !== courses.length)) {
        draft.enabledCourses = courses.map((_, idx) => Boolean([false, false, false, true, false, false][idx]));
      }

      const selected = [];
      const resolvedPerCourse = courses.map(({ choices }, i) => {
        if (!choices.length) {
          draft.pickedIds[i] = null;
          return null;
        }
        const kept = draft.pickedIds[i] ? choices.find(c => c.id === draft.pickedIds[i]) : null;
        const dish = kept || choices[0];
        draft.pickedIds[i] = dish.id;
        if (sceneIndex !== 0 || draft.enabledCourses[i]) {
          selected.push(dish);
        }
        return dish;
      });
      draft.pickedIds.length = courses.length;

      const resolvedCustomDishes = [];
      if (sceneIndex === 0 && Array.isArray(draft.customIds)) {
        const selectedIdSet = new Set(selected.map(d => d.id));
        const nextCustomIds = [];
        for (let ci = 0; ci < draft.customIds.length; ci += 1) {
          const customDish = recipeById.get(draft.customIds[ci]);
          if (customDish && !selectedIdSet.has(customDish.id) && isDishAllowedForOccasion(customDish, members, draft.avoid)) {
            nextCustomIds.push(customDish.id);
            selectedIdSet.add(customDish.id);
            selected.push(customDish);
            resolvedCustomDishes.push(customDish);
          }
        }
        draft.customIds = nextCustomIds;
      }

      renderSoloComposer(courses, members, draft);

      // 多道合餐按共享小份估算，一人食与单道主食按实际人数配料。
      const { portions, list, activeKeys } = computeOccasionShopping(selected, draft.count);

      const dishes = byOccasion('dishes');
      dishes.innerHTML = '';
      const activeCourseCount = sceneIndex === 0
        ? courses.filter((_, idx) => draft.enabledCourses[idx]).length
        : courses.length;
      const totalRequestedSlots = activeCourseCount + resolvedCustomDishes.length;

      const next = byOccasion('next');
      next.disabled = !courses.some((c, idx) => (sceneIndex !== 0 || draft.enabledCourses[idx]) && c.choices.length > 1);
      next.textContent = totalRequestedSlots <= 1 ? '换一道' : '换一桌';
      next.onclick = () => {
        courses.forEach((c, i) => {
          if ((sceneIndex !== 0 || draft.enabledCourses[i]) && c.choices.length > 1) {
            const curIdx = c.choices.findIndex(d => d.id === draft.pickedIds[i]);
            draft.pickedIds[i] = c.choices[((curIdx >= 0 ? curIdx : 0) + 1) % c.choices.length].id;
          }
        });
        renderOccasion();
      };

      if (sceneIndex === 0 && totalRequestedSlots === 0) {
        const emptyRow = makePart('div', '');
        emptyRow.className = 'occasion-row';
        emptyRow.appendChild(makePart('span', '当前还没开启菜位，可在上方点选吃法节奏、开启任意菜位，或直接搜全库菜名加桌。'));
        dishes.appendChild(emptyRow);
      }

      courses.forEach(({ label, choices }, i) => {
        if (sceneIndex === 0 && !draft.enabledCourses[i]) {
          return;
        }
        const row = makePart('div', '');
        row.className = 'occasion-row';
        dishes.appendChild(row);
        const dish = resolvedPerCourse[i];
        if (!dish) {
          row.appendChild(makePart('span', label + '暂时没找到合适的菜，这道先空着。'));
          return;
        }
        const domRowIdx = dishes.children.length - 1;
        const open = makePart('button', '');
        open.type = 'button';
        const photo = doc.createElement('img');
        const video = resolveVideoForRecipe(dish, videosMap);
        bindDishCoverImage(photo, video ? video.cover : '', dish);
        photo.alt = '';
        const caption = makePart('span', '');
        caption.appendChild(makePart('small', label + ' · ' + dish.minutes + ' 分钟'));
        caption.appendChild(makePart('strong', dish.name));
        open.appendChild(photo);
        open.appendChild(caption);
        open.onclick = () => { if (openDetail(dish.id, open)) handleAdjustServings(portions); };
        const swap = makePart('button', '换菜');
        swap.type = 'button';
        swap.disabled = choices.length < 2;
        swap.setAttribute('aria-label', '更换' + label + '的' + dish.name);
        swap.onclick = () => {
          const curIdx = choices.findIndex(d => d.id === draft.pickedIds[i]);
          draft.pickedIds[i] = choices[((curIdx >= 0 ? curIdx : 0) + 1) % choices.length].id;
          renderOccasion();
          if (dishes.children[domRowIdx] && dishes.children[domRowIdx].lastElementChild) {
            dishes.children[domRowIdx].lastElementChild.focus();
          }
        };
        row.appendChild(open);
        row.appendChild(swap);
      });

      resolvedCustomDishes.forEach((dish) => {
        const row = makePart('div', '');
        row.className = 'occasion-row';
        dishes.appendChild(row);
        const open = makePart('button', '');
        open.type = 'button';
        const photo = doc.createElement('img');
        const video = resolveVideoForRecipe(dish, videosMap);
        bindDishCoverImage(photo, video ? video.cover : '', dish);
        photo.alt = '';
        const caption = makePart('span', '');
        caption.appendChild(makePart('small', '随心加菜 · ' + dish.minutes + ' 分钟'));
        caption.appendChild(makePart('strong', dish.name));
        open.appendChild(photo);
        open.appendChild(caption);
        open.onclick = () => { if (openDetail(dish.id, open)) handleAdjustServings(portions); };
        const removeBtn = makePart('button', '移出');
        removeBtn.type = 'button';
        removeBtn.setAttribute('aria-label', '移出随心加菜的' + dish.name);
        removeBtn.onclick = () => {
          draft.customIds = draft.customIds.filter(id => id !== dish.id);
          renderOccasion();
        };
        row.appendChild(open);
        row.appendChild(removeBtn);
      });

      byOccasion('title').textContent = selected.length < totalRequestedSlots
        ? (name + ' · ' + selected.length + ' 道（共 ' + totalRequestedSlots + ' 个菜位）')
        : (name + ' · ' + selected.length + ' 道');

      const memberInfo = members.length ? ('当前同桌 ' + members.length + ' 人。') : '还没选同桌的人。';
      byOccasion('summary').textContent = selected.length
        ? (draft.count + ' 人吃，每道约备 ' + portions + ' 人份。人数只调分量，忌口按同桌名单算。' + memberInfo)
        : (memberInfo + '人数只调分量，忌口按同桌名单算。按当前忌口暂时没找到合适的菜，已收起采购单。');

      const basket = byOccasion('buy');
      basket.innerHTML = '';
      byOccasion('shopping').hidden = !selected.length;
      draft.checked = new Set([...draft.checked].filter(key => activeKeys.has(key)));

      if (!selected.length) {
        return;
      }

      if (list.toBuy.length === 0) {
        byOccasion('buy-title').textContent = '家里的存货够了，这顿不用另买。';
        basket.appendChild(makePart('p', '家里的存货够了，这顿不用另买。' + (list.unquantifiedNotes.length ? ' ' + list.unquantifiedNotes.join(' ') : '')));
        return;
      }

      for (const item of list.toBuy) {
        const key = buildOccasionShoppingKey(item);
        const displayQty = String(item.neededText || '').trim();
        const displayLabel = item.name + (displayQty ? (' ' + displayQty) : '') + (item.note ? ('（' + item.note + '）') : '');
        const label = makePart('label', '');
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.checked = draft.checked.has(key);
        box.onchange = () => { if (box.checked) draft.checked.add(key); else draft.checked.delete(key); updateTotal(); };
        label.appendChild(box);
        label.appendChild(makePart('span', displayLabel));
        basket.appendChild(label);
      }
      function updateTotal() {
        byOccasion('buy-title').textContent = '这顿要买什么 · 已买 ' + draft.checked.size + ' / ' + list.toBuy.length + ' 项';
      }
      updateTotal();
      basket.appendChild(makePart('p', '已按一周食光中的库存与常备调料抵扣。' + list.unquantifiedNotes.join(' ')));
    }

    function renderFamilyPanel() {
      if (occasionRoot) renderOccasion();
      syncFamilyCriteria();
      if (familyMemberCountEl) {
        familyMemberCountEl.textContent = String(familyState.members.length) + ' 位成员';
      }
      const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
      if (familyUnionSummaryEl) {
        if (activeMembers.length === 0) {
          familyUnionSummaryEl.textContent = '还没选同桌的人。全部普通菜谱均可正常浏览；若同桌有儿童且未填阶段，系统不会默认适龄。';
        } else {
          const algUnion = Array.from(new Set(activeMembers.flatMap(function (m) { return m.allergens || []; })));
          const tabUnion = Array.from(new Set(activeMembers.flatMap(function (m) { return m.taboos || []; })));
          const tasteUnion = Array.from(new Set(activeMembers.flatMap(function (m) { return m.tastes || []; })));
          const childMembers = activeMembers.filter(function (m) { return m.role === 'child'; });
          const summaryParts = [
            '同桌 ' + String(activeMembers.length) + ' 人',
            '避开过敏原：' + (algUnion.length ? algUnion.join('、') : '无'),
            '避开忌口：' + (tabUnion.length ? tabUnion.join('、') : '无'),
            '优先口味：' + (tasteUnion.length ? tasteUnion.join('、') : '未设')
          ];
          if (childMembers.length > 0) {
            summaryParts.push('含儿童 ' + String(childMembers.length) + ' 名（自动排除酒/茶/整粒坚果及无分餐方案重辣菜品）');
          }
          familyUnionSummaryEl.textContent = summaryParts.join(' ｜ ');
        }
      }

      if (familyMemberListEl) {
        familyMemberListEl.innerHTML = '';
        for (let i = 0; i < familyState.members.length; i += 1) {
          const member = familyState.members[i];
          const li = doc.createElement('li');
          li.className = 'member-card';
          li.setAttribute('data-member-id', String(member.id));

          const mainDiv = doc.createElement('div');
          mainDiv.className = 'member-card-main';

          const titleRow = doc.createElement('div');
          titleRow.className = 'member-card-title';
          const roleLabel = member.role === 'child'
            ? ('儿童 · ' + (member.childStage && member.childStage !== 'unknown' ? member.childStage : '未填阶段（不默认适龄）'))
            : '成人';
          titleRow.textContent = member.nickname + '（' + roleLabel + '）';
          mainDiv.appendChild(titleRow);

          const tagDetails = [];
          if (member.allergens && member.allergens.length) tagDetails.push('过敏原：' + member.allergens.join('、'));
          if (member.taboos && member.taboos.length) tagDetails.push('忌口：' + member.taboos.join('、'));
          if (member.tastes && member.tastes.length) tagDetails.push('偏好：' + member.tastes.join('、'));
          const tagsDiv = doc.createElement('div');
          tagsDiv.className = 'member-card-tags';
          tagsDiv.textContent = tagDetails.length ? tagDetails.join(' ｜ ') : '无特殊禁忌记录';
          mainDiv.appendChild(tagsDiv);

          const actionsDiv = doc.createElement('div');
          actionsDiv.className = 'plan-slot-actions';

          const activeBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          activeBtn.type = 'button';
          activeBtn.className = 'mini-btn' + (member.active !== false ? ' is-locked' : '');
          activeBtn.textContent = member.active !== false ? '同桌在席' : '暂不在席';
          activeBtn.addEventListener('click', function () {
            member.active = member.active === false;
            persistFamilyState();
            renderFamilyPanel();
            renderGrid();
            renderPlannerPanel();
          });

          const removeBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          removeBtn.type = 'button';
          removeBtn.className = 'mini-btn';
          removeBtn.textContent = '移除';
          removeBtn.addEventListener('click', function () {
            familyState.members = familyState.members.filter(function (x) { return x.id !== member.id; });
            persistFamilyState();
            renderFamilyPanel();
            renderGrid();
            renderPlannerPanel();
          });

          actionsDiv.appendChild(activeBtn);
          actionsDiv.appendChild(removeBtn);
          li.appendChild(mainDiv);
          li.appendChild(actionsDiv);
          familyMemberListEl.appendChild(li);
        }
      }

      if (childGuideQuicklistEl && childGuideQuicklistEl.children.length === 0) {
        const guidedRecipes = recipes.filter(function (r) { return Boolean(r.childGuide); });
        for (let i = 0; i < guidedRecipes.length; i += 1) {
          const r = guidedRecipes[i];
          const btn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          btn.type = 'button';
          btn.className = 'filter-chip';
          btn.textContent = r.name;
          btn.addEventListener('click', function () {
            openDetail(r.id, btn);
          });
          childGuideQuicklistEl.appendChild(btn);
        }
      }
    }

    function renderSeasoningChecklist() {
      if (!stapleSeasoningChecksEl) return;
      stapleSeasoningChecksEl.innerHTML = '';
      const checkedSet = new Set(plannerState.checkedSeasonings);
      for (let i = 0; i < DEFAULT_STAPLE_SEASONINGS.length; i += 1) {
        const name = DEFAULT_STAPLE_SEASONINGS[i];
        const picked = checkedSet.has(name);
        const chip = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        chip.type = 'button';
        chip.className = 'pantry-quick-chip' + (picked ? ' is-picked' : '');
        chip.setAttribute('data-seasoning-pick', name);
        chip.setAttribute('aria-pressed', picked ? 'true' : 'false');
        chip.textContent = (picked ? '✓ ' : '+ ') + name;
        chip.addEventListener('click', function () {
          if (plannerState.checkedSeasonings.includes(name)) {
            plannerState.checkedSeasonings = plannerState.checkedSeasonings.filter(function (x) { return x !== name; });
          } else {
            plannerState.checkedSeasonings.push(name);
          }
          persistPlannerState();
          renderPlannerPanel();
        });
        stapleSeasoningChecksEl.appendChild(chip);
      }
    }

    function isQuickPantryPicked(name) {
      const targetCanon = canonicalizeIngredientName(name);
      return plannerState.pantryItems.some(function (p) {
        return p.canonical === targetCanon || p.name === name;
      });
    }

    function toggleQuickPantryItem(name) {
      const targetCanon = canonicalizeIngredientName(name);
      if (isQuickPantryPicked(name)) {
        plannerState.pantryItems = plannerState.pantryItems.filter(function (p) {
          return p.canonical !== targetCanon && p.name !== name;
        });
      } else {
        const parsed = parsePantryInput(name);
        if (parsed.length > 0) {
          plannerState.pantryItems.push(parsed[0]);
        }
      }
      persistPlannerState();
      renderPlannerPanel();
    }

    function renderPantryQuickPicker() {
      if (pantryClearItemsBtn) {
        pantryClearItemsBtn.hidden = plannerState.pantryItems.length === 0;
      }
      if (!pantryQuickCatsEl || !pantryQuickItemsEl) return;

      pantryQuickCatsEl.innerHTML = '';
      pantryQuickItemsEl.innerHTML = '';

      let totalQuickPicked = 0;
      const catCounts = {};
      for (let c = 0; c < COMMON_PANTRY_CATEGORIES.length; c += 1) {
        const cat = COMMON_PANTRY_CATEGORIES[c];
        let cnt = 0;
        for (let k = 0; k < cat.items.length; k += 1) {
          if (isQuickPantryPicked(cat.items[k])) cnt += 1;
        }
        catCounts[cat.key] = cnt;
        totalQuickPicked += cnt;
      }

      const tabSpecs = COMMON_PANTRY_CATEGORIES.map(function (cat) {
        return { key: cat.key, label: cat.label, count: catCounts[cat.key] || 0 };
      }).concat([
        { key: 'seasoning', label: '常备调料', count: plannerState.checkedSeasonings.length },
        { key: 'all', label: '全部展开', count: totalQuickPicked + plannerState.checkedSeasonings.length }
      ]);

      for (let t = 0; t < tabSpecs.length; t += 1) {
        const spec = tabSpecs[t];
        const isActive = activePantryCatKey === spec.key;
        const tabBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        tabBtn.type = 'button';
        tabBtn.className = 'pantry-cat-tab' + (isActive ? ' is-active' : '');
        tabBtn.setAttribute('data-pantry-cat', spec.key);
        tabBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

        const lblSpan = doc.createElement('span');
        lblSpan.textContent = spec.label;
        tabBtn.appendChild(lblSpan);

        if (spec.count > 0 && spec.key !== 'all') {
          const badge = doc.createElement('span');
          badge.className = 'pantry-cat-count';
          badge.textContent = String(spec.count);
          tabBtn.appendChild(badge);
        }

        tabBtn.addEventListener('click', function () {
          activePantryCatKey = spec.key;
          renderPantryQuickPicker();
        });
        pantryQuickCatsEl.appendChild(tabBtn);
      }

      const createChipGrid = function (items) {
        const grid = doc.createElement('div');
        grid.className = 'pantry-quick-grid';
        for (let i = 0; i < items.length; i += 1) {
          const ingName = items[i];
          const picked = isQuickPantryPicked(ingName);
          const chip = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          chip.type = 'button';
          chip.className = 'pantry-quick-chip' + (picked ? ' is-picked' : '');
          chip.setAttribute('data-pantry-pick', ingName);
          chip.setAttribute('aria-pressed', picked ? 'true' : 'false');
          chip.textContent = (picked ? '✓ ' : '+ ') + ingName;
          chip.addEventListener('click', function () {
            toggleQuickPantryItem(ingName);
          });
          grid.appendChild(chip);
        }
        return grid;
      };

      if (pantrySeasoningPaneEl) {
        pantrySeasoningPaneEl.hidden = activePantryCatKey !== 'seasoning' && activePantryCatKey !== 'all';
      }
      pantryQuickItemsEl.hidden = activePantryCatKey === 'seasoning';

      if (activePantryCatKey === 'all') {
        for (let c = 0; c < COMMON_PANTRY_CATEGORIES.length; c += 1) {
          const cat = COMMON_PANTRY_CATEGORIES[c];
          const grp = doc.createElement('div');
          grp.className = 'pantry-cat-group';
          const title = doc.createElement('p');
          title.className = 'pantry-cat-group-title';
          title.textContent = cat.label;
          grp.appendChild(title);
          grp.appendChild(createChipGrid(cat.items));
          pantryQuickItemsEl.appendChild(grp);
        }
      } else if (activePantryCatKey !== 'seasoning') {
        const currentCat = COMMON_PANTRY_CATEGORIES.find(function (c) {
          return c.key === activePantryCatKey;
        }) || COMMON_PANTRY_CATEGORIES[0];
        if (currentCat) {
          pantryQuickItemsEl.appendChild(createChipGrid(currentCat.items));
        }
      }
    }

    function renderPlannerPanel() {
      if (!panelPlanner) return;
      renderSeasoningChecklist();
      renderPantryQuickPicker();

      if (pantryItemListEl) {
        pantryItemListEl.innerHTML = '';
        for (let i = 0; i < plannerState.pantryItems.length; i += 1) {
          const item = plannerState.pantryItems[i];
          const li = doc.createElement('li');
          li.className = 'pantry-tag';
          const span = doc.createElement('span');
          span.textContent = item.name + (item.amount !== null ? (' ' + formatAmount(item.amount) + item.unit) : '');
          const delBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          delBtn.type = 'button';
          delBtn.setAttribute('aria-label', '删除库存 ' + item.name);
          delBtn.textContent = '×';
          delBtn.addEventListener('click', function () {
            plannerState.pantryItems.splice(i, 1);
            persistPlannerState();
            renderPlannerPanel();
          });
          li.appendChild(span);
          li.appendChild(delBtn);
          pantryItemListEl.appendChild(li);
        }
      }

      const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
      const groups = classifyRecipesByPantry(
        recipes,
        plannerState.pantryItems,
        plannerState.checkedSeasonings,
        activeMembers
      );

      const fillMatchGroup = function (countEl, listEl, arr, showMissing) {
        if (countEl) countEl.textContent = String(arr.length);
        if (!listEl) return;
        listEl.innerHTML = '';
        if (arr.length === 0) {
          const emptySpan = doc.createElement('span');
          emptySpan.className = 'steps-progress';
          emptySpan.textContent = plannerState.pantryItems.length === 0 ? '请先在左侧点选或输入手头食材' : '暂无符合条件的菜品';
          listEl.appendChild(emptySpan);
          return;
        }
        for (let i = 0; i < Math.min(arr.length, 18); i += 1) {
          const rec = showMissing ? arr[i].recipe : arr[i];
          const miss = showMissing ? arr[i].missing : '';
          const btn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          btn.type = 'button';
          btn.className = 'match-dish-pill';
          btn.textContent = rec.name + (miss ? ('（缺：' + miss + '）') : ('（' + String(rec.minutes || '-') + '分）'));
          btn.addEventListener('click', function () {
            openDetail(rec.id, btn);
          });
          listEl.appendChild(btn);
        }
      };

      fillMatchGroup(matchNowCountEl, matchNowListEl, groups.canCookNow, false);
      fillMatchGroup(matchOneCountEl, matchOneListEl, groups.missingOne, true);
      fillMatchGroup(matchFastCountEl, matchFastListEl, groups.under30Min, true);

      if (plannerState.plan) {
        if (planDaysSelect) planDaysSelect.value = String(plannerState.plan.days || 1);
        if (planServingsInput) planServingsInput.value = String(plannerState.plan.servings || 2);
        if (planTimeSelect) planTimeSelect.value = String(plannerState.plan.maxMinutes || 0);
      }

      renderMealPlanSchedule();
      renderShoppingListBlock();
    }

    function renderMealPlanSchedule() {
      if (!planTableMountEl) return;
      planTableMountEl.innerHTML = '';
      const plan = plannerState.plan;
      if (!plan || !Array.isArray(plan.schedule) || plan.schedule.length === 0) {
        const hint = doc.createElement('p');
        hint.className = 'video-empty-note';
        hint.textContent = '点击右上角「生成 / 重排未锁定餐次」即可按人数、时长与家庭禁忌排出一日或七日三餐。';
        planTableMountEl.appendChild(hint);
        return;
      }

      const mealOrder = ['早餐', '午餐', '晚餐'];
      for (let d = 0; d < plan.schedule.length; d += 1) {
        const dayObj = plan.schedule[d];
        const card = doc.createElement('article');
        card.className = 'plan-day-card';
        card.setAttribute('data-plan-day', String(dayObj.day));

        const title = doc.createElement('h4');
        title.className = 'plan-day-title';
        title.textContent = plan.days === 1 ? '今日三餐食单' : ('第 ' + String(dayObj.day) + ' 天');
        card.appendChild(title);

        for (let m = 0; m < mealOrder.length; m += 1) {
          const mealName = mealOrder[m];
          const slot = dayObj.slots[mealName];
          const row = doc.createElement('div');
          row.className = 'plan-slot-row';
          row.setAttribute('data-slot-key', String(d) + '-' + mealName);

          const top = doc.createElement('div');
          top.className = 'plan-slot-top';
          const tag = doc.createElement('span');
          tag.className = 'plan-meal-tag';
          tag.textContent = mealName;
          top.appendChild(tag);

          const actWrap = doc.createElement('div');
          actWrap.className = 'plan-slot-actions';

          if (slot && slot.recipeId) {
            const lockBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
            lockBtn.type = 'button';
            lockBtn.className = 'mini-btn' + (slot.locked ? ' is-locked' : '');
            lockBtn.setAttribute('data-lock-slot', String(d) + '-' + mealName);
            lockBtn.textContent = slot.locked ? '已锁定' : '锁定';
            lockBtn.addEventListener('click', function () {
              slot.locked = !slot.locked;
              persistPlannerState();
              renderMealPlanSchedule();
            });

            const swapBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
            swapBtn.type = 'button';
            swapBtn.className = 'mini-btn';
            swapBtn.setAttribute('data-swap-slot', String(d) + '-' + mealName);
            swapBtn.textContent = '换一道';
            swapBtn.addEventListener('click', function () {
              const activeMembers = familyState.members.filter(function (mem) { return mem.active !== false; });
              const res = swapMealPlanSlot(recipes, plannerState.plan, d, mealName, {
                familyMembers: activeMembers
              });
              plannerState.plan = res.plan;
              persistPlannerState();
              renderMealPlanSchedule();
              renderShoppingListBlock();
            });

            actWrap.appendChild(lockBtn);
            actWrap.appendChild(swapBtn);
          }

          top.appendChild(actWrap);
          row.appendChild(top);

          if (slot && slot.recipeId && recipeById.has(slot.recipeId)) {
            const dish = recipeById.get(slot.recipeId);
            const dishBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
            dishBtn.type = 'button';
            dishBtn.className = 'plan-dish-btn';
            dishBtn.textContent = dish.name + '（' + String(dish.minutes || '-') + ' 分钟）';
            dishBtn.addEventListener('click', function () {
              openDetail(dish.id, dishBtn);
            });
            row.appendChild(dishBtn);

            if (slot.pairingName) {
              const pairNote = doc.createElement('div');
              pairNote.className = 'plan-pairing-note';
              pairNote.textContent = '佐餐搭配（可选）：' + slot.pairingName;
              row.appendChild(pairNote);
            }
          } else {
            const gapDiv = doc.createElement('div');
            gapDiv.className = 'plan-gap-alert';
            gapDiv.textContent = (slot && slot.gapReason) || '当前限制下无可选菜谱';
            row.appendChild(gapDiv);
          }

          card.appendChild(row);
        }

        planTableMountEl.appendChild(card);
      }
    }

    function renderShoppingListBlock() {
      if (!shoppingListMountEl) return;
      shoppingListMountEl.innerHTML = '';
      if (!plannerState.plan) {
        if (shoppingSummaryMetaEl) shoppingSummaryMetaEl.textContent = '生成排餐后自动汇总';
        return;
      }
      const list = buildShoppingList(
        plannerState.plan,
        recipes,
        plannerState.pantryItems,
        plannerState.checkedSeasonings
      );
      if (shoppingSummaryMetaEl) {
        shoppingSummaryMetaEl.textContent =
          '按 ' + String(plannerState.plan.servings) + ' 人份汇总：需采购 ' +
          String(list.toBuy.length) + ' 项，库存已抵扣满足 ' + String(list.covered.length) + ' 项';
      }

      const buyBox = doc.createElement('div');
      buyBox.className = 'shopping-group-box';
      const buyTitle = doc.createElement('h4');
      buyTitle.textContent = '待采购清单（' + String(list.toBuy.length) + ' 项）';
      buyBox.appendChild(buyTitle);

      const buyUl = doc.createElement('ul');
      buyUl.className = 'shopping-ul';
      const hasScheduledDish = Array.isArray(plannerState.plan.schedule) && plannerState.plan.schedule.some(function (dayObj) {
        const s = dayObj && dayObj.slots ? dayObj.slots : {};
        return Boolean((s['早餐'] && s['早餐'].recipeId) || (s['午餐'] && s['午餐'].recipeId) || (s['晚餐'] && s['晚餐'].recipeId));
      });
      if (list.toBuy.length === 0) {
        const li = doc.createElement('li');
        li.textContent = hasScheduledDish
          ? '当前库存与常备调料已覆盖全部排餐所需食材，无需额外采购。'
          : '当前排餐暂无已选菜品，选定菜品后自动汇总待采购清单。';
        buyUl.appendChild(li);
      } else {
        for (let i = 0; i < list.toBuy.length; i += 1) {
          const item = list.toBuy[i];
          const li = doc.createElement('li');
          li.className = 'shopping-li';
          const left = doc.createElement('span');
          left.textContent = item.name + (item.note ? ('（' + item.note + '）') : '');
          const right = doc.createElement('strong');
          right.textContent = item.neededText;
          li.appendChild(left);
          li.appendChild(right);
          buyUl.appendChild(li);
        }
      }
      buyBox.appendChild(buyUl);
      shoppingListMountEl.appendChild(buyBox);

      if (list.covered.length > 0) {
        const covBox = doc.createElement('div');
        covBox.className = 'shopping-group-box';
        const covTitle = doc.createElement('h4');
        covTitle.textContent = '库存已足额抵扣（' + String(list.covered.length) + ' 项）';
        covBox.appendChild(covTitle);
        const covUl = doc.createElement('ul');
        covUl.className = 'shopping-ul';
        for (let i = 0; i < list.covered.length; i += 1) {
          const c = list.covered[i];
          const li = doc.createElement('li');
          li.className = 'shopping-li';
          const s1 = doc.createElement('span');
          s1.textContent = c.name;
          const s2 = doc.createElement('span');
          s2.textContent = c.text;
          li.appendChild(s1);
          li.appendChild(s2);
          covUl.appendChild(li);
        }
        covBox.appendChild(covUl);
        shoppingListMountEl.appendChild(covBox);
      }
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

    if (categoryGroup) {
      categoryGroup.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-category]')
          : null;
        if (!btn) return;
        const selected = btn.getAttribute('data-category') || '';
        criteria.category = (selected && criteria.category === selected) ? '' : selected;
        renderGrid();
      });
    }

    if (timeGroup) {
      timeGroup.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-max-minutes]')
          : null;
        if (!btn) return;
        const val = Number(btn.getAttribute('data-max-minutes') || '0');
        criteria.maxMinutes = (val > 0 && criteria.maxMinutes === val) ? 0 : val;
        renderGrid();
      });
    }

    if (featureGroup) {
      featureGroup.addEventListener('click', function (ev) {
        const target = /** @type {HTMLElement|null} */ (ev.target);
        const btn = target && typeof target.closest === 'function'
          ? target.closest('[data-feature]')
          : null;
        if (!btn) return;
        const feat = btn.getAttribute('data-feature');
        if (!feat) return;
        criteria[feat] = !criteria[feat];
        if (feat === 'familySafe') {
          familyState.applyFilter = Boolean(criteria.familySafe);
          persistFamilyState();
          syncFamilyCriteria();
        }
        renderGrid();
      });
    }

    if (tabCatalog) {
      tabCatalog.addEventListener('click', function () { switchMode('catalog'); });
    }
    if (tabFamily) {
      tabFamily.addEventListener('click', function () { switchMode('family'); });
    }
    if (tabPlanner) {
      tabPlanner.addEventListener('click', function () { switchMode('planner'); });
    }
    if (tabJournal) {
      tabJournal.addEventListener('click', function () { switchMode('journal'); });
    }
    if (tabAdmin) {
      tabAdmin.addEventListener('click', function () { switchMode('admin'); });
    }

    // 绑定 v1.4 家庭厨房事件
    if (memberRoleSelect && memberStageWrap) {
      memberRoleSelect.addEventListener('change', function () {
        memberStageWrap.hidden = memberRoleSelect.value !== 'child';
      });
    }

    if (familyApplyToggle) {
      familyApplyToggle.addEventListener('change', function () {
        familyState.applyFilter = Boolean(familyApplyToggle.checked);
        criteria.familySafe = familyState.applyFilter;
        persistFamilyState();
        syncFamilyCriteria();
        renderGrid();
      });
    }

    if (familyClearAllBtn) {
      familyClearAllBtn.addEventListener('click', function () {
        familyState = { members: [], applyFilter: false };
        criteria.familySafe = false;
        criteria.familyMembers = [];
        persistFamilyState();
        renderFamilyPanel();
        renderGrid();
        renderPlannerPanel();
      });
    }

    if (familyMemberForm) {
      familyMemberForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        const nickname = memberNameInput ? memberNameInput.value.trim() : '';
        if (!nickname) return;
        const role = memberRoleSelect && memberRoleSelect.value === 'child' ? 'child' : 'adult';
        const childStage = role === 'child' && memberStageSelect ? memberStageSelect.value : '';

        const readChecked = function (container) {
          if (!container) return [];
          return Array.from(container.querySelectorAll('input[type="checkbox"]'))
            .filter(function (el) { return Boolean(el.checked); })
            .map(function (el) { return String(el.value || '').trim(); })
            .filter(Boolean);
        };

        const splitExtra = function (inputEl) {
          if (!inputEl || !inputEl.value.trim()) return [];
          return inputEl.value.trim().split(/[\s,，、;；]+/).filter(Boolean);
        };

        const allergens = Array.from(new Set(readChecked(memberAllergenChecks).concat(splitExtra(memberCustomAllergen))));
        const taboos = Array.from(new Set(readChecked(memberTabooChecks).concat(splitExtra(memberCustomTaboo))));
        const tastes = readChecked(memberTasteChecks);

        familyState.members.push({
          id: 'm-' + String(Date.now()) + '-' + String(familyState.members.length + 1),
          nickname: nickname,
          role: role,
          childStage: childStage,
          allergens: allergens,
          taboos: taboos,
          tastes: tastes,
          active: true
        });
        familyState.applyFilter = true;
        criteria.familySafe = true;
        persistFamilyState();

        if (memberNameInput) memberNameInput.value = '';
        if (memberCustomAllergen) memberCustomAllergen.value = '';
        if (memberCustomTaboo) memberCustomTaboo.value = '';
        [memberAllergenChecks, memberTabooChecks, memberTasteChecks].forEach(function (box) {
          if (!box) return;
          const inputs = box.querySelectorAll('input[type="checkbox"]');
          for (let i = 0; i < inputs.length; i += 1) inputs[i].checked = false;
        });

        renderFamilyPanel();
        renderGrid();
        renderPlannerPanel();
      });
    }

    // 绑定 v1.5 智能配餐事件
    const handleAddPantryText = function () {
      if (!pantryTextInput || !pantryTextInput.value.trim()) return;
      const parsed = parsePantryInput(pantryTextInput.value);
      for (let i = 0; i < parsed.length; i += 1) {
        const incoming = parsed[i];
        const existIdx = plannerState.pantryItems.findIndex(function (p) {
          return p.canonical === incoming.canonical && p.unitKey === incoming.unitKey;
        });
        if (existIdx !== -1 && incoming.amount !== null && plannerState.pantryItems[existIdx].amount !== null) {
          plannerState.pantryItems[existIdx].amount += incoming.amount;
        } else if (existIdx !== -1 && incoming.amount === null) {
          // 已存在同名无量记录则跳过重复
        } else {
          plannerState.pantryItems.push(incoming);
        }
      }
      pantryTextInput.value = '';
      persistPlannerState();
      renderPlannerPanel();
    };

    if (pantryAddBtn) {
      pantryAddBtn.addEventListener('click', handleAddPantryText);
    }
    if (pantryClearItemsBtn) {
      pantryClearItemsBtn.addEventListener('click', function () {
        plannerState.pantryItems = [];
        persistPlannerState();
        renderPlannerPanel();
      });
    }
    if (pantryTextInput) {
      pantryTextInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          handleAddPantryText();
        }
      });
    }

    if (seasoningAllBtn) {
      seasoningAllBtn.addEventListener('click', function () {
        plannerState.checkedSeasonings = DEFAULT_STAPLE_SEASONINGS.slice();
        persistPlannerState();
        renderPlannerPanel();
      });
    }

    if (seasoningNoneBtn) {
      seasoningNoneBtn.addEventListener('click', function () {
        plannerState.checkedSeasonings = [];
        persistPlannerState();
        renderPlannerPanel();
      });
    }

    if (planGenerateBtn) {
      planGenerateBtn.addEventListener('click', function () {
        const days = planDaysSelect && Number(planDaysSelect.value) === 7 ? 7 : 1;
        const servings = planServingsInput ? Math.max(1, Math.min(20, Number(planServingsInput.value) || 2)) : 2;
        const maxMinutes = planTimeSelect ? Number(planTimeSelect.value) || 0 : 0;
        const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
        plannerState.plan = generateMealPlan(recipes, {
          days: days,
          servings: servings,
          maxMinutes: maxMinutes,
          familyMembers: activeMembers,
          pantryItems: plannerState.pantryItems
        }, plannerState.plan);
        persistPlannerState();
        renderPlannerPanel();
      });
    }

    if (planServingsInput) {
      planServingsInput.addEventListener('change', function () {
        if (plannerState.plan) {
          plannerState.plan.servings = Math.max(1, Math.min(20, Number(planServingsInput.value) || 2));
          persistPlannerState();
          renderShoppingListBlock();
        }
      });
    }

    if (plannerResetAllBtn) {
      plannerResetAllBtn.addEventListener('click', function () {
        plannerState = {
          pantryText: '',
          pantryItems: [],
          checkedSeasonings: DEFAULT_STAPLE_SEASONINGS.slice(),
          plan: null
        };
        persistPlannerState();
        renderPlannerPanel();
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
        const selector = 'button:not([disabled]), summary, a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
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

    // ==================== T-013 灶边小记、IndexedDB 双引擎与本机备份恢复 ====================
    function syncJournalBadge() {
      if (journalTabBadge) {
        journalTabBadge.textContent = String(journalEntries.length);
        journalTabBadge.hidden = journalEntries.length === 0;
      }
      if (journalCountLabelEl) {
        journalCountLabelEl.textContent = String(journalEntries.length) + ' 篇小记';
      }
    }

    function openJournalIdb(callback) {
      if (!win || !win.indexedDB || typeof win.indexedDB.open !== 'function') {
        return;
      }
      try {
        const req = win.indexedDB.open('renjian_youwei_journal_db', 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains('entries')) {
            db.createObjectStore('entries', { keyPath: 'id' });
          }
        };
        req.onsuccess = function () {
          callback(req.result);
        };
      } catch (_err) {
        // IndexedDB 不可用时静默回退至 localStorage
      }
    }

    function persistJournalToIdb(list) {
      openJournalIdb(function (db) {
        try {
          const tx = db.transaction('entries', 'readwrite');
          const store = tx.objectStore('entries');
          store.clear();
          for (let i = 0; i < list.length; i += 1) {
            store.put(list[i]);
          }
        } catch (_err) {
          // 忽略异步镜像异常
        }
      });
    }

    function hydrateJournalFromIdb() {
      openJournalIdb(function (db) {
        try {
          const tx = db.transaction('entries', 'readonly');
          const store = tx.objectStore('entries');
          const req = store.getAll();
          req.onsuccess = function () {
            if (Array.isArray(req.result) && req.result.length > 0) {
              const byId = new Map(journalEntries.map(function (e) { return [e.id, e]; }));
              let changed = false;
              for (let i = 0; i < req.result.length; i += 1) {
                const clean = normalizeJournalEntry(req.result[i], i);
                if (!clean) continue;
                const existing = byId.get(clean.id);
                if (!existing || clean.version > existing.version || (clean.photos.length > existing.photos.length)) {
                  byId.set(clean.id, clean);
                  changed = true;
                }
              }
              if (changed) {
                journalEntries = Array.from(byId.values()).sort(function (a, b) {
                  return b.updatedAt.localeCompare(a.updatedAt);
                });
                syncJournalBadge();
                if (activeMode === 'journal') {
                  renderJournalPanel();
                }
              }
            }
          };
        } catch (_err) {
          // 忽略
        }
      });
    }

    function populateJournalDishSelect() {
      if (!journalDishSelect || journalDishSelect.getAttribute('data-populated') === 'true') {
        return;
      }
      journalDishSelect.setAttribute('data-populated', 'true');
      for (let i = 0; i < recipes.length; i += 1) {
        const opt = /** @type {HTMLOptionElement} */ (doc.createElement('option'));
        opt.value = recipes[i].id;
        opt.textContent = recipes[i].name + (recipes[i].cuisine ? ('（' + recipes[i].cuisine + '）') : '');
        journalDishSelect.appendChild(opt);
      }
    }

    function renderDraftPhotoPreview() {
      if (!journalPhotoPreviewEl) return;
      journalPhotoPreviewEl.innerHTML = '';
      for (let i = 0; i < draftJournalPhotos.length; i += 1) {
        const p = draftJournalPhotos[i];
        const row = doc.createElement('div');
        row.className = 'journal-thumb-item';
        const img = /** @type {HTMLImageElement} */ (doc.createElement('img'));
        img.className = 'journal-thumb-img';
        img.src = p.dataUrl;
        img.alt = '小记附图 ' + String(i + 1);
        const info = doc.createElement('span');
        const origKb = Math.max(1, Math.round((p.originalBytes || p.dataUrl.length) / 1024));
        const compKb = Math.max(1, Math.round((p.compressedBytes || Math.round(p.dataUrl.length * 0.75)) / 1024));
        const dimTxt = p.width && p.height ? (String(p.width) + '×' + String(p.height) + ' · ') : '';
        info.textContent = '图' + String(i + 1) + '：' + dimTxt + '原约 ' + String(origKb) + ' KB → 压缩后 ' + String(compKb) + ' KB（已去除定位元数据）';
        const rmBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        rmBtn.type = 'button';
        rmBtn.className = 'link-btn';
        rmBtn.textContent = '移除';
        rmBtn.addEventListener('click', function () {
          draftJournalPhotos.splice(i, 1);
          renderDraftPhotoPreview();
        });
        row.appendChild(img);
        row.appendChild(info);
        row.appendChild(rmBtn);
        journalPhotoPreviewEl.appendChild(row);
      }
    }

    function resetJournalForm() {
      if (journalEditIdInput) journalEditIdInput.value = '';
      if (journalFormHeading) journalFormHeading.textContent = '记一餐灶边小记';
      if (journalDishSelect) journalDishSelect.value = '';
      if (journalDishNameInput) journalDishNameInput.value = '';
      if (journalDateInput) journalDateInput.value = (new Date()).toISOString().slice(0, 10);
      if (journalNoteInput) journalNoteInput.value = '';
      if (journalCancelEditBtn) journalCancelEditBtn.hidden = true;
      draftJournalPhotos = [];
      renderDraftPhotoPreview();
    }

    function renderSharePreviewBox() {
      if (!journalShareBoxEl || !shareCardPreviewEl) return;
      if (!activeShareEntryId) {
        journalShareBoxEl.hidden = true;
        shareCardPreviewEl.innerHTML = '';
        return;
      }
      const entry = journalEntries.find(function (e) { return e.id === activeShareEntryId; });
      if (!entry) {
        activeShareEntryId = null;
        journalShareBoxEl.hidden = true;
        shareCardPreviewEl.innerHTML = '';
        return;
      }
      journalShareBoxEl.hidden = false;
      if (shareOptPhoto) {
        shareOptPhoto.disabled = entry.photos.length === 0;
        if (entry.photos.length === 0) shareOptPhoto.checked = false;
      }
      const svg = buildJournalShareCardSvg(entry, {
        includeTitle: shareOptTitle ? Boolean(shareOptTitle.checked) : true,
        includeNote: shareOptNote ? Boolean(shareOptNote.checked) : true,
        includePhoto: shareOptPhoto ? Boolean(shareOptPhoto.checked) : false
      });
      shareCardPreviewEl.innerHTML = '';
      const previewImg = /** @type {HTMLImageElement} */ (doc.createElement('img'));
      const dataUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      previewImg.src = dataUri;
      previewImg.alt = entry.dishName + ' 朋友家的饭分享卡预览';
      shareCardPreviewEl.appendChild(previewImg);
      if (shareDownloadLink) {
        shareDownloadLink.href = dataUri;
        shareDownloadLink.setAttribute('download', '人间有味_' + entry.dishName + '_' + entry.cookedDate + '.svg');
      }
    }

    function renderJournalPanel() {
      syncJournalBadge();
      populateJournalDishSelect();
      if (journalDateInput && !journalDateInput.value) {
        journalDateInput.value = (new Date()).toISOString().slice(0, 10);
      }
      renderSharePreviewBox();
      if (!journalEntryListEl) return;
      journalEntryListEl.innerHTML = '';
      if (journalEntries.length === 0) {
        const emptyLi = doc.createElement('li');
        emptyLi.className = 'union-summary-box';
        emptyLi.textContent = '还没有灶边小记。做完菜顺手记一句火候咸淡，下次下厨更顺手。';
        journalEntryListEl.appendChild(emptyLi);
        return;
      }

      for (let i = 0; i < journalEntries.length; i += 1) {
        const entry = journalEntries[i];
        const li = doc.createElement('li');
        li.className = 'member-card';
        li.setAttribute('data-journal-id', entry.id);

        const mainDiv = doc.createElement('div');
        mainDiv.className = 'member-card-main';

        const titleRow = doc.createElement('div');
        titleRow.className = 'member-card-title';
        titleRow.textContent = entry.dishName + ' · ' + entry.cookedDate +
          (entry.dishId ? '' : '（家常自记）');
        mainDiv.appendChild(titleRow);

        if (entry.note) {
          const noteDiv = doc.createElement('div');
          noteDiv.className = 'member-card-tags';
          noteDiv.textContent = entry.note;
          mainDiv.appendChild(noteDiv);
        }

        if (entry.photos.length > 0) {
          const photosWrap = doc.createElement('div');
          photosWrap.className = 'journal-card-photos';
          for (let p = 0; p < entry.photos.length; p += 1) {
            const pImg = /** @type {HTMLImageElement} */ (doc.createElement('img'));
            pImg.className = 'journal-card-photo';
            pImg.src = entry.photos[p].dataUrl;
            pImg.alt = entry.dishName + ' 留影';
            photosWrap.appendChild(pImg);
          }
          mainDiv.appendChild(photosWrap);
        }

        const actionsDiv = doc.createElement('div');
        actionsDiv.className = 'plan-slot-actions';

        if (entry.dishId && recipeById.has(entry.dishId)) {
          const viewDishBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
          viewDishBtn.type = 'button';
          viewDishBtn.className = 'mini-btn';
          viewDishBtn.textContent = '看菜谱';
          viewDishBtn.addEventListener('click', function () {
            openDetail(/** @type {string} */ (entry.dishId), viewDishBtn);
          });
          actionsDiv.appendChild(viewDishBtn);
        }

        const shareBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        shareBtn.type = 'button';
        shareBtn.className = 'mini-btn';
        shareBtn.setAttribute('data-share-journal', entry.id);
        shareBtn.textContent = '分享卡';
        shareBtn.addEventListener('click', function () {
          activeShareEntryId = entry.id;
          if (shareOptPhoto) shareOptPhoto.checked = entry.photos.length > 0;
          renderSharePreviewBox();
        });

        const editBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        editBtn.type = 'button';
        editBtn.className = 'mini-btn';
        editBtn.textContent = '编辑';
        editBtn.addEventListener('click', function () {
          if (journalEditIdInput) journalEditIdInput.value = entry.id;
          if (journalFormHeading) journalFormHeading.textContent = '编辑小记 · ' + entry.dishName;
          if (journalDishSelect) journalDishSelect.value = entry.dishId || '';
          if (journalDishNameInput) journalDishNameInput.value = entry.dishName;
          if (journalDateInput) journalDateInput.value = entry.cookedDate;
          if (journalNoteInput) journalNoteInput.value = entry.note;
          if (journalCancelEditBtn) journalCancelEditBtn.hidden = false;
          draftJournalPhotos = entry.photos.slice();
          renderDraftPhotoPreview();
        });

        const delBtn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
        delBtn.type = 'button';
        delBtn.className = 'mini-btn';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', function () {
          handleDeleteJournalEntry(entry.id);
        });

        actionsDiv.appendChild(shareBtn);
        actionsDiv.appendChild(editBtn);
        actionsDiv.appendChild(delBtn);
        li.appendChild(mainDiv);
        li.appendChild(actionsDiv);
        journalEntryListEl.appendChild(li);
      }
    }

    function handleUpsertJournalEntry(inputObj) {
      if (!inputObj || typeof inputObj !== 'object') {
        throw new TypeError('灶边小记输入不能为空');
      }
      const rawName = typeof inputObj.dishName === 'string' ? inputObj.dishName.trim() : '';
      const dishId = typeof inputObj.dishId === 'string' && inputObj.dishId.trim() ? inputObj.dishId.trim() : null;
      const fallbackName = dishId && recipeById.has(dishId) ? recipeById.get(dishId).name : '';
      const finalName = rawName || fallbackName;
      if (!finalName) {
        throw new TypeError('请填写这顿吃了什么菜名');
      }

      const editId = typeof inputObj.id === 'string' && inputObj.id.trim() ? inputObj.id.trim() : '';
      const existingIdx = editId ? journalEntries.findIndex(function (e) { return e.id === editId; }) : -1;
      const prev = existingIdx !== -1 ? journalEntries[existingIdx] : null;
      const candidate = normalizeJournalEntry({
        id: prev ? prev.id : (editId || ('j-' + String(Date.now()) + '-' + String(journalEntries.length + 1))),
        dishId: dishId,
        dishName: finalName,
        cookedDate: inputObj.cookedDate || (prev ? prev.cookedDate : (new Date()).toISOString().slice(0, 10)),
        note: typeof inputObj.note === 'string' ? inputObj.note : (prev ? prev.note : ''),
        photos: Array.isArray(inputObj.photos) ? inputObj.photos : (prev ? prev.photos : []),
        updatedAt: (new Date()).toISOString(),
        version: prev ? prev.version + 1 : 1
      }, journalEntries.length);

      const nextList = journalEntries.slice();
      if (existingIdx !== -1 && candidate) {
        nextList[existingIdx] = candidate;
      } else if (candidate) {
        nextList.unshift(candidate);
      }

      const saveRes = saveJournalEntries(safeStorage, nextList);
      journalEntries = saveRes.entries;
      if (candidate) {
        persistJournalToIdb(nextList);
      }
      recordLocalWrite(saveRes.saved);
      renderJournalPanel();

      if (journalStatusMsgEl) {
        if (saveRes.photoDroppedOnQuota) {
          journalStatusMsgEl.hidden = false;
          journalStatusMsgEl.textContent = '本机存储空间不足：已为您完整保留文字心得与草稿，超大附图未写入持久本地存储，建议导出备份。';
        } else {
          journalStatusMsgEl.hidden = true;
          journalStatusMsgEl.textContent = '';
        }
      }

      const savedEntry = journalEntries.find(function (e) { return candidate && e.id === candidate.id; }) || candidate;
      emitStateChange('journalUpsert', { entry: savedEntry });
      return {
        entry: savedEntry,
        photoDroppedOnQuota: saveRes.photoDroppedOnQuota
      };
    }

    function handleDeleteJournalEntry(entryId) {
      const id = typeof entryId === 'string' ? entryId.trim() : '';
      if (!id) return false;
      const before = journalEntries.length;
      journalEntries = journalEntries.filter(function (e) { return e.id !== id; });
      if (activeShareEntryId === id) {
        activeShareEntryId = null;
      }
      const delSaveRes = saveJournalEntries(safeStorage, journalEntries);
      persistJournalToIdb(journalEntries);
      recordLocalWrite(delSaveRes.saved);
      renderJournalPanel();
      const deleted = journalEntries.length < before;
      if (deleted) {
        emitStateChange('journalDelete', { deletedId: id });
      }
      return deleted;
    }

    function handleRestoreBackup(rawInput, restoreOpts) {
      const check = inspectBackupPayload(rawInput, journalEntries);
      if (!check.ok || !check.data) {
        return { restored: false, error: check.error || '备份校验未通过' };
      }
      const mode = restoreOpts && restoreOpts.mode === 'replace' ? 'replace' : 'merge';
      const incoming = check.data;

      if (mode === 'replace') {
        userState = incoming.userState;
        familyState = incoming.familyState;
        plannerState = incoming.plannerState;
        journalEntries = incoming.journalEntries.slice();
      } else {
        userState = {
          favorites: Object.assign({}, userState.favorites, incoming.userState.favorites),
          ratings: Object.assign({}, incoming.userState.ratings, userState.ratings),
          checkedSteps: Object.assign({}, incoming.userState.checkedSteps, userState.checkedSteps)
        };
        const memberKeys = new Set(familyState.members.map(function (m) { return m.nickname + '|' + m.role; }));
        const mergedMembers = familyState.members.slice();
        for (let i = 0; i < incoming.familyState.members.length; i += 1) {
          const im = incoming.familyState.members[i];
          const mk = im.nickname + '|' + im.role;
          if (!memberKeys.has(mk)) {
            memberKeys.add(mk);
            mergedMembers.push(im);
          }
        }
        familyState = {
          members: mergedMembers,
          applyFilter: Boolean(familyState.applyFilter || incoming.familyState.applyFilter)
        };
        if (plannerState.pantryItems.length === 0 && incoming.plannerState.pantryItems.length > 0) {
          plannerState.pantryItems = incoming.plannerState.pantryItems.slice();
        }
        if (!plannerState.plan && incoming.plannerState.plan) {
          plannerState.plan = incoming.plannerState.plan;
        }
        const jMap = new Map(journalEntries.map(function (e) { return [e.id, e]; }));
        for (let i = 0; i < incoming.journalEntries.length; i += 1) {
          const ie = incoming.journalEntries[i];
          const cur = jMap.get(ie.id);
          if (!cur || ie.version > cur.version) {
            jMap.set(ie.id, ie);
          }
        }
        journalEntries = Array.from(jMap.values()).sort(function (a, b) {
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      }

      criteria.familySafe = Boolean(familyState.applyFilter);
      criteria.familyMembers = familyState.members;
      saveUserState(safeStorage, userState);
      saveFamilyState(safeStorage, familyState);
      savePlannerState(safeStorage, plannerState);
      const jSave = saveJournalEntries(safeStorage, journalEntries);
      journalEntries = jSave.entries;
      persistJournalToIdb(journalEntries);
      reconcileAllOccasionDrafts();
      recordLocalWrite(jSave.saved && !safeStorage.isDegraded());
      syncFamilyCriteria();
      renderFamilyPanel();
      renderPlannerPanel();
      renderJournalPanel();
      renderGrid();
      emitStateChange('backupRestore', { mode: mode });

      return {
        restored: true,
        mode: mode,
        photoDroppedOnQuota: jSave.photoDroppedOnQuota,
        counts: check.counts
      };
    }

    if (modalJournalBtn) {
      modalJournalBtn.addEventListener('click', function () {
        const targetId = activeRecipeId;
        const dish = targetId ? recipeById.get(targetId) : null;
        closeDetail();
        switchMode('journal');
        resetJournalForm();
        if (dish) {
          if (journalDishSelect) journalDishSelect.value = dish.id;
          if (journalDishNameInput) journalDishNameInput.value = dish.name;
        }
        if (journalNoteInput && typeof journalNoteInput.focus === 'function') {
          journalNoteInput.focus();
        }
      });
    }

    if (journalDishSelect) {
      journalDishSelect.addEventListener('change', function () {
        const sid = journalDishSelect.value;
        if (sid && recipeById.has(sid) && journalDishNameInput) {
          journalDishNameInput.value = recipeById.get(sid).name;
        }
      });
    }

    if (journalPhotoInput && win && typeof win.FileReader === 'function') {
      journalPhotoInput.addEventListener('change', function () {
        const files = journalPhotoInput.files ? Array.from(journalPhotoInput.files) : [];
        for (let i = 0; i < files.length; i += 1) {
          if (draftJournalPhotos.length >= 3) break;
          const file = files[i];
          const reader = new win.FileReader();
          reader.onload = function () {
            const rawUrl = typeof reader.result === 'string' ? reader.result : '';
            if (!rawUrl || draftJournalPhotos.length >= 3) return;
            const img = new win.Image();
            img.onload = function () {
              if (draftJournalPhotos.length >= 3) return;
              const maxSide = 1600;
              let w = img.naturalWidth || img.width || 800;
              let h = img.naturalHeight || img.height || 600;
              if (w > maxSide || h > maxSide) {
                const ratio = maxSide / Math.max(w, h);
                w = Math.max(1, Math.round(w * ratio));
                h = Math.max(1, Math.round(h * ratio));
              }
              const canvas = /** @type {HTMLCanvasElement} */ (doc.createElement('canvas'));
              canvas.width = w;
              canvas.height = h;
              const ctx2d = canvas.getContext && canvas.getContext('2d');
              let cleanDataUrl = rawUrl;
              if (ctx2d) {
                ctx2d.drawImage(img, 0, 0, w, h);
                cleanDataUrl = canvas.toDataURL('image/jpeg', 0.82);
              }
              draftJournalPhotos.push({
                id: 'p-' + String(Date.now()) + '-' + String(draftJournalPhotos.length + 1),
                dataUrl: cleanDataUrl,
                width: w,
                height: h,
                originalBytes: file.size || rawUrl.length,
                compressedBytes: Math.round(cleanDataUrl.length * 0.75)
              });
              renderDraftPhotoPreview();
            };
            img.src = rawUrl;
          };
          reader.readAsDataURL(file);
        }
        journalPhotoInput.value = '';
      });
    }

    if (journalForm) {
      journalForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        const dishName = journalDishNameInput ? journalDishNameInput.value.trim() : '';
        const dishId = journalDishSelect ? journalDishSelect.value : '';
        if (!dishName && !dishId) return;
        const res = handleUpsertJournalEntry({
          id: journalEditIdInput ? journalEditIdInput.value : '',
          dishId: dishId || null,
          dishName: dishName,
          cookedDate: journalDateInput ? journalDateInput.value : '',
          note: journalNoteInput ? journalNoteInput.value : '',
          photos: draftJournalPhotos.slice()
        });
        if (!res.photoDroppedOnQuota) {
          resetJournalForm();
        }
      });
    }

    if (journalCancelEditBtn) {
      journalCancelEditBtn.addEventListener('click', function () {
        resetJournalForm();
      });
    }

    if (shareCloseBtn) {
      shareCloseBtn.addEventListener('click', function () {
        activeShareEntryId = null;
        renderSharePreviewBox();
      });
    }
    [shareOptTitle, shareOptNote, shareOptPhoto].forEach(function (chk) {
      if (chk) {
        chk.addEventListener('change', renderSharePreviewBox);
      }
    });

    if (backupExportBtn) {
      backupExportBtn.addEventListener('click', function () {
        const payload = exportLocalBackupPayload({
          userState: userState,
          familyState: familyState,
          plannerState: plannerState,
          journalEntries: journalEntries
        });
        const jsonText = JSON.stringify(payload, null, 2);
        if (backupJsonTextarea) {
          backupJsonTextarea.value = jsonText;
        }
        if (backupPreviewBoxEl) {
          backupPreviewBoxEl.textContent = '已生成本机备份（校验值 ' + payload.checksum + '），共含心头好 ' +
            String(payload.counts.favorites) + ' 道、灶边小记 ' + String(payload.counts.journalEntries) + ' 篇。';
        }
        if (win && win.Blob && win.URL && typeof win.URL.createObjectURL === 'function') {
          const blob = new win.Blob([jsonText], { type: 'application/json;charset=utf-8' });
          const url = win.URL.createObjectURL(blob);
          const a = /** @type {HTMLAnchorElement} */ (doc.createElement('a'));
          a.href = url;
          a.download = '人间有味备份_' + payload.exportedAt.slice(0, 10) + '.json';
          doc.body.appendChild(a);
          a.click();
          if (a.parentElement) a.parentElement.removeChild(a);
          setTimeout(function () { win.URL.revokeObjectURL(url); }, 1000);
        }
      });
    }

    if (backupFileInput && win && typeof win.FileReader === 'function') {
      backupFileInput.addEventListener('change', function () {
        const f = backupFileInput.files && backupFileInput.files[0];
        if (!f) return;
        const r = new win.FileReader();
        r.onload = function () {
          if (backupJsonTextarea && typeof r.result === 'string') {
            backupJsonTextarea.value = r.result;
            if (backupInspectBtn) backupInspectBtn.click();
          }
        };
        r.readAsText(f, 'utf-8');
      });
    }

    if (backupInspectBtn) {
      backupInspectBtn.addEventListener('click', function () {
        const raw = backupJsonTextarea ? backupJsonTextarea.value : '';
        const res = inspectBackupPayload(raw, journalEntries);
        if (!res.ok) {
          lastInspectedBackupRaw = null;
          if (backupPreviewBoxEl) backupPreviewBoxEl.textContent = '校验未通过：' + (res.error || '备份无效');
          if (backupRestoreMergeBtn) backupRestoreMergeBtn.hidden = true;
          if (backupRestoreReplaceBtn) backupRestoreReplaceBtn.hidden = true;
          return;
        }
        lastInspectedBackupRaw = raw;
        if (backupPreviewBoxEl) backupPreviewBoxEl.textContent = res.summaryText || '校验通过';
        if (backupRestoreMergeBtn) backupRestoreMergeBtn.hidden = false;
        if (backupRestoreReplaceBtn) backupRestoreReplaceBtn.hidden = false;
      });
    }

    if (backupRestoreMergeBtn) {
      backupRestoreMergeBtn.addEventListener('click', function () {
        const raw = lastInspectedBackupRaw || (backupJsonTextarea ? backupJsonTextarea.value : '');
        const res = handleRestoreBackup(raw, { mode: 'merge' });
        if (backupPreviewBoxEl) {
          backupPreviewBoxEl.textContent = res.restored
            ? '已完成合并恢复：新增与既有记录已安全去重合并。'
            : ('恢复失败：' + (res.error || '未知错误'));
        }
        if (backupRestoreMergeBtn) backupRestoreMergeBtn.hidden = true;
        if (backupRestoreReplaceBtn) backupRestoreReplaceBtn.hidden = true;
      });
    }

    if (backupRestoreReplaceBtn) {
      backupRestoreReplaceBtn.addEventListener('click', function () {
        const raw = lastInspectedBackupRaw || (backupJsonTextarea ? backupJsonTextarea.value : '');
        const res = handleRestoreBackup(raw, { mode: 'replace' });
        if (backupPreviewBoxEl) {
          backupPreviewBoxEl.textContent = res.restored
            ? '已按备份文件完整覆盖恢复本机记录。'
            : ('恢复失败：' + (res.error || '未知错误'));
        }
        if (backupRestoreMergeBtn) backupRestoreMergeBtn.hidden = true;
        if (backupRestoreReplaceBtn) backupRestoreReplaceBtn.hidden = true;
      });
    }

    function handleOpenFromHash(rawHash) {
      const parsed = parseDishHash(rawHash);
      if (!parsed.hasDishParam) {
        if (deeplinkNoticeEl) {
          deeplinkNoticeEl.hidden = true;
          deeplinkNoticeEl.textContent = '';
        }
        return { matched: false, invalid: false, dishId: '' };
      }
      if (parsed.dishId && recipeById.has(parsed.dishId)) {
        if (deeplinkNoticeEl) {
          deeplinkNoticeEl.hidden = true;
          deeplinkNoticeEl.textContent = '';
        }
        if (activeMode !== 'catalog') {
          switchMode('catalog');
        }
        openDetail(parsed.dishId);
        return { matched: true, invalid: false, dishId: parsed.dishId };
      }
      // 无效或不存在的菜号：安全落回四方风味列表并给出明确提示
      closeDetail();
      if (activeMode !== 'catalog') {
        switchMode('catalog');
      }
      if (deeplinkNoticeEl) {
        deeplinkNoticeEl.hidden = false;
        deeplinkNoticeEl.textContent = '未找到编号为「' + (parsed.dishId || '空') + '」的菜谱，已为您回到四方风味列表。';
      }
      return { matched: false, invalid: true, dishId: parsed.dishId };
    }

    if (modalCopyLinkBtn) {
      modalCopyLinkBtn.addEventListener('click', function () {
        if (!activeRecipeId) return;
        const href = win && win.location && typeof win.location.href === 'string'
          ? win.location.href
          : 'index.html';
        const shareUrl = buildCleanDishShareUrl(href, activeRecipeId);
        if (!shareUrl) return;
        if (win && win.location) {
          try {
            win.location.hash = 'dish=' + encodeURIComponent(activeRecipeId);
          } catch (_err) {
            // 忽略只读 location
          }
        }
        if (win && win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
          win.navigator.clipboard.writeText(shareUrl).catch(function () {});
        }
        modalCopyLinkBtn.textContent = '已复制 #dish=' + activeRecipeId;
        setTimeout(function () {
          if (modalCopyLinkBtn) modalCopyLinkBtn.textContent = '复制链接';
        }, 1800);
      });
    }

    const onHashChange = function () {
      if (win && win.location) {
        handleOpenFromHash(win.location.hash || '');
      }
    };
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('hashchange', onHashChange);
    }

    // 首次渲染
    syncFamilyCriteria();
    syncJournalBadge();
    hydrateJournalFromIdb();
    function getWindowScrollTop() {
      if (win && typeof win.scrollY === 'number' && Number.isFinite(win.scrollY)) {
        return win.scrollY;
      }
      if (win && typeof win.pageYOffset === 'number' && Number.isFinite(win.pageYOffset)) {
        return win.pageYOffset;
      }
      const docElTop = doc.documentElement && typeof doc.documentElement.scrollTop === 'number'
        ? doc.documentElement.scrollTop
        : 0;
      const bodyTop = doc.body && typeof doc.body.scrollTop === 'number'
        ? doc.body.scrollTop
        : 0;
      return Math.max(docElTop, bodyTop);
    }

    function syncBackToTopVisibility() {
      if (!backToTopBtn) return;
      backToTopBtn.hidden = !(getWindowScrollTop() > 220);
    }

    function scrollBackToTop(fromKeyboard) {
      const currentY = getWindowScrollTop();
      let reducedMotion = false;
      if (win && typeof win.matchMedia === 'function') {
        try {
          const mq = win.matchMedia('(prefers-reduced-motion: reduce)');
          reducedMotion = Boolean(mq && mq.matches);
        } catch (_err) {
          reducedMotion = false;
        }
      }
      if (win && typeof win.scrollTo === 'function') {
        if (!reducedMotion && currentY > 2200) {
          try {
            win.scrollTo(0, 320);
          } catch (_err) {}
        }
        try {
          win.scrollTo({ top: 0, left: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
        } catch (_err) {
          win.scrollTo(0, 0);
        }
      }
      if (reducedMotion || !win || typeof win.scrollTo !== 'function') {
        if (doc.documentElement) doc.documentElement.scrollTop = 0;
        if (doc.body) doc.body.scrollTop = 0;
      }
      if (fromKeyboard) {
        const activeChip = cuisineGroup && typeof cuisineGroup.querySelector === 'function'
          ? (cuisineGroup.querySelector('.filter-chip.is-active') || cuisineGroup.querySelector('.filter-chip'))
          : null;
        const focusTarget = activeChip || searchInput;
        if (focusTarget && typeof focusTarget.focus === 'function') {
          try {
            focusTarget.focus({ preventScroll: true });
          } catch (_err) {
            focusTarget.focus();
          }
        }
      }
      syncBackToTopVisibility();
    }

    if (mobileFilterToggleBtn && catalogControlRibbon) {
      mobileFilterToggleBtn.addEventListener('click', function () {
        const nextOpen = !catalogControlRibbon.classList.contains('is-mobile-filters-open');
        catalogControlRibbon.classList.toggle('is-mobile-filters-open', nextOpen);
        mobileFilterToggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        const chev = mobileFilterToggleBtn.querySelector('.mobile-filter-chevron');
        if (chev) chev.textContent = nextOpen ? '▴' : '▾';
      });
    }

    if (backToTopBtn) {
      backToTopBtn.addEventListener('click', function (ev) {
        const fromKeyboard = Boolean(ev && typeof ev.detail === 'number' && ev.detail === 0);
        scrollBackToTop(fromKeyboard);
      });
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('scroll', syncBackToTopVisibility, { passive: true });
      }
      syncBackToTopVisibility();
    }

    renderGrid();
    if (win && win.location && win.location.hash) {
      handleOpenFromHash(win.location.hash);
    }

    return {
      getState: function () {
        return {
          activeMode: activeMode,
          recipesCount: recipes.length,
          criteria: Object.assign({}, criteria),
          userState: {
            favorites: Object.assign({}, userState.favorites),
            ratings: Object.assign({}, userState.ratings),
            checkedSteps: Object.assign({}, userState.checkedSteps)
          },
          familyState: {
            members: familyState.members.slice(),
            applyFilter: familyState.applyFilter
          },
          plannerState: {
            pantryItems: plannerState.pantryItems.slice(),
            checkedSeasonings: plannerState.checkedSeasonings.slice(),
            plan: plannerState.plan
          },
          journalEntries: journalEntries.slice(),
          activeRecipeId: activeRecipeId,
          activeServings: activeServings,
          activePlayerLoaded: activePlayerLoaded,
          storageDegraded: safeStorage.isDegraded()
        };
      },
      switchMode: switchMode,
      setSearch: function (query) {
        criteria.query = typeof query === 'string' ? query : '';
        return renderGrid();
      },
      setCuisine: function (cuisine) {
        criteria.cuisine = typeof cuisine === 'string' ? cuisine : '';
        return renderGrid();
      },
      setCategory: function (category) {
        criteria.category = typeof category === 'string' ? category : '';
        return renderGrid();
      },
      setMeal: function (meal) {
        criteria.meal = typeof meal === 'string' ? meal : '';
        return renderGrid();
      },
      setMaxMinutes: function (minutes) {
        criteria.maxMinutes = typeof minutes === 'number' && minutes > 0 ? minutes : 0;
        return renderGrid();
      },
      setFeatureFilter: function (featureName, enabled) {
        if (featureName === 'noAddedSugar' || featureName === 'noOven' || featureName === 'familySafe') {
          criteria[featureName] = Boolean(enabled);
        }
        return renderGrid();
      },
      addFamilyMember: function (memberObj) {
        if (!memberObj || typeof memberObj.nickname !== 'string' || !memberObj.nickname.trim()) {
          throw new TypeError('家庭成员须提供有效称呼');
        }
        familyState.members.push({
          id: memberObj.id || ('m-' + String(familyState.members.length + 1)),
          nickname: memberObj.nickname.trim(),
          role: memberObj.role === 'child' ? 'child' : 'adult',
          childStage: typeof memberObj.childStage === 'string' ? memberObj.childStage : 'unknown',
          allergens: Array.isArray(memberObj.allergens) ? memberObj.allergens : [],
          taboos: Array.isArray(memberObj.taboos) ? memberObj.taboos : [],
          tastes: Array.isArray(memberObj.tastes) ? memberObj.tastes : [],
          active: memberObj.active !== false
        });
        familyState.applyFilter = true;
        criteria.familySafe = true;
        persistFamilyState();
        renderFamilyPanel();
        renderPlannerPanel();
        return renderGrid();
      },
      clearFamilyMembers: function () {
        familyState = { members: [], applyFilter: false };
        criteria.familySafe = false;
        criteria.familyMembers = [];
        persistFamilyState();
        renderFamilyPanel();
        renderPlannerPanel();
        return renderGrid();
      },
      setPantryFromText: function (text) {
        plannerState.pantryItems = parsePantryInput(text);
        persistPlannerState();
        renderPlannerPanel();
        return classifyRecipesByPantry(
          recipes,
          plannerState.pantryItems,
          plannerState.checkedSeasonings,
          familyState.members.filter(function (m) { return m.active !== false; })
        );
      },
      runMealPlan: function (planCfg) {
        const cfg = planCfg || {};
        const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
        plannerState.plan = generateMealPlan(recipes, {
          days: cfg.days === 7 ? 7 : 1,
          servings: cfg.servings || 2,
          maxMinutes: cfg.maxMinutes || 0,
          familyMembers: activeMembers,
          pantryItems: plannerState.pantryItems
        }, cfg.keepLocks === false ? null : plannerState.plan);
        persistPlannerState();
        renderPlannerPanel();
        return plannerState.plan;
      },
      togglePlanSlotLock: function (dayIndex, mealSlot) {
        if (!plannerState.plan || !plannerState.plan.schedule[dayIndex]) return false;
        const slot = plannerState.plan.schedule[dayIndex].slots[mealSlot];
        if (!slot) return false;
        slot.locked = !slot.locked;
        persistPlannerState();
        renderMealPlanSchedule();
        return slot.locked;
      },
      swapPlanSlot: function (dayIndex, mealSlot) {
        const activeMembers = familyState.members.filter(function (m) { return m.active !== false; });
        const res = swapMealPlanSlot(recipes, plannerState.plan, dayIndex, mealSlot, {
          familyMembers: activeMembers
        });
        plannerState.plan = res.plan;
        persistPlannerState();
        renderMealPlanSchedule();
        renderShoppingListBlock();
        return res;
      },
      getShoppingList: function () {
        return buildShoppingList(
          plannerState.plan,
          recipes,
          plannerState.pantryItems,
          plannerState.checkedSeasonings
        );
      },
      addOrUpdateJournalEntry: handleUpsertJournalEntry,
      deleteJournalEntry: handleDeleteJournalEntry,
      exportBackup: function () {
        return exportLocalBackupPayload({
          userState: userState,
          familyState: familyState,
          plannerState: plannerState,
          journalEntries: journalEntries
        });
      },
      inspectBackup: function (rawInput) {
        return inspectBackupPayload(rawInput, journalEntries);
      },
      restoreBackup: handleRestoreBackup,
      openFromHash: handleOpenFromHash,
      getCleanShareUrl: function (dishId) {
        const href = win && win.location && typeof win.location.href === 'string'
          ? win.location.href
          : 'index.html';
        return buildCleanDishShareUrl(href, dishId || activeRecipeId || '');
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
      getRecipeById: function (dishId) {
        return recipeById.get(String(dishId || '')) || null;
      },
      onStateChange: function (listener) {
        if (typeof listener === 'function') {
          stateChangeListeners.push(listener);
        }
      },
      setRuntimeStatus: function (patch) {
        if (patch && typeof patch === 'object') {
          if (typeof patch.catalogLoading === 'boolean') {
            runtimeStatus.catalogLoading = patch.catalogLoading;
          }
          if (patch.browseMode === 'local' || patch.browseMode === 'guest' || patch.browseMode === 'user') {
            runtimeStatus.browseMode = patch.browseMode;
          }
          if (typeof patch.userLabel === 'string') {
            runtimeStatus.userLabel = patch.userLabel;
          }
          if (patch.localWriteState === 'idle' || patch.localWriteState === 'saved' || patch.localWriteState === 'failed') {
            runtimeStatus.localWriteState = patch.localWriteState;
          }
          if (patch.cloudSyncState === 'none' || patch.cloudSyncState === 'synced' || patch.cloudSyncState === 'failed') {
            runtimeStatus.cloudSyncState = patch.cloudSyncState;
          }
        }
        syncRuntimeStatus();
        return Object.assign({}, runtimeStatus, { recipesCount: recipes.length });
      },
      getRuntimeStatus: function () {
        return Object.assign({}, runtimeStatus, { recipesCount: recipes.length });
      },
      getOccasionDraftsSnapshot: function () {
        return {
          sceneIndex: sceneIndex,
          drafts: sceneDrafts.map(function (d) {
            return {
              count: d.count,
              avoid: d.avoid,
              pickedIds: d.pickedIds.slice(),
              checked: Array.from(d.checked)
            };
          })
        };
      },
      applyCloudSyncState: function (syncObj, applyOpts) {
        if (!syncObj || typeof syncObj !== 'object') return false;
        suppressStateEvents = true;
        try {
          if (syncObj.userState && typeof syncObj.userState === 'object') {
            userState = {
              favorites: Object.assign({}, syncObj.userState.favorites || {}),
              ratings: Object.assign({}, syncObj.userState.ratings || {}),
              checkedSteps: Object.assign({}, syncObj.userState.checkedSteps || {})
            };
            saveUserState(safeStorage, userState);
          }
          const skipHouseholdFields = Boolean(applyOpts && applyOpts.preserveHouseholdWorkspace);
          if (!skipHouseholdFields && syncObj.familyState && typeof syncObj.familyState === 'object') {
            familyState = {
              members: Array.isArray(syncObj.familyState.members) ? syncObj.familyState.members.slice() : [],
              applyFilter: Boolean(syncObj.familyState.applyFilter)
            };
            criteria.familySafe = familyState.applyFilter;
            criteria.familyMembers = familyState.members;
            saveFamilyState(safeStorage, familyState);
          }
          if (!skipHouseholdFields && syncObj.plannerState && typeof syncObj.plannerState === 'object') {
            plannerState = {
              pantryItems: Array.isArray(syncObj.plannerState.pantryItems) ? syncObj.plannerState.pantryItems.slice() : [],
              checkedSeasonings: Array.isArray(syncObj.plannerState.checkedSeasonings)
                ? syncObj.plannerState.checkedSeasonings.slice()
                : DEFAULT_STAPLE_SEASONINGS.slice(),
              plan: syncObj.plannerState.plan || null
            };
            savePlannerState(safeStorage, plannerState);
          }
          let jOk = true;
          if (Array.isArray(syncObj.journalEntries)) {
            const jRes = saveJournalEntries(safeStorage, syncObj.journalEntries);
            journalEntries = jRes.entries;
            jOk = jRes.saved;
            persistJournalToIdb(journalEntries);
          }
          reconcileAllOccasionDrafts();
          recordLocalWrite(jOk && !safeStorage.isDegraded(), { fromCloudSync: true });
          syncFamilyCriteria();
          renderFamilyPanel();
          renderPlannerPanel();
          renderJournalPanel();
          renderGrid();
        } finally {
          suppressStateEvents = false;
        }
        return true;
      },
      applyHouseholdWorkspace: function (hhObj) {
        if (!hhObj || typeof hhObj !== 'object') return false;
        suppressStateEvents = true;
        try {
          if (hhObj.dietaryProfiles && typeof hhObj.dietaryProfiles === 'object') {
            familyState = {
              members: Array.isArray(hhObj.dietaryProfiles.members) ? hhObj.dietaryProfiles.members.slice() : [],
              applyFilter: Boolean(hhObj.dietaryProfiles.applyFilter)
            };
            criteria.familySafe = familyState.applyFilter;
            criteria.familyMembers = familyState.members;
            saveFamilyState(safeStorage, familyState);
          }
          if (hhObj.sharedPlanner && typeof hhObj.sharedPlanner === 'object' &&
              (Array.isArray(hhObj.sharedPlanner.pantryItems) || hhObj.sharedPlanner.plan)) {
            plannerState = {
              pantryItems: Array.isArray(hhObj.sharedPlanner.pantryItems) ? hhObj.sharedPlanner.pantryItems.slice() : plannerState.pantryItems,
              checkedSeasonings: Array.isArray(hhObj.sharedPlanner.checkedSeasonings)
                ? hhObj.sharedPlanner.checkedSeasonings.slice()
                : plannerState.checkedSeasonings,
              plan: hhObj.sharedPlanner.plan !== undefined ? hhObj.sharedPlanner.plan : plannerState.plan
            };
            savePlannerState(safeStorage, plannerState);
          }
          reconcileAllOccasionDrafts();
          recordLocalWrite(!safeStorage.isDegraded(), { fromCloudSync: true });
          syncFamilyCriteria();
          renderFamilyPanel();
          renderPlannerPanel();
          renderGrid();
        } finally {
          suppressStateEvents = false;
        }
        return true;
      },
      clearLocalPersonalState: function () {
        suppressStateEvents = true;
        try {
          userState = { favorites: {}, ratings: {}, checkedSteps: {} };
          familyState = { members: [], applyFilter: false };
          plannerState = { pantryItems: [], checkedSeasonings: DEFAULT_STAPLE_SEASONINGS.slice(), plan: null };
          journalEntries = [];
          criteria.familySafe = false;
          criteria.familyMembers = [];
          safeStorage.removeItem(STORAGE_KEY);
          safeStorage.removeItem(FAMILY_STORAGE_KEY);
          safeStorage.removeItem(PLANNER_STORAGE_KEY);
          safeStorage.removeItem(JOURNAL_STORAGE_KEY);
          persistJournalToIdb([]);
          runtimeStatus.localWriteState = safeStorage.isDegraded() ? 'failed' : 'idle';
          runtimeStatus.cloudSyncState = 'none';
          reconcileAllOccasionDrafts();
          syncFamilyCriteria();
          renderFamilyPanel();
          renderPlannerPanel();
          renderJournalPanel();
          renderGrid();
        } finally {
          suppressStateEvents = false;
        }
        return true;
      },
      applyCustomCatalog: function (customPayload) {
        if (!customPayload || !Array.isArray(customPayload.recipes)) return 0;
        const normalizedCustom = normalizeRecipes(customPayload.recipes);
        let appliedCount = 0;
        for (let i = 0; i < normalizedCustom.length; i += 1) {
          const item = normalizedCustom[i];
          const existingIdx = recipes.findIndex(function (r) { return r.id === item.id; });
          if (existingIdx !== -1) {
            recipes[existingIdx] = item;
          } else {
            recipes.push(item);
          }
          recipeById.set(item.id, item);
          appliedCount += 1;
        }
        if (customPayload.videos && typeof customPayload.videos === 'object') {
          const cleanVids = normalizeVideos(customPayload.videos);
          const vKeys = Object.keys(cleanVids);
          for (let k = 0; k < vKeys.length; k += 1) {
            videosMap[vKeys[k]] = cleanVids[vKeys[k]];
          }
        }
        reconcileAllOccasionDrafts();
        if (journalDishSelect) {
          journalDishSelect.removeAttribute('data-populated');
          while (journalDishSelect.children.length > 1) {
            journalDishSelect.children.pop();
          }
        }
        populateJournalDishSelect();
        renderGrid();
        return appliedCount;
      },
      destroy: function () {
        doc.removeEventListener('keydown', onKeyDown);
        if (win && typeof win.removeEventListener === 'function') {
          win.removeEventListener('hashchange', onHashChange);
        }
        closeDetail();
      }
    };
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    FAMILY_STORAGE_KEY: FAMILY_STORAGE_KEY,
    PLANNER_STORAGE_KEY: PLANNER_STORAGE_KEY,
    JOURNAL_STORAGE_KEY: JOURNAL_STORAGE_KEY,
    BACKUP_FORMAT_VERSION: BACKUP_FORMAT_VERSION,
    DEFAULT_STAPLE_SEASONINGS: DEFAULT_STAPLE_SEASONINGS,
    escapeXml: escapeXml,
    sanitizeExternalUrl: sanitizeExternalUrl,
    normalizeCulture: normalizeCulture,
    sanitizeAssetSrc: sanitizeAssetSrc,
    extractBvid: extractBvid,
    buildBilibiliEmbedUrl: buildBilibiliEmbedUrl,
    isSearchFallbackVideoUrl: isSearchFallbackVideoUrl,
    classifyVideoEntry: classifyVideoEntry,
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
    isRecipeNoAddedSugar: isRecipeNoAddedSugar,
    isRecipeNoOven: isRecipeNoOven,
    parseMinChildMonths: parseMinChildMonths,
    evaluateRecipeForFamily: evaluateRecipeForFamily,
    loadFamilyState: loadFamilyState,
    saveFamilyState: saveFamilyState,
    canonicalizeIngredientName: canonicalizeIngredientName,
    normalizeUnitAndAmount: normalizeUnitAndAmount,
    parsePantryInput: parsePantryInput,
    isWaterOrCheckedSeasoning: isWaterOrCheckedSeasoning,
    classifyRecipesByPantry: classifyRecipesByPantry,
    isMainMealCandidate: isMainMealCandidate,
    generateMealPlan: generateMealPlan,
    occasionCourses: occasionCourses,
    swapMealPlanSlot: swapMealPlanSlot,
    buildShoppingList: buildShoppingList,
    loadPlannerState: loadPlannerState,
    savePlannerState: savePlannerState,
    filterAndSortRecipes: filterAndSortRecipes,
    formatAmount: formatAmount,
    scaleIngredients: scaleIngredients,
    selectTodayPicks: selectTodayPicks,
    createSafeStorage: createSafeStorage,
    normalizeJournalEntry: normalizeJournalEntry,
    loadJournalEntries: loadJournalEntries,
    saveJournalEntries: saveJournalEntries,
    buildJournalShareCardSvg: buildJournalShareCardSvg,
    computeBackupChecksum: computeBackupChecksum,
    exportLocalBackupPayload: exportLocalBackupPayload,
    inspectBackupPayload: inspectBackupPayload,
    loadUserState: loadUserState,
    saveUserState: saveUserState,
    updateFavorite: updateFavorite,
    updateRating: updateRating,
    updateCheckedStep: updateCheckedStep,
    clearCheckedSteps: clearCheckedSteps,
    bindDishCoverImage: bindDishCoverImage,
    parseDishHash: parseDishHash,
    buildCleanDishShareUrl: buildCleanDishShareUrl,
    mergeCatalogRecipes: mergeCatalogRecipes,
    mergeCatalogVideos: mergeCatalogVideos,
    initApp: initApp
  };
});
