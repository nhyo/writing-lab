'use strict';
const DraftMerge = (() => {
  const request = (data) => api('writing/merge', data);
  const marked = (text) => esc(text).replaceAll('\n', '<span class="merge-break">↵</span>\n');
  function delta(p, left = '', right = '') {
    return `<div class="patch-text">
      ${p.before ? `<div class="minus"><b>−</b><div>${esc(left)}<del>${marked(p.before)}</del>${esc(right)}</div></div>` : ''}
      ${p.after ? `<div class="plus"><b>+</b><div>${esc(left)}<ins>${marked(p.after)}</ins>${esc(right)}</div></div>` : ''}
    </div>`;
  }
  function change(p, i, body, line) {
    const end = p.at + p.before.length;
    const left = body
      .slice(Math.max(0, p.at - 48), p.at)
      .split('\n')
      .pop();
    const right = body.slice(end, end + 48).split('\n')[0];
    const kind = !p.before ? '新增' : !p.after ? '删除' : '替换';
    return `<section class="patch">
      <div class="spread"><strong>第 ${line} 行 · ${kind}</strong><div class="row">
      <label><input type="radio" name="patch-${i}" checked>保留原文</label>
      <label><input type="radio" name="patch-${i}" value="${i}" class="accept-patch">接受${kind}</label></div></div>
      ${delta(p, left, right)}</section>`;
  }
  async function review(info, runId, done, append = false) {
    const target = $('merge-review');
    const base = { ...info, run: runId, append };
    const { patches, token, body, coarse, local } = await request({ ...base, action: 'preview' });
    let line = 1,
      cursor = 0;
    const cards = patches.map((p, i) => {
      for (; cursor < p.at; cursor++) if (body[cursor] === '\n') line++;
      return change(p, i, body, line);
    });
    target.innerHTML = `<section class="card merge-card">
      <div class="spread"><h2>合并到正文 · ${patches.length} 处差异</h2>
      <div class="row">${!local && body ? `<button id="merge-mode">${append ? '逐处对比' : '改为文末追加'}</button>` : ''}
      <button id="skip-merge">全部保留原文</button></div></div>
      <p>${patches.length ? '红色为拟删除内容，绿色为拟加入内容。只有选中并确认的改动才会写入正文。' : '内容相同，正文无需改动。'}</p>
      ${coarse ? '<div class="note">文字差异较大，部分改动按整块展示。请仔细核对替换范围。</div>' : ''}
      ${cards.join('')}
      <details><summary>预览合并后的正文</summary><div id="merged-preview" class="prose"></div></details>
      <div class="spread"><small id="merge-count" role="status"></small><button class="primary" id="accept-merge" disabled>合并所选改动</button></div>
    </section>`;
    if ($('merge-mode'))
      $('merge-mode').onclick = () => run(() => review(info, runId, done, !append));
    $('skip-merge').onclick = () => run(() => done('已保留原文，建议仍可从写作历史查看'));
    const selected = () =>
      Array.from(target.querySelectorAll('.accept-patch:checked'), (el) => Number(el.value));
    function update() {
      const chosen = new Set(selected());
      $('accept-merge').disabled = !chosen.size;
      $('merge-count').textContent =
        '接受 ' + chosen.size + ' 处 · 保留原文 ' + (patches.length - chosen.size) + ' 处';
      let at = 0;
      const text = [];
      patches.forEach((p, i) => {
        if (!chosen.has(i)) return;
        text.push(body.slice(at, p.at), p.after);
        at = p.at + p.before.length;
      });
      $('merged-preview').textContent = text.join('') + body.slice(at);
    }
    target.onchange = update;
    update();
    $('accept-merge').onclick = () =>
      run(async () => {
        await request({ ...base, action: 'apply', token, selected: selected() });
        await done('已写入正文，可在「合并记录」查看或撤销');
      });
    target.scrollIntoView({ block: 'start' });
  }
  async function replace(info, saved, manual) {
    const base = { ...info, mode: 'style' };
    const heading = manual ? '查找替换' : '风格替换';
    let cursor = 0, skipped = 0, replaced = 0;
    async function preview() {
      const result = await request({ ...base, action: 'preview' });
      let index = result.patches.findIndex((p) => p.at >= cursor);
      function show() {
        const { body, patches, token, summary } = result;
        const p = patches[index];
        const count = '已替换 ' + replaced + ' 处 · 已跳过 ' + skipped + ' 处';
        if (!p) {
          panel(heading, `<p>${esc(summary)}</p><p role="status">${skipped || replaced ? count + '，已到文末。' : manual ? '没有找到匹配的文字。' : '没有找到有足够样本支持的替换，正文未改动。'}</p>
            ${replaced ? '<p>改动已保存，可在「合并记录」查看并撤销最近一次操作。</p>' : ''}`);
          return;
        }
        const left = body.slice(0, p.at);
        const end = p.at + p.before.length;
        const remaining = patches.length - index;
        const context = (x) => delta(x, body.slice(Math.max(0, x.at - 64), x.at), body.slice(x.at + x.before.length, x.at + x.before.length + 64));
        $('draft-body').setSelectionRange(p.at, end);
        panel(heading, `<small>${esc(summary)} · 仅在本机处理</small>
          <div class="patch"><div class="spread"><strong>第 ${left.split('\n').length} 行 · 还剩 ${remaining} 处</strong><small>${esc(p.reason)}</small></div>${context(p)}</div>
          <div class="spread"><small role="status">${count}</small><div class="row">
            <button id="skip-style">跳过</button><button id="replace-style" class="primary">替换</button>
            <button id="replace-rest">全部替换（${remaining}）</button></div></div>
          <p>替换后立即保存并定位下一处。全部替换仅处理当前及后续位置，已跳过的原文会保留。</p>
          <details id="style-rest"><summary>预览剩余全部差异</summary><div></div></details>`);
        const rest = $('style-rest');
        rest.ontoggle = () => {
          if (rest.open && !rest.lastElementChild.childElementCount)
            rest.lastElementChild.innerHTML = patches.slice(index).map((x) => '<div class="patch">' + context(x) + '</div>').join('');
        };
        $('skip-style').onclick = () => run(() => {
          skipped++;
          index++;
          show();
        });
        const accept = (all) => run(async () => {
          const selected = Array.from({ length: all ? remaining : 1 }, (_, i) => index + i);
          const updated = await request({ ...base, action: 'apply', token, selected });
          base.edit = updated.edit;
          replaced += selected.length;
          saved(updated);
          if (all || remaining === 1) {
            index = patches.length;
            return show();
          }
          cursor = p.at + p.after.length;
          if (manual) base.start = cursor;
          panel(heading, '<p>已保存，正在定位下一处…</p>');
          await preview();
        });
        $('replace-style').onclick = () => accept(false);
        $('replace-rest').onclick = () => accept(true);
      }
      show();
    }
    if (!manual) return preview();
    const field = $('draft-body');
    const selection = field.value.slice(field.selectionStart, field.selectionEnd);
    panel(heading, `<label>查找<input id="find-text" maxlength="200"></label>
      <label>替换为<input id="new-text" maxlength="200" placeholder="留空将删除匹配文字"></label>
      <p>全文精确匹配，区分大小写，包含引文和代码。预览不会修改正文。</p>
      <button id="find-preview" class="primary">预览差异</button>`);
    if (selection.length <= 200 && !selection.includes('\n')) $('find-text').value = selection;
    $('find-text').focus();
    $('find-preview').onclick = () => run(() => {
      base.find = $('find-text').value;
      base.replacement = $('new-text').value;
      return preview();
    });
  }
  async function log(info, done) {
    const records = await request({ ...info, action: 'log' });
    panel(
      '合并记录',
      records
        .map(
          (r, i) => `<details ${i ? '' : 'open'}>
      <summary>${esc(new Date(r.created.replace(' ', 'T') + 'Z').toLocaleString('zh-CN'))} · ${r.patches.length} 处${r.undone ? ' · 已撤销' : ''}</summary>
      ${r.patches.map((p) => delta(p)).join('')}
      ${r.canUndo ? `<button id="undo-merge" value="${r.edit}">撤销这次合并</button>` : r.undone ? '' : '<p>正文已有后续修改，为保留新内容，不能直接撤销。</p>'}
      </details>`,
        )
        .join('') || '<p>暂无已合并的改动。</p>',
    );
    const undo = $('undo-merge');
    if (undo)
      undo.onclick = () =>
        run(async () => {
          await request({ ...info, action: 'undo', edit: Number(undo.value) });
          modal.close();
          await done('已恢复合并前的正文');
        });
  }
  const kinds = {
    fact: '可能涉及事实',
    wording: '表达',
    delete: '删除',
    move: '移动',
    format: '格式',
    paste: '粘贴内容',
    unknown: '差异较大',
  };
  const quiet = ['fact', 'move', 'format', 'paste', 'unknown'];
  const listed = (edits) =>
    edits
      .map((e) => `<section class="patch">${tag(kinds[e.kind], quiet.includes(e.kind) ? '' : 'good')}${delta(e, e.left, e.right)}</section>`)
      .join('') || '<p>模型文字没有改动。</p>';
  // What the author changed in text that came from a model.
  async function edits(id) {
    const path = 'writing/' + id + '/edits';
    const v = await api(path);
    const kept = v.rounds.length || v.open;
    panel(
      '我的修改',
      `<label class="check"><input type="checkbox" id="record-edits" ${v.record ? 'checked' : ''}> 记录我对模型文字的修改</label>
      <p>只比较合并进正文的模型文字，不含你自己写的部分和导入的成稿。记录仅保存在本机。同一种改法在多份稿件中重复出现后，「写作风格」会提出候选规则，由你确认。关闭后，所有草稿都不再记录新的修改。</p>
      ${v.open?.reviewed ? '<p>整理后没有新的改动。</p>' : v.open ? `<h3>本次修改 · ${v.open.edits.length} 处</h3>${listed(v.open.edits)}
      <div class="actions"><button class="primary" id="finish-edits">整理本次修改</button></div><small>这篇改完后再整理。没有改动也可以整理，表示你接受模型的写法。</small>` : v.rounds.length ? '' : `<p>${v.record ? '这篇草稿还没有合并过模型文字。' : '记录已关闭。'}</p>`}
      ${v.rounds
        .map(
          (r) => `<details><summary>${esc(new Date(r.created.replace(' ', 'T') + 'Z').toLocaleString('zh-CN'))} · 已整理 ${r.edits.length} 处</summary>${listed(r.edits)}</details>`,
        )
        .join('')}
      ${kept ? '<div class="actions"><button class="link" id="clear-edits">删除这篇草稿的修改记录</button></div>' : ''}`,
    );
    $('record-edits').onchange = (e) =>
      run(async () => {
        await api('writing/recording', { record: e.target.checked });
        await edits(id);
      });
    if ($('finish-edits'))
      $('finish-edits').onclick = () =>
        run(async () => {
          await api(path, { action: 'finish', edit: v.edit });
          await edits(id);
        });
    if ($('clear-edits'))
      $('clear-edits').onclick = () =>
        run(async () => {
          if (!confirm('删除这篇草稿的全部修改记录？正文不受影响，记录无法恢复。')) return;
          await api(path, { action: 'clear', confirm: true, edit: v.edit });
          await edits(id);
        });
  }
  return { review, replace, log, edits, delta };
})();
