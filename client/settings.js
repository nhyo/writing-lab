'use strict';

async function modelSettings() {
  const saved = await api('model-settings');
  const [official, ...compatible] = saved.urls;
  const alias = $('alias').textContent;
  const source = { none: '未配置密钥', personal: '个人密钥已加密保存', environment: '使用环境变量' }[
    saved.source
  ];
  const initial = saved.baseUrl === official;
  panel(
    '模型设置',
    `<form id="model-form" autocomplete="off">
    <div class="spread"><span>当前用户 · <strong>${esc(alias)}</strong></span>${tag(saved.configured ? source : '未配置或地址已停用', saved.configured ? 'good' : 'warn')}</div>
    <div class="grid">
      ${select('service', '模型服务商', { deepseek: 'DeepSeek', compatible: 'OpenAI 兼容服务' }, initial ? 'deepseek' : 'compatible')}
      <div id="model-name"></div>
    </div>
    <div id="model-address"></div>
    <div id="model-thinking"></div>
    <label>API Key<input name="key" type="password" maxlength="2048" autocomplete="new-password" spellcheck="false"></label>
    <small id="key-help"></small>
    <div class="row key-options">
      ${saved.source !== 'none' ? button('key-clear', '清除密钥', '', 'danger compact') : ''}
      ${saved.hasEnvironment ? button('key-env', '使用环境变量', '', 'compact') : ''}
    </div>
    <div class="note">仅此身份使用。${saved.canProtect ? '密钥由当前 Windows 账户加密。' : '当前平台不支持保存个人密钥。'}模拟身份没有密码，能切换到该身份的人也能使用其调用额度。</div>
    <div class="spread">
      <button type="button" id="model-test">测试连接</button>
      <button class="primary" id="model-save">保存设置</button>
    </div>
    <p id="model-status" role="status">保存不会联网。测试只获取模型列表，不发送文章。</p>
    </form>`,
  );
  const form = $('model-form');
  const field = (name) => form.elements.namedItem(name);
  const key = field('key');
  const status = $('model-status');
  const clear = form.querySelector('[data-act=key-clear]');
  const env = form.querySelector('[data-act=key-env]');
  let action;
  function updateKey(mode) {
    action = mode;
    const same = field('baseUrl').value === saved.baseUrl;
    key.value = '';
    key.placeholder =
      mode === 'clear'
        ? '保存后停用密钥'
        : mode === 'environment'
          ? '来自默认用户的环境变量'
          : same && saved.configured
            ? '留空保留已配置的密钥'
            : '在此粘贴当前服务的 API Key';
    $('key-help').textContent =
      mode === 'clear'
        ? '保存后清除当前配置，不会修改系统环境变量。'
        : same
          ? '已保存的密钥不会回显。输入新值会替换原配置。'
          : '服务地址已更改。旧密钥不会转发，保存后会替换原配置。';
    if (clear) clear.hidden = mode === 'clear';
    if (env) env.hidden = field('baseUrl').value !== official || mode === 'environment';
  }
  function addressChanged() {
    const url = field('baseUrl').value;
    const same = url === saved.baseUrl;
    if (url === official) {
      const models = [...saved.models];
      if (same && !models.includes(saved.model)) models.push(saved.model);
      $('model-name').innerHTML = select(
        'model',
        '模型名称',
        Object.fromEntries(models.map((m) => [m, m])),
        same ? saved.model : models[0],
      );
      $('model-thinking').innerHTML = select(
        'thinking',
        '思考模式',
        { disabled: '关闭', enabled: '开启' },
        same ? saved.thinking : 'disabled',
      );
    } else {
      $('model-name').innerHTML = input('model', '模型名称', same ? saved.model : '');
      field('model').required = true;
      field('model').placeholder = '填写服务商的模型 ID';
      $('model-thinking').innerHTML =
        '<small>思考模式由兼容服务决定，应用不传 DeepSeek 专用参数。</small>';
    }
    updateKey('keep');
  }
  function serviceChanged() {
    const urls = field('service').value === 'deepseek' ? [official] : compatible;
    $('model-address').innerHTML = select(
      'baseUrl',
      'API Base URL',
      Object.fromEntries(urls.map((url) => [url, url])),
      saved.baseUrl,
    );
    field('baseUrl').onchange = addressChanged;
    addressChanged();
  }
  field('service').onchange = serviceChanged;
  serviceChanged();
  function reset() {
    dirty = true;
    $('error').textContent = '';
    status.textContent = '有未保存的更改。';
  }
  form.oninput = reset;
  if (clear)
    clear.onclick = () => {
      updateKey('clear');
      reset();
    };
  if (env)
    env.onclick = () => {
      updateKey('environment');
      reset();
    };
  key.oninput = () => {
    if (key.value) $('key-help').textContent = '新密钥只用于当前选定的服务。';
    else updateKey(action);
  };
  async function submit(test) {
    if (!form.reportValidity()) return;
    const baseUrl = field('baseUrl').value;
    const data = {
      revision: saved.revision,
      baseUrl,
      model: field('model').value.trim(),
      thinking: field('thinking')?.value || 'disabled',
      key: key.value.trim(),
      action: key.value.trim() ? 'replace' : action,
    };
    if (data.action === 'keep' && saved.source !== 'none' && baseUrl !== saved.baseUrl)
      throw Error('请为新地址输入对应的密钥，或选择清除密钥。');
    if (test) {
      if (data.action === 'clear' || (data.action === 'keep' && !saved.configured))
        throw Error('请先输入 API Key');
      if (
        !confirm(
          '本次将向 ' +
            baseUrl +
            '/models 发送密钥并获取模型列表，不发送文章、不生成正文。服务商可能计费。确认测试一次？',
        )
      )
        return;
    }
    const controls = [...form.elements];
    controls.forEach((el) => (el.disabled = true));
    $('error').textContent = '';
    status.textContent = test ? '正在获取模型列表…' : '正在保存…';
    try {
      if (test) {
        const result = await api('model-settings/test', { ...data, confirm: true });
        status.textContent =
          (result.available
            ? '连接成功，列表包含所选模型。'
            : '已连接，但列表中没有所选模型，请核对模型名称。') + '本次未生成正文或保存设置。';
      } else {
        await api('model-settings', data);
        dirty = false;
        key.value = '';
        modal.close();
        if (page === 'writing') await refresh();
        message('模型设置已保存，旧预览需要重新核对');
      }
    } catch (err) {
      status.textContent = '';
      throw err;
    } finally {
      controls.forEach((el) => (el.disabled = false));
    }
  }
  $('model-test').onclick = () => run(() => submit(true));
  form.onsubmit = (e) => {
    e.preventDefault();
    run(() => submit(false));
  };
}
