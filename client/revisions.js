'use strict';
const Revisions = (() => {
  async function open(id, version) {
    const path = 'revisions/' + id;
    const {
      doc,
      version: v,
      versions,
      locks,
      edits,
      calls,
      run: source,
    } = await api(path + (version ? '?version=' + version : ''));
    const current = doc.current_id === v.id;
    const stamp = { revision: doc.revision, base: doc.current_id };
    const options = Object.fromEntries(
      versions.map((x) => [
        x.id,
        '第 ' +
          x.number +
          ' 版' +
          (x.id === doc.current_id ? ' · 当前' : '') +
          (x.restored_from
            ? ' · 恢复自 v' + versions.find((y) => y.id === x.restored_from).number
            : '') +
          '　' +
          new Date(x.created_at.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
      ]),
    );
    panel(
      '修订历史稿',
      `<div id="rev-work">
 <div class="spread"><h3>${esc(doc.title)}</h3>${tag(current ? '当前稿' : '只读 · 历史版本', current ? 'good' : '')}</div>
 <div class="spread">${select('version', '版本记录', options, v.id)}<div class="row" id="rev-tools"></div></div>
 <div id="rev-view"></div>
 <div class="spread"><small id="rev-status" role="status"></small><div class="row"><button id="rev-submit" type="button" class="primary">${current ? '保存新版' : '恢复为新版'}</button></div></div>
 <div id="rev-notes"></div></div>`,
    );
    const picker = $('rev-work').querySelector('select');
    picker.onchange = () => {
      const next = picker.value;
      picker.value = v.id;
      if (discard()) run(() => open(id, next));
    };
    const view = $('rev-view');
    view.innerHTML = '<textarea id="rev-text" rows="12" aria-label="修订正文"></textarea>';
    const field = $('rev-text');
    field.value = v.body;
    field.readOnly = !current || locks.length > 0;
    const tools = $('rev-tools');
    tools.insertAdjacentHTML(
      'afterend',
      `<details id="rev-export"><summary>复查与导出 · 第 ${v.number} 版</summary>
      <p>只导出所选已保存版本的正文。请先核对事实、来源与引用，风险提示可能遗漏。</p>
      <div class="row"><button data-format="check">复查所选版</button><button data-format="txt">下载 TXT</button><button data-format="md">下载 Markdown</button><button data-format="list">下载核对清单</button></div>
      <div id="rev-check"></div></details>`,
    );
    $('rev-export').onclick = (e) => {
      const format = e.target.dataset.format;
      if (!format) return;
      run(async () => {
        if (dirty) throw Error('请先保存修改或放弃编辑后再导出');
        const result = await api('writing/' + source.id + '/review?version=' + v.id);
        const checklist = [
          '第 ' + v.number + ' 版 · 待作者核实',
          '[ ] 主体、数字、时间、因果与否定',
          '[ ] 范例复用与引用许可',
          '[ ] 去除私人信息和占位符',
          ...result.lines.flatMap((line, i) => {
            const issues = [...line.markers, ...line.overlap.map((x) => '检查范例 ' + x)];
            return issues.length ? ['第 ' + (i + 1) + ' 句　' + issues.join('、')] : [];
          }),
        ].join('\n');
        $('rev-check').innerHTML = '<div class="prose">' + esc(checklist) + '</div>';
        if (format === 'check') return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(
          new Blob([format === 'list' ? checklist : result.body], {
            type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
          }),
        );
        link.download =
          'Writing-Lab-' +
          id.slice(0, 8) +
          '-v' +
          v.number +
          (format === 'list' ? '-checklist.txt' : '.' + format);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      });
    };
    let pasted = false;
    $('rev-work').addEventListener('beforeinput', (e) => {
      if (['insertFromPaste', 'insertFromDrop', 'insertFromYank'].includes(e.inputType)) pasted = true;
    });
    $('rev-work').addEventListener('paste', () => {
      pasted = true;
    });
    showFeedback({ doc, edits, current, path, version: v.id, reopen: () => open(id, v.id) });
    if (calls.length) {
      const states = {
        running: '等待响应',
        failed: '失败',
        cancelled: '已取消或拒绝',
        pending: '待采纳',
        applied: '已采纳',
        expired: '过期',
        interrupted: '中断',
      };
      $('rev-work').insertAdjacentHTML(
        'beforeend',
        `<details id="rev-calls"><summary>本篇局部请求 · ${calls.length} 次</summary>
        ${calls
          .map(
            (
              c,
            ) => `<div class="piece"><div class="spread">${tag(states[c.state])}<small>${esc(c.created)} UTC</small></div>
        <p>第 ${c.base} 版${c.output ? ' → 第 ' + c.output + ' 版 · 采纳 ' + c.accepted + ' 处' : ''}　${esc(c.provider)} · ${esc(c.returned_model || c.model)}</p>
        <small>输入 / 输出 token　${c.usage?.input ?? '未知'} / ${c.usage?.output ?? '未知'}</small></div>`,
          )
          .join('')}</details>`,
      );
    }
    if (versions.length > 1) {
      tools.innerHTML = '<button type="button" id="rev-compare">比较版本</button>';
      $('rev-compare').onclick = () => {
        const target = $('rev-diff');
        if (target) {
          target.remove();
          return;
        }
        const prev = versions.find((x) => x.id !== v.id);
        view.insertAdjacentHTML(
          'beforebegin',
          `<div id="rev-diff"><div class="grid">${select('from', '从', options, v.parent_id || v.id)}${select('to', '到', options, v.parent_id ? v.id : prev.id)}</div><div id="rev-delta"></div></div>`,
        );
        const compare = () =>
          run(async () => {
            const [from, to] = [...$('rev-diff').querySelectorAll('select')].map((el) => el.value);
            if (from === to) {
              $('rev-delta').textContent = '请选择两个不同版本';
              return;
            }
            const { coarse, pieces } = await api(path + '/diff', { from, to });
            if (!$('rev-delta')) return;
            const column = (kind, el, label) =>
              `<section><strong>${label}</strong><div class="prose">${pieces
                .map((p) =>
                  p.kind === 'same'
                    ? esc(p.text)
                    : p.kind === kind
                      ? `<${el} class="${p.move ? 'moved' : ''}">${esc(p.text)}</${el}>`
                      : '',
                )
                .join('')}</div></section>`;
            $('rev-delta').innerHTML =
              `<small>删除有划线 · 绿色为新增 · 蓝色为可能移动${coarse ? ' · 长文按段展示' : ''}</small>
              <div class="grid">${column('remove', 'del', '修改前')}${column('add', 'ins', '修改后')}</div>`;
          });
        $('rev-diff').onchange = compare;
        compare();
      };
    }
    const note = $('rev-status');
    note.textContent = current
      ? '保存会增加版本，外检结果按版登记。'
      : '恢复将追加一版，已有记录会保留。';
    const submit = $('rev-submit');
    const zone = document.createElement('div');
    view.after(zone);
    let fragment;
    const changed = () => {
      dirty = true;
      note.textContent = '尚未保存';
    };
    field.oninput = changed;
    if (current) {
      submit.hidden = !!locks.length;
      const rawIndex = (offset) => {
        let n = 0;
        for (let i = 0; i < offset; i++) {
          if (v.body.slice(n, n + 2) === '\r\n') n++;
          n++;
        }
        return n;
      };
      function selection() {
        if (dirty) throw Error('请先保存当前修改');
        return { start: rawIndex(field.selectionStart), end: rawIndex(field.selectionEnd) };
      }
      view.insertAdjacentHTML(
        'beforebegin',
        `<div class="row rev-bar"><button id="rev-lock">锁定选区</button><button id="rev-part">修改选区</button><small>${locks.length ? '已锁 ' + locks.length + ' 处 · 请选择文字局部修改' : '拖选文字可局部修改或锁定'}</small></div>`,
      );
      const toggle = (data) =>
        run(async () => {
          if (dirty) throw Error('请先保存当前修改');
          await api(path, { ...stamp, ...data });
          await open(id);
        });
      $('rev-lock').onclick = () =>
        run(async () => {
          await api(path, { ...stamp, action: 'lock', ...selection() });
          await open(id);
        });
      locks.forEach((l, i) => {
        const row = document.createElement('div');
        row.className = 'spread rev-lock';
        row.innerHTML = `<span>已锁 ${i + 1}　${esc(v.body.slice(l.start, l.end))}</span><button class="link">解锁</button>`;
        row.querySelector('button').onclick = () => toggle({ action: 'unlock', ...l });
        view.append(row);
      });
      $('rev-part').onclick = () =>
        run(async () => {
          const selected = selection();
          const { slots } = await api(path, { ...stamp, ...selected, action: 'slots' });
          fragment = selected;
          field.readOnly = true;
          submit.hidden = false;
          zone.innerHTML =
            slots.map((s) => `<label>可改片段 ${s.id}<textarea rows="3"></textarea></label>`).join('') +
            '<button id="rev-back">退出选区</button>';
          zone.querySelectorAll('textarea').forEach((el, i) => {
            el.value = slots[i].text;
            el.oninput = changed;
          });
          $('rev-back').onclick = () => {
            if (discard()) run(() => open(id));
          };
          zone.querySelector('textarea').focus();
        });
      $('rev-part').insertAdjacentHTML('afterend', '<button id="rev-model">模型修订选区</button>');
      const gap = field.value.indexOf('【补写】');
      if (gap !== -1) {
        $('rev-model').insertAdjacentHTML('afterend', '<button id="rev-gap">选中下一处空缺</button>');
        $('rev-gap').onclick = () => {
          field.focus();
          field.setSelectionRange(gap, gap + 4);
          note.textContent = '已选空缺，请点击修改选区或模型修订选区。';
        };
      }
      $('rev-model').onclick = () =>
        run(async () => {
          const range = selection();
          const { slots } = await api(path, { ...stamp, ...range, action: 'slots' });
          panel(
            '局部修订',
            `<div class="prose">${slots.map((s) => esc(s.id + '　' + s.text)).join('<br>')}</div>
          <p>仅发送以上可改片段、修改要求和手填参考。其他正文和任务资料默认留在本机。</p>
          <form id="rev-request"><label>修改要求<textarea name="instruction" rows="3" required maxlength="2000">${slots.every((x) => x.text === '【补写】') ? '按只读参考补写空缺，不重复关键句。缺少事实请保留【待核实】。' : ''}</textarea></label>
          <label>只读参考（可选）<textarea name="context" rows="3" maxlength="4000"></textarea></label>
          <div class="actions"><button type="button" id="rev-return">返回编辑</button><button class="primary">预览局部请求</button></div></form>`,
          );
          $('rev-return').onclick = () => {
            if (discard()) run(() => open(id));
          };
          $('rev-request').onsubmit = (e) => {
            e.preventDefault();
            const form = Object.fromEntries(new FormData(e.target));
            run(async () => {
              const p = await api(path + '/preview', { ...stamp, ...range, ...form });
              await modelPreview(p, () => open(id), reload);
            });
          };
        });
    }
    async function reload(result) {
      dirty = false;
      await refresh();
      await open(id, result.version);
      $('rev-status').textContent = '已保存到本机 · 第 ' + (versions.length + 1) + ' 版';
    }
    $('rev-submit').onclick = () =>
      run(async () => {
        if (!current && !confirm('将第 ' + v.number + ' 版追加为当前稿？已有版本会保留。')) return;
        await reload(
          await api(path, {
            ...stamp,
            pasted,
            ...(fragment
              ? {
                  action: 'patch',
                  ...fragment,
                  values: [...zone.querySelectorAll('textarea')].map((el) => el.value),
                  textarea: true,
                }
              : current
                ? { action: 'edit', body: field.value, textarea: true }
                : { action: 'restore', version: v.id }),
          }),
        );
      });
  }
  function showFeedback({ doc, edits, current, path, version, reopen }) {
    if (!edits.length) return;
    const actors = {
      author: '本人编辑',
      paste: '含粘贴 · 待核实',
      model: '模型建议',
      restore: '恢复版本',
    };
    const kinds = {
      fact: '事实待核对',
      wording: '措辞变化',
      delete: '删除',
      move: '可能移动',
      unknown: '待核对',
      format: '格式变化',
      restore: '恢复',
    };
    const decisions = {
      preference: '已确认偏好',
      disable: '已撤回',
      fact: '已核实',
      once: '仅本次',
      ignore: '已忽略',
      superseded: '已有后续版本',
    };
    const notes = $('rev-notes');
    notes.innerHTML = `<details><summary>编辑反馈 · ${edits.length} 处变动</summary>
      <small>仅对当前版的本人修改提供候选。数字、角色和否定词需核实。含粘贴的保存整次保留为待核实，建议分次保存。保存下一版后未确认项失效。</small>
      ${edits
        .map((e, i) => {
          const eligible =
            current &&
            e.actor === 'author' &&
            e.decision === 'pending' &&
            ['wording', 'delete', 'fact'].includes(e.kind);
          return `<section class="piece"><div class="row">${tag(actors[e.actor])}${tag(kinds[e.kind], e.kind === 'fact' ? 'warn' : 'good')}${esc(decisions[e.decision])} ${esc(e.topic)}</div>
          <p><del>${esc(e.before)}</del> <ins>${esc(e.after)}</ins></p>
          <div class="row" data-index="${i}">${
            eligible
              ? `${e.kind !== 'fact' ? '<button data-choice="preference">确认写作偏好</button>' : ''}${e.kind !== 'delete' ? '<button data-choice="fact">核实事实</button>' : ''}
          <button data-choice="once">仅本次</button><button data-choice="ignore">忽略</button>`
              : e.decision === 'preference'
                ? '<button data-choice="disable">撤回偏好</button>'
                : ''
          }</div></section>`;
        })
        .join('')}</details>`;
    notes.onclick = (e) => {
      const decision = e.target.dataset.choice;
      if (!decision) return;
      const edit = edits[Number(e.target.parentElement.dataset.index)];
      const save = (extra) =>
        run(async () => {
          await api(path + '/feedback', { revision: doc.revision, event: edit.id, decision, ...extra });
          dirty = false;
          await refresh();
          await reopen();
          $('rev-notes').querySelector('details').open = true;
        });
      if (dirty) {
        message('请先保存正文');
        return;
      }
      if (!['fact', 'preference'].includes(decision)) {
        save({});
        return;
      }
      const pref = decision === 'preference';
      const materials = Object.fromEntries([
        ['', '新增独立自述'],
        ...state.materials.filter((x) => x.available).map((m) => [m.id, m.statement]),
      ]);
      // Styles may mix genres, so the author names the scope instead of having it derived.
      const ranges = pref && {
        '': '请选择…',
        ...Object.fromEntries([
          ...activeGenres().map((g) => ['genre:' + g.id, '体裁 · ' + g.name]),
          ...state.profiles
            .filter((p) => p.language === 'zh-CN' && !p.archived)
            .map((p) => ['style:' + p.id, '风格 · ' + p.name]),
          ['global', '全部中文写作'],
        ]),
      };
      panel(
        pref ? '确认写作偏好' : '核实事实',
        `<div class="note"><del>${esc(edit.before)}</del>　<ins>${esc(edit.after)}</ins></div>
        <form id="rev-feedback">${pref ? select('range', '适用范围', ranges, doc.genre_id && ranges['genre:' + doc.genre_id] ? 'genre:' + doc.genre_id : '') + input('topic', '偏好名称') + input('advice', '下次写作时的要求') : select('material', '关联已核实素材', materials, '') + input('statement', '新增时填写已核实的完整事实')}
        <p>保存为独立${pref ? '写作偏好，只在所选范围内生效' : '个人事实'}，恢复旧版或删除原稿后仍会保留。可在${pref ? '写作风格' : '个人素材'}中管理。</p>
        <label><input type="checkbox" required>我已核对并确认以上内容</label><div class="actions"><button type="button" id="rev-return">返回编辑</button><button class="primary">确认保存</button></div></form>`,
      );
      $('rev-return').onclick = () => {
        if (discard()) run(reopen);
      };
      $('rev-feedback').onsubmit = (ev) => {
        ev.preventDefault();
        const { range, ...values } = Object.fromEntries(new FormData(ev.target));
        const [scope, target] = (range ?? '').split(':');
        save({ ...values, ...(pref ? { scope, target } : {}), confirm: true });
      };
      if (pref) $('rev-feedback').elements.namedItem('range').required = true;
    };
  }
  async function modelPreview(p, back, reload) {
    const { ticket } = p;
    const call = (method, extra = {}) => api('revisions/model/' + method, { ticket, ...extra });
    const reject = () =>
      run(async () => {
        await call('cancel');
        await back();
      });
    panel(
      '确认局部请求',
      `<p>${esc(p.provider)} · ${esc(p.baseUrl)} · 输出上限 ${p.request.max_tokens} token</p><div class="request-preview"><pre>${esc(JSON.stringify(p.request, null, 2))}</pre></div>
      ${p.configured ? '<label><input type="checkbox" id="rev-consent">仅授权这一次局部修订，可能产生费用。取消无法收回已发内容。</label>' : '请先配置模型密钥。'}
      <div class="actions"><button id="rev-reject">取消外发</button>${p.configured ? '<button class="primary" id="rev-send">发送局部请求</button>' : ''}</div>`,
    );
    $('rev-reject').onclick = reject;
    if (!p.configured) return;
    $('rev-send').onclick = () =>
      run(async () => {
        if (!$('rev-consent').checked) throw Error('请先确认本次授权');
        panel(
          '正在等待局部建议',
          '<p>不会自动重试。已发送的请求可能计费。</p><button id="rev-stop">取消请求</button>',
        );
        $('rev-stop').onclick = () => call('cancel').catch((e) => message(e.message));
        let reply;
        try {
          reply = await call('send', { confirm: true });
        } catch (e) {
          await back();
          throw e;
        }
        panel(
          '核对局部建议',
          `<p>勾选要采纳的片段。未勾选部分保留原文。输出 token　${reply.usage?.output ?? '未知'}</p>
        ${reply.edits.map((x) => `<section class="card"><label><input type="checkbox" name="take" value="${x.id}">采纳 ${x.id}</label><div class="prose"><del>${esc(x.before)}</del><br><ins>${esc(x.after || '删除此片段')}</ins></div></section>`).join('')}
        <div class="actions"><button id="rev-reject">全部拒绝</button><button class="primary" id="rev-apply">采纳并保存</button></div>`,
        );
        $('rev-reject').onclick = reject;
        $('rev-apply').onclick = () =>
          run(async () => {
            const accepted = [...document.querySelectorAll('[name=take]:checked')].map((x) => x.value);
            if (
              reply.edits.some((x) => !x.after && accepted.includes(x.id)) &&
              !confirm('所选建议将删除文字，继续？')
            )
              return;
            await reload(await call('apply', { accepted }));
          });
      });
  }
  return { open };
})();
