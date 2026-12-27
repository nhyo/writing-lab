'use strict';
const Baseline = (() => {
  const cohorts = {
    original: '独立原稿',
    plain: '普通生成',
    example: '仅范文',
    profile: '仅档案',
    combined: '范文加档案',
    edited: '人工修订',
    unknown: '待分组',
  };
  const labels = ['Human', 'AI Polished', 'Mixed', 'AI', '其他'];
  let items = [],
    batch = '',
    group = '',
    environment = '',
    language = '',
    scope = 'all',
    keyword = '';
  const b = (act, label, v, cls = 'compact') => button('check-' + act, label, v, cls);
  const source = (d) =>
    button('source', d.title + ' · 第 ' + d.number + ' 版', [d.document, d.version].join(','), 'link');
  const confidence = (x) => (x?.confidence == null ? '未提供' : x.confidence + '%');
  const envKey = (x) => JSON.stringify([x.tool_version, x.mode]);
  const name = (d) => (!d.cohort || (d.cohort === 'original' && !d.canOriginal) ? 'unknown' : d.cohort);
  const load = async () => {
    items = await api('baseline');
  };
  function dashboard() {
    const environments = new Map(
      items.flatMap((d) => d.history.map((x) => [envKey(x), x.tool_version + ' / ' + x.mode])),
    );
    if (!environments.has(environment)) environment = '';
    const batches = [...new Set(items.map((d) => d.batch).filter(Boolean))];
    if (!batches.includes(batch)) batch = '';
    return (
      heading(
        '手工记录 GPTZero 全文结果。检测标签不会改变文章来源。',
        b('add', '＋ 录入检测', '', 'primary'),
      ) +
      `<div class="tools check-tools">${select('scope', '稿件范围', { all: '当前稿与已登记旧版', current: '仅当前版本', listed: '已加入基线', every: '全部版本' }, scope)}
 ${select('batch', '实验批次', Object.fromEntries([['', '全部批次'], ...batches.map((x) => [x, x])]), batch)}
 ${select('group', '创作过程', { '': '全部组别', ...cohorts }, group)}
 ${select('language', '稿件语言', { '': '全部语言', ...languages }, language)}
 ${select('environment', '版本 / 模式', Object.fromEntries([['', '全部检测环境'], ...environments]), environment)}
 <label>查找稿件<input type="search" name="keyword" value="${esc(keyword)}" placeholder="标题或体裁"></label></div>
 <div id="check-content">${content()}</div>`
    );
  }
  function content() {
    const selected = items
      .filter(
        (d) =>
          (scope === 'every' ||
            (scope === 'current' && d.current) ||
            (scope === 'listed' && d.cohort) ||
            (scope === 'all' && (d.current || d.cohort))) &&
          (!batch || batch === d.batch) &&
          (!language || language === d.language) &&
          (!group || name(d) === group) &&
          (d.title + ' ' + d.genre).toLowerCase().includes(keyword.toLowerCase()),
      )
      .map((d) =>
        environment ? { ...d, latest: d.history.find((x) => envKey(x) === environment) } : d,
      );
    const checked = selected.filter((x) => x.latest);
    const mixed = new Set(checked.map((x) => envKey(x.latest))).size > 1;
    const groups = Object.keys(cohorts)
      .map((k) => [k, selected.filter((x) => name(x) === k)])
      .filter(([, list]) => list.length);
    const count = (list, l) => list.filter((d) => (d.latest?.label ?? '未检测') === l).length;
    const bins = [...labels, '未检测'];
    return `<section class="card checks"><div class="spread"><h2>检测覆盖</h2>${tag('GPTZero · 手工登记', 'good')}</div>
 <div class="coverage"><div><strong>${checked.length} / ${selected.length}</strong><p>已检测版本 · ${selected.length - checked.length} 份未检测</p></div>
 <div class="row">${labels.map((l) => `<div><small>${l}</small><h3>${count(checked, l)} <small>${checked.length ? ((count(checked, l) * 100) / checked.length).toFixed(1) + '%' : '—'}</small></h3></div>`).join('')}</div></div>
 <progress aria-label="已检测版本占比" max="${selected.length || 1}" value="${checked.length}"></progress>
 <p>比例以已检测版本为分母。每版取所选环境下最新的一条，同日取最后录入的一条。置信度表示全文分类结果，不能换算为 AI 字数。</p>
 ${mixed ? '<div class="note">当前结果来自多个检测环境。建议选择相同版本和模式再比较。</div>' : ''}
 ${environment ? '<p>“未检测”仅指所选环境下没有记录，历史中仍可查看其他环境。</p>' : ''}
 ${groups.length ? `<div class="check-table"><table><thead><tr><th>创作过程</th>${bins.map((l) => `<th>${l}</th>`).join('')}<th>总数</th></tr></thead><tbody>${groups.map(([k, list]) => `<tr><th>${cohorts[k]}</th>${bins.map((l) => `<td>${count(list, l)}</td>`).join('')}<td>${list.length}</td></tr>`).join('')}</tbody></table></div>` : ''}</section>
 <h2>稿件与记录</h2>
 ${
   selected.length
     ? `<div class="list check-list">${selected
         .map(
           (
             d,
           ) => `<article class="entry"><div class="body">${source(d)}<div class="badges">${tag(cohorts[name(d)])}${tag(origins[d.origin])}${tag(d.genre)}${d.batch ? tag(d.batch, 'good') : ''}<small>${languages[d.language]} · ${d.size} 字符 ${d.current ? '' : '· 旧版'}</small></div></div>
 <div>${d.latest ? `<strong>${d.latest.label}</strong> · ${confidence(d.latest)}<br><small>${d.latest.checked_on} · ${esc(d.latest.tool_version)} / ${esc(d.latest.mode)}</small>` : tag('未检测', 'warn')}</div>
 <div class="actions">${b('group', '分组', d.version)}${b('log', '录入结果', d.version)}${d.history.length ? b('history', '历史 · ' + d.history.length, d.version) : ''}</div></article>`,
         )
         .join('')}</div>`
     : empty(
         '没有符合条件的稿件',
         '可调整筛选条件，或先添加已有文章。',
         button('new', '添加文章', '', 'primary'),
       )
 }`;
  }
  document.addEventListener('input', (e) => {
    if (!e.target.closest('.check-tools')) return;
    const values = Object.fromEntries(
      [...document.querySelectorAll('.check-tools [name]')].map((x) => [x.name, x.value]),
    );
    ({ scope, batch, group, keyword, environment, language } = values);
    $('check-content').innerHTML = content();
  });
  async function write(d, data) {
    await api('baseline', { version: d.version, revision: d.revision ?? 0, ...data });
    modal.close();
    await refresh();
    message('已更新本机检测基线');
  }
  function edit(d, log) {
    const options = { ...cohorts };
    if (!d.canOriginal) delete options.original;
    const today = new Date();
    const date = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 10);
    panel(
      log ? '录入 GPTZero 检测' : '设置对照组',
      `<p>${esc(d.title)} · 第 ${d.number} 版 · ${languages[d.language]} · ${esc(d.genre)} · ${d.size} 字符</p>
 <form id="check-form"><div class="grid">${select('cohort', '创作过程', options, name(d))}${input('batch', '实验批次（选填）', d.batch ?? batch)}</div>
 ${
   log
     ? `<div class="grid"><label>检测日期<input type="date" name="date" required max="${date}" value="${date}"></label>${input('toolVersion', 'GPTZero 版本（未知可留空）')}${input('mode', '检测模式（未知可留空）')}${select('label', '全文标签', Object.fromEntries(['', ...labels].map((x) => [x, x || '请选择报告中的标签'])), '')}<label>分类置信度（%）<input type="number" min="0" max="100" step="any" name="confidence" placeholder="未知可留空"></label>${input('note', '备注或其他标签原文')}</div>
 <p>请按实际报告填写。保存只写入本机，系统不会向 GPTZero 发送正文。</p>`
     : '<p>可在检测前分组，未录入的版本会计入未检测。</p>'
 }
 <div class="actions"><button class="primary">${log ? '保存检测记录' : '保存分组'}</button>${!log && d.cohort && !d.history.length ? b('unlist', '移出基线', d.version) : ''}</div></form>`,
    );
    const f = $('check-form');
    if (log) f.elements.namedItem('label').required = true;
    f.onsubmit = (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(f));
      run(() =>
        write(d, {
          ...data,
          action: log ? 'log' : 'group',
          confidence: data.confidence ? Number(data.confidence) : null,
        }),
      );
    };
  }
  async function handle(act, v) {
    if (act === 'add') {
      if (!items.length) return message('请先添加稿件');
      panel(
        '选择检测版本',
        select(
          'pick',
          '稿件',
          Object.fromEntries(
            items.map((d) => [d.version, d.title + ' · 第 ' + d.number + ' 版 · ' + d.size + ' 字符']),
          ),
        ) + b('pick', '继续', '', 'primary'),
      );
      return;
    }
    if (act === 'pick') v = modal.querySelector('[name=pick]').value;
    if (page !== 'baseline') await load();
    const [version, id] = v.split(',');
    const d = items.find((x) => x.version === version);
    if (!d) throw Error('稿件已变化，请刷新');
    if (act === 'history')
      return panel(
        'GPTZero 检测历史',
        source(d) +
          d.history
            .map(
              (
                x,
              ) => `<div class="piece"><div class="spread"><h3>${x.checked_on} · ${x.label} · ${confidence(x)}</h3>${b('remove', '移除记录', version + ',' + x.id)}</div>
 <p>工具版本 ${esc(x.tool_version)} · 模式 ${esc(x.mode)} · ${languages[x.language]} · ${esc(x.genre)}</p><p>${esc(x.note)}</p></div>`,
            )
            .join(''),
      );
    if (act === 'remove' || act === 'unlist') {
      if (confirm('确认移除这项记录？正文会保留。')) await write(d, { action: act, id });
      return;
    }
    edit(d, act !== 'group');
  }
  return { load, dashboard, handle };
})();
