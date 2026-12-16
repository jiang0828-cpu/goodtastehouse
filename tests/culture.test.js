const test = require('node:test');
const assert = require('node:assert/strict');
const { initApp, normalizeRecipe } = require('../app.js');

const reference = {title: '地方志', url: 'https://example.org/story'};
const culture = {
  history: '历史文字', story: '街巷故事', tasting: '尝一口', sources: [reference]
};
const dish = { id: 'a', name: '甲', origin: '旧渊源', culture };

/**
 * Provide only the detail nodes needed to exercise the real app controller.
 * @returns {{doc: object, nodes: Record<string, object>}} Minimal document and elements
 */
function detailFixture() {
  const nodes = Object.fromEntries([
    'detail-modal', 'modal-origin-block', 'modal-origin', 'dish-culture', 'dish-history',
    'dish-story', 'dish-tasting'
  ].map(id => [id, {}]));
  nodes['dish-sources'] = {
    links: [],
    set textContent(value) { assert.equal(value, ''); this.links = []; },
    appendChild(anchor) { this.links.push(anchor); }
  };
  const doc = {
    getElementById(id) { return nodes[id] || null; },
    createElement(tag) { assert.equal(tag, 'a'); return {}; },
    addEventListener() {}
  };
  nodes['detail-modal'].addEventListener = () => {};
  return { doc, nodes };
}

test('详情「一菜一故事」默认自动折叠（点击展开），切换菜谱时重置为折叠并替换正文与链接，旧数据回退原渊源', () => {
  const { doc, nodes } = detailFixture();
  const title = '<img src=x onerror=bad()>';
  const second = {
    ...dish, id: 'b', name: '乙',
    culture: { ...culture, story: title, sources: [{ ...reference, title, url: 'https://example.org/b' }] }
  };
  const app = initApp({doc, recipes: [dish, second, {id:'c', name:'丙', origin:'丙的来历'}]});
  const details = nodes['dish-culture'];
  const sources = nodes['dish-sources'];
  assert.equal(app.openDetail('a'), true);
  assert.equal(details.open, false);
  assert.equal(details.hidden, false);
  assert.equal(nodes['modal-origin-block'].hidden, true);
  assert.equal(nodes['dish-story'].textContent, culture.story);
  assert.equal(sources.links[0].href, reference.url);
  // 模拟用户点击展开后切换到下一道菜，应自动重新折叠
  details.open = true;
  app.openDetail('b');
  assert.equal(details.open, false);
  assert.equal(nodes['dish-story'].textContent, title);
  assert.equal(sources.links.length, 1);
  assert.deepEqual(sources.links[0], {
    href: 'https://example.org/b', textContent: title + ' ↗', target: '_blank', rel: 'noopener noreferrer'
  });
  app.openDetail('c');
  assert.equal(details.hidden, true);
  assert.equal(nodes['modal-origin-block'].hidden, false);
  assert.equal(nodes['modal-origin'].textContent, '丙的来历');
  assert.equal(sources.links.length, 0);
  for (const id of ['dish-history', 'dish-story', 'dish-tasting']) {
    assert.equal(nodes[id].textContent, '');
  }
});

test('不完整或危险的资料不参与渲染', () => {
  for (const source of ['javascript:alert(1)', 'data:text/html,bad', 'https://user@host/path', 'file:///temp']) {
    const invalid = {...culture, sources: [{...reference, url: source}]};
    assert.equal(normalizeRecipe({...dish, culture: invalid}, 0).culture, null);
  }
  for (const invalid of [{history: ' '}, {sources: []}, {sources: [reference, reference]}, {story: culture.history}]) {
    assert.equal(normalizeRecipe({...dish, culture: {...culture, ...invalid}}, 0).culture, null);
  }
});
