'use strict';
// 「我的文章」. Filters survive a refresh, so changing one row never loses the author's place.
const Shelf = (() => {
  let view = 'all',
    counter = 0;
  const filters = { query: '', genre: '', status: '' };
  const articles = () => state.documents.filter((d) => d.area === 'library');
  const unclassified = () => articles().filter((d) => !d.genre_id);
  const b = (act, label, v = '', cls = '') => button('shelf-' + act, label, v, cls);
  const option = (name, value, label) =>
    `<option value="${esc(value)}" ${filters[name] === value ? 'selected' : ''}>${esc(label)}</option>`;

  function render() {
    const used = state.genres.filter((g) => g.count);
    if (!used.some((g) => g.id === filters.genre)) filters.genre = '';
    const tab = (key, label) =>
      `<button type="button" data-act="shelf-view" data-value="${key}" aria-current="${view === key}">${label}</button>`;
    return (
      heading(
        '上传自己的原稿，在本机整理写法与素材。',
        button('import', '导入文件') + button('new', '＋  添加文章', '', 'primary'),
      ) +
      `<div class="shelf-tabs">${tab('all', '全部文章 ' + articles().length)}${tab('blank', '未分类 ' + unclassified().length)}</div>
      <div class="tools"><input type="search" id="query" value="${esc(filters.query)}" placeholder="搜索标题、标签或正文" aria-label="搜索文章">
      ${view === 'blank' ? '' : `<select aria-label="筛选体裁" id="genre">${option('genre', '', '全部体裁')}${used.map((g) => option('genre', g.id, g.name)).join('')}</select>`}
      <select id="status" aria-label="筛选状态">${option('status', '', '全部状态')}${option('status', '1', '已启用')}${option('status', '0', '已禁用')}</select><small id="total"></small></div><div id="results"></div>`
    );
  }
  function ready() {
    for (const id of ['query', 'genre', 'status'])
      if ($(id))
        $(id).oninput = () => {
          filters[id] = $(id).value;
          filter();
        };
    filter();
  }
  const row = (d) => `<article class="entry" data-id="${esc(d.id)}"><div class="body">${openDoc(d.id, d.title, 'title')}<p>${esc(d.preview)}</p>
    <div class="badges">${tag(genreLabel(d.genre), d.genre ? 'good' : 'warn')}${tag(languages[d.language])}${tag(origins[d.origin])}${sourceBadge(d)}${d.tags ? tag(d.tags) : ''}<small>第 ${d.number} 版</small></div></div>
    <div>${!d.enabled ? tag('已禁用', 'warn') : `<small>风格 · ${statuses[d.style]}<br>素材 · ${statuses[d.material]}</small>`}</div><div class="actions">${openDoc(d.id, '查看文章', 'compact')}${button('delete', '彻底删除', d.id, 'danger compact')}</div></article>`;

  async function filter() {
    const request = ++counter;
    const q = filters.query.trim().toLowerCase();
    let matches = [];
    try {
      if (q) matches = await api('search?q=' + encodeURIComponent(q));
    } catch (err) {
      message(err.message);
      return;
    }
    if (request !== counter || page !== 'library' || !$('results')) return;
    const all = view === 'blank' ? unclassified() : articles();
    const docs = all.filter(
      (d) =>
        (view === 'blank' || !filters.genre || d.genre_id === filters.genre) &&
        (!filters.status || String(d.enabled) === filters.status) &&
        (matches.includes(d.id) || [d.title, d.tags, d.genre].join(' ').toLowerCase().includes(q)),
    );
    $('total').textContent = docs.length + ' 篇文章';
    $('results').innerHTML = !articles().length
      ? empty(
          '从一篇原稿开始',
          '建议选择未经 AI 代写或润色的中文文章。可直接粘贴，也可批量导入 TXT、Markdown 和 DOCX。',
          button('new', '粘贴第一篇原稿', '', 'primary'),
        )
      : !all.length
        ? empty('没有未分类的文章', '导入时留空体裁的文章会出现在这里。', b('view', '查看全部文章', 'all'))
        : !docs.length
          ? '<p>没有符合条件的文章。</p>'
          : `<div class="list">${docs.map(row).join('')}</div>`;
  }
  async function handle(act, v) {
    if (act === 'view') {
      view = v;
      if (modal.open) modal.close();
      page = 'library';
      await refresh();
    }
  }
  return { render, ready, handle };
})();
