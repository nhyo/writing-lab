'use strict';
const StyleLab = (() => {
  let id = '',
    genre = '',
    view,
    habits,
    found,
    used,
    out,
    study,
    only = '',
    reply = '',
    checked,
    asked = 0,
    tab = '统计概览';
  const tabs = ['统计概览', '稳定特征', '规则与反例', '我的偏好', '来源与快照', '提炼风格', '导出风格'];
  // Passages the author has unticked, kept while the page stays open.
  const skipped = new Set();
  const left = new Set();
  const picked = new Set();
  const statuses = { candidate: '待确认', confirmed: '已确认', disabled: '已停用' };
  const verdicts = { support: '支持', counter: '反例', unknown: '证据不足' };
  const b = (act, label, v = '', cls = '') => button('style-' + act, label, v, cls);
  const fmt = (x) => (x == null ? '—' : Number(x.toFixed(2)).toString());
  const stamp = (x) => new Date(x.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', { hour12: false });
  const read = (data = {}) => api('style/view', { profile: id, genre, ...data });
  const profiles = () =>
    state.profiles.filter((p) => p.language === 'zh-CN' && (!p.archived || p.id === id));
  const archived = () => state.profiles.filter((p) => p.language === 'zh-CN' && p.archived);
  const alternatives = () => profiles().filter((p) => p.id !== id && p.samples.length);
  const save = async (data) => {
    const result = await api('style/change', { profile: id, token: view?.token, ...data });
    if (result.unproven) return unproven(data, result.unproven);
    if (result.near) return overlap(data, result.near);
    id = result.id;
    if (modal.open) modal.close();
    await refresh();
    const undo = ['status', 'edit', 'adopt', 'reject', 'merge'].includes(data.action) && view?.decided.find((x) => x.undoable);
    message('已更新档案', undo ? ' ' + b('undo', '撤销', undo.id, 'compact') : '');
  };
  function unproven(data, { articles }) {
    pending = data;
    panel(
      '还没有其他文章支持',
      `<p>这条规则由模型提取，目前的支持都来自当时发送的文章。${articles ? `另有 ${articles} 篇没有参与提取，可以先逐篇核对，看规则是否同样成立。` : '本风格的文章都参与了提取，加入新文章后才能检验。'}</p>
 <div class="actions">${articles ? b('reviews', '逐篇核对', data.rule, 'primary') : ''}${b('accept', '仍然启用', '', articles ? '' : 'primary')}${button('close', '取消')}</div>`,
    );
  }
  // The author chooses before two instructions on one subject are both sent to the model.
  let pending;
  function overlap(data, near) {
    pending = data;
    const rules = near.filter((x) => x.rule);
    const self = data.rule && view.rules.find((r) => r.rule_id === data.rule);
    panel(
      '先处理相近的写法',
      `<p>下面${near.length > 1 ? '这些写法' : '这条写法'}已经启用，和要启用的规则讲的是同一方面。</p>
 ${near.map((x) => `<div class="spread decision"><div>${tag(x.from)} ${esc(x.topic)} · ${esc(x.advice)}</div>${x.rule && self ? b('merge', '合并到这条', [data.rule, x.rule].join(','), 'compact') : ''}</div>`).join('')}
 ${near.some((x) => x.same) ? '<p>主题相同的规则只能启用一条。</p>' : '<p>都保留时，起草会同时收到这些要求。</p>'}
 ${near.some((x) => !x.rule) ? '<p>独立偏好需在「我的偏好」中修改或撤销。</p>' : ''}
 <div class="actions">${rules.length ? b('replace', '停用旧规则并启用', rules.map((x) => x.rule).join(','), 'primary') : ''}${near.some((x) => x.same) ? '' : b('keep', '都保留', '', rules.length ? '' : 'primary')}${button('close', '取消')}</div>`,
    );
  }
  async function load() {
    const items = profiles();
    if (!items.some((p) => p.id === id)) {
      forgetReply();
      id = (items.find((p) => p.samples.length) || items[0])?.id || '';
    }
    view = id ? await read() : null;
    await loadTab();
  }
  async function loadTab() {
    habits = view?.samples.length && tab === '稳定特征' ? await read({ habits: '1' }) : null;
    [found, used] = view && tab === '规则与反例' ? await Promise.all([read({ suggest: '1' }), read({ usage: '1' })]) : [];
    study = view && tab === '提炼风格' ? await studying() : null;
    if (study) only = study.only;
    if (view && tab === '导出风格') [found, out] = await Promise.all([read({ suggest: '1' }), outgoing()]);
  }
  function draw() {
    const top = heading(
      '风格是你选定的一组参考文章，可以包含不同体裁。每篇等权，点击数字可核对原句。',
      (archived().length ? b('archived', `已归档 ${archived().length}`) : '') + b('scene', '＋ 新建风格'),
    );
    if (!view)
      return (
        top +
        empty(
          '还没有写作风格',
          '新建一个风格，再加入想参考的文章，也可以先记录写作偏好。',
          b('scene', '新建第一个风格', '', 'primary'),
        )
      );
    return (
      top +
      `<section class="scene spread"><div class="row"><select aria-label="选择档案" id="style-profile">${profiles()
        .map((p) => `<option value="${p.id}" ${p.id === id ? 'selected' : ''}>${esc(p.name)}</option>`)
        .join(
          '',
        )}</select>${tag(view.samples.length + ' 篇样本', 'good')}<small>${view.samples.reduce((n, s) => n + s.count, 0)} 句 · 共 ${view.members.length} 篇文章</small></div>
 <div class="row">${alternatives().length ? b('cross', '参考其他风格') : ''}${b('manage', '管理风格')}${b('snapshot', '保存快照')}${tab === '导出风格' ? '' : b('tab', '导出风格', '导出风格', 'primary')}</div></section>
 ${view.profile.note || view.profile.archived ? `<p>${view.profile.archived ? tag('已归档', 'warn') + ' ' : ''}${esc(view.profile.note)}</p>` : ''}
 <div class="style-tabs">${tabs.map((t) => b('tab', t, t, t === tab ? 'chosen' : '')).join('')}</div>
 ${view.omitted ? `<div class="note">当前组合未使用 ${view.omitted} 篇可用文章。 ${b('reset', '恢复全部可用文章', '', 'link')}</div>` : ''}
 ${!view.samples.length ? `<div class="note">「${esc(view.profile.name)}」还没有有效样本。${alternatives().length ? '可手选参考其他风格，或继续记录偏好。' : '可加入中文文章，或继续记录偏好。'} ${b('add', '加入文章', '', 'link')}</div>` : ''}
 ${[overview, steady, rules, preferences, history, distilling, sharing][tabs.indexOf(tab)]()}`
    );
  }
  function chart(data, group, other) {
    return `<div class="chart"><h3>${group}分布</h3>${data.metrics
      .filter((m) => m.group === group)
      .map(
        (m) =>
          `<button data-act="style-trace" data-value="${esc(other + ',' + m.key)}"><span>${m.name}</span><progress aria-label="${m.name}" max="100" value="${m.value ?? 0}"></progress><strong>${fmt(m.value)}%</strong></button>`,
      )
      .join('')}</div>`;
  }
  function overview(data = view, other = '') {
    if (!data.samples.length) return '';
    const metricButton = (m) =>
      `<button data-act="style-trace" data-value="${esc(other + ',' + m.key)}"><small>${m.name}</small><strong>${fmt(m.value)}</strong><small>${m.unit}</small></button>`;
    return `<section class="card"><div class="spread"><h2>行文节奏</h2>${b('method', '计算方法', '', 'link')}</div>
 <div class="grid rhythm">${chart(data, '句长', other)}${chart(data, '段长', other)}</div>
 <div class="metrics style-metrics">${data.metrics
   .filter((m) => m.group === '基础')
   .map(metricButton)
   .join('')}</div></section>
 <section class="card"><h2>用词与标点</h2><p>按每百单位的出现次数排序，点击查看各篇计数。词表按字面匹配，重复表达可能包含主题词。</p>
 ${['功能词', '连接词', '语气词', '标点', '重复表达']
   .map((group) => {
     const terms = data.metrics.filter((m) => m.group === group).sort((a, b) => b.value - a.value);
     return `<div class="terms"><h3>${group}</h3><div class="row">${terms.map((m) => b('trace', m.name + '　' + fmt(m.value), other + ',' + m.key, 'compact')).join('') || '<small>暂无命中</small>'}</div></div>`;
   })
   .join('')}</section>`;
  }
  // What can be said about one trait, in the order the list shows it.
  function standing(t) {
    if (!t.known) return ['样本不足', 'warn', 4];
    if (t.direction) return [t.direction === 'high' ? '多于模型初稿' : '少于模型初稿', 'good', 0];
    if (t.mixed) return ['因体裁而异', 'warn', 2];
    return t.steady ? ['稳定', 'good', 1] : ['起伏较大', '', 3];
  }
  const yes = (t) => t.values.filter((v) => v.value).length;
  const amount = (t, value) => (t.flag ? (value ? '是' : '否') : `${fmt(value)} ${t.unit}`);
  function steady() {
    if (!habits) return '';
    const { limits, articles, drafts } = habits;
    const list = [...habits.traits].sort((a, b) => standing(a)[2] - standing(b)[2]);
    const size =
      articles < limits.stable
        ? `现有 ${articles} 篇，至少 ${limits.stable} 篇才判断是否稳定，目前只列出数值。`
        : articles < limits.firm
          ? `现有 ${articles} 篇，结论属于初步观察，满 ${limits.firm} 篇后更可靠。`
          : `依据 ${articles} 篇文章。`;
    const compared =
      drafts.count < limits.reference
        ? `对比需要 ${limits.reference} 份模型初稿，现有 ${drafts.count} 份，因此暂不判断哪些写法与模型不同。`
        : `已与 ${drafts.count} 份模型初稿对比${drafts.same ? '，体裁相同' : '。相同体裁的初稿不足，因此包含其他体裁'}。`;
    return `<section class="card"><div class="spread"><h2>哪些写法是稳定的</h2>${b('habit-method', '判断方法', '', 'link')}</div>
 <p>${size}${compared}</p>
 ${list
   .map((t) => {
     const [label, tone] = standing(t);
     const usual = t.usual === null || t.usual === undefined ? '' : `　模型初稿 ${t.flag ? fmt(t.usual * 100) + '% 为是' : fmt(t.usual)}`;
     const value = !t.values.length ? '没有可判断的文章' : t.flag ? `${t.values.length} 篇中 ${yes(t)} 篇` : `${fmt(t.middle)} ${t.unit}`;
     return `<div class="spread decision" data-habit="${t.key}"><div><strong>${t.name}</strong>　${value}<br><small>${t.flag || !t.values.length ? '' : `逐篇 ${fmt(Math.min(...t.values.map((v) => v.value)))} 至 ${fmt(Math.max(...t.values.map((v) => v.value)))}`}${usual}</small></div>
 <div class="row">${tag(label, tone)}${t.values.length ? b('habit', '逐篇查看', t.key, 'compact') : ''}</div></div>`;
   })
   .join('')}</section>`;
  }
  async function habit(key) {
    const data = await read({ habits: '1', focus: key });
    if (data.token !== view.token) throw Error('档案已变化，请刷新');
    const t = data.traits.find((x) => x.key === key);
    panel(
      t.name,
      `<p>${tag(...standing(t).slice(0, 2))}　${t.flag ? `${t.values.length} 篇中 ${yes(t)} 篇` : `中位数 ${fmt(t.middle)} ${t.unit}`}</p>
 ${t.values
   .map(
     (s, i) => `<details ${!i ? 'open' : ''}><summary>${esc(s.title)} · ${esc(s.genre || '未指定体裁')} · ${amount(t, s.value)}</summary>
 ${s.lines.length > 20 ? `<p>共 ${s.lines.length} 句，列出前 20 句。</p>` : ''}${
   s.lines
     .slice(0, 20)
     .map(
       (l) =>
         `<div class="piece"><small>第 ${l.para + 1} 段 · 长度 ${l.length}</small><p>${esc(l.text)}</p>${button('source', '定位原句', [s.id, s.version, l.segment].join(','), 'link')}</div>`,
     )
     .join('') || '<p>本篇没有这样的句子。</p>'
 }</details>`,
   )
   .join('')}`,
    );
  }
  const summary = (r) =>
    `${r.counts.support} 支持 · ${r.counts.counter} 反例 · ${r.counts.unknown} 证据不足`;
  function discovered() {
    if (!found) return '';
    const { list, articles, drafts, limits, edits } = found;
    const why =
      articles < limits.stable
        ? `至少需要 ${limits.stable} 篇文章，现有 ${articles} 篇。`
        : drafts < limits.reference
          ? `完整的无规则模型初稿现有 ${drafts} 份，满 ${limits.reference} 份后才能判断用词、标点和句长，目前只检查开头和结尾。`
          : `依据 ${articles} 篇文章，与 ${drafts} 份模型初稿对比。`;
    return `<section class="card"><h2>自动发现 · ${list.length}</h2><p><strong>文章。</strong>${why}<br><strong>修改。</strong>${
      edits.count
        ? `本风格有 ${edits.count} 份整理过修改的稿件，参考最近 ${edits.size} 份。同一种改法净得 ${edits.need} 票才会提出，每份最多一票。`
        : '还没有用本风格起草并整理过修改的稿件。在写作台改完模型文字后，点「正文 → 我的修改 → 整理本次修改」。'
    }${edits.unassigned ? `另有 ${edits.unassigned} 份稿件没有选择风格，不计入。可在写作设置中选择。` : ''}</p><p>确认后才会用于起草。</p>
 ${list
   .map(
     (r) => `<div class="spread decision" data-found="${r.id}"><div><strong>${esc(r.statement)}</strong>　${r.source === 'edit' ? tag('来自你的修改', 'good') : tag(r.distinct ? '与模型初稿不同' : '每篇都这样，尚未与模型对比', r.distinct ? 'good' : '')} ${r.firm ? '' : tag('初步观察', 'warn')}${r.again ? tag('曾拒绝，依据已增加', 'warn') : ''}<br><small>建议　${esc(r.advice)}　·　${summary(r)}</small></div>
 <div class="row">${b('found', '查看依据', r.id, 'compact')}${r.rule ? b('reviews', '查看已有规则', r.rule, 'compact') : b('adopt', '确认', r.id, 'compact') + b('rewrite', '改写', r.id, 'compact')}${b('reject', '拒绝', r.id, 'compact')}</div></div>`,
   )
   .join('') || '<p>暂时没有新的候选。</p>'}</section>`;
  }
  const follows = { yes: ['遵守', 'good'], no: ['没有遵守', 'warn'], unknown: ['未判断', ''] };
  const outcomes = {
    same: ['未改动这种写法', 'good'],
    back: ['被你改掉', 'warn'],
    more: ['你继续这样改', ''],
    unknown: ['有修改，需自行判断', ''],
    open: ['修改待整理', ''],
    none: ['没有修改记录', ''],
  };
  const hint = (h) =>
    h.kind === 'back'
      ? `最近整理的 ${h.of} 份稿件中，有 ${h.count} 份把这种写法改掉了。可以改写或停用这条规则。`
      : `最近判断的 ${h.of} 份初稿中，有 ${h.count} 份没有遵守。可以把建议改得更具体。`;
  function usageLine(r) {
    const u = used?.list.find((x) => x.rule === r.rule_id);
    if (!u) return r.active ? '<p>还没有用于起草。</p>' : '';
    return `<p class="rule-usage">用于 ${u.total} 份稿件${u.checkable ? `　${u.yes} 份遵守 · ${u.no} 份没有遵守 · ${u.back} 份被你改掉${u.open ? ` · ${u.open} 份未判断是否遵守` : ''}` : ''}　${b('used', '使用记录', r.rule_id, 'link')}</p>
 ${u.hints.map((h) => `<div class="note">${hint(h)}</div>`).join('')}`;
  }
  function usagePanel(r, u) {
    panel(
      '使用记录 · ' + r.statement,
      `<p>${u.checkable ? '“遵守”只看模型初稿的写法，“改掉”只看你整理过的表达修改。这里只作提示，不会自动停用规则。' : '程序无法判断这类写法，可对照初稿和修改自行核对。'}</p>
 ${u.items
   .map(
     (x) => `<div class="piece"><div class="spread"><h3>${esc(x.title)}</h3><div class="row">${u.checkable ? tag(...follows[x.followed]) : ''}${tag(...outcomes[x.changed])}</div></div>
 <p>${stamp(x.created)} · 使用第 ${x.revision} 版${x.runs > 1 ? ` · 起草 ${x.runs} 次，按最近一次完整初稿判断` : ''}${u.checkable ? ' · ' + esc(x.why) : ''}</p>
 ${x.version ? `<p>${button('source', '查看模型初稿', [x.document, x.version].join(','), 'link')}</p>` : ''}
 ${x.changed === 'open' ? '<p>在写作台的“我的修改”中整理后才会计入。</p>' : ''}
 ${edited(x)}</div>`,
   )
   .join('')}
 ${u.total > u.items.length ? `<p>共 ${u.total} 份，列出并统计最近 ${u.items.length} 份。</p>` : ''}`,
    );
  }
  function ruleCard(r) {
    // A preference or a later rule under the same topic is sent instead of this one.
    const over = r.active && view.choices.find((c) => c.topic === r.topic && c.id !== r.rule_id);
    const open = r.status !== 'disabled';
    const like = view.resembling.find((x) => x.rule === r.rule_id);
    const twin = like && view.rules.find((x) => x.rule_id === like.other);
    return `<section class="card" data-rule="${r.rule_id}">
 <div class="spread"><h2>${esc(r.statement)}</h2><div class="row">${tag(r.topic)}${tag(r.active ? '已启用' : r.status === 'confirmed' ? '缺少支持，已退出' : statuses[r.status], r.active ? 'good' : 'warn')}${over ? tag('同主题的' + over.source + '优先', 'warn') : ''}</div></div>
 <p>${esc(r.advice)} · ${r.method === 'question' ? '首句字面检查' : r.learned ? '从修改中归纳，每份稿件一票' : r.template ? (r.extracted ? '模型提取，本机逐篇判断' : '自动发现，逐篇判断') : r.extracted ? '模型提取' : r.imported ? 'Codex 提炼，原句已核对' : '作者归纳'} · 第 ${r.revision} 版</p>
 <div class="row rule-counts">${Object.entries(verdicts)
   .map(([k, v]) => b('reviews', v + ' ' + r.counts[k], r.rule_id + ',' + k))
   .join('')}</div>
 ${r.held ? `<p>未参与提取的文章　${r.held.support} 支持 · ${r.held.counter} 反例 · ${r.held.unknown} 待核对</p>` : ''}
 ${twin ? `<div class="note">与「${esc(twin.statement)}」相近。 ${b('merge', '合并到这条', [r.rule_id, twin.rule_id].join(','), 'link')}</div>` : ''}
 ${usageLine(r)}
 <div class="actions">${b('reviews', '逐篇复核', r.rule_id, 'primary')}${r.counts.support && !r.active ? b('confirm', '确认规则', r.rule_id) : ''}${b('edit', '改写', r.rule_id)}${open && view.rules.some((x) => x !== r && x.status !== 'disabled') ? b('merge', '合并…', r.rule_id) : ''}${open ? b('disable', '停用', r.rule_id) : ''}</div>
 <details><summary>规则版本</summary>${view.versions
   .filter((x) => x.rule_id === r.rule_id)
   .map(
     (x) =>
       `<p>第 ${x.revision} 版 · ${stamp(x.created)} · ${statuses[x.status]} · ${esc(x.topic)}<br>${esc(x.statement)} → ${esc(x.advice)}</p>`,
   )
   .join('')}</details></section>`;
  }
  const acts = { confirm: '确认', edit: '改写', adopt: '采用候选', disable: '停用', reopen: '改回待确认', merge: '合并', reject: '拒绝' };
  function rules() {
    const waiting = view.rules.filter((r) => r.status === 'candidate'),
      used = view.rules.filter((r) => r.status === 'confirmed'),
      off = view.rules.filter((r) => r.status === 'disabled');
    const group = (name, list) => (list.length ? `<h3 class="rule-group">${name} · ${list.length}</h3>` + list.map(ruleCard).join('') : '');
    return (
      discovered() +
      `<div class="spread section-head"><p>每篇只计一次。支持篇数反映样本覆盖情况。</p>${b('edit', '＋ 手工归纳')}</div>` +
      group('待确认', waiting) +
      group('已确认', used) +
      (off.length ? `<details class="rule-off"><summary>已停用 · ${off.length}</summary>${off.map(ruleCard).join('')}</details>` : '') +
      (view.decided.length
        ? `<section class="card"><h2>最近处理</h2><p>从最近一次开始依次撤销。撤销会恢复原来的状态和证据，并保留版本记录。</p>${view.decided
            .map(
              (x) =>
                `<div class="spread decision"><div>${stamp(x.created)}　${acts[x.action]}　${esc(x.names.join('、'))}</div>${x.undoable ? b('undo', '撤销', x.id, 'compact') : ''}</div>`,
            )
            .join('')}</section>`
        : '')
    );
  }
  function choices(list) {
    return (
      list
        .map(
          (x) =>
            `<div class="spread decision"><div>${tag(x.topic, 'good')}　${esc(x.advice)}</div>${x.source === '本次' ? tag(x.source) : b(x.source === '归纳' ? 'reviews' : 'log', x.source + ' · 第 ' + x.revision + ' 版', x.source === '归纳' ? x.id : String(view.preferences.findIndex((p) => p.topic === x.topic && p.scope === x.scope && p.target === x.id && p.revision === x.revision)), 'link')} </div>`,
        )
        .join('') || '<p>还没有生效的写作要求。</p>'
    );
  }
  const genrePicker = (label) =>
    `<label class="preview-genre">${label}<select id="style-genre">${[['', '未指定'], ...activeGenres(genre).map((g) => [g.id, g.name])].map(([key, name]) => `<option value="${esc(key)}" ${key === genre ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>`;
  const outgoing = () => read({ export: '1', skip: [...skipped] });
  const ticked = () => out.passages.filter((x) => x.chosen).length;
  const tally = () => `已选 ${ticked()} / ${out.passages.length} 段`;
  function sharing() {
    if (!out) return '';
    const waiting = view.rules.filter((r) => r.status === 'candidate' && r.counts.support);
    const fresh = found.list.filter((x) => !x.rule);
    const line = (text, note, actions) => `<div class="spread decision"><div>${esc(text)}<br><small>${note}</small></div><div class="row">${actions}</div></div>`;
    return `<section class="card"><div class="spread"><h2>写法 · ${out.choices.length}</h2>${b('pref', '＋ 记录偏好')}</div>
 ${out.choices.length ? '<p>以下写法会一起导出。</p>' : `<div class="note">还没有生效的写法。可以确认下面的建议，记录自己的偏好，或 ${b('tab', '交给 Codex 提炼', '提炼风格', 'link')}</div>`}
 ${out.choices.length ? choices(out.choices) : ''}
 ${genrePicker('用于哪种体裁')}
 ${
   waiting.length + fresh.length
     ? `<h3>待你确认 · ${waiting.length + fresh.length}</h3><p>来自你的文章和修改。确认后才会导出，也会用于写作台起草。</p>
 ${waiting.map((r) => line(r.advice, `${esc(r.statement)} · ${summary(r)}`, b('reviews', '查看依据', r.rule_id, 'compact') + b('confirm', '确认', r.rule_id, 'compact') + b('edit', '改写', r.rule_id, 'compact'))).join('')}
 ${fresh.map((x) => line(x.advice, `${esc(x.statement)} · ${summary(x)}`, b('found', '查看依据', x.id, 'compact') + b('adopt', '确认', x.id, 'compact') + b('rewrite', '改写', x.id, 'compact') + b('reject', '拒绝', x.id, 'compact'))).join('')}`
     : ''
 }</section>
 <section class="card"><div class="spread"><h2>范例</h2><div class="row"><small id="passage-count">${tally()}</small>${b('passages', '全部选中', 'all', 'compact')}${b('passages', '全部取消', 'none', 'compact')}</div></div>
 <p>从你的原稿中选取若干段落，默认全部选中。范例会原样发给你使用的工具，请取消不想分享的段落。文章标题不会导出。</p>
 ${out.passages.map((x) => `<div class="passage"><label><input type="checkbox" data-passage="${esc(x.id)}" ${x.chosen ? 'checked' : ''}><span>${esc(x.text)}</span></label><small>《${esc(x.title)}》　${button('source', '定位原文', [x.document, x.version, x.segment].join(','), 'link')}</small></div>`).join('') || '<p>没有合适的段落。范例只取本人原稿中没有标为引用、没有排除句子的段落。</p>'}</section>
 <section class="card"><h2>预览 · Codex 增强版</h2>
 <p id="export-size">${sizing()}</p>
 <textarea id="export-text" readonly rows="16" aria-label="导出内容">${esc(out.text)}</textarea>
 <div class="actions">${b('copy', '复制', '', 'primary')}${b('download', '下载 Markdown')}</div>
 <p>把这份内容和待改原稿一起交给 Codex。首次使用时，Codex 会按其中的说明从 GitHub 安装两个第三方 Skill。这里不会安装或发送任何内容。已复制或下载的内容不会随之后的修改更新。</p></section>`;
  }
  const sizing = () => (out.text ? `${[...out.text].length} 字${out.choices.length ? '' : '，其中没有写法，只靠范例'}` : '还没有可以导出的内容，请先确认写法或选中范例。');
  // Redraws only what follows from the ticks, so the page does not jump while the author reads.
  function preview() {
    if (!$('export-text')) return;
    $('export-text').value = out.text;
    $('export-size').textContent = sizing();
    $('passage-count').textContent = tally();
    document.querySelectorAll('[data-passage]').forEach((el) => (el.checked = !skipped.has(el.dataset.passage)));
    for (const act of ['copy', 'download']) document.querySelector(`[data-act=style-${act}]`).disabled = !out.text;
  }
  async function retick() {
    const turn = ++asked;
    const next = await outgoing();
    if (turn !== asked || !$('export-text')) return;
    out = next;
    preview();
  }
  // Hands over exactly what is on screen, and only while it still matches the library.
  async function take(which, box, load, shown, file) {
    const turn = ++asked;
    const next = await load();
    if (turn !== asked) return;
    if (next.mark !== shown.mark) {
      await refresh();
      return message('来源或写法已变化，预览已更新。请核对后再试');
    }
    const { text } = shown;
    if (!text) return message('还没有可以导出的内容');
    if (which === 'copy') {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const details = $(box).closest('details');
        if (details) details.open = true;
        $(box).focus();
        $(box).select();
        return message('浏览器不允许自动复制，已选中全文，请按 Ctrl+C');
      }
      return message('已复制');
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    link.download = `${file}-${view.profile.name.replace(/[\\/:*?"<>|]/g, '_')}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    message('已下载');
  }

  // The articles go out by hand, the findings come back by hand.
  const studying = () => read({ distill: '1', skip: [...left], only });
  const studySize = () => `已选 ${study.articles.filter((x) => x.chosen).length} / ${study.articles.length} 篇 · 文档共 ${[...study.text].length} 字`;
  function distilling() {
    if (!study) return '';
    return `<section class="card"><div class="spread"><h2>1 · 把文章交给 Codex</h2><div class="row"><small id="study-size">${studySize()}</small>${b('articles', '全部选中', 'all', 'compact')}${b('articles', '全部取消', 'none', 'compact')}</div></div>
 <p>文档包含提炼要求和所选文章的全文，交给 Codex 就等于把这些文章发给它。文章标题不会带出，已排除的句子显示为“［略］”。</p>
 ${study.total ? `<label class="preview-genre">按体裁筛选<select id="study-genre"><option value="">全部体裁 · ${study.total} 篇</option>${study.genres.map((g) => `<option value="${esc(g.id)}" ${g.id === only ? 'selected' : ''}>${esc(g.name)} · ${g.count} 篇</option>`).join('')}</select></label>` : ''}
 <div class="checks">${study.articles.map((x) => `<label class="row"><input type="checkbox" data-study="${esc(x.id)}" ${x.chosen ? 'checked' : ''}><span>${esc(x.title)}</span><small>${esc(x.genre || '未指定体裁')} · ${x.chars} 字${x.omitted ? ` · 略去 ${x.omitted} 句` : ''}</small></label>`).join('') || '<p>这个风格里还没有可用的本人原稿。</p>'}</div>
 ${study.skipped ? `<p>另有 ${study.skipped} 篇不是本人原稿，没有列出。</p>` : ''}
 <div class="actions">${b('study-copy', '复制文档', '', 'primary')}${b('study-download', '下载 Markdown')}</div>
 <details><summary>预览文档</summary><textarea id="study-text" readonly rows="14" aria-label="提炼文档">${esc(study.text)}</textarea></details></section>
 <section class="card"><h2>2 · 导入提炼结果</h2>
 <p>把 Codex 的回复完整粘贴到这里，或选择它保存的文件。程序会逐条核对引用的原句，不会联网。核对前不会保存任何内容。</p>
 <textarea id="study-reply" rows="8" aria-label="Codex 返回的内容" placeholder="粘贴 Codex 返回的内容">${esc(reply)}</textarea>
 <div class="actions">${b('check', '核对', '', 'primary')}<label class="file-pick">或选择文件<input type="file" id="study-file" accept=".json,.md,.txt"></label></div></section>
 <div id="study-result">${findings()}</div>`;
  }
  function findings() {
    if (!checked) return '';
    const good = checked.list.filter((x) => x.ok),
      bad = checked.list.filter((x) => !x.ok);
    const quotes = (x) =>
      `<details><summary>查看原句</summary>${x.quotes.map((q) => `<p>${tag(q.verdict === 'support' ? '支持' : '反例', q.verdict === 'support' ? 'good' : 'warn')} ${esc(q.text)}　${q.place ? button('source', `《${q.place.title}》`, [q.place.document, q.place.version, q.place.segments[0]].join(','), 'link') : tag('没有找到', 'warn')}</p>`).join('') || '<p>没有引用原句。</p>'}</details>`;
    const count = (x) => `${x.support} 篇支持${x.counter ? ` · ${x.counter} 篇反例` : ''}${x.missing ? ` · ${x.missing} 处引用没有找到，已忽略` : ''}`;
    return `<section class="card"><div class="spread"><h2>3 · 选择要导入的写法</h2><small id="pick-count">${picks()}</small></div>
 ${good.length ? '<p>确认后的写法会进入润色提示词。只有一篇文章支持的，会先留作待确认。</p>' : '<div class="note">没有可以导入的写法，原因见下方。</div>'}
 ${good.map((x) => `<div class="passage"><label><input type="checkbox" data-finding="${x.index}" ${picked.has(x.index) ? 'checked' : ''}><span><strong>${esc(x.topic)}</strong>　${esc(x.advice)}</span></label><div class="finding"><small>${esc(x.statement)}</small><small>${count(x)} ${x.support < 2 ? tag('只有一篇', 'warn') : ''}</small>${quotes(x)}</div></div>`).join('')}
 ${good.length ? `<div class="actions">${b('import', '导入并确认', '1', 'primary')}${b('import', '只导入，稍后确认')}</div>` : ''}
 ${bad.length ? `<details ${good.length ? '' : 'open'}><summary>不能导入 · ${bad.length} 条</summary>${bad.map((x) => `<div class="passage"><strong>第 ${x.index + 1} 条　${esc(x.topic || '没有主题')}</strong>　${esc(x.advice)}<br>${tag(x.why, 'warn')}${quotes(x)}</div>`).join('')}</details>` : ''}</section>`;
  }
  const picks = () => `已选 ${picked.size} / ${checked.list.filter((x) => x.ok).length} 条`;
  async function restudy() {
    const turn = ++asked;
    const next = await studying();
    if (turn !== asked || !$('study-text')) return;
    study = next;
    only = study.only;
    $('study-text').value = study.text;
    $('study-size').textContent = studySize();
    document.querySelectorAll('[data-study]').forEach((el) => (el.checked = !left.has(el.dataset.study)));
    for (const act of ['study-copy', 'study-download']) document.querySelector(`[data-act=style-${act}]`).disabled = !study.text;
  }
  async function examine() {
    checked = null;
    $('study-result').innerHTML = '';
    const text = $('study-reply').value;
    const result = await read({ check: text });
    checked = { ...result, text };
    picked.clear();
    for (const x of checked.list) if (x.ok) picked.add(x.index);
    $('study-result').innerHTML = findings();
    $('study-result').scrollIntoView({ block: 'start' });
    message(`核对完成，${picked.size} 条可以导入`);
  }
  async function bring(confirm) {
    if (!picked.size) return message('请至少选择一条写法');
    const r = await api('style/change', { profile: id, token: checked.token, action: 'import', content: checked.text, picks: [...picked], confirm });
    const waiting = r.added - r.confirmed;
    forgetReply();
    tab = '导出风格';
    await refresh();
    message(`已导入 ${r.added} 条${confirm ? `，确认 ${r.confirmed} 条` : ''}${waiting ? `。${waiting} 条待你确认${confirm ? '，因为只有一篇支持，或与已有写法相近' : ''}` : ''}`);
  }
  function forgetReply() {
    reply = '';
    checked = null;
    picked.clear();
  }
  const scopeLabel = (p) => ({ global: '全局中文', genre: '体裁 · ' + p.label, style: '风格 · ' + p.label })[p.scope];
  const logLine = (p) =>
    `<p>${stamp(p.created)} · ${esc(scopeLabel(p))} · ${esc(p.topic)} · 第 ${p.revision} 版 · ${p.active ? '保存' : '撤销'}<br>${esc(p.advice)}　依据为“${esc(p.reason)}”</p>`;
  function preferences() {
    return `<section class="card"><div class="spread"><h2>当前采用的写法</h2>${b('trial', '试填本次要求')}</div><p>主题同名时，依次采用本次要求、风格偏好、体裁偏好、全局中文偏好和已确认的归纳。</p>
 ${genrePicker('假设草稿体裁')}${choices(view.choices)}</section>
 <section class="card"><div class="spread"><h2>独立偏好</h2>${b('pref', '＋ 记录偏好', '', 'primary')}</div><p>只记录你的选择，保留原有统计。相同范围和主题会追加一个版本。</p>
 ${view.current.map((p, i) => (p.active ? `<div class="decision spread"><div>${tag(scopeLabel(p))} ${esc(p.topic)} · ${esc(p.advice)}</div><div class="row">${b('pref', '修改', i, 'compact')}${b('withdraw', '撤销', i, 'compact')}</div></div>` : '')).join('')}
 <details><summary>选择记录 · ${view.preferences.length}</summary>${view.preferences.map(logLine).join('')}</details></section>`;
  }
  function history() {
    return `<section class="card"><div class="spread"><h2>来源文章</h2>${b('add', '＋ 加入文章', '', 'primary')}</div><p>移出只影响本风格，不改变原文、体裁、授权和其他风格。规则证据与统计会按剩余文章重新核对。</p>
 ${
   view.members
     .map((m) => {
       const d = state.documents.find((x) => x.id === m.id);
       const sample = view.samples.find((s) => s.id === m.id);
       return `<div class="spread decision" data-member="${esc(m.id)}"><div class="badges">${openDoc(m.id, m.title)} ${sourceBadge(d)} ${m.ready ? `<small>${sample?.count ?? 0} 句</small>` : tag(m.state, 'warn')}</div>
 <div class="row badges">${d?.area === 'library' ? `<select data-genre="${esc(m.id)}" aria-label="《${esc(m.title)}》的体裁">${genreOptions(d.genre_id)}</select>` : tag('历史稿')}${m.ready ? b('without', '预览移除', m.id, 'compact') : ''}${b('leave', '移出风格', m.id, 'compact')}</div></div>`;
     })
     .join('') || '<p>还没有文章。加入后才会产生统计和规则证据。</p>'
 }</section>
 <section class="card"><h2>历史快照</h2><p>快照记录来源组合与版本。查看时按当前权限复算，已删除或范围变化的来源会跳过。</p>
 ${view.snapshots.map((s, i) => `<div class="spread decision"><div>第 ${view.snapshots.length - i} 份 · ${stamp(s.created)}　${s.size} 篇</div>${b('compare', '对比与回退', s.id, 'compact')}</div>`).join('') || '<p>尚未保存快照。</p>'}</section>`;
  }

  function addPanel() {
    const inside = new Set(view.members.map((m) => m.id));
    // A draft in the history joins only while its current version has passed an external check.
    const open = state.documents.filter(
      (d) => !inside.has(d.id) && d.language === 'zh-CN' && (d.area === 'library' || (d.area === 'history' && d.passed)),
    );
    panel(
      `加入文章 · ${view.profile.name}`,
      `<form id="add-members"><div class="tools"><input type="search" id="add-query" placeholder="搜索标题或体裁" aria-label="搜索可加入的文章"><small id="add-count"></small></div>
 <div class="checks">${
   open
     .map(
       (d) =>
         `<label data-text="${esc((d.title + ' ' + genreLabel(d.genre)).toLowerCase())}"><input type="checkbox" name="document" value="${esc(d.id)}"> ${esc(d.title)} <small>${esc(d.area === 'history' ? '历史稿 · 已通过外检' : genreLabel(d.genre))}${d.enabled ? '' : ' · 已禁用'}</small></label>`,
     )
     .join('') || '<p>没有其他可加入的中文文章。</p>'
 }</div><p>可以混合不同体裁。加入不改变来源和授权，禁用或已排除的文章暂不参与统计。</p>
 <div class="actions"><button class="primary">加入所选文章</button></div></form>`,
    );
    const f = $('add-members');
    const count = () => ($('add-count').textContent = `已选 ${new FormData(f).getAll('document').length} 篇`);
    count();
    f.onchange = count;
    $('add-query').oninput = (e) => {
      const q = e.target.value.trim().toLowerCase();
      for (const row of f.querySelectorAll('[data-text]')) row.hidden = !row.dataset.text.includes(q);
    };
    f.onsubmit = (e) => {
      e.preventDefault();
      const documents = new FormData(f).getAll('document');
      run(async () => {
        if (!documents.length) throw Error('请选择文章');
        modal.close();
        await Shelf.members({ documents, add: [id] });
      });
    };
  }
  async function change(data, text) {
    await api('styles', data);
    if (modal.open) modal.close();
    await refresh();
    message(text);
  }
  function form(heading, body, label, submit) {
    panel(
      heading,
      `<form id="style-form">${body}<button class="primary" type="submit">${label}</button></form>`,
    );
    const f = $('style-form');
    for (const el of f.querySelectorAll('input')) {
      el.required = true;
      el.maxLength = 500;
    }
    f.onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f));
      run(() => submit(data));
    };
  }
  // What the author saw. The server refuses the decision when the evidence is no longer the same.
  const sealed = (key) => ({ template: key, seal: found.list.find((x) => x.id === key)?.seal });
  function rewrite(heading, r, submit) {
    const fixed = !('revision' in r) || r.method === 'question' || r.template || r.learned;
    form(
      heading,
      input('topic', '主题', r.topic) +
        (fixed ? `<p>固定观察 · ${esc(r.statement)}</p>` : input('statement', '观察描述', r.statement)) +
        input('advice', '使用建议', r.advice) +
        `<p>只改主题或建议时保留证据。${fixed ? '' : '改动观察描述后需重新标注证据，只能先保存为候选。'}</p>` +
        (r.counts.support ? '<button name="confirm" value="1" class="primary">保存并确认</button> ' : ''),
      '保存候选',
      submit,
    );
    const f = $('style-form');
    f.onsubmit = (e) => {
      e.preventDefault();
      const { confirm, ...data } = Object.fromEntries(new FormData(f, e.submitter));
      run(() => submit({ ...data, confirm: confirm === '1' }));
    };
    if (r.counts.support) f.querySelector('button[type=submit]:last-of-type').className = '';
  }
  async function trace(value) {
    const [other, ...parts] = value.split(','),
      focus = parts.join(',');
    const data = await read({ other, focus }),
      m = data.metrics.find((x) => x.key === focus);
    if (!m) throw Error('指标已变化，请重新打开档案');
    const sd = m.name === '句长标准差';
    const formula = sd
      ? '各句长度与本篇均值之差的平方求和，除以句数后开平方。'
      : m.group === '段长'
        ? '按段计次，在每段第一句标记命中。'
        : m.group === '基础' && m.name === '平均段落句数'
          ? '分子为句数，分母为有效段数。'
          : m.unit === '%'
            ? '分子除以分母，再乘以 100%。'
            : m.unit.includes('100')
              ? '次数除以分析单位总数，再乘以 100。'
              : '单位总数除以有效句数或段数。';
    panel(
      m.group + ' · ' + m.name,
      `<h2>${fmt(m.value)} ${m.unit}</h2><p>${formula} ${data.sources.length} 篇等权。${m.unit.includes('100') ? '共 ' + m.total + ' 次，分布在 ' + m.coverage + ' 篇。' : ''}</p>
 ${data.sources
   .map(
     (
       s,
       i,
     ) => `<details ${!i ? 'open' : ''}><summary>${esc(s.title)} · ${fmt(s.value)}</summary><p>分子 ${fmt(s.top)}　分母 ${s.bottom}　权重 1 / ${data.sources.length}</p>
 ${s.lines.map((l) => `<div class="piece"><small>第 ${l.para + 1} 段 · 长度 ${l.length} · ${sd ? '离差平方' : '分子贡献'} ${fmt(l.hits)}</small><p>${esc(l.text)}</p>${button('source', '定位原句', [s.id, s.version, l.segment].join(','), 'link')}</div>`).join('')}</details>`,
   )
   .join('')}`,
    );
  }
  const edited = (x) =>
    x.pairs.slice(0, 12).map((e) => `<section class="patch">${DraftMerge.delta(e, e.left, e.right)}</section>`).join('') +
    (x.pairs.length > 12 ? `<p>共 ${x.pairs.length} 处，列出前 12 处。</p>` : '');
  function reviews(r, k) {
    panel(
      r.statement,
      `<p>${summary(r)}</p><p>${r.learned || r.source === 'edit' ? '每份稿件最多一票。只看你对模型文字的表达修改，涉及事实、粘贴和整句增删的改动不计入。' : '同篇有人工复核时采用人工标注。多处判断不一致时暂计证据不足。'}</p>${
        r.reviews
          .filter((x) => !k || x.verdict === k)
          .map(
            (x) => `<div class="piece">
 <div class="spread"><h3>${esc(x.title)}</h3><div class="row">${r.held ? tag(x.sent ? '参与提取' : '用于检验') : ''}${tag(verdicts[x.verdict], x.verdict === 'support' ? 'good' : 'warn')}</div></div>
 <p>${x.manual ? (r.extracted ? '证据标注' : r.imported ? '原句标注' : '人工复核') : '本机检查'} · ${esc(x.reason)}</p>
 ${x.marks.map((m) => `<p>${button('source', verdicts[m.verdict] + ' · 定位原句', [x.id, x.version, m.segment].join(','), 'link')} ${esc(m.reason)} ${x.manual ? b('clear', '移除标注', r.rule_id + ',' + m.segment, 'compact') : ''}</p>`).join('')}
 ${x.pairs ? edited(x) : ''}
 ${!r.rule_id || x.pairs || (r.method === 'question' && !x.marks.length) ? '' : b('mark', '标注原句', r.rule_id + ',' + x.id, 'compact')}</div>`,
          )
          .join('') || '<p>该分类暂无文章。</p>'
      }`,
    );
  }
  async function compare(key, snapshot) {
    const data = await read(snapshot ? { snapshot: key } : { without: key });
    if (data.token !== view.token) throw Error('档案已变化，请刷新');
    const values = new Map(data.metrics.map((m) => [m.key, m]));
    const keys = new Set([...view.metrics, ...data.metrics].map((m) => m.key));
    const snap = view.snapshots.find((s) => s.id === key);
    panel(
      snapshot ? '当前档案与历史快照' : '预览移除 · ' + title(key),
      `<div class="note">${snapshot ? '按当前授权重算，跳过 ' + data.lost + ' 篇。回退只调整来源组合及规则，独立偏好保持现状。' : data.verified ? '与原文全量重算一致，文库没有变化。' : '校验未通过，请先核对数据。'}</div>
 <h3>文章　${view.samples.length} → ${data.samples.length} 篇</h3><p>${data.samples.map((s) => esc(s.title)).join('、')}</p>
 ${data.rules.map((r) => `<p>${esc(r.statement)} · 第 ${r.revision} 版 · ${summary(r)} ${tag(r.active ? '可用' : '未启用')}</p>`).join('')}
 ${
   snap
     ? `<p>快照中的偏好版本　${
         JSON.parse(snap.preferences)
           .map((p) => esc(p.topic) + ' v' + p.revision)
           .join('、') || '无'
       }</p>`
     : ''
 }
 <p>— 表示没有有效样本或该表达未入选。词频按每百单位计，比例按百分数计。</p><div class="comparison"><strong>指标</strong><strong>当前</strong><strong>${snapshot ? '快照' : '移除后'}</strong>
 ${[...keys]
   .map((k) => {
     const old = view.metrics.find((x) => x.key === k),
       next = values.get(k);
     return `<span>${esc(k.replace('/', ' · '))}</span><span>${fmt(old?.value ?? (view.samples.length && !k.startsWith('重复表达/') ? 0 : null))}</span><span>${fmt(next?.value ?? (data.samples.length && !k.startsWith('重复表达/') ? 0 : null))}</span>`;
   })
   .join('')}</div>
 ${snapshot ? b('restore', '回退到此组合', key, 'primary') : openDoc(key, '打开文章，调整风格用途')}`,
    );
  }
  const prefScope = (p) => ({ scope: p.scope, topic: p.topic, ...(p.scope === 'genre' ? { genre: p.target } : {}) });
  async function handle(act, v) {
    const [rid, arg] = v.split(',');
    const r = view?.rules.find((x) => x.rule_id === rid);
    const pref = view?.current[Number(v)];
    switch (act) {
      case 'tab':
        tab = v;
        await loadTab();
        render();
        break;
      case 'passages':
        for (const x of out.passages) v === 'all' ? skipped.delete(x.id) : skipped.add(x.id);
        return retick();
      case 'copy':
      case 'download':
        return take(act, 'export-text', outgoing, out, 'Codex增强版');
      case 'study-copy':
      case 'study-download':
        return take(act.slice(6), 'study-text', studying, study, '提炼风格');
      case 'articles':
        for (const x of study.articles) v === 'all' ? left.delete(x.id) : left.add(x.id);
        return restudy();
      case 'check':
        return examine();
      case 'import':
        return bring(!!v);
      case 'scene':
        return form('新建风格', input('name', '风格名称'), '创建风格', (data) => {
          tab = tabs[0];
          return save({ action: 'scene', ...data });
        });
      case 'add':
        return addPanel();
      case 'leave':
        return Shelf.members({ documents: [v], remove: [id] });
      case 'manage': {
        const p = view.profile;
        panel(
          '管理风格',
          `<form id="style-manage">${input('name', '风格名称', p.name)}${input('note', '说明（可选）', p.note)}<p>改名不影响规则、快照、偏好和已有草稿。历史记录保留当时的名称。</p>
 <div class="actions"><button class="primary">保存</button>${p.archived ? b('unarchive', '恢复风格', p.id) : b('archive', '归档…', p.id)}</div></form>`,
        );
        $('style-manage').onsubmit = (e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.target));
          run(() => change({ action: 'rename', id: p.id, revision: p.revision, ...data }, '已保存'));
        };
        return;
      }
      case 'archive': {
        const info = await api('styles/' + v + '/impact');
        return panel(
          `归档「${info.name}」？`,
          `<p>${info.members} 篇文章的归属、${info.rules} 条规则、${info.preferences} 条偏好和 ${info.snapshots} 份快照都会保留。${info.tasks} 份草稿继续使用这个风格。</p>
 <p>归档后，其他草稿、文章和提取规则的选项中不再显示它，可从「已归档」恢复。</p>
 <div class="actions">${button('close', '取消')}${b('archive-confirm', '确认归档', [v, info.revision].join(','), 'primary')}</div>`,
        );
      }
      case 'archive-confirm':
        if (rid === id) id = '';
        return change({ action: 'archive', id: rid, revision: Number(arg) }, '已归档，可随时恢复');
      case 'archived':
        return panel(
          '已归档的风格',
          archived()
            .map((p) => `<div class="spread decision"><div><strong>${esc(p.name)}</strong> <small>${p.members} 篇文章</small></div>${b('unarchive', '恢复', p.id, 'compact')}</div>`)
            .join(''),
        );
      case 'unarchive': {
        const p = state.profiles.find((x) => x.id === v);
        id = v;
        return change({ action: 'restore', id: v, revision: p.revision }, `已恢复「${p.name}」`);
      }
      case 'method':
        return panel(
          '计算方法',
          `<p>汉字逐字计，拉丁字母和数字连续串沿用原引擎分词。每个有效行是一段，只计算获准的原句。短句最多 15 个单位。</p><p>每篇先计算比例或频率，再按篇取平均。句长标准差采用总体公式。标点逐个计数，语气词等只做字面匹配。</p><p>重复表达在连续汉字中取 4–8 字片段，保留至少两篇都出现的片段，优先展示覆盖篇数多的前 12 项。</p>`,
        );
      case 'used':
        return usagePanel(r, used.list.find((x) => x.rule === v));
      case 'found':
        return reviews(found.list.find((x) => x.id === v));
      case 'adopt':
        return save({ action: 'adopt', ...sealed(v), confirm: true });
      case 'reject':
        return save({ action: 'reject', ...sealed(v) });
      case 'rewrite': {
        const x = found.list.find((x) => x.id === v);
        return rewrite('改写候选', x, (data) => save({ action: 'adopt', ...sealed(v), ...data }));
      }
      case 'undo':
        return save({ action: 'undo', decision: Number(v) });
      case 'replace':
        return save({ ...pending, replace: v.split(','), keep: true });
      case 'accept':
        return save({ ...pending, accept: true });
      case 'keep':
        return save({ ...pending, keep: true });
      case 'merge': {
        const others = view.rules.filter((x) => x !== r && x.status !== 'disabled');
        const into = others.find((x) => x.rule_id === arg) ?? others[0];
        form(
          '合并规则',
          `<p>「${esc(r.statement)}」会停用，你标注过的原句并入所选规则。合并后的规则需重新确认。</p>` +
            select('into', '合并到', Object.fromEntries(others.map((x) => [x.rule_id, `${x.topic} · ${x.statement}`])), into.rule_id) +
            input('topic', '主题', into.topic) +
            input('advice', '使用建议', into.advice),
          '合并',
          (data) => save({ action: 'merge', rule: rid, ...data }),
        );
        $('style-form').elements.into.onchange = (e) => {
          const x = others.find((x) => x.rule_id === e.target.value);
          for (const name of ['topic', 'advice']) $('style-form').elements[name].value = x[name];
        };
        return;
      }
      case 'habit':
        return habit(v);
      case 'habit-method':
        return panel(
          '判断方法',
          `<p><strong>数值。</strong>每篇文章先单独计算，再取中位数，长文章不会多占分量。引号里的内容不计入用词。</p>
 <p><strong>稳定。</strong>各篇数值接近即为稳定。5 到 9 篇时不允许例外，10 篇起允许约一成文章例外。</p>
 <p><strong>因体裁而异。</strong>有两种以上体裁各达 3 篇，而且结果相差明显，就不当作整个风格的习惯。</p>
 <p><strong>多于或少于模型初稿。</strong>对比对象是你以前生成、没有使用任何规则或范例的完整初稿，每份草稿只取最近一份，不会为此调用模型。文章须几乎全部偏向同一边，差距明显，通过秩检验和多项比较校正，并且去掉任何一篇后仍然成立。</p>
 <p>这里只描述写法。可以写成规则的，会列在「规则与反例」的“自动发现”里，由你决定是否加入。</p>`,
        );
      case 'cross':
        return panel(
          '手选参考风格',
          `<p>仅在此处查看，不改变当前统计、规则或授权。</p><div class="actions">${alternatives()
            .map((p) => b('borrow', p.name + ' · ' + p.samples.length + ' 篇', p.id))
            .join('')}</div>`,
        );
      case 'borrow': {
        const data = await read({ other: v });
        return panel('参考 · ' + data.source.name, overview(data, v));
      }
      case 'trace':
        return trace(v);
      case 'reviews':
        return reviews(r, arg);
      case 'mark': {
        const data = await read({ document: arg });
        return form(
          '复核 · ' + title(arg),
          select(
            'segment',
            '选择原句',
            Object.fromEntries(
              data.lines
                .filter((l) => r.method !== 'question' || l.ordinal === 0)
                .map((l) => [l.segment, l.text]),
            ),
          ) +
            select('verdict', '判断', verdicts, 'unknown') +
            input('reason', '判断依据') +
            '<p>同句再次标注会替换当前判断，并生成新的规则版本。</p>',
          '保存标注',
          (x) => save({ action: 'evidence', rule: rid, ...x }),
        );
      }
      case 'clear':
        return save({ action: 'evidence', rule: rid, verdict: 'clear', segment: arg });
      case 'edit':
        if (r) return rewrite('改写规则', r, (data) => save({ action: 'edit', rule: rid, statement: r.statement, ...data }));
        return form(
          '手工归纳',
          input('topic', '主题') + input('statement', '观察描述') + input('advice', '使用建议'),
          '保存候选',
          (x) => save({ action: 'create', ...x }),
        );
      case 'confirm':
      case 'disable':
        return save({
          action: 'status',
          rule: rid,
          status: act === 'confirm' ? 'confirmed' : 'disabled',
        });
      case 'log':
        return panel('偏好选择记录', logLine(view.preferences[Number(v)]));
      case 'pref':
        return form(
          v ? '修改偏好' : '记录偏好',
          (v
            ? `<p>${esc(scopeLabel(pref))} · ${esc(pref.topic)}</p>`
            : select(
                'range',
                '适用范围',
                Object.fromEntries([
                  ['style', '本风格 · ' + view.profile.name],
                  ...activeGenres().map((g) => ['genre:' + g.id, '体裁 · ' + g.name]),
                  ['global', '全局中文'],
                ]),
                genre ? 'genre:' + genre : 'style',
              ) +
              input('topic', '主题')) +
            input('advice', '写作要求', v ? pref.advice : '') +
            input('reason', '选择理由'),
          '保存偏好',
          ({ range, ...x }) =>
            save({
              action: 'preference',
              active: true,
              ...(v ? prefScope(pref) : { scope: range.split(':')[0], genre: range.split(':')[1] }),
              ...x,
            }),
        );
      case 'withdraw':
        return form('撤销 · ' + pref.topic, input('reason', '撤销理由'), '确认撤销', (x) =>
          save({
            action: 'preference',
            ...prefScope(pref),
            active: false,
            ...x,
          }),
        );
      case 'trial':
        return form(
          '仅预览本次要求',
          input('topic', '主题') + input('advice', '本次写作要求'),
          '查看优先顺序',
          async (x) => panel('本次预览', choices((await read(x)).choices) + '<p>未写入长期偏好。</p>'),
        );
      case 'snapshot':
        tab = '来源与快照';
        return save({ action: 'snapshot' });
      case 'compare':
      case 'without':
        return compare(v, act === 'compare');
      case 'restore':
        if (confirm('将按当前授权恢复来源组合和规则。是否继续？'))
          return save({ action: 'restore', snapshot: v });
        break;
      case 'reset':
        return save({ action: 'reset' });
    }
  }
  document.addEventListener('change', (e) => {
    const { passage, study: article, finding: pick } = e.target.dataset;
    if (article) {
      e.target.checked ? left.delete(article) : left.add(article);
      restudy().catch((err) => message(err.message));
    }
    if (pick) {
      e.target.checked ? picked.add(Number(pick)) : picked.delete(Number(pick));
      $('pick-count').textContent = picks();
    }
    if (e.target.id === 'study-genre') {
      const before = only;
      only = e.target.value;
      run(async () => {
        try {
          await loadTab();
        } catch (err) {
          only = before;
          throw err;
        } finally {
          render();
        }
      });
    }
    if (e.target.id === 'study-file' && e.target.files[0]) {
      const field = e.target;
      run(async () => {
        if (field.files[0].size > 2e6) throw Error('文件过大，请确认选择的是提炼结果');
        reply = $('study-reply').value = await field.files[0].text();
        field.value = '';
        await examine();
      });
    }
    if (passage) {
      e.target.checked ? skipped.delete(passage) : skipped.add(passage);
      // run() drops work while busy, and a dropped tick would leave the preview behind.
      retick().catch((err) => message(err.message));
    }
    if (e.target.id === 'style-profile')
      run(async () => {
        id = e.target.value;
        forgetReply();
        await refresh();
      });
    if (e.target.id === 'style-genre')
      run(async () => {
        genre = e.target.value;
        await refresh();
      });
  });
  // Whatever the author pasted survives a redraw, for example after opening a source.
  document.addEventListener('input', (e) => {
    if (e.target.id === 'study-reply') reply = e.target.value;
  });
  return { load, handle, render: draw };
})();
