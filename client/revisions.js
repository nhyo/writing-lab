'use strict';
const Revisions = (() => {
  async function open(id, version) {
    const path = 'revisions/' + id;
    const {
      doc,
      version: v,
      versions,
      locks,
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
          new Date(x.created_at.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', { hour12: false }),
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
            $('rev-delta').innerHTML =
              `<small>删除有划线 · 绿色为新增 · 蓝色为可能移动${coarse ? ' · 长文按段展示' : ''}</small><div class="prose">${pieces
                .map((p) => {
                  const el = { same: 'span', add: 'ins', remove: 'del' }[p.kind];
                  return `<${el} class="${p.move ? 'moved' : ''}">${esc(p.text)}</${el}>`;
                })
                .join('')}</div>`;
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
      $('rev-model').onclick = () =>
        run(async () => {
          const range = selection();
          const { slots } = await api(path, { ...stamp, ...range, action: 'slots' });
          panel(
            '局部修订',
            `<div class="prose">${slots.map((s) => esc(s.id + '　' + s.text)).join('<br>')}</div>
          <p>仅发送以上可改片段、修改要求和手填参考。其他正文和任务资料默认留在本机。</p>
          <form id="rev-request"><label>修改要求<textarea name="instruction" rows="3" required maxlength="2000"></textarea></label>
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
