'use strict';
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const origins = {
  original: '个人原稿',
  ai: 'AI 改写或代拟',
  translated: '译文',
  excerpt: '节选',
  external: '他人作品',
  unknown: '来源待核实',
};
const languages = { 'zh-CN': '中文', en: '英文', und: '语言待定' };
const verification = { candidate: '待核实', verified: '已核实', conflict: '存在冲突' };
const statuses = { waiting: '未分析', done: '已完成', excluded: '已排除' };
const pages = {
  library: '我的文章',
  profiles: '写作风格',
  materials: '个人素材',
  legacy: '旧实验',
  writing: '写作台',
};
const tag = (s, cls = '') => `<span class="tag ${cls}">${esc(s)}</span>`;
const button = (act, label, value = '', cls = '') =>
  `<button type="button" class="${cls}" data-act="${act}" data-value="${esc(value)}">${esc(label)}</button>`;
const input = (name, label, value = '') =>
  `<label>${label}<input name="${name}" value="${esc(value)}"></label>`;
const select = (name, label, options, selected) =>
  `<label>${label}<select name="${name}">${Object.entries(options)
    .map(
      ([key, value]) =>
        `<option value="${esc(key)}" ${key === selected ? 'selected' : ''}>${esc(value)}</option>`,
    )
    .join('')}</select></label>`;
const genreLabel = (name) => name || '未分类';
const activeGenres = (keep) => state.genres.filter((g) => !g.archived || g.id === keep);
const genreOptions = (selected, blank = '未分类') =>
  [['', blank], ...activeGenres(selected).map((g) => [g.id, g.name]), ['+', '＋ 新建体裁…']]
    .map(([id, name]) => `<option value="${esc(id)}" ${id === (selected || '') ? 'selected' : ''}>${esc(name)}</option>`)
    .join('');
// Inside dialogs a new name is typed next to the list. pickedGenre saves it with the form.
const genreField = (selected, label = '体裁', blank) =>
  `<div class="genre-field"><label>${label}<select name="genreId">${genreOptions(selected, blank)}</select></label>
   <label hidden>新体裁名称<input name="genreName" maxlength="40"></label></div>`;
async function pickedGenre(scope) {
  const id = scope.querySelector('[name=genreId]').value;
  if (id !== '+') return id;
  const genre = await api('genres', { action: 'create', name: scope.querySelector('[name=genreName]').value });
  if (!state.genres.some((g) => g.id === genre.id)) state.genres.push({ ...genre, count: 0 });
  return genre.id;
}
document.addEventListener('change', (e) => {
  const field = e.target.name === 'genreId' && e.target.closest('.genre-field');
  if (!field) return;
  const [, extra] = field.children;
  extra.hidden = e.target.value !== '+';
  if (!extra.hidden) extra.querySelector('input').focus();
});
function newGenre(done) {
  panel(
    '新建体裁',
    `<form id="new-genre">${input('name', '体裁名称')}<div class="actions"><button class="primary">创建并选用</button></div></form>`,
  );
  $('new-genre').onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      const genre = await api('genres', { action: 'create', name: e.target.elements.namedItem('name').value });
      if (!state.genres.some((g) => g.id === genre.id)) state.genres.push({ ...genre, count: 0 });
      modal.close();
      await done(genre);
    });
  };
}
const modal = $('modal');
const sessionKey = 'writing-lab.identity';
let state,
  token,
  page = 'library',
  detail,
  noticeTimer,
  busy = false,
  dirty = false;
const title = (id) => state.documents.find((d) => d.id === id)?.title || '来源已删除';
function sourceBadge(d) {
  return (
    (d?.gptzero || d?.turnitin ? tag(ReviewUI.reportText(d), d.passed ? 'good' : '') : '') +
    (d?.label ? tag('自检 · ' + d.label) : '')
  );
}
const openDoc = (id, label = title(id), cls = 'link') => button('open', label, id, cls);
function message(text) {
  clearTimeout(noticeTimer);
  if (modal.open) $('error').textContent = text;
  else {
    $('notice').textContent = text;
    noticeTimer = setTimeout(() => ($('notice').textContent = ''), 5000);
  }
}
async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch('/api/' + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'X-Lab-Token': token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '读取失败');
  return data;
}
async function run(work) {
  if (busy) return;
  busy = true;
  try {
    await work();
  } catch (err) {
    message(err.message);
  } finally {
    if ($('task-form')) $('task-form').inert = false;
    busy = false;
  }
}
function panel(heading, content) {
  dirty = false;
  $('panel').innerHTML =
    `<div class="spread"><h2>${esc(heading)}</h2>${button('close', '关闭')}</div><div id="error" class="error" role="alert"></div>${content}`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function discard() {
  return !dirty || confirm('放弃尚未保存的修改？');
}
modal.oncancel = (e) => {
  if (busy || !discard()) e.preventDefault();
};
modal.onclose = () => {
  dirty = false;
  $('panel').replaceChildren();
};
modal.oninput = (e) => {
  if (e.target.closest('form:not(#delete-user)')) dirty = true;
};
window.onbeforeunload = (e) => {
  if (dirty || (!document.body.inert && Writer.unsaved())) {
    e.preventDefault();
    e.returnValue = '';
  }
};
async function refresh() {
  state = await api('library');
  if (page === 'profiles') await StyleLab.load();
  if (page === 'writing') await Writer.load();
  render();
}
function heading(description, actions = '') {
  return `<div class="spread"><div><h1>${pages[page]}</h1><p>${description}</p></div><div class="actions">${actions}</div></div>`;
}
const empty = (
  title,
  description,
  action = '',
) => `<section class="empty"><svg viewBox="0 0 160 98" fill="none" aria-hidden="true">
<ellipse cx="80" cy="87" rx="68" ry="7" fill="#dce8e1"/><rect x="28" y="22" width="68" height="59" rx="5" fill="#a4c8bb" transform="rotate(-9 28 22)"/>
<path d="M78 24Q50 10 20 20V77Q54 69 78 83Q104 69 140 77V20Q103 10 78 24" fill="#fff" stroke="#15594f" stroke-width="2.5"/>
<path d="M78 24V83M32 32Q53 29 66 35M32 43Q53 40 66 46M32 54Q52 51 61 55M91 35Q106 29 127 32M91 46Q106 40 118 43" stroke="#69998c" stroke-width="2.5" stroke-linecap="round"/>
<path d="M111 14V60L118 54L125 59V15" fill="#d9a04d"/></svg>
<h2>${title}</h2><p>${description}</p>${action}</section>`;
function render() {
  document
    .querySelectorAll('[data-nav]')
    .forEach((b) => b.setAttribute('aria-current', String(b.dataset.nav === page)));
  const warning = state.pending
    ? `<div class="note">还有 ${state.pending} 份原件待清理。 ${button('cleanup', '重试清理')}</div>`
    : '';
  $('app').innerHTML =
    warning + { library, profiles, materials, legacy, writing: Writer.dashboard }[page]();
  if (page === 'library') {
    for (const id of ['query', 'genre', 'status']) $(id).oninput = filter;
    filter();
  }
}
function library() {
  const used = state.genres.filter((g) => g.count);
  return (
    heading(
      '上传自己的原稿，在本机整理写法与素材。',
      button('import', '导入文件') + button('new', '＋  添加文章', '', 'primary'),
    ) +
    `<div class="tools"><input type="search" id="query" placeholder="搜索标题、标签或正文" aria-label="搜索文章"><select aria-label="筛选体裁" id="genre"><option value="">全部体裁</option>${used.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select>
  <select id="status" aria-label="筛选状态"><option value="">全部状态</option><option value="1">已启用</option><option value="0">已禁用</option></select><small id="total"></small></div><div id="results"></div>`
  );
}
let searchCounter = 0;
async function filter() {
  const request = ++searchCounter;
  const q = $('query').value.trim().toLowerCase();
  let matches = [];
  try {
    if (q) matches = await api('search?q=' + encodeURIComponent(q));
  } catch (err) {
    message(err.message);
    return;
  }
  if (request !== searchCounter || page !== 'library') return;
  const all = state.documents.filter((d) => d.area === 'library');
  const docs = all.filter(
    (d) =>
      (!$('genre').value || d.genre_id === $('genre').value) &&
      (!$('status').value || String(d.enabled) === $('status').value) &&
      (matches.includes(d.id) || [d.title, d.tags, d.genre].join(' ').toLowerCase().includes(q)),
  );
  $('total').textContent = docs.length + ' 篇文章';
  $('results').innerHTML = !all.length
    ? empty(
        '从一篇原稿开始',
        '建议选择未经 AI 代写或润色的中文文章。可直接粘贴，也可批量导入 TXT、Markdown 和 DOCX。',
        button('new', '粘贴第一篇原稿', '', 'primary'),
      )
    : !docs.length
      ? '<p>没有符合条件的文章。</p>'
      : `<div class="list">${docs
          .map(
            (
              d,
            ) => `<article class="entry"><div class="body">${openDoc(d.id, d.title, 'title')}<p>${esc(d.preview)}</p>
    <div class="badges">${tag(genreLabel(d.genre), d.genre ? 'good' : 'warn')}${tag(languages[d.language])}${tag(origins[d.origin])}${sourceBadge(d)}${d.tags ? tag(d.tags) : ''}<small>第 ${d.number} 版</small></div></div>
    <div>${!d.enabled ? tag('已禁用', 'warn') : `<small>风格 · ${statuses[d.style]}<br>素材 · ${statuses[d.material]}</small>`}</div><div class="actions">${openDoc(d.id, '查看文章', 'compact')}${button('delete', '彻底删除', d.id, 'danger compact')}</div></article>`,
          )
          .join('')}</div>`;
}
function profiles() {
  return StyleLab.render();
}
function materials() {
  return (
    heading(
      '每条陈述分别核实。可在文章的「逐句查看」中添加证据。',
      button('self', '＋  添加自述', '', 'primary'),
    ) +
    (state.materials
      .map(
        (
          m,
        ) => `<article class="card"><div class="spread"><h2>${esc(m.title)}</h2>${tag(m.refs.some((r) => r.active) ? verification[m.verification] : '证据不可用', m.available ? 'good' : 'warn')}</div>
    <p>${esc([m.extracted ? '模型提取' : '', m.kind, m.owner, m.event_date].filter(Boolean).join(' · '))}</p><div class="prose">${esc(m.statement)}</div>
    <div class="row">${m.refs.map((r) => (r.input_id ? tag('用户自述') : button('source', r.title + ' · 第 ' + (r.ordinal + 1) + ' 句' + (r.active ? '' : '（已失效）'), [r.document_id, r.version_id, r.segment_id].join(','), 'link'))).join('')}</div>
    <div class="actions">${button('verify', '确认核实', m.id)}${button('conflict', '标记冲突', m.id)}${button('removeMaterial', '删除素材', m.id, 'danger')}</div></article>`,
      )
      .join('') ||
      empty('还没有个人素材', '从文章中选择一句话作为证据，或单独记录自己的经历、观点和实验数据。'))
  );
}
function legacy() {
  return (
    heading(
      '按原顺序保留范文和稿件。旧记录不会自动进入个人档案。',
      button('json', '导入实验 JSON', '', 'primary'),
    ) +
    (state.experiments
      .map(
        (x) => `<section class="card"><h2>${esc(x.details.title)} · v${x.format}</h2>
    ${['facts', 'skill', 'notes'].map((k, i) => (x.details[k] ? `<p>${['任务', '规则', '备注'][i]}　${esc(x.details[k])}</p>` : '')).join('')}
    ${x.items
      .map(
        (
          i,
        ) => `<div class="piece">${i.list === 'refs' ? '范文' : '稿件'} ${i.ordinal + 1}　${i.document_id ? button('source', i.details.name || '未命名', [i.document_id, i.version_id].join(','), 'link') : tag('空白或已移除')}
    <p>${esc([i.details.role, i.details.verdict, i.details.review, i.list === 'drafts' && x.details.current === i.ordinal ? '当前稿' : '', i.list === 'drafts' && x.details.base === i.ordinal ? '对照稿' : ''].filter(Boolean).join(' · '))}</p></div>`,
      )
      .join('')}</section>`,
      )
      .join('') || empty('打开以前的实验', '支持 Writing Lab v1 和 v2 保存的 JSON 文件。'))
  );
}
function editor(d = {}, body = '') {
  const meta = JSON.parse(d.metadata || '{}');
  const options = Object.fromEntries(
    state.documents.filter((x) => x.area === 'library' && x.id !== d.id).map((x) => [x.id, x.title]),
  );
  panel(
    d.id ? '编辑文章' : '添加文章',
    `<form id="article">
    ${input('title', '标题', d.title)}
    <label>正文<textarea required rows="9" name="body" placeholder="粘贴你自己写的原稿…">${esc(body)}</textarea></label>
    <div class="grid">${genreField(d.genre_id, '请选择体裁，留空将进入未分类')}${input('tags', '标签（逗号分隔）', d.tags)}</div>
    <details><summary>分类、来源与写作背景</summary>
    <div class="grid">${select('origin', '来源', d.id ? origins : { '': '默认按个人原稿处理', ...origins }, d.origin)}
    ${select('language', '语言', d.id ? languages : { '': '自动判断', ...languages }, d.language)}
    ${select('source', '译文、节选或改稿的原文', { '': '不新增关联', ...options })}
    ${Object.entries({
      written: '写作日期',
      purpose: '写作目的',
      audience: '目标受众',
      domain: '领域',
      formality: '正式程度',
      perspective: '叙事视角',
      density: '技术密度',
      owner: '内容归属',
      nativeLanguage: '作者母语',
    })
      .map(([k, v]) => input(k, v, meta[k]))
      .join('')}</div>
    ${meta.auto ? `<p>导入时识别为${languages[meta.auto.language]}，按汉字与英文词的比例判断。</p>` : ''}</details>
    <p>${d.id ? '正文变更会追加版本。若旧版有局部排除，新版会暂停相应用途，等待复核。' : '建议使用未经 AI 润色的原稿。文章只在本机处理，默认不外发、不逐字复用。'}</p>
    <div class="actions"><button class="primary">保存文章</button></div></form>`,
  );
  const area = $('article').elements.body;
  area.value = body;
  const initial = area.value;
  $('article').onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      const data = Object.fromEntries(new FormData(e.target));
      // textarea 会统一换行符，仅更改标题或分类时沿用原始正文。
      if (d.id && area.value === initial) delete data.body;
      if (!data.origin) delete data.origin;
      data.genreId = await pickedGenre(e.target);
      delete data.genreName;
      const result = await api('documents' + (d.id ? '/' + d.id : ''), {
        ...data,
        action: 'edit',
        revision: d.revision,
      });
      dirty = false;
      modal.close();
      page = 'library';
      await refresh();
      message(result.duplicate ? '正文已存在，保留原来源与授权。' : '已保存到本机文库');
    });
  };
}
function exclusion(purpose, segment = '') {
  const off = detail.restrictions.some((r) => r.purpose === purpose && (r.segment_id || '') === segment);
  return button(
    'exclude',
    (off ? '恢复' : '排除') + (purpose === 'style' ? '风格' : '素材'),
    [purpose, segment, off ? '0' : '1'].join(','),
    off ? 'warn' : '',
  );
}
async function openDocument(id, version = '', focus = '') {
  detail = await api('documents/' + id + (version ? '?version=' + version : ''));
  const { doc: d, version: v, segments, versions, relations, materialIds, attachments } = detail;
  const current = d.current_id === v.id,
    editable = d.area === 'library';
  panel(
    d.title,
    `<div class="badges">${tag(genreLabel(d.genre), d.genre ? 'good' : 'warn')}${tag(languages[d.language])}${tag(origins[current ? d.origin : v.origin])}${tag('第 ' + v.number + ' 版')}${!d.enabled ? tag('已禁用', 'warn') : ''}</div>
  <div class="actions">${editable ? (current ? button('edit', '编辑文章', '', 'primary') + button('toggle', d.enabled ? '禁用文章' : '启用文章') + exclusion('style') + exclusion('material') : button('restore', '恢复为新版', '', 'primary')) : d.area === 'history' ? button('revise', current ? '修订历史稿' : '查看与恢复', [d.id, v.id].join(','), 'primary') : ''}${button('delete', '彻底删除文章', d.id, 'danger')}</div>
  <p>${editable ? '默认不逐字复用或跨体裁使用。模型外发须在写作台逐次确认。' : d.area === 'history' ? '修订保留首稿，外检结果按版登记。' : '历史记录，仅供查阅。'}${v.body.length > 100000 ? '长文已完整保存。' : ''}</p>
  ${attachments.map((f) => `<small>本机原件 · ${esc(f.name)} · ${f.size} 字节</small>`).join('')}
  ${current && editable && state.documents.find((row) => row.id === id)?.style === 'waiting' ? '<div class="note">正文已保存。仅计算不超过 6,000 个分析单位、100,000 个字符的中文稿。分句范围变化时也会暂停计算。</div>' : ''}
  ${relations.map((r) => `<p>${r.source_id === id ? '关联稿件' : '来源文章'}　${button('source', title(r.source_id === id ? r.target_id : r.source_id), r.source_id === id ? [r.target_id, r.target_version].join(',') : [r.source_id, r.source_version].join(','), 'link')}</p>`).join('')}
  <details><summary>版本记录 · ${versions.length}</summary>${versions.map((r) => `<div class="spread piece">${button('version', '第 ' + r.number + ' 版', r.id, 'link')}<small>${sourceBadge(r)} ${r.created_at} UTC</small></div>`).join('')}</details>
  ${await ReviewUI.render(detail)}
  <div class="prose">${esc(v.body)}</div>
  <details id="segments"><summary>逐句查看 · 证据与排除范围</summary><div id="pieces"></div></details>`,
  );
  const renderPieces = () => {
    if ($('pieces').childElementCount) return;
    $('pieces').innerHTML = segments
      .map((s) => {
        const sentence = s.kind === 'sentence';
        return `<div class="piece ${s.id === focus ? 'focus' : ''}" id="piece-${s.id}"><small>第 ${s.ordinal + 1} ${sentence ? '句' : '段'} ${s.origin !== 'inherit' ? '· 已标为引用或非本人内容' : ''}</small>
      ${sentence ? `<p>${esc(v.body.slice(s.start, s.end))}</p>` : ''}
      ${
        editable && current
          ? `<div class="row">${exclusion('style', s.id)}${exclusion('material', s.id)}${button('mark', s.origin === 'inherit' ? '标为引用' : '取消引用', s.id)}
      ${materialIds.includes(s.id) ? button('extract', '用作素材', s.id, 'link') : ''}</div>`
          : ''
      }</div>`;
      })
      .join('');
  };
  $('segments').ontoggle = () => {
    if ($('segments').open) renderPieces();
  };
  if (focus) {
    $('segments').open = true;
    renderPieces();
    $('piece-' + focus)?.scrollIntoView({ block: 'center' });
  }
}
async function change(data, focus = '') {
  const d = detail.doc;
  await api('documents/' + d.id, { ...data, revision: d.revision });
  await refresh();
  await openDocument(d.id, '', focus);
}
function materialEditor(segment) {
  const existing = Object.fromEntries(state.materials.map((m) => [m.id, m.title]));
  const s = segment && detail.segments.find((s) => s.id === segment);
  const quote = s ? detail.version.body.slice(s.start, s.end) : '';
  panel(
    s ? '引用原句作为证据' : '记录个人素材',
    `<form id="material">
    ${s ? `<div class="note">${esc(quote)}</div>${select('id', '关联方式', { '': '新建素材', ...existing })}` : ''}
    <div id="newMaterial">${input('title', '标题')}
    <label>单项陈述<textarea name="statement" required>${esc(quote)}</textarea></label><div class="grid">
    ${input('owner', '归属', '本人')}${input('date', '发生时间')}${input('kind', '类型', '事实')}</div></div>
    <button class="primary">保存素材</button></form>`,
  );
  if (s)
    $('material').elements.namedItem('id').onchange = (e) => {
      $('newMaterial').hidden = !!e.target.value;
      $('material').elements.statement.required = !e.target.value;
    };
  $('material').onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      await api('materials', { ...Object.fromEntries(new FormData(e.target)), segment });
      modal.close();
      page = 'materials';
      await refresh();
    });
  };
}
function bytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('原件读取失败'));
    reader.readAsDataURL(file);
  });
}
function upload(json) {
  panel(
    json ? '导入旧实验' : '批量导入原稿',
    `<p>${json ? '保留原始角色、备注和评价，来源待核实。' : '请选择未经 AI 代写或润色的原稿。每份文件不超过 20 MB，DOCX 仅提取普通正文，请核对表格和修订内容。'}</p>
  <label>选择本机文件<input id="files" type="file" ${json ? 'accept=".json"' : 'accept=".txt,.md,.docx" multiple'}></label>
  ${json ? '' : '<label><input id="keep" type="checkbox" checked> 在文库中保留原始文件</label>'}
  <div id="preview"></div><div class="actions"><button class="primary" type="button" id="commit" disabled>确认导入</button></div>`,
  );
  let files = [];
  $('files').onchange = () =>
    run(async () => {
      $('commit').disabled = true;
      $('files').disabled = true;
      files = [];
      $('preview').replaceChildren();
      try {
        for (const file of $('files').files) {
          const block = document.createElement('div');
          block.className = 'piece';
          $('preview').append(block);
          try {
            if (file.size > 20000000) throw Error('文件超过 20 MB');
            if (json) {
              const raw = (await file.text()).replace(/^\uFEFF/, '');
              const data = Files.readProject(raw);
              block.textContent = `${data.title} · ${data.refs.length} 篇范文 · ${data.drafts.length} 份稿件`;
              files.push({ block, data: JSON.parse(raw) });
            } else {
              const body = await Files.text(file);
              block.innerHTML = `<strong>${esc(file.name)}</strong><p>${esc(body.slice(0, 180))}${body.length > 180 ? '…' : ''}</p>`;
              files.push({ block, file, data: { body, title: file.name.replace(/\.[^.]+$/, '') } });
            }
          } catch (e) {
            block.classList.add('error');
            block.textContent = file.name + ' · ' + e.message;
          }
        }
        $('commit').disabled = !files.length;
      } finally {
        $('files').disabled = false;
      }
    });
  $('commit').onclick = () =>
    run(async () => {
      $('commit').disabled = true;
      $('files').disabled = true;
      for (const item of files) {
        try {
          const { file, data } = item;
          if (file && $('keep').checked) data.file = { name: file.name, bytes: await bytes(file) };
          const result = await api(json ? 'experiments' : 'documents', data);
          item.block.textContent =
            (file?.name || '实验') + (result.duplicate ? ' · 已存在，未重复导入' : ' · 导入成功');
        } catch (err) {
          item.block.textContent = err.message;
          item.block.classList.add('error');
        }
      }
      $('files').disabled = false;
      page = json ? 'legacy' : 'library';
      await refresh();
    });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const { act, nav, value: v } = b.dataset;
  if (!act && !nav) return;
  run(async () => {
    if ($('task-form') && !modal.open && !['write-download','write-toggle','write-save'].includes(act)) {
      await Writer.leave(['write-import','write-anchors'].includes(act) || (act === 'write-tab' && v !== 'editor'));
    }
    if (nav) {
      $('notice').textContent = '';
      page = nav;
      await refresh();
      return;
    }
    if (act.startsWith('style-')) return StyleLab.handle(act.slice(6), v);
    if (act.startsWith('write-')) return Writer.handle(act.slice(6), v);
    switch (act) {
      case 'revise':
        return Revisions.open(...v.split(','));
      case 'identities': {
        const picker = await api('session');
        if (!picker.current) return location.reload();
        showIdentities(picker);
        break;
      }
      case 'model-settings':
        if (discard()) await modelSettings();
        break;
      case 'delete-identity':
        if (discard()) await confirmIdentityDeletion();
        break;
      case 'identity-back':
        showIdentities(await api('session'));
        break;
      case 'retry-identity':
        await api('session/cleanup', {});
        showIdentities(await api('session'));
        break;
      case 'select-identity':
        if (discard()) await changeIdentity({ id: v });
        break;
      case 'close':
        if (discard()) modal.close();
        break;
      case 'new':
        editor();
        break;
      case 'import':
        upload(false);
        break;
      case 'json':
        upload(true);
        break;
      case 'open':
        await openDocument(v);
        break;
      case 'source':
        await openDocument(...v.split(','));
        break;
      case 'edit':
        editor(
          state.documents.find((d) => d.id === detail.doc.id),
          detail.version.body,
        );
        break;
      case 'version':
        await openDocument(detail.doc.id, v);
        break;
      case 'restore':
        await change({ action: 'restore', version: detail.version.id });
        break;
      case 'toggle':
        await change({ action: 'enable', enabled: !detail.doc.enabled });
        break;
      case 'exclude': {
        const [purpose, segment, off] = v.split(',');
        await change({ action: 'exclude', purpose, segment, excluded: off === '1' }, segment);
        break;
      }
      case 'mark':
        await change(
          {
            action: 'segment',
            segment: v,
            origin: detail.segments.find((s) => s.id === v).origin === 'inherit' ? 'quote' : 'inherit',
          },
          v,
        );
        break;
      case 'self':
        materialEditor('');
        break;
      case 'extract':
        materialEditor(v);
        break;
      case 'verify':
      case 'conflict':
        await api('materials', { id: v, verification: act === 'verify' ? 'verified' : 'conflict' });
        await refresh();
        break;
      case 'removeMaterial':
        if (confirm('删除此条素材与证据关联？来源文章仍会保留。')) {
          await api('materials/' + v, {}, 'DELETE');
          await refresh();
        }
        break;
      case 'cleanup':
        await api('cleanup', {});
        await refresh();
        break;
      case 'report-edit':
        ReviewUI.edit(detail);
        break;
      case 'report-back':
        if (discard()) await openDocument(detail.doc.id, detail.version.id);
        break;
      case 'inspect':
      case 'clear-review': {
        const id = detail.doc.id;
        message(act === 'inspect' ? '正在本机自检，文章不会上传…' : '正在清除…');
        await api('local-review', { version: v, clear: act === 'clear-review' });
        await refresh();
        await openDocument(id, v);
        break;
      }
      case 'delete': {
        const path = 'documents/' + v;
        const info = await api(path + '/impact');
        panel(
          '彻底删除《' + info.title + '》？',
          `<div class="note">当前版本 · ${esc(info.preview)}</div><p>将删除整篇文章的 <strong>${info.versions} 个版本</strong>、${info.files} 份原件引用、${info.checks} 条本机自检结果、${info.reports} 版外检登记和相关统计。此操作无法撤销。</p>
        <p>同时移除 ${info.related.length} 条文章关系、${info.snapshots} 份快照、${info.reviews} 个规则版本和 ${info.runs} 次写作中的相关引用。关联的实验备注也会清除。</p>
        ${info.styles.length ? `<p>该文章将从风格 ${info.styles.map((s) => `「${esc(s)}」`).join('')} 中移除，风格和偏好会保留。</p>` : ''}
        <p>影响 ${info.materials.length} 条素材。${info.materials.length ? esc(info.materials.map((m) => m.title).join('、')) + '。仅有此来源的素材会删除，共享素材需重新核实。' : ''}</p>
        ${info.revisions||info.pairs?`<p>同时清除 ${info.revisions} 次局部模型请求记录和 ${info.pairs} 组盲评（含评语与改稿）。</p>`:''}
        ${info.merges?`<p>将删除 ${info.merges} 条相关合并记录和撤销依据。已合入草稿的文字仍保留。</p>`:''}
        <p>其他文章、独立保存的历史稿、独立确认的偏好和自述、文库之外的原文件会保留。</p>
        <div class="actions">${button('close', '取消')}${button('remove-confirm', '确认彻底删除', v + ',' + info.key, 'danger')}</div>`,
        );
        break;
      }
      case 'remove-confirm': {
        const [id, key] = v.split(',');
        const result = await api('documents/' + id, { key }, 'DELETE');
        detail = undefined;
        modal.close();
        await refresh();
        message(result.pending ? '文章已移除，原件清理待重试' : '已从本机文库彻底删除文章');
        break;
      }
    }
  });
});

const identityUpdates = new BroadcastChannel('writing-lab.identities');
function leaveDeletedIdentity(id) {
  if (sessionStorage.getItem(sessionKey) !== id) return;
  dirty = false;
  // Force the picker, even when only one other user remains.
  sessionStorage.setItem(sessionKey, 'deleted');
  document.body.inert = true;
  location.reload();
}
identityUpdates.onmessage = (event) => leaveDeletedIdentity(event.data);

async function confirmIdentityDeletion() {
  const info = await api('session/deletion');
  panel(
    '删除当前用户',
    `<h3 class="danger">${esc(info.name)}</h3>
    <p>此操作无法撤销。该用户的所有标签页会退出，以下本机数据将永久删除。</p>
    <div class="note deletion-counts">
      <span>文章 <strong>${info.articles}</strong></span><span>历史稿 <strong>${info.drafts}</strong></span>
      <span>所有版本 <strong>${info.versions}</strong></span><span>文库原件 <strong>${info.files}</strong></span>
      <span>个人素材 <strong>${info.materials}</strong></span><span>写作草稿 <strong>${info.tasks}</strong></span>
      <span>旧实验 <strong>${info.experiments}</strong></span>
    </div>
    <p>个人模型设置与密钥、风格档案、偏好、检测记录和写作历史也将一并删除。其他用户、共享模型、文库外的原文件和备份会保留。</p>
    <form id="delete-user" autocomplete="off">
      <label>输入昵称「${esc(info.name)}」确认删除<input name="confirmation" required maxlength="24" spellcheck="false" autocomplete="off"></label>
      <div class="actions">${button('identity-back', '取消')}<button class="delete-user-confirm" disabled>永久删除用户</button></div>
    </form>`,
  );
  const form = $('delete-user');
  const name = form.elements.namedItem('confirmation');
  const submit = form.querySelector('.delete-user-confirm');
  name.oninput = () => {
    submit.disabled = name.value !== info.name;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (name.value !== info.name) return;
    run(async () => {
      await api('session', { id: info.id, name: name.value, key: info.key }, 'DELETE');
      identityUpdates.postMessage(info.id);
      leaveDeletedIdentity(info.id);
    });
  };
}
function showIdentities({ identities, current, pending }) {
  const choices = identities
    .map(
      ({ id, name }) => `
    <button type="button" class="identity-option" data-act="select-identity" data-value="${esc(id)}" ${id === current ? 'disabled' : ''}>
      <span class="avatar" aria-hidden="true">${esc([...name][0])}</span>
      <span>${esc(name)}</span>
      <small>${id === current ? '当前身份' : current ? '切换' : '进入'}</small>
    </button>`,
    )
    .join('');
  const content = `${pending ? `<div class="note">还有 ${pending} 位已删除用户的文件待清理。请关闭占用文件的程序。 ${button('retry-identity', '重试清理', '', 'compact')}</div>` : ''}
    ${current ? button('model-settings', '模型设置', '', 'settings-entry') : ''}
    <p>${identities.length ? '不同身份使用独立文库。切换只影响当前标签页。' : '目前没有本机用户，请创建一个新身份。'}</p>
    <div class="identity-list">${choices}</div>
    <form id="create-identity" autocomplete="off">
      <label for="new-alias">新建本机身份</label>
      <div class="row"><input id="new-alias" name="alias" maxlength="24" required placeholder="输入昵称">
        <button class="primary">创建并进入</button></div>
    </form>
    <small>仅模拟登录，未设置密码。能打开此页面的人都能切换身份，请使用测试昵称。</small>
    ${current ? `<div class="identity-danger">${button('delete-identity', '删除当前用户', '', 'danger compact')}</div>` : ''}`;
  if (current) panel('切换身份', content);
  else {
    document.querySelector('nav').hidden = true;
    $('identity').hidden = true;
    $('app').innerHTML =
      `<section class="card identity-picker"><h1>选择本机身份</h1>${content}</section>`;
  }
  $('create-identity').onsubmit = (event) => {
    event.preventDefault();
    const name = $('new-alias').value;
    run(() => changeIdentity({ name }));
  };
}

async function changeIdentity(selection) {
  const next = await api('session', { ...selection, openOnReload: true });
  sessionStorage.setItem(sessionKey, next.id);
  dirty = false;
  // Unload the old editor, draft selections, dialogs and pending search results.
  document.body.inert = true;
  location.reload();
}

window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
run(async () => {
  const session = await api('session');
  token = session.token;
  // Only the alias id survives a reload. Duplicating a tab never copies a live token.
  const remembered = sessionStorage.getItem(sessionKey);
  const active =
    session.identities.find((x) => x.id === remembered) ??
    (!remembered && session.identities.length === 1 ? session.identities[0] : null);
  if (!active) {
    showIdentities(session);
    if (remembered === 'deleted') {
      sessionStorage.setItem(sessionKey, 'picker');
      message(session.pending ? '用户已移除，请检查待清理文件' : '用户已删除');
    }
    return;
  }
  token = (await api('session', { id: active.id })).token;
  sessionStorage.setItem(sessionKey, active.id);
  const control = $('identity');
  control.hidden = false;
  control.setAttribute('aria-label', '切换身份，当前为' + active.name);
  control.title = '切换身份 · ' + active.name;
  control.querySelector('.avatar').textContent = [...active.name][0];
  $('alias').textContent = active.name;
  document.title = active.name + ' · Writing Lab';
  document.querySelector('nav').hidden = false;
  await refresh();
});
