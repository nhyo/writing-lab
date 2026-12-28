'use strict';
const Writer = (() => {
  const experiments = {
    cold: '温度 0.3',
    warm: '温度 0.9',
    narrow: 'Top-p 0.9',
    full: 'Top-p 1.0',
  };
  const assist = {
    offline: '仅本机，不调用模型',
    extract: '允许提取候选',
    draft: '允许起草',
    both: '允许提取和起草',
  };
  const modes = { draft: '起草', rules: '提取规则', facts: '提取素材', import: '手动导入' };
  const kinds = {
    statistics: '行文节奏',
    fact: '事实',
    example: '范例',
    advice: '写法',
    sentence: '原句',
  };
  const conditions = {
    plain: '普通生成',
    example: '仅范文',
    profile: '仅档案',
    combined: '范文加档案',
    edited: '人工修订',
    unknown: '其他或未知',
  };
  const status = {
    running: '请求中',
    failed: '失败',
    cancelled: '已取消',
    interrupted: '已中断',
    done: '完成',
  };
  const b = (act, label, value = '', cls = '') => button('write-' + act, label, value, cls);
  const area = (name, label, value = '', rows = 3) =>
    `<label>${label}<textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
  let data,
    task,
    history = [],
    pairs = [],
    purpose = 'draft',
    // Style that receives extracted rules. Empty means the style of the draft.
    target = '',
    options,
    tab = 'editor',
    preview;
  const taskInfo = () => ({ task: task.id, revision: task.revision });
  const query = () => ({ ...taskInfo(), purpose, ...(purpose === 'rules' && target ? { style: target } : {}) });
  let manuscript = '',
    edit = 0,
    changed = false,
    timer,
    saving,
    // The last local check, the text it saw, and the draft being checked right now.
    check = null,
    checked = null,
    checking = '',
    // Pasted text is reported once, so it is never mistaken for the author's own rewording.
    pasted = [];
  const stacked = matchMedia('(max-width: 960px)');
  let settingsOpen = !stacked.matches;
  const count = (s) => {
    let size = 0;
    for (const ch of s) if (!/\s/u.test(ch)) size++;
    return size;
  };
  const tally = (body, target) => `${count(body)} / ${target || 1000} 字`;
  async function load() {
    data = await api('writing');
    if (task !== null) task = data.tasks.find((t) => t.id === task?.id) ?? data.tasks[0];
    if (!task) {
      tab = 'editor';
      history = [];
      manuscript = '';
      edit = 0;
      check = null;
      return;
    }
    [options, history, pairs] = await Promise.all([
      tab === 'sources' ? api('writing/options', query()) : null,
      api('writing/' + task.id + '/history'),
      tab === 'blind' ? api('pairs/' + task.id) : [],
    ]);
    if (tab === 'editor') {
      const draft = await api('writing/' + task.id + '/draft');
      task = { id: draft.id, revision: draft.revision, card: draft.card };
      manuscript = draft.body;
      edit = draft.edit;
      setCheck(draft.check, manuscript);
    }
  }
  function choices() {
    return (
      (!task ? '<option value="">新草稿</option>' : '') +
      data.tasks
        .map(
          (t) =>
            `<option value="${t.id}" ${task?.id === t.id ? 'selected' : ''}>${esc(t.card.topic)}</option>`,
        )
        .join('')
    );
  }
  function dashboard() {
    const tabs = {
      editor: '正文',
      sources: '来源与预览',
      history: '写作历史 · ' + history.length,
      compare: '同题对照',
      blind: '首稿盲评',
    };
    return `<div class="spread draft-heading"><div class="row"><h1>写作台</h1>
    <select id="writing-task" aria-label="切换草稿">${choices()}</select>${tab === 'editor' ? '' : tag(genreLabel(task.card.genre), 'good') + (task.card.style ? tag('风格 · ' + styleName(task.card)) : '') + tag(assist[task.card.assistance])}</div>
    <div class="row">${tab === 'editor' ? b('toggle', settingsOpen ? '收起设置' : '写作设置') : b('import', '导入成稿') + b('anchors', '关键句补写')}${b('new', '＋ 新建草稿', '', 'primary')}</div></div>
    <div class="style-tabs draft-tabs">${Object.entries(tabs)
      .map(([k, v]) => b('tab', v, k, k === tab ? 'chosen' : ''))
      .join('')}</div>
    ${tab === 'editor' ? editor(task?.card || {}) : tab === 'sources' ? sources() : tab === 'history' ? '<div id="merge-review"></div>' + runs() : tab === 'blind' ? Blind.setup(history, pairs) : compare()}`;
  }
  const styles = (keep) =>
    state.profiles.filter((p) => p.language === 'zh-CN' && (!p.archived || p.id === keep));
  const styleName = (c) => state.profiles.find((p) => p.id === c.style)?.name ?? c.styleName;
  const styleOptions = (selected, blank) =>
    [
      ['', blank],
      ...styles(selected).map((p) => [p.id, p.name + ' · ' + p.samples.length + ' 篇']),
      ['+', '＋ 新建风格…'],
    ]
      .map(
        ([id, name]) =>
          `<option value="${esc(id)}" ${id === (selected || '') ? 'selected' : ''}>${esc(name)}</option>`,
      )
      .join('');
  function noRuleSources() {
    const { members } = options;
    const chosen = state.profiles.find((p) => p.id === options.style);
    if (!chosen)
      return `<section class="card"><h3>先选择规则归入的写作风格</h3>
 <p>候选规则只从该风格包含的文章中提取，也只保存到该风格。草稿的体裁和风格都不会改变。</p></section>`;
    return `<section class="card"><h3>「${esc(chosen.name)}」暂无可提取的原句</h3>
 ${
   members.length
     ? `<p>风格包含 ${members.length} 篇文章，目前都不能使用。</p>${members.map((m) => `<div class="spread decision"><div>${openDoc(m.id, m.title)}</div>${tag(m.state, 'warn')}</div>`).join('')}`
     : '<p>风格里还没有文章。可以在「我的文章」或「写作风格」中加入参考文章，草稿体裁不需要修改。</p>'
 }</section>`;
  }
  function editor(c) {
    return `<form id="task-form" class="draft-workspace" autocomplete="off">
      <aside class="card draft-tools" aria-label="写作工具">
        <h3>写作工具</h3>
        <div class="draft-tool-list">
          ${b('replace', '风格替换', '', 'compact')}
          ${b('find', '查找替换', '', 'compact')}
          ${b('lock', '锁定所选', '', 'compact')}
          ${b('check', '本地检测', '', 'compact')}
        </div>
        <div id="draft-check" class="note" role="status" hidden></div>
      </aside>
      <section class="card manuscript">
        <input aria-label="草稿标题" name="topic" placeholder="无标题草稿" value="${esc(c.topic)}" maxlength="500">
        <div class="spread draft-assist"><div class="row">${b('assist', 'AI 辅写', '', 'compact')}<small>选中润色 · 光标续写</small></div><div class="row">${b('edits', '我的修改', '', 'compact link')}${b('log', '合并记录', '', 'compact link')}</div></div>
        <textarea id="draft-body" name="body" aria-label="草稿正文" placeholder="从这里开始写作…" maxlength="2000000">\n${esc(manuscript)}</textarea>
        <div class="spread draft-footer">
          <div class="row"><small id="draft-count" title="当前字数 / 初稿目标字数">${tally(manuscript, c.length)}</small><small role="status" id="draft-status">${edit ? '已保存到本机' : '自动保存到本机'}</small></div>
          <div class="row">${b('download', '导出 TXT', '', 'compact')}${b('save', '保存草稿', '', 'compact primary')}</div>
        </div>
      </section>
      <aside class="card draft-settings" ${settingsOpen ? '' : 'hidden'}>
        <div class="spread"><h3>写作设置</h3>${button('model-settings', '模型设置', '', 'link compact')}</div>
        <div class="grid"><label>体裁<select name="genreId">${genreOptions(c.genreId, '未指定')}</select></label>
        <label>写作风格<select name="style">${styleOptions(c.style, '不指定')}</select></label>
        <label>初稿目标字数<input type="number" name="length" value="${c.length || 1000}" required min="50" max="4000"></label></div>
        <small>目标字数供模型整篇起草时参考，不限制你自己写作。</small>
        <div class="grid">${input('audience', '读者', c.audience)}${input('purpose', '用途', c.purpose)}</div>
        ${area('outline', '提纲', c.outline)}
        ${select('assistance', '允许的模型协助', assist, c.assistance || 'offline')}
        <small>整篇起草不发送正文。AI 辅写仅在核对授权后发送选区或光标前文及写作设置。</small>
        <details><summary>事实、写作要求与引用</summary>
        ${area('facts', '本次必要事实 · 含角色和数字', c.facts, 2)}${area('constraints', '写作要求与禁用内容', c.constraints, 2)}
        ${input('references', '引用要求', c.references)}</details>
        <div class="row">${b('import', '导入成稿', '', 'compact')}${b('anchors', '关键句补写', '', 'compact')}</div>
      </aside></form>`;
  }
  const plain = (s) => s.replace(/\r\n?/g, '\n');
  function setCheck(value, body) {
    check = value;
    checked = value?.fresh ? plain(body) : null;
  }
  function showCheck(error = '') {
    const el = $('draft-check');
    if (!el) return;
    const running = !!checking && checking === task?.id;
    el.hidden = !running && !check && !error;
    document.querySelector('[data-act=write-check]').disabled = running;
    if (el.hidden) return;
    const stale = check && plain($('draft-body').value) !== checked;
    const score = (n) => (n * 100).toFixed(1);
    const html = running
      ? '<strong>正在本机检测…</strong><small>可以继续写，结果对应点击时的正文。</small>'
      : (error ? `<p class="danger">${esc(error)}</p>` : '') +
        (check
          ? `<div class="spread"><strong>本地检测 ${tag(check.label, check.label === 'Human' && !stale ? 'good' : '')}　Human 得分 ${score(check.human)} / 100</strong><div class="row">${stale ? b('check', '重新检测', '', 'compact') : ''}${b('uncheck', '清除结果', '', 'compact link')}</div></div>
 <small>${stale ? '<b>正文已改动，这是改动前的结果。</b>' : ''}${check.previous === null ? '' : `上次 ${score(check.previous)}。`}${check.tokens} 词元 · ${check.windows} 窗口。只在本机运行，不上传。仅供参考，短文尤其容易误判。</small>`
          : '');
    // Typing calls this often, so an unchanged strip is left alone.
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
  }
  // Runs beside the editor. The page stays usable, and another draft may be opened meanwhile.
  async function detect() {
    const { id } = task;
    const body = manuscript;
    let error = '';
    checking = id;
    showCheck();
    try {
      const result = await api('local-review', { task: id, edit });
      if (task?.id === id) setCheck(result.check, body);
    } catch (e) {
      error = e.message;
    }
    checking = '';
    showCheck(task?.id === id ? error : '');
  }
  function toggleSettings(open) {
    settingsOpen = open;
    document.querySelector('.draft-settings').hidden = !open;
    document.querySelector('[data-act=write-toggle]').textContent = open ? '收起设置' : '写作设置';
    if (open && stacked.matches)
      document.querySelector('.draft-settings').scrollIntoView({ block: 'start' });
  }
  function statusText(text, failed = false) {
    $('draft-status').textContent = text;
    $('draft-status').classList.toggle('save-error', failed);
  }
  async function persist(form) {
    if (!form.checkValidity()) {
      toggleSettings(true);
      form.reportValidity();
      throw Error('请检查写作设置');
    }
    const values = Object.fromEntries(new FormData(form));
    const clips = pasted.slice(0, 200);
    statusText('保存中…');
    const saved = await api('writing/drafts', {
      ...values,
      topic:
        values.topic.trim() ||
        task?.card.topic?.match(/^无标题草稿( · \d+)?$/)?.[0] ||
        '无标题草稿 · ' + (data.tasks.length + 1),
      length: Number(values.length),
      edit,
      ...(clips.length ? { pasted: clips } : {}),
      ...(task ? { id: task.id, revision: task.revision } : {}),
    });
    edit = saved.edit;
    pasted = pasted.slice(clips.length);
    task = { id: saved.id, revision: saved.revision, card: saved.card };
    manuscript = values.body;
    data.tasks = [task, ...data.tasks.filter((t) => t.id !== task.id)];
    if (
      $('writing-task').value !== task.id ||
      $('writing-task').selectedOptions[0]?.textContent !== task.card.topic
    )
      $('writing-task').innerHTML = choices();
  }
  async function flush(create = false) {
    const form = $('task-form');
    if (!form) return;
    clearTimeout(timer);
    if (create && !task && !saving) changed = true;
    if (saving) await saving;
    while (changed) {
      if (saving) {
        await saving;
        continue;
      }
      changed = false;
      saving = persist(form)
        .catch((err) => {
          changed = true;
          statusText('未保存 · ' + err.message, true);
          throw err;
        })
        .finally(() => {
          saving = null;
        });
      await saving;
      statusText(changed ? '尚有修改' : '已保存到本机');
    }
  }
  async function leave(create = false) {
    const form = $('task-form');
    if (!form) return;
    await flush(create);
    form.inert = true;
  }
  function edited(e) {
    if (e.target.form?.id !== 'task-form') return;
    // Creating a name opens its own dialog, so half-typed names never reach autosave.
    if (e.target.value === '+' && ['genreId', 'style'].includes(e.target.name)) {
      const { target: field } = e;
      const kind = field.name;
      field.value = (kind === 'style' ? task?.card.style : task?.card.genreId) || '';
      const use = async ({ id, name }) => {
        const fresh = $('task-form').elements.namedItem(kind);
        fresh.insertBefore(new Option(name, id), fresh.lastElementChild);
        fresh.value = id;
        fresh.dispatchEvent(new Event('input', { bubbles: true }));
      };
      if (kind === 'style') newStyle(use);
      else newGenre(use);
      return;
    }
    changed = true;
    statusText('尚有修改');
    if (e.target.id === 'draft-body') showCheck();
    if (['draft-body', 'length'].includes(e.target.id || e.target.name))
      $('draft-count').textContent = tally($('draft-body').value, $('task-form').elements.namedItem('length').value);
    clearTimeout(timer);
    if (!e.isComposing) timer = setTimeout(() => flush().catch(() => {}), 800);
  }
  document.addEventListener('input', edited);
  document.addEventListener('compositionend', edited);
  document.addEventListener('paste', (e) => {
    if (e.target.id !== 'draft-body') return;
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (text.trim().length >= 4) pasted.push(text);
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'task-form') return;
    e.preventDefault();
    run(() => flush(true));
  });
  document.addEventListener('keydown', (e) => {
    if (!e.target.closest('#task-form') || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's')
      return;
    e.preventDefault();
    run(() => flush(true));
  });
  function downloadDraft() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([$('draft-body').value], { type: 'text/plain;charset=utf-8' }),
    );
    a.download = ($('task-form').elements.topic.value.trim() || '无标题草稿') + '.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function newStyle(done) {
    panel(
      '新建写作风格',
      `<form id="new-style">${input('name', '风格名称')}<div class="actions"><button class="primary">创建并选用</button></div></form>`,
    );
    $('new-style').onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        const style = await api('styles', {
          action: 'create',
          name: e.target.elements.namedItem('name').value,
        });
        state.profiles.push({ ...style, samples: [], members: 0 });
        modal.close();
        await done(style);
      });
    };
  }
  async function chooseTarget(id) {
    target = id;
    options = await api('writing/options', query());
    render();
  }
  function sources() {
    const allowed = ['both', purpose === 'draft' ? 'draft' : 'extract'].includes(
      task.card.assistance,
    );
    const header = `<div class="spread section-head"><div class="row">${['draft', 'rules', 'facts'].map((k) => b('mode', modes[k], k, k === purpose ? 'primary' : '')).join('')}</div>
 ${tag(data.provider.name + ' · ' + data.provider.model + (data.provider.configured ? ' · 已配置' : ' · 未配置'), data.provider.configured ? 'good' : 'warn')}</div>`;
    const into =
      purpose === 'rules'
        ? `<label class="rule-target">规则归入<select id="rule-target">${styleOptions(options.style, '请选择写作风格')}</select></label>`
        : '';
    if (purpose === 'rules' && !options.sources.length) return header + into + noRuleSources();
    return `${header}<section class="card source-guide"><h3>${guides[purpose].title}</h3><p>${guides[purpose].text}</p>
 <ol>${guides[purpose].steps.map((s) => `<li>${s}</li>`).join('')}</ol><p>选择和取消都只在本机进行，不会改动文章、规则和素材。授权之前，什么都不会发送。</p>${into}</section>
 ${options.warnings.map((w) => `<div class="note">${esc(w)}</div>`).join('')}
 ${purpose === 'draft' && task.card.length >= 500 && !task.card.outline.trim() && !task.card.facts.trim() ? `<div class="note spread"><span>提纲和必要事实都是空的，模型只能根据标题写，初稿容易偏短或空泛。建议先写几条提纲。</span>${b('outline', '去写提纲', '', 'compact')}</div>` : ''}
 ${purpose === 'draft' ? ['advice', 'fact', 'example'].map(sourceGroup).join('') : articleGroup()}
 ${
   purpose === 'draft'
     ? `<details><summary>选词实验 · 可选</summary>
 ${data.experiments.length ? select('experiment', '本次采样参数', Object.fromEntries([['', '默认 · 不指定'], ...data.experiments.map((x) => [x, experiments[x]])]), '') : '当前配置未开放实验，请选择官方 DeepSeek 并关闭思考模式。'}
 <p>固定任务和来源，分别预览同一参数的两个值，到首稿盲评中对照。每次只发送一份请求。Flash 非思考模式仅支持温度实验。服务端内部采样过程无法直接核实。</p></details>`
     : ''
 }
 <div class="source-bar"><div id="source-total" role="status"></div><div class="row"><span id="source-fit"></span>${allowed ? b('preview', '核对发送内容', '', 'primary') : b('edit', '设置协助范围')}</div></div>`;
  }
  const guides = {
    draft: {
      title: '这次起草，要给模型看哪些资料？',
      text: '模型根据写作设置和下面选中的资料写一份初稿。已经按标题和提纲选好了推荐项，通常直接点「核对发送内容」即可。',
      steps: ['选择资料', '核对发送内容', '授权并发送一次', '对比初稿，合并进正文'],
    },
    rules: {
      title: '让模型从文章里找出你的写作习惯',
      text: '模型阅读选中的文章，归纳可能的写作习惯。结果只是候选，由你在「写作风格」逐条确认后才会用于起草。没有选中的文章用来检验这些习惯是否同样成立，所以建议留出几篇。',
      steps: ['选择文章', '核对发送内容', '授权并发送一次', '到「写作风格」确认候选'],
    },
    facts: {
      title: '让模型从文章里找出可以引用的事实',
      text: '模型阅读选中的文章，摘出时间、数量、经历等具体事实，存为待核实的素材。由你在「个人素材」核实后，起草时才能引用。',
      steps: ['选择文章', '核对发送内容', '授权并发送一次', '到「个人素材」核实'],
    },
  };
  const effects = {
    advice: '选中的会作为写作要求发给模型。取消只影响这一次，规则和偏好本身不变。',
    fact: '选中的可以写进这篇稿件。取消后，模型不会知道这件事。',
    example: '选中的原句会发给模型，只用来模仿语气和句式。取消后不发送。标有“需手动勾选”的来自其他体裁。',
  };
  const all = (label = '全部选中') => (kind) => b('pick', label, kind, 'compact') + b('clear', '全部取消', kind, 'compact');
  const box = (s, kind) =>
    `<input type="checkbox" name="writing-source" data-kind="${kind}" value="${esc(s.key)}" ${s.chosen ? 'checked' : ''}>`;
  function sourceGroup(kind) {
    const list = options.sources.filter((s) => s.kind === kind);
    return `<section class="card" data-group="${kind}"><div class="spread"><h3>${kinds[kind]} <small data-count="${kind}"></small></h3>${list.length ? `<div class="row">${all()(kind)}</div>` : ''}</div>
 ${list.length ? `<p>${effects[kind]}</p>` : ''}
 ${
   list
     .map(
       (s) => `<div class="writing-source"><label>${box(s, kind)}<span>${esc(s.text)}<small>${esc(s.reason)}</small></span></label>
 ${s.members ? '<div class="row">' + s.members.map((m) => button('source', title(m.document), [m.document, m.version].join(','), 'link')).join('') + '</div>' : s.document ? button('source', title(s.document), [s.document, s.version, s.segment].join(','), 'link') : tag(s.material ? '用户自述' : s.title)}</div>`,
     )
     .join('') ||
   `<p>${kind === 'advice' ? '还没有适用的偏好或确认规则。' : kind === 'fact' ? '没有已核实的事实。可以在「个人素材」核实，或直接写进写作设置的“本次必要事实”。' : '暂无符合本次用途的原句。'}</p>`
 }</section>`;
  }
  // Sentences are chosen by the article. Looking at single sentences is optional.
  const articles = () => {
    const list = new Map();
    for (const s of options.sources) list.set(s.document, [...(list.get(s.document) ?? []), s]);
    return [...list];
  };
  const extracted = (id) => state.documents.find((d) => d.id === id)?.material === 'done';
  // Every third article stays out, so that both parts cover the whole list.
  const kept = (list) => list.filter((_, i) => i % 3 !== 2);
  function articleGroup() {
    const list = articles();
    if (!list.length)
      return `<section class="card"><h3>没有可以提取的文章</h3><p>只能从已启用的中文个人原稿中提取。可以在「我的文章」导入，或检查来源和用途设置。</p></section>`;
    const fresh = list.filter(([id]) => !extracted(id)).length;
    const some = kept(list).length;
    const quick =
      purpose === 'rules'
        ? list.length >= 3 ? b('pick-some', `推荐　选 ${some} 篇，留 ${list.length - some} 篇检验`, '', 'compact') : ''
        : fresh && fresh < list.length ? b('pick-some', `只选没提取过的 ${fresh} 篇`, '', 'compact') : '';
    return `<section class="card" data-group="sentence"><div class="spread"><h3>选择文章 <small data-count="sentence"></small></h3><div class="row">${quick}${all()('sentence')}</div></div>
 ${list
   .map(
     ([id, lines]) => `<div class="source-article"><label><input type="checkbox" data-article="${esc(id)}"><span>${esc(lines[0].title)}<small data-lines="${esc(id)}"></small></span></label>
 ${purpose === 'facts' ? tag(extracted(id) ? '已提取过' : '没提取过', extracted(id) ? '' : 'good') : ''}
 <details><summary>查看句子</summary><p>${button('source', '打开文章', [id, lines[0].version].join(','), 'link')}　不想发送的句子可以单独取消。</p>
 ${lines.map((s) => `<div class="writing-source"><label>${box(s, 'sentence')}<span>${esc(s.text)}</span></label></div>`).join('')}</details></div>`,
   )
   .join('')}</section>`;
  }
  const boxes = (kind) => [...document.querySelectorAll(`[name=writing-source]${kind ? `[data-kind="${kind}"]` : ''}`)];
  const picked = () => new Set(boxes().filter((x) => x.checked).map((x) => x.value));
  // The same count the server makes: the instructions, then each sentence in its JSON wrapper.
  const weigh = (list) => options.overhead + list.reduce((n, s, i) => n + [...JSON.stringify({ slot: 'S' + (i + 1), text: s.text })].length + 1, 0);
  const fits = (list) => weigh(list) <= data.maxInput && list.length <= 500;
  function choose(test) {
    const keys = new Set(options.sources.filter(test).map((s) => s.key));
    for (const el of boxes()) el.checked = keys.has(el.value);
    summarize();
  }
  function summarize() {
    showCheck();
    if (!$('source-total')) return;
    const keys = picked();
    const list = options.sources.filter((s) => keys.has(s.key));
    const of = (kind) => list.filter((s) => s.kind === kind).length;
    const go = document.querySelector('[data-act=write-preview]');
    if (purpose === 'draft') {
      for (const kind of ['advice', 'fact', 'example'])
        document.querySelector(`[data-count="${kind}"]`).textContent = options.sources.some((s) => s.kind === kind) ? `已选 ${of(kind)} / ${options.sources.filter((s) => s.kind === kind).length}` : '';
      const parts = [['写法', 'advice', '条'], ['事实', 'fact', '条'], ['范例', 'example', '句']].filter(([, k]) => of(k)).map(([n, k, u]) => `${of(k)} ${u}${n}`);
      $('source-total').innerHTML = `<strong>将发送　写作设置${parts.length ? '，' + parts.join('，') : ''}</strong><small>${parts.length ? '' : '没有选择资料，模型只按写作设置起草。'}正文不会发送。</small>`;
      return;
    }
    const groups = articles();
    let whole = 0;
    for (const [id, lines] of groups) {
      const n = lines.filter((s) => keys.has(s.key)).length;
      const el = [...document.querySelectorAll('[data-article]')].find((x) => x.dataset.article === id);
      el.checked = n === lines.length;
      el.indeterminate = n > 0 && n < lines.length;
      whole += n > 0;
      [...document.querySelectorAll('[data-lines]')].find((x) => x.dataset.lines === id).textContent =
        n && n < lines.length ? `已选 ${n} / ${lines.length} 句` : `${lines.length} 句 · ${lines.reduce((t, s) => t + [...s.text].length, 0)} 字`;
    }
    if (!groups.length) {
      $('source-total').textContent = '';
      if (go) go.disabled = true;
      return;
    }
    document.querySelector('[data-count=sentence]').textContent = `已选 ${whole} / ${groups.length} 篇`;
    const ok = fits(list);
    if (go) go.disabled = !list.length || !ok;
    const rest = groups.length - whole;
    const note = !list.length
      ? '选中的文章会把原句发给模型。没有选中的留在本机。'
      : !ok
        ? '超出一次能发送的上限，请减少文章，分几次提取。'
        : purpose === 'rules'
          ? rest ? `留出 ${rest} 篇，用来检验提取的习惯是否成立。` : '全部文章都会参与提取，之后没有文章可以检验结果。建议留出几篇。'
          : list.length > 60 ? '一次最多返回 30 条事实。句子较多，可能会漏掉一部分，建议分几次提取。' : '只发送选中的句子，不含文章标题、草稿和写作设置。';
    $('source-total').innerHTML = `<strong>${list.length ? `${ok ? '将发送' : '已选'}　${whole} 篇文章的 ${list.length} 句` : '还没有选择文章'}</strong><small class="${list.length && !ok ? 'danger' : ''}">${note}${list.length ? `　约 ${weigh(list)} / ${data.maxInput} 字符` : ''}</small>`;
    $('source-fit').innerHTML = list.length && !ok ? b('fit', '只保留放得下的', '', 'compact') : '';
  }
  const result = (r) => state.documents.find((d) => d.id === r.document_id);
  const stamp = (r) =>
    new Date(r.created.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', { hour12: false });
  function runs() {
    return (
      history
        .map(
          (
            r,
          ) => `<section class="card"><div class="spread"><h3>${r.settings.span ? '局部建议' : modes[r.purpose]} · ${esc(r.card.topic)}</h3>${tag(status[r.state], r.state === 'done' ? 'good' : 'warn')}</div>
 <p>${stamp(r)} · 任务 v${r.revision} · ${esc(r.provider)} ${esc(r.returned_model || r.model)} ${r.purpose === 'draft' || r.purpose === 'import' ? '· ' + conditions[r.condition] : ''}</p>
 <p>${r.settings.experiment ? tag(experiments[r.settings.experiment]) : ''}${esc(r.summary)}${r.purpose !== 'import' ? ' · 输入 / 输出 token　' + (r.usage?.input ?? '未知') + ' / ' + (r.usage?.output ?? '未知') : ''}</p>
 ${r.output ? `<p>${esc(ReviewUI.reportText(result(r)))}　·　本机自检 ${esc(result(r)?.label || '未自检')}</p><div class="actions">${b('merge', '对比并合并', r.id, 'primary')}${button('revise', '修订历史稿', r.document_id)}${b('review', '核对成稿', r.id)}${openDoc(r.document_id, '打开历史稿')}${button('delete', '删除历史稿', r.document_id, 'danger')}${b('export', '导出正文', r.id)}</div>` : r.state === 'done' && ['draft', 'import'].includes(r.purpose) ? '<p>历史稿已删除。</p>' : ''}
 <details><summary>任务与来源 · ${r.sources.length} 项</summary><p>${esc([r.card.audience, r.card.purpose, r.card.outline, r.card.facts, r.card.constraints, r.card.references].filter(Boolean).join(' · '))}</p>
 ${r.sources.map((s) => `<p>${s.slot} · ${kinds[s.kind]} ${s.rule_revision ? '规则 v' + s.rule_revision : ''} ${s.kind === 'statistics' ? r.statistics.map((m) => button('source', title(m.document_id), [m.document_id, m.version_id].join(','), 'link')).join('、') : s.document_id ? button('source', title(s.document_id), [s.document_id, s.version_id, s.segment_id].join(','), 'link') : s.preference ? esc(JSON.parse(s.preference).at(-2)) + ' v' + JSON.parse(s.preference).at(-1) : esc(state.materials.find((m) => m.id === s.material_id)?.title)}</p>`).join('')}
 ${r.settings.sourceCount > r.sources.length ? '<p>部分引用已移除。</p>' : ''}</details></section>`,
        )
        .join('') || '<div class="note">暂无写作记录。可先导入成稿，或在来源页核对请求。</div>'
    );
  }
  function compare() {
    const list = history.filter((x) => x.output && !x.settings.span);
    if (list.length < 2)
      return '<div class="note">请为同一任务保留至少两份成稿。可以手动导入，也可以分别确认两次起草。只改变写法勾选，即可比较范文与范文加档案。</div>';
    const opts = list.map(
      (r, i) =>
        `<option value="${r.id}">${list.length - i} · ${conditions[r.condition]} · ${stamp(r)}</option>`,
    );
    return `<section class="card"><h2>同题成稿对照</h2><p>比较两次独立输出。请分别检查事实、角色归属、风格与修改负担。</p>
 <div class="grid"><label>稿件一<select id="left-run">${opts.join('')}</select></label><label>稿件二<select id="right-run">${[...opts.slice(1), opts[0]].join('')}</select></label></div>
 ${b('pair', '并排查看', '', 'primary')}</section><div id="paired"></div>`;
  }
  async function pair() {
    const runs = [$('left-run'), $('right-run')].map((el) =>
      history.find((r) => r.id === el.value),
    );
    if (runs[0] === runs[1]) throw Error('请选择不同稿件');
    const [a, b2] = runs;
    const comparable =
      a.settings.comparison &&
      a.settings.comparison === b2.settings.comparison &&
      a.returned_model === b2.returned_model;
    const drafts = await Promise.all(
      runs.map((r) => api('writing/' + r.id + '/review?version=' + result(r).current_id)),
    );
    $('paired').innerHTML =
      `<div class="note">${comparable ? '任务、模型设置、事实和范例一致。请另核对写法条件。' : '条件不同或缺少模型记录，不能直接归因。'} 以下差异按稿件一到稿件二展示。</div>
 ${ReviewUI.compare(
   drafts[0].lines.map((s) => s.text),
   drafts[1].lines.map((s) => s.text),
   result(a),
   result(b2),
 )}<div class="grid pair-grid">${runs.map((r, i) => `<article class="card"><h3>${conditions[r.condition]} · ${esc(r.returned_model || r.model || r.provider)}</h3><p>${esc(ReviewUI.reportText(result(r)))}　·　本机自检 ${esc(result(r)?.label || '未自检')}</p><div class="prose">${esc(drafts[i].body)}</div>${b('review', '核对成稿', r.id)}</article>`).join('')}</div>`;
  }

  function manual() {
    panel(
      '导入历史稿',
      `<form id="manual-form"><p>${esc(task.card.topic)} · 默认仅存写作历史，可登记外检结果或在本机自检。</p>
 ${select('condition', '实验条件', { unknown: '来源待核实', plain: '普通生成', example: '仅范文', profile: '仅档案', combined: '范文加档案', edited: '生成后人工修订' }, 'unknown')}
 ${area('body', '完整正文', '', 10)}<button class="primary">保存历史稿</button></form>`,
    );
    const f = $('manual-form');
    f.onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        await api('writing/import', { ...taskInfo(), ...Object.fromEntries(new FormData(f)) });
        modal.close();
        tab = 'history';
        await refresh();
      });
    };
  }
  function anchors() {
    panel(
      '关键句补写',
      `<form id="anchors-form"><p>先写确定保留的关键句，用【补写】标记空缺，最多 12 处。其余文字自动锁定。</p>
     ${area('body', '关键句和空缺', task.card.outline || '', 9)}<button type="button" id="insert-gap">插入空缺</button>
     <p id="gap-count"></p><p>保存仅在本机进行。可逐处手改，或单独预览、授权模型补写。锁定文字不会自动外发。</p>
     <button class="primary">保存并锁定关键句</button></form>`,
    );
    const form = $('anchors-form'),
      field = form.querySelector('textarea');
    const update = () => {
      const n = field.value.split('【补写】').length - 1;
      $('gap-count').textContent =
        `${n} 处空缺 · 若每处调用一次，共 ${n} 次，输出上限合计 ${n * 4096} token。输入及实际费用另计。`;
    };
    field.oninput = update;
    update();
    $('insert-gap').onclick = () => {
      field.setRangeText('【补写】', field.selectionStart, field.selectionEnd, 'end');
      dirty = true;
      update();
      field.focus();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        const r = await api('writing/import', { ...taskInfo(), anchors: true, body: field.value });
        tab = 'history';
        await refresh();
        await Revisions.open(r.id);
      });
    };
  }
  async function returnToEditor(text) {
    tab = 'editor';
    await refresh();
    message(text);
  }
  async function prepare(span) {
    const keys = [...document.querySelectorAll('[name=writing-source]:checked')].map(
      (x) => x.value,
    );
    preview = await api('writing/preview', {
      ...query(),
      ...(span ? { purpose: 'draft', span } : {}),
      keys,
      experiment: document.querySelector('[name=experiment]')?.value,
    });
    const p = preview;
    panel(
      span
        ? span.start === span.end
          ? '光标续写 · 核对发送内容'
          : '选区润色 · 核对发送内容'
        : '核对发送内容',
      `<div class="spread"><h3>${esc(p.provider)} · ${esc(p.request.model)}</h3>${tag(modes[p.purpose] + (purpose === 'draft' ? ' · ' + conditions[p.condition] : ''), 'good')}</div>
 ${p.baseUrl ? `<p>服务地址　${esc(p.baseUrl)}</p>` : ''}
 <p>输入 ${p.size} 字符 · 输出上限 ${p.request.max_tokens} token · ${p.sources.length} 项来源</p>
 <div class="note">本次仅发送下方请求。${span ? (span.start === span.end ? '包含写作设置及光标前约 300 字，只建议插入。' : '包含写作设置和选中文字，只建议修改选区。') : '含有 ' + p.sources.filter((s) => s.kind === 'example' || s.kind === 'sentence').length + ' 条原句。'}请核对事实和私人信息。一次调用可能产生费用，取消后已发送数据无法收回。</div>
 <div class="request-preview">${p.sources.map((s, i) => `<p>S${i + 1} · ${kinds[s.kind]} · ${esc(s.title)} · ${esc(s.reason)}</p>`).join('')}
 <h3>实际请求正文</h3><pre>${esc(JSON.stringify(p.request, null, 2))}</pre></div>
 ${p.configured ? `<label><input type="checkbox" id="permit-once">授权向 ${esc(p.provider)} 发送以上内容，仅用于本次${modes[p.purpose]}，我了解可能产生费用。</label>` : '<p>尚未配置模型。预览仅保存在本机，可选择导入成稿。</p>'}
 <div class="actions">${b('reject', '取消外发')}${p.configured ? b('send', '确认并发送一次', '', 'primary') : ''}</div>`,
    );
  }
  async function send() {
    if (!$('permit-once')?.checked) throw Error('请先核对请求并确认本次授权');
    const { ticket, purpose } = preview;
    panel(
      '正在等待模型响应',
      `<p>只发送一次，不自动重试。取消会停止接收结果，已发生的费用可能仍会结算。</p><button type="button" id="abort-call">取消请求</button>`,
    );
    $('abort-call').onclick = async (e) => {
      e.currentTarget.disabled = true;
      try {
        await api('writing/cancel', { ticket });
      } catch {
        message('暂时无法确认取消，请查看历史记录');
      }
    };
    let result, error;
    try {
      result = await api('writing/send', { ticket, purpose, confirm: true });
    } catch (e) {
      error = e;
    }
    modal.close();
    tab = 'history';
    await refresh();
    // Point to where the result waits for the author.
    const next = !error && { rules: ['profiles', '去确认候选'], facts: ['materials', '去核实素材'] }[purpose];
    message(error?.message || result.summary, next ? ` <button type="button" data-nav="${next[0]}">${next[1]}</button>` : '');
    if (result?.output) await DraftMerge.review(taskInfo(), ticket, returnToEditor);
  }
  async function inspect(value, download) {
    const [id, version] = value.split('|');
    const current = result(history.find((r) => r.id === id));
    const item = await api('writing/' + id + '/review?version=' + (version || current.current_id));
    if (download) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([item.body], { type: 'text/plain;charset=utf-8' }));
      link.download = 'Writing-Lab-' + id.slice(0, 8) + '.txt';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      return;
    }
    panel(
      '核对成稿',
      `<h3>${esc(item.card.topic)}</h3><p>${esc(item.card.outline)}</p><p>必要事实　${esc(item.card.facts || '未填写')}</p>
 ${item.sources.map((s) => `<p>${s.slot} · ${kinds[s.kind]}　${esc(s.text || '来源已失效')}</p>`).join('')}
 <div class="note">提示只检查连续六字重合及部分数字、角色、因果和否定词。请对照原始证据核实全文。成稿尚未核实。</div>
 <div class="prose">${esc(item.body)}</div>
 ${item.lines
   .filter((l) => l.markers.length || l.overlap.length)
   .map(
     (l) =>
       `<div class="piece"><p>${esc(l.text)}</p>${l.overlap.length ? tag('与范例重合 ' + l.overlap.join('、'), 'warn') : ''} ${l.markers.length ? tag('请核对 ' + l.markers.join('、'), 'warn') : ''}</div>`,
   )
   .join('')}`,
    );
  }
  async function handle(act, v) {
    switch (act) {
      case 'assist': {
        if (!['draft', 'both'].includes(task?.card.assistance)) {
          toggleSettings(true);
          message('请在写作设置中允许起草，再选中文字或放置光标。');
          return;
        }
        const body = $('draft-body');
        return prepare({ start: body.selectionStart, end: body.selectionEnd, edit });
      }
      case 'lock': {
        const body = $('draft-body');
        const [start, end] = [body.selectionStart, body.selectionEnd];
        if (start === end) return message('先在正文中选中要锁定的文字');
        await flush(true);
        const { total } = await api('writing/' + task.id + '/locks', { action: 'add', edit, start, end });
        return message(`已锁定，正文中 ${total} 处受保护。可在「风格替换」中解除`);
      }
      case 'find':
      case 'replace':
        if (!$('draft-body').value.trim()) return message('请先写一些正文');
        return DraftMerge.replace({ ...taskInfo(), edit }, (saved) => {
          edit = saved.edit;
          manuscript = saved.body;
          $('draft-body').value = manuscript;
          $('draft-count').textContent = tally(manuscript, task.card.length);
          showCheck();
          statusText('已保存到本机');
        }, act === 'find');
      case 'check':
        if (!$('draft-body').value.trim()) return message('正文还是空的，写一些再检测');
        if (checking) return message('本机正在检测，请稍后再试');
        await flush(true);
        void detect();
        return;
      case 'uncheck':
        await api('local-review', { task: task.id, clear: true });
        setCheck(null);
        return showCheck();
      case 'log':
        if (!task) return message('暂无已合并的改动');
        return DraftMerge.log(taskInfo(), returnToEditor);
      case 'edits':
        if (!task) return message('保存草稿后可查看');
        await flush();
        return DraftMerge.edits(task.id);
      case 'merge':
        return DraftMerge.review(taskInfo(), v, returnToEditor);
      case 'new':
        task = null;
        tab = 'editor';
        purpose = 'draft';
        target = '';
        history = [];
        manuscript = '';
        edit = 0;
        check = null;
        render();
        $('draft-body').focus();
        return;
      case 'save':
        return flush(true);
      case 'download':
        return downloadDraft();
      case 'toggle':
        return toggleSettings(!settingsOpen);
      case 'outline':
      case 'edit':
        tab = 'editor';
        await refresh();
        toggleSettings(true);
        $('task-form').elements.namedItem(act === 'outline' ? 'outline' : 'assistance').focus();
        return;
      case 'import':
        return manual();
      case 'anchors':
        return anchors();
      case 'mode':
        purpose = v;
        target = '';
        options = await api('writing/options', query());
        render();
        break;
      case 'tab':
        if (tab === v) return;
        tab = v;
        await refresh();
        break;
      case 'pick':
      case 'clear':
        for (const el of boxes(v)) el.checked = act === 'pick';
        return summarize();
      case 'pick-some': {
        const list = articles();
        const wanted = new Set((purpose === 'rules' ? kept(list) : list.filter(([id]) => !extracted(id))).map(([id]) => id));
        return choose((s) => wanted.has(s.document));
      }
      case 'fit': {
        // Whole articles first. A single article that is too long is cut at the limit.
        const keys = picked();
        let list = [];
        for (const [, lines] of articles()) {
          const next = [...list, ...lines.filter((s) => keys.has(s.key))];
          if (fits(next)) list = next;
        }
        if (!list.length) for (const s of options.sources) if (keys.has(s.key) && fits([...list, s])) list.push(s);
        return choose((s) => list.includes(s));
      }
      case 'preview':
        return prepare();
      case 'reject':
        modal.close();
        return api('writing/cancel', { ticket: preview.ticket });
      case 'send':
        return send();
      case 'review':
      case 'export':
        return inspect(v, act === 'export');
      case 'blind':
        return Blind.start(v);
      case 'pair':
        return pair();
    }
  }
  document.addEventListener('change', (e) => {
    const { article } = e.target.dataset;
    if (article) for (const el of e.target.closest('.source-article').querySelectorAll('[name=writing-source]')) el.checked = e.target.checked;
    if (article || e.target.name === 'writing-source') summarize();
    if (e.target.id === 'rule-target')
      run(async () => {
        if (e.target.value !== '+') return chooseTarget(e.target.value);
        e.target.value = options.style || '';
        newStyle((style) => chooseTarget(style.id));
      });
    if (e.target.id === 'writing-task')
      run(async () => {
        const id = e.target.value;
        e.target.value = task?.id || '';
        await leave();
        const previous = { task, purpose, target, tab };
        try {
          task = data.tasks.find((x) => x.id === id);
          purpose = 'draft';
          target = '';
          tab = 'editor';
          await refresh();
        } catch (err) {
          ({ task, purpose, target, tab } = previous);
          throw err;
        }
      });
  });
  return { load, dashboard, handle, ready: summarize, leave, unsaved: () => changed || !!saving };
})();
