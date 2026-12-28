'use strict';
// 「我的文章」. Filters survive a refresh, so changing one row never loses the author's place.
const Shelf = (() => {
  // 'all', 'blank', 'legacy' or the id of a genre. They are all categories of the same list.
  let view = 'all',
    managing = false,
    counter = 0,
    settled = Promise.resolve(),
    shown = [],
    undo = null;
  // Only visible rows can be selected, so a batch never reaches an article hidden by a filter.
  const picked = new Set();
  // Suggestions by article. Skipping lasts until the page is reloaded and saves nothing.
  const hints = new Map(),
    skipped = new Set();
  let round = 0;
  const legacy = 'legacy';
  const filters = { query: '', status: '' };
  const articles = () => state.documents.filter((d) => d.area === 'library');
  const byId = (id) => state.documents.find((d) => d.id === id);
  const unreviewed = () => articles().filter((d) => d.genre_basis === legacy);
  const styles = () => state.profiles.filter((p) => p.language === 'zh-CN' && !p.archived);
  const unclassified = () => articles().filter((d) => !d.genre_id);
  const b = (act, label, v = '', cls = '') => button('shelf-' + act, label, v, cls);
  const option = (name, value, label) =>
    `<option value="${esc(value)}" ${filters[name] === value ? 'selected' : ''}>${esc(label)}</option>`;

  function render() {
    if (managing) return catalogue();
    const waiting = unreviewed().length;
    const known = ['all', 'blank'].includes(view) || (view === legacy ? waiting : state.genres.some((g) => g.id === view));
    if (!known) view = 'all';
    const tab = (key, label, count) =>
      `<button type="button" data-act="shelf-view" data-value="${esc(key)}" aria-current="${view === key}">${esc(label)} <span>${count}</span></button>`;
    // An open category stays in place when its last article moves away, so the change can be undone there.
    const used = state.genres.filter((g) => g.count || g.id === view);
    return (
      heading(
        '上传自己的原稿，在本机整理写法与素材。',
        button('import', '导入文件') + button('new', '＋  添加文章', '', 'primary'),
      ) +
      `<div class="shelf-bar"><div class="shelf-tabs" role="group" aria-label="文章分类">${tab('all', '全部文章', articles().length)}${tab('blank', '未分类', unclassified().length)}${used.map((g) => tab(g.id, g.name, g.count)).join('')}${waiting ? tab(legacy, '旧分类待复核', waiting) : ''}</div>
      <button type="button" class="link shelf-manage" data-act="shelf-manage"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="3"/><circle cx="9" cy="17" r="3"/></svg>体裁管理</button></div>
      ${waiting && view === 'all' ? `<div class="note">${waiting} 篇沿用升级前的旧分类，还没有复核。 ${b('view', '逐篇或批量复核', legacy, 'link')}</div>` : ''}
      <div class="tools"><input type="search" id="query" value="${esc(filters.query)}" placeholder="搜索标题、标签或正文" aria-label="搜索文章">
      <select id="status" aria-label="筛选状态">${option('status', '', '全部状态')}${option('status', '1', '已启用')}${option('status', '0', '已禁用')}</select><small id="total"></small></div><div id="batch"></div><div id="results"></div>`
    );
  }
  function ready() {
    for (const id of ['query', 'status'])
      if ($(id))
        $(id).oninput = () => {
          filters[id] = $(id).value;
          filter();
        };
    settled = managing ? Promise.resolve() : filter();
  }
  const styleLabel = (d) => {
    const names = d.styles.map((id) => state.profiles.find((p) => p.id === id)?.name).filter(Boolean);
    return names.length > 2 ? `风格 · ${names[0]} 等 ${names.length} 个` : names.length ? '风格 · ' + names.join('、') : '＋ 加入风格';
  };
  const reasons = (c) =>
    c.evidence.map((e) => `<span ${e.against ? 'class="against"' : ''}>${esc(e.where)} · ${esc(e.kind)}　${esc(e.text)}</span>`).join('');
  function hint(d) {
    const h = hints.get(d.id);
    if (!h || h.revision !== d.revision) return '<small>正在本机整理建议，可以先直接选择体裁。</small>';
    const accept = (c, cls = '') => b('accept', '确认 · ' + c.name, [d.id, c.genreId].join(','), 'compact ' + cls);
    const skip = skipped.has(d.id) ? tag('已跳过') : b('skip', '跳过', d.id, 'link');
    const [first] = h.candidates;
    if (h.state === 'language') return `<small>自动建议只支持中文，请直接选择体裁。</small> ${skip}`;
    if (h.state === 'failed') return `<small>这一篇暂时无法给出建议，请直接选择体裁。</small> ${skip}`;
    if (h.state === 'clear')
      return `<div class="row">${accept(first, 'primary')}${skip}</div><div class="reasons">${reasons(first)}</div>`;
    if (!first) return `<strong>依据不足</strong> <small>没有找到明显的体裁特征，请直接选择。</small> ${skip}`;
    return `<div class="row"><strong>${h.state === 'close' ? '多个体裁接近' : '依据不足'}</strong>${skip}</div>
      ${h.candidates.slice(0, 3).map((c) => `<div class="option">${accept(c)}<div class="reasons">${reasons(c)}</div></div>`).join('')}`;
  }
  async function loadHints() {
    const current = ++round;
    try {
      let pending;
      do {
        const result = await api('suggestions', {});
        if (current !== round) return;
        for (const item of result.items) hints.set(item.id, item);
        for (const slot of document.querySelectorAll('[data-hint]')) {
          const d = byId(slot.dataset.hint);
          const html = d && hint(d);
          // Untouched rows keep their buttons, so a click in progress or the focus is not lost.
          if (html && slot.dataset.shown !== html) {
            slot.innerHTML = html;
            slot.dataset.shown = html;
          }
        }
        pending = result.pending;
      } while (pending && view === 'blank' && page === 'library');
      batch();
    } catch {
      if (current === round)
        for (const slot of document.querySelectorAll('[data-hint]'))
          if (!hints.has(slot.dataset.hint)) slot.textContent = '暂时无法读取建议，请直接选择体裁。';
    }
  }
  const row = (d) => `<article class="entry" data-id="${esc(d.id)}"><label class="pick"><input type="checkbox" data-pick="${esc(d.id)}" aria-label="选择 ${esc(d.title)}" ${picked.has(d.id) ? 'checked' : ''}></label><div class="body">${openDoc(d.id, d.title, 'title')}<p>${esc(d.preview)}</p>
    ${view === 'blank' ? `<div class="hint" data-hint="${esc(d.id)}">${hint(d)}</div>` : ''}
    <div class="badges"><select data-genre="${esc(d.id)}" aria-label="《${esc(d.title)}》的体裁">${genreOptions(d.genre_id)}</select>${d.genre_basis === legacy ? tag('旧分类，待复核', 'warn') + b('keep', '确认沿用', d.id, 'compact') : ''}${b('styles', styleLabel(d), d.id, 'compact')}${tag(languages[d.language])}${tag(origins[d.origin])}${sourceBadge(d)}${d.tags ? tag(d.tags) : ''}<small>第 ${d.number} 版</small></div></div>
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
    const all = view === 'blank' ? unclassified() : view === legacy ? unreviewed() : articles().filter((d) => view === 'all' || d.genre_id === view);
    const docs = all.filter(
      (d) =>
        (!filters.status || String(d.enabled) === filters.status) &&
        (matches.includes(d.id) || [d.title, d.tags, d.genre].join(' ').toLowerCase().includes(q)),
    );
    if (view === 'blank') docs.sort((x, y) => skipped.has(x.id) - skipped.has(y.id));
    shown = docs.map((d) => d.id);
    for (const id of picked) if (!shown.includes(id)) picked.delete(id);
    $('total').textContent = docs.length + ' 篇文章';
    batch();
    $('results').innerHTML = !articles().length
      ? empty(
          '从一篇原稿开始',
          '建议选择未经 AI 代写或润色的中文文章。可直接粘贴，也可批量导入 TXT、Markdown 和 DOCX。',
          button('new', '粘贴第一篇原稿', '', 'primary'),
        )
      : !all.length
        ? view === 'blank'
          ? empty('没有未分类的文章', '导入时留空体裁的文章会出现在这里。', b('view', '查看全部文章', 'all'))
          : empty('这个分类里没有文章', '在文章下方的体裁栏选择后，文章会移到相应分类。', b('view', '查看全部文章', 'all'))
        : !docs.length
          ? '<p>没有符合条件的文章。</p>'
          : `<div class="list">${docs.map(row).join('')}</div>`;
    if (view === 'blank' && docs.length) {
      for (const slot of document.querySelectorAll('[data-hint]')) slot.dataset.shown = hint(byId(slot.dataset.hint));
      loadHints();
    }
  }
  const suggested = (id) => {
    const h = hints.get(id);
    return view === 'blank' && h?.state === 'clear' && h.revision === byId(id)?.revision;
  };
  function batch() {
    if (!$('batch')) return;
    const clear = [...picked].filter(suggested).length;
    const old = [...picked].filter((id) => byId(id).genre_basis === legacy).length;
    $('batch').innerHTML = !shown.length
      ? ''
      : `<div class="batch">${b('all', picked.size === shown.length ? '取消全选' : `全选这 ${shown.length} 篇`, '', 'compact')}${
          !picked.size
            ? '<small>勾选文章后可批量改体裁、加入或移出风格。</small>'
            : `<strong>已选 ${picked.size} 篇</strong>
        <select id="batch-genre" aria-label="批量设置体裁"><option value="*">改体裁为…</option>${genreOptions('*')}</select>
        ${b('batch-add', '加入风格', '', 'compact')}${b('batch-remove', '移出风格', '', 'compact')}
        ${clear ? b('batch-accept', `按建议确认 · ${clear}`, '', 'compact') : ''}
        ${old ? b('batch-keep', `确认沿用旧分类 · ${old}`, '', 'compact') : ''}`
        }</div>`;
  }
  function catalogue() {
    return `${b('close', '‹ 返回我的文章', '', 'link shelf-back')}
      <div class="spread"><div><h1>体裁管理</h1><p>改名不影响已有文章、偏好和草稿。归档后不再出现在选项中，可随时恢复。</p></div><div class="actions">${b('genre-new', '＋ 新建体裁', '', 'primary')}</div></div>
      <section class="card genre-list">${[...state.genres]
        .sort((x, y) => x.archived - y.archived || y.count - x.count)
        .map(
          (g) => `<div class="decision spread" data-genre-row="${esc(g.id)}"><div class="row"><strong>${esc(g.name)}</strong>${g.count ? b('genre-open', g.count + ' 篇文章', g.id, 'link') : '<small>还没有文章</small>'}${g.archived ? tag('已归档', 'warn') : ''}</div>
        <div class="row">${b('genre-rename', '重命名', g.id, 'compact')}${g.archived ? b('genre-restore', '恢复', g.id, 'compact') : b('genre-archive', '归档', g.id, 'compact')}</div></div>`,
        )
        .join('')}</section>`;
  }

  // After a change the same control keeps the focus. A row that left the list hands it to the next one.
  async function update(done, ids = [], control = 'select') {
    const first = shown.indexOf(ids[0]);
    await refresh();
    await settled;
    const id = shown.includes(ids[0]) ? ids[0] : shown[Math.min(first, shown.length - 1)];
    if (id && first >= 0 && page === 'library')
      document.querySelector(`[data-id="${id}"]`)?.querySelector(control)?.focus({ preventScroll: true });
    done();
  }
  const undoButton = () => b('undo', '撤销');
  async function classify(items, label, control) {
    const { results } = await api('classify', { items });
    const changed = results.filter((r) => r.ok && r.changed),
      failed = results.filter((r) => !r.ok);
    undo = changed.length && {
      path: 'classify',
      data: { items: changed.map((r) => ({ id: r.id, revision: r.revision, ...r.previous, genreId: r.previous.genreId ?? '', undo: true })) },
    };
    await update(
      () => {
        const problems = [...new Set(failed.map((r) => r.error))];
        const text = [
          changed.length ? `${changed.length > 1 ? changed.length + ' 篇' : '《' + title(changed[0].id) + '》'}${label}` : failed.length ? '' : '没有需要修改的文章',
          failed.length ? `${failed.length} 篇未修改。${problems.slice(0, 3).join(' ')}${problems.length > 3 ? '…' : ''}` : '',
        ].filter(Boolean);
        message(text.join('。'), undo ? undoButton() : '');
      },
      items.map((x) => x.id),
      control,
    );
  }
  async function members(data) {
    const result = await api('styles/members', data);
    const documents = new Set([...result.added, ...result.removed].map(([, id]) => id));
    undo = documents.size && { path: 'styles/members', pairs: result };
    await update(() =>
      message(
        [
          result.added.length ? `已加入 ${result.added.length} 项` : '',
          result.removed.length ? `已移出 ${result.removed.length} 项` : '',
          result.skipped ? `${result.skipped} 篇不是中文，已跳过` : '',
          !documents.size && !result.skipped ? '所选文章已经是这个状态' : '',
        ]
          .filter(Boolean)
          .join('，'),
        undo ? undoButton() : '',
      ),
    );
  }
  async function takeBack() {
    if (!undo) return;
    const { path, data, pairs } = undo;
    undo = null;
    if (data) {
      const { results } = await api(path, data);
      const failed = results.filter((r) => !r.ok);
      await update(() => message(failed.length ? `${failed.length} 篇之后又有更新，保留现状` : '已撤销'), data.items.map((x) => x.id));
      return;
    }
    // Revert exactly the pairs that changed. Articles already in the style before stay in it.
    const groups = {};
    for (const [key, list] of [['add', pairs.removed], ['remove', pairs.added]])
      for (const [style, id] of list) ((groups[key + style] ??= { documents: [], [key]: [style] }).documents.push(id));
    for (const group of Object.values(groups)) await api(path, group);
    await update(() => message('已撤销'));
  }
  const choose = (id, value, current) => ({ id, revision: byId(id).revision, ...(current ? {} : { genreId: value }) });
  async function setGenre(ids, value, control) {
    const apply = (genre) =>
      classify(ids.map((id) => choose(id, genre.id)), genre.id ? `已改为「${genre.name}」` : '已移到未分类', control);
    if (value === '+') return newGenre(apply);
    return apply(value ? state.genres.find((g) => g.id === value) : { id: '' });
  }

  function stylePanel(ids, mode) {
    const one = mode === 'edit' && byId(ids[0]);
    const list = styles().filter((s) => mode !== 'remove' || ids.some((id) => byId(id).styles.includes(s.id)));
    panel(
      one ? '《' + one.title + '》的风格' : `${mode === 'add' ? '加入' : '移出'}风格 · ${ids.length} 篇`,
      `<form id="member-form"><p>${one ? '一篇文章可以加入多个风格，也可以都不选。' : mode === 'add' ? '保留所选文章原有的其他风格。' : '只移出勾选的风格，其他风格不变。'}不改变体裁、来源和授权。</p>
      <div class="checks">${list.map((s) => `<label><input type="checkbox" name="style" value="${esc(s.id)}" ${one && one.styles.includes(s.id) ? 'checked' : ''}> ${esc(s.name)} <small>${s.samples.length} 篇有效样本</small></label>`).join('') || `<p>${mode === 'remove' ? '所选文章没有加入任何风格。' : '还没有写作风格，可在下方新建。'}</p>`}</div>
      ${mode === 'remove' ? '' : `<label>新建并加入<input name="fresh" maxlength="40" placeholder="例如 第一人称叙事"></label>`}
      <div class="actions"><button class="primary">${mode === 'add' ? '加入' : mode === 'remove' ? '移出' : '保存'}</button></div></form>`,
    );
    $('member-form').onsubmit = (e) => {
      e.preventDefault();
      const chosen = new FormData(e.target).getAll('style');
      const name = e.target.elements.namedItem('fresh')?.value.trim();
      run(async () => {
        const add = one ? chosen.filter((s) => !one.styles.includes(s)) : mode === 'add' ? chosen : [];
        const remove = one
          ? one.styles.filter((s) => !chosen.includes(s) && list.some((x) => x.id === s))
          : mode === 'remove'
            ? chosen
            : [];
        if (name) add.push((await api('styles', { action: 'create', name })).id);
        if (!add.length && !remove.length) {
          if (one) modal.close();
          else message('请勾选写作风格');
          return;
        }
        modal.close();
        await members({ documents: ids, add, remove });
      });
    };
  }

  async function handle(act, v) {
    const genre = state.genres.find((g) => g.id === v);
    const saveGenre = async (data, text) => {
      await api('genres', data);
      if (modal.open) modal.close();
      await refresh();
      message(text);
    };
    switch (act) {
      case 'manage':
      case 'close':
        managing = act === 'manage';
        picked.clear();
        await refresh();
        scrollTo(0, 0);
        return document.querySelector(managing ? '.shelf-back' : '.shelf-manage')?.focus({ preventScroll: true });
      case 'view':
        managing = false;
        view = v;
        picked.clear();
        if (modal.open) modal.close();
        page = 'library';
        return refresh();
      case 'undo':
        return takeBack();
      case 'keep':
        return classify([choose(v, '', true)], '已确认沿用原体裁');
      case 'accept': {
        const [id, genreId] = v.split(',');
        return classify(
          [{ ...choose(id, genreId), suggestion: hints.get(id).key }],
          `已改为「${state.genres.find((g) => g.id === genreId).name}」`,
          '[data-act="shelf-accept"], select',
        );
      }
      case 'batch-accept':
        return classify(
          [...picked].filter(suggested).map((id) => ({
            ...choose(id, hints.get(id).candidates[0].genreId),
            suggestion: hints.get(id).key,
          })),
          '已按建议分类',
        );
      case 'skip':
        skipped.add(v);
        return filter();
      case 'styles':
        return stylePanel([v], 'edit');
      case 'all':
        if (picked.size === shown.length) picked.clear();
        else for (const id of shown) picked.add(id);
        for (const box of document.querySelectorAll('[data-pick]')) box.checked = picked.has(box.dataset.pick);
        return batch();
      case 'batch-add':
      case 'batch-remove':
        return stylePanel([...picked], act.slice(6));
      case 'batch-keep':
        return classify(
          [...picked].filter((id) => byId(id).genre_basis === legacy).map((id) => choose(id, '', true)),
          '已确认沿用原体裁',
        );
      case 'genre-open':
        return handle('view', v);
      case 'genre-new':
        return newGenre(async (g) => {
          await refresh();
          message(`已新建体裁「${g.name}」`);
        });
      case 'genre-rename':
        panel(
          '重命名体裁',
          `<form id="genre-form">${input('name', '体裁名称', genre.name)}<p>已有文章、偏好和草稿继续使用这个体裁。历史记录保留当时的名称。</p><button class="primary">保存名称</button></form>`,
        );
        $('genre-form').onsubmit = (e) => {
          e.preventDefault();
          const name = e.target.elements.namedItem('name').value;
          run(() => saveGenre({ action: 'rename', id: v, revision: genre.revision, name }, '已重命名'));
        };
        return;
      case 'genre-archive': {
        const info = await api('genres/' + v + '/impact');
        return panel(
          `归档「${info.name}」？`,
          `<p>${info.documents} 篇文章会保留这个体裁，${info.preferences} 条偏好和 ${info.tasks} 份草稿继续有效。不删除任何内容。</p>
          <p>归档后，添加文章、改体裁和新草稿的选项中不再显示它。需要时可在体裁管理中恢复。</p>
          <div class="actions">${button('close', '取消')}${b('genre-archive-confirm', '确认归档', [v, info.revision].join(','), 'primary')}</div>`,
        );
      }
      case 'genre-archive-confirm': {
        const [id, revision] = v.split(',');
        return saveGenre({ action: 'archive', id, revision: Number(revision) }, '已归档，可随时恢复');
      }
      case 'genre-restore':
        return saveGenre({ action: 'restore', id: v, revision: genre.revision }, `已恢复「${genre.name}」`);
    }
  }
  document.addEventListener('change', (e) => {
    const { pick, genre } = e.target.dataset;
    if (pick) {
      if (e.target.checked) picked.add(pick);
      else picked.delete(pick);
      batch();
    }
    if (genre || (e.target.id === 'batch-genre' && e.target.value !== '*')) {
      const value = e.target.value;
      // The list shows what is saved. It returns to the old value until the server accepts the new one.
      e.target.value = genre ? (byId(genre).genre_id ?? '') : '*';
      run(() => setGenre(genre ? [genre] : [...picked], value));
    }
  });
  return { render, ready, handle, members, leave: () => (managing = false) };
})();
