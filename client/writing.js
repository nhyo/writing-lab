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
    // Pasted text is reported once, so it is never mistaken for the author's own rewording.
    pasted = [];
  let settingsOpen = !matchMedia('(max-width: 820px)').matches;
  const count = (s) => {
    let size = 0;
    for (const ch of s) if (!/\s/u.test(ch)) size++;
    return size + ' 字';
  };
  async function load() {
    data = await api('writing');
    if (task !== null) task = data.tasks.find((t) => t.id === task?.id) ?? data.tasks[0];
    if (!task) {
      tab = 'editor';
      history = [];
      manuscript = '';
      edit = 0;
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
      <section class="card manuscript">
        <input aria-label="草稿标题" name="topic" placeholder="无标题草稿" value="${esc(c.topic)}" maxlength="500">
        <div class="spread draft-assist"><div class="row">${b('assist', 'AI 辅写', '', 'compact')}<small>选中润色 · 光标续写</small></div><div class="row">${b('edits', '我的修改', '', 'compact link')}${b('log', '合并记录', '', 'compact link')}</div></div>
        <textarea id="draft-body" name="body" aria-label="草稿正文" placeholder="从这里开始写作…" maxlength="2000000">\n${esc(manuscript)}</textarea>
        <div class="spread draft-footer">
          <div class="row"><small id="draft-count">${count(manuscript)}</small><small role="status" id="draft-status">${edit ? '已保存到本机' : '自动保存到本机'}</small></div>
          <div class="row">${b('download', '导出 TXT', '', 'compact')}${b('save', '保存草稿', '', 'compact primary')}</div>
        </div>
      </section>
      <aside class="card draft-settings" ${settingsOpen ? '' : 'hidden'}>
        <div class="spread"><h3>写作设置</h3>${button('model-settings', '模型设置', '', 'link compact')}</div>
        <div class="grid"><label>体裁<select name="genreId">${genreOptions(c.genreId, '未指定')}</select></label>
        <label>写作风格<select name="style">${styleOptions(c.style, '不指定')}</select></label>
        <label>目标字数<input type="number" name="length" value="${c.length || 1000}" required min="50" max="4000"></label></div>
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
  function toggleSettings(open) {
    settingsOpen = open;
    document.querySelector('.draft-settings').hidden = !open;
    document.querySelector('[data-act=write-toggle]').textContent = open ? '收起设置' : '写作设置';
    if (open && matchMedia('(max-width: 820px)').matches)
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
    if (e.target.id === 'draft-body') $('draft-count').textContent = count(e.target.value);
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
    const groups = purpose === 'draft' ? ['advice', 'fact', 'example'] : ['sentence'];
    const header = `<div class="spread section-head"><div class="row">${['draft', 'rules', 'facts'].map((k) => b('mode', modes[k], k, k === purpose ? 'primary' : '')).join('')}</div>
 ${tag(data.provider.name + ' · ' + data.provider.model + (data.provider.configured ? ' · 已配置' : ' · 未配置'), data.provider.configured ? 'good' : 'warn')}</div>`;
    const into =
      purpose === 'rules'
        ? `<label class="rule-target">规则归入<select id="rule-target">${styleOptions(options.style, '请选择写作风格')}</select></label>`
        : '';
    if (purpose === 'rules' && !options.sources.length) return header + into + noRuleSources();
    return `${header}${into}
 <p>${purpose === 'draft' ? '默认推荐适用的写法、相关事实和少量同体裁范例。其他体裁的范例需手动勾选，全部只供写法参考。' : '手选允许提取的完整原句。提取只发送以下选中原句，不发送任务要求。返回的候选需另行确认。'}${purpose === 'rules' ? '建议留出几篇文章不勾选，提取后用来检验规则是否同样成立。' : ''}</p>
 ${options.warnings.map((w) => `<div class="note">${esc(w)}</div>`).join('')}
 ${groups
   .map((kind) => {
     const list = options.sources.filter((s) => s.kind === kind);
     return `<section class="card"><div class="spread"><h3>${kinds[kind]} · ${list.length}</h3>${list.length ? b('clear', '全部取消', kind, 'link') : ''}</div>
 ${
   list
     .map(
       (
         s,
       ) => `<div class="writing-source"><label><input type="checkbox" name="writing-source" data-kind="${kind}" value="${esc(s.key)}" ${s.chosen ? 'checked' : ''}><span>${esc(s.text)}<small>${esc(s.reason)}</small></span></label>
 ${s.members ? '<div class="row">' + s.members.map((m) => button('source', title(m.document), [m.document, m.version].join(','), 'link')).join('') + '</div>' : s.document ? button('source', title(s.document), [s.document, s.version, s.segment].join(','), 'link') : tag(s.material ? '用户自述' : s.title)}</div>`,
     )
     .join('') ||
   `<p>${kind === 'advice' ? '还没有适用的偏好或确认规则。' : kind === 'fact' ? '可在个人素材中核实事实，也可直接填写任务要求。' : '暂无符合本次用途的原句。'}</p>`
 }</section>`;
   })
   .join('')}
 ${
   purpose === 'draft'
     ? `<details><summary>选词实验 · 可选</summary>
 ${data.experiments.length ? select('experiment', '本次采样参数', Object.fromEntries([['', '默认 · 不指定'], ...data.experiments.map((x) => [x, experiments[x]])]), '') : '当前配置未开放实验，请选择官方 DeepSeek 并关闭思考模式。'}
 <p>固定任务和来源，分别预览同一参数的两个值，到首稿盲评中对照。每次只发送一份请求。Flash 非思考模式仅支持温度实验。服务端内部采样过程无法直接核实。</p></details>`
     : ''
 }
 <div class="spread"><p>${allowed ? '预览在本机完成，最多 ' + data.maxInput + ' 个输入字符。' : '请在写作设置中选择允许的协助范围。'}</p>${allowed ? b('preview', '核对发送内容', '', 'primary') : b('edit', '设置协助范围')}</div>`;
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
    message(error?.message || result.summary);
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
        render();
        $('draft-body').focus();
        return;
      case 'save':
        return flush(true);
      case 'download':
        return downloadDraft();
      case 'toggle':
        return toggleSettings(!settingsOpen);
      case 'edit':
        tab = 'editor';
        await refresh();
        toggleSettings(true);
        $('task-form').elements.assistance.focus();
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
      case 'clear':
        for (const el of document.querySelectorAll('[name=writing-source]'))
          if (el.dataset.kind === v) el.checked = false;
        break;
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
  return { load, dashboard, handle, leave, unsaved: () => changed || !!saving };
})();
