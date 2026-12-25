'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $, node, notice, run, read, save, grant, hasPermission, ruleName, sync} = MoeUI;
  const {fingerprintLabels, fingerprintKeys, hasOverrides, describe} = MoeUI;
  const {guardLabels, guardKeys, guardSummary} = MoeUI;
  const cards = $('groupCards');
  const builtins = MoeRules.defaults().groups;
  let config;
  let editing;

  function choices(select, values) {
    select.replaceChildren(...Object.entries(values).map(([value, label]) => new Option(label, value)));
  }

  function field(id, key) {
    return id + key[0].toUpperCase() + key.slice(1);
  }

  function readFields(id, keys) {
    const result = {};
    for (const key of keys) {
      const value = $(field(id, key)).value;
      if (value === 'inherit') continue;
      // Preserve omitted keys when saving unrelated edits in older configurations.
      if (id !== 'rule' && !value && !Object.hasOwn(config.groups[id] ?? {}, key)) continue;
      result[key] = value;
    }
    return result;
  }

  function preview(id) {
    const selected = readFields(id, fingerprintKeys);
    const parent = id === 'rule' ? config.groups[$('ruleGroup').value] : null;
    const {identity, values, count, adjusted} = describe({...parent, ...selected});
    const overrides = Object.keys(selected).length;
    $(id + 'Summary').textContent = id === 'rule' ?
      (overrides ? overrides + tr(' 项单独设置') : tr('跟随分组')) :
      (count ? tr('已选 ') + count + tr(' 项') : tr('原生'));
    previewGuard(id);
    const box = $(id + 'Preview');
    const label = identity ? values.ua + ' · ' + values.os : tr('浏览器原生标识');
    const ua = node('code', identity?.ua ?? navigator.userAgent);
    ua.dir = 'ltr';
    box.replaceChildren(node('strong', label), ua);
    if (adjusted) box.append(node('p', tr('原配置与本机内核不符，已自动使用上方标识。原配置保留，操作系统设置不变。'), 'engineNote'));
    if (identity) box.append(node('small', 'platform · ' + identity.platform + tr(' · 自动限制 Client Hints')));
    else if ((selected.ua ?? parent?.ua) || (selected.os ?? parent?.os)) {
      box.append(node('p', tr('无法推断当前环境。请同时选择浏览器和操作系统。')));
    }
  }

  function fillFingerprint(id, saved) {
    for (const key of fingerprintKeys) {
      $(field(id, key)).value = saved?.[key] ?? (id === 'rule' ? 'inherit' : '');
    }
    preview(id);
  }

  function createFingerprint(id) {
    const rule = id === 'rule';
    const panel = $(id + 'Fingerprint');
    const title = node('summary', tr('指纹偏好'));
    const status = node('span');
    status.id = id + 'Summary';
    title.append(status);
    const grid = node('div', '', 'columns');
    for (const key of fingerprintKeys) {
      const label = node('label', fingerprintLabels[key]);
      const select = node('select');
      select.id = field(id, key);
      const options = MoeRules.fingerprints[key];
      // Object iteration places numeric keys before the native and inherit options.
      if (rule) select.add(new Option(tr('跟随分组'), 'inherit'));
      select.add(new Option(options[''], ''));
      for (const [value, name] of Object.entries(options)) {
        if (value === '') continue;
        const option = new Option(name, value);
        const family = key === 'ua' && MoeRules.browserFamily(navigator.userAgent);
        if (family && value !== family) {
          // Retain the stored value for round trips between browsers. It may
          // still be preselected for a legacy rule but cannot be chosen anew.
          option.text = name + ' → ' + options[family];
          option.disabled = true;
        }
        select.add(option);
      }
      select.onchange = () => preview(id);
      label.append(select);
      if (!rule && key === 'timezone') {
        const note = node('small');
        note.id = id + 'ZoneNote';
        note.hidden = true;
        label.append(note);
      }
      grid.append(label);
    }
    const reset = node('button', rule ? tr('全部跟随分组') : tr('全部恢复原生'), 'link');
    reset.type = 'button';
    reset.onclick = () => {
      fillFingerprint(id);
      if (!rule) $('saveGroups').disabled = false;
    };
    grid.append(reset);
    const box = node('div', '', 'preview');
    box.id = id + 'Preview';
    box.setAttribute('aria-live', 'polite');
    panel.append(title, grid,
      node('p', tr('更改标识不会改变内核。浏览器预设跟随本机内核，版本号固定。浏览器与系统都选原生时保留原始 UA。')),
      box, node('p', tr('内存需浏览器支持，时区只影响部分时间显示。可在下方设置嵌入页面的保护范围。')));
  }

  const startup = api.runtime.getURL('startup.html');
  if (startup.startsWith('chrome-extension://')) {
    $('startupGuide').hidden = false;
    $('startupLink').href = $('startupAddress').value = startup;
    $('copyStartup').onclick = async () => {
      try {
        await navigator.clipboard.writeText(startup);
        $('startupMessage').textContent = tr('地址已复制。请在 Chrome 的启动设置中粘贴。');
      } catch {
        $('startupAddress').select();
        $('startupMessage').textContent = tr('已选中地址，请手动复制。');
      }
    };
  }

  $('check').onclick = () => run(() => api.tabs.create({url: api.runtime.getURL('check.html')}));

  const guardNotes = {
    hints: tr('指定浏览器、系统、屏幕或内存后自动限制常见设备提示。选择「限制设备提示」可在原生参数下也启用。'),
    workers: tr('阻止新建后台线程和注册新服务。已有线程和服务仍可运行，离线功能可能受影响。'),
    resources: tr('仅同源连接会限制跨源 fetch、WebSocket 等，仍允许图片和脚本。静态阅读会禁止网页脚本、框架、连接和表单提交，可能导致空白、登录或视频失效。'),
    frames: tr('默认按子页面自己的网址保护已授权的匹配框架。可进一步仅允许同源或阻止所有框架加载，可能影响登录和视频。特殊空白框架可能例外。'),
    localFonts: tr('限制脚本枚举和加载本地字体。Canvas 优先使用网页字体或通用字体，可能影响图表和排版。CSS、元素尺寸和后台线程仍可能泄露字体信息。'),
    canvas: tr('固定模式轻微调整读出的像素和常用导出结果，原画布不变。精确图像处理建议保持原生。'),
    webgl: tr('固定模式保留 3D 绘制，调整常见像素读取并限制显卡型号查询。禁用可能影响地图或游戏。'),
    audio: tr('固定模式轻微调整离线渲染和浮点分析结果，保留实时播放。专业音频编辑建议保持原生。'),
  };

  function previewGuard(id) {
    const selected = readFields(id, guardKeys);
    const parent = id === 'rule' ? config.groups[$('ruleGroup').value] : null;
    const inherited = parent && !Object.keys(selected).length;
    $(id + 'GuardSummary').textContent = (inherited ? tr('跟随分组 · ') : '') +
      guardSummary({...parent, ...readFields(id, fingerprintKeys), ...selected});
  }

  function fillGuard(id, saved) {
    for (const key of guardKeys) {
      const value = saved?.[key] ?? (id === 'rule' ? 'inherit' : '');
      $(field(id, key)).value = key === 'frames' && value === 'match' ? '' : value;
    }
    previewGuard(id);
  }

  function createGuard(id) {
    const rule = id === 'rule';
    const panel = $(id + 'Guard');
    const title = node('summary', tr('防止指纹读取'));
    const status = node('span');
    status.id = id + 'GuardSummary';
    status.setAttribute('aria-live', 'polite');
    title.append(status);
    const tools = node('div', '', 'tools');
    const presets = {site: tr('按网站固定'), group: tr('按分组固定'), block: tr('一键严格保护'), '': tr('恢复默认')};
    if (rule) presets.inherit = tr('跟随分组');
    for (const [value, name] of Object.entries(presets)) {
      const button = node('button', name);
      button.type = 'button';
      button.dataset.preset = value;
      button.onclick = () => {
        const keys = ['site', 'group'].includes(value) ? ['canvas', 'webgl', 'audio'] :
          guardKeys.filter(key => value !== 'block' || key !== 'resources');
        for (const key of keys) $(field(id, key)).value = value;
        previewGuard(id);
        if (!rule) $('saveGroups').disabled = false;
      };
      tools.append(button);
    }
    panel.append(title, tools, node('p', tr('固定按钮只调整 Canvas、WebGL 和 Web Audio。按网站为每个主机单独生成，按分组会让同组网站更容易关联。严格保护会阻止这三项并限制本地字体探测、设备提示、后台线程和嵌入页面。「网络与脚本」需单独选择。保存后请刷新网页。')));
    for (const key of guardKeys) {
      const row = node('div', '', 'guardOption');
      const label = node('label', guardLabels[key]);
      const select = node('select');
      select.id = field(id, key);
      const options = MoeRules.protections[key];
      choices(select, rule ? {inherit: tr('跟随分组'), ...options} : options);
      // 'match' was the explicit opt-in before matched frames became the default.
      if (key === 'frames') select.querySelector('[value="match"]').hidden = true;
      select.onchange = () => previewGuard(id);
      const note = node('p', guardNotes[key]);
      note.id = select.id + 'Hint';
      select.setAttribute('aria-describedby', note.id);
      label.append(select);
      row.append(label, note);
      panel.append(row);
    }
  }

  createFingerprint('rule');
  createGuard('rule');
  choices($('ruleFont'), {inherit: tr('跟随分组'), ...MoeRules.fonts});
  choices($('ruleLanguage'), {inherit: tr('跟随分组'), ...MoeRules.languages});

  function countGroups() {
    const count = cards.childElementCount;
    $('groupCount').textContent = count + ' / ' + MoeRules.maxGroups;
    $('addGroup').disabled = count >= MoeRules.maxGroups;
  }

  function removeCard(card) {
    MoeTemplates.uninstall(card.id);
    card.remove();
  }

  async function removeGroup(card) {
    const id = card.id;
    const warning = card.querySelector('.groupWarning');
    if (config.groups[id]) {
      const stored = await api.storage.local.get(['domainLists', 'fallback', 'exitZone']);
      const references = MoeRules.groupUsage(id, {config, ...stored});
      if (references.length) {
        notice(tr('此分组仍用于') + references.join(tr('、')) + tr('。请先改用其他分组，再删除。'), true, warning);
        return;
      }
    }
    if (!confirm(tr('删除「') + ($(id + 'Name').value.trim() || tr('新分组')) + tr('」？点击「保存分组」后生效。'))) return;
    removeCard(card);
    countGroups();
    $('saveGroups').disabled = false;
    $('addGroup').focus();
  }

  // Unsaved cards only exist in the form. Rules and global settings always
  // select from the saved configuration, even during a group edit.
  function createCard(id) {
    const card = $('groupTemplate').content.firstElementChild.cloneNode(true);
    card.id = id;
    for (const element of card.querySelectorAll('[data-field]')) element.id = id + element.dataset.field;
    if (!Object.hasOwn(builtins, id)) {
      const remove = card.querySelector('.removeGroup');
      remove.hidden = false;
      remove.onclick = () => run(() => removeGroup(card), card.querySelector('.groupWarning'));
    }
    cards.append(card);
    choices($(id + 'Font'), MoeRules.fonts);
    choices($(id + 'Language'), MoeRules.languages);
    createFingerprint(id);
    createGuard(id);
    MoeTemplates.install(id, fillGuard);
  }

  function fillGroup(id, group) {
    $(id + 'Name').value = group.name;
    $(id + 'Font').value = group.font;
    $(id + 'Language').value = group.language;
    fillFingerprint(id, group);
    fillGuard(id, group);
    MoeTemplates.reset(id);
    $(id).querySelector('.groupWarning').hidden = true;
  }

  function showGroups() {
    for (const card of [...cards.children]) {
      if (!config.groups[card.id]) removeCard(card);
    }
    for (const [id, group] of Object.entries(config.groups)) {
      if (!$(id)) createCard(id);
      fillGroup(id, group);
    }
    countGroups();
    $('saveGroups').disabled = true;
  }

  $('addGroup').onclick = () => {
    if (cards.childElementCount >= MoeRules.maxGroups) return;
    const id = 'g_' + crypto.randomUUID().replaceAll('-', '');
    const names = new Set([...cards.children].map(card => $(card.id + 'Name').value.trim()));
    let index = 1;
    while (names.has(tr('新分组 ') + index)) index++;
    createCard(id);
    fillGroup(id, {name: tr('新分组 ') + index, font: '', language: ''});
    countGroups();
    $('saveGroups').disabled = false;
    $(id).scrollIntoView({block: 'center'});
    $(id + 'Name').focus();
    $(id + 'Name').select();
  };

  $('cancelGroups').onclick = () => run(async () => {
    if (!confirm(tr('撤销尚未保存的所有分组修改？'))) return;
    config = await read();
    showGroups();
    await showRules();
  });

  function action(id, label, handler) {
    const button = node('button', label, 'link');
    button.dataset.action = id;
    button.onclick = () => run(handler);
    return button;
  }

  async function showRules() {
    const {rules, groups} = config;
    $('count').textContent = rules.length;
    const granted = await Promise.all(rules.map(hasPermission));
    const rows = rules.map((rule, index) => {
      const group = groups[rule.group];
      const row = node('div', '', 'entry');
      const title = node('div', '', 'entryTitle');
      const host = node('strong', ruleName(rule));
      host.dir = 'ltr';
      title.append(host, node('span', group?.name ?? tr('原生'), 'badge ' + rule.group));
      const summary = node('div');
      summary.append(title);
      const controls = node('div', '', 'tools');
      if (group) {
        const font = MoeRules.fonts[rule.font ?? group.font];
        const language = MoeRules.languages[rule.language ?? group.language];
        const source = hasOverrides(rule) ? tr('单独设置') : tr('跟随分组');
        const {count} = describe({...group, ...rule});
        const fingerprint = count ? tr('指纹偏好 ') + count + tr(' 项') : tr('原生参数');
        const guard = guardSummary({...group, ...rule});
        summary.append(node('p', [font, language, fingerprint,
          guard === tr('原生') ? '' : tr('防护 ') + guard, source].filter(Boolean).join(' · ')));
        if (!granted[index]) {
          controls.append(action('grant', tr('授权'), async () => {
            if (!confirmGrant(MoeRules.patterns(rule))) return;
            if (!await grant(rule)) throw new Error(tr('尚未授予网站访问权限。'));
            await refresh(tr('已授权，请刷新相关网页。'));
          }));
        }
      }
      controls.append(action('edit', tr('编辑'), () => openEditor(index)),
        action('delete', tr('删除'), async () => {
          if (!confirm(tr('删除「') + ruleName(rule) + tr('」规则？网站权限将保留，可在权限列表中收回。'))) return;
          await commit({...config, rules: rules.filter((_, i) => i !== index)});
        }));
      row.append(summary, controls);
      return row;
    });
    $('rules').replaceChildren(...rows);
    if (!rules.length) {
      const empty = node('div', '', 'empty');
      empty.append(node('strong', tr('尚未添加站点')),
        node('p', tr('可在这里添加规则，或打开网站后在扩展弹窗里选择分组。')));
      $('rules').append(empty);
    }
  }

  let access, accessRevision = 0;
  const permissionPanel = $('permissions').closest('details');
  const result = node('p');
  result.setAttribute('role', 'status');
  $('permissions').before(result);

  async function snapshot() {
    const [{origins = []}, current, {domainLists = [], tracking, groupIsolation, fallback, exitZone}] = await Promise.all([
      api.permissions.getAll(), read(), api.storage.local.get(['domainLists', 'tracking', 'groupIsolation', 'fallback', 'exitZone']),
    ]);
    const items = MoeLists.validateSaved(domainLists, current.groups);
    const deps = MoeLists.dependencies(current.rules, items, tracking?.enabled, fallback);
    if (groupIsolation === true) deps.push({label:tr('跨分组请求隔离'), origins:MoeLists.all});
    const selected = MoeExitZone.selection(exitZone);
    if (selected) deps.push({label:tr('出口时区检测'), origins:selected.origins});
    const unused = MoeLists.unusedOrigins(deps, origins);
    return {origins, deps, unused};
  }

  // Firefox needs the request to stay in the click handler. Refresh the
  // preview on changes and refuse to request from a stale permission snapshot.
  function impact(requested) {
    if (!access) throw Error(tr('正在核对网站权限，请稍后重试。'));
    return MoeLists.impact(access.deps, access.origins, requested);
  }

  function confirmGrant(requested) {
    const {activated} = impact(requested);
    return !activated.length || confirm(tr('授予网站权限也可能立即恢复以下项目，即使新设置未能保存。是否继续？\n') +
      activated.join('\n'));
  }

  function review() {
    permissionPanel.open = true;
    permissionPanel.scrollIntoView({block: 'nearest'});
    return run(showPermissions);
  }

  globalThis.MoeAccess = Object.freeze({impact, confirmGrant, confirmAll: () => confirmGrant(MoeLists.all), review});

  // The default applies independently of imported groups and rule files.
  const mode = $('fallbackMode'), applyDefault = $('saveFallback');
  const fallbackMessage = $('fallbackMessage'), interval = $('fallbackRotation');
  choices(interval, {0: tr('不轮换'), ...Object.fromEntries(MoeRules.rotationDays.map(days =>
    [days, MoeRules.rotationLabel(days)]))});
  let fallbackModes = [];
  let savedMode, savedGroups, savedRotation, allGranted, saving = false, revision = 0;
  let nextTimer;
  function rotationPreview(selected, group) {
    clearTimeout(nextTimer);
    const allowed = MoeRules.canRotate(selected, savedGroups);
    // A group can temporarily lose all fixed media choices. Restore its
    // saved interval when a choice is added again, even in this same tab.
    if (allowed && interval.disabled && selected === savedMode && savedRotation) {
      interval.value = String(savedRotation.days);
    }
    interval.disabled = saving || !allowed;
    if (!allowed) interval.value = '0';
    const days = Number(interval.value);
    const same = selected === savedMode && days === (savedRotation?.days ?? 0);
    const hint = $('rotationHint'), next = $('rotationNext');
    next.hidden = true;
    if (!allowed) {
      hint.textContent = group ? tr('此分组没有固定的媒体指纹。请先在「防止指纹读取」中将至少一项设为按网站或分组固定。') :
        tr('选择「按网站固定媒体指纹」或「严格保护」可启用轮换。');
    } else if (!days) {
      hint.textContent = tr('仅轮换默认保护中设为固定的 Canvas、WebGL 和音频读数。关闭轮换会恢复原来的固定值。');
    } else {
      hint.textContent = tr('只改变未匹配网站的固定媒体读数。单站规则、规则集、UA 和时区保持原设置。已打开的页面刷新后生效。');
      if (!same) hint.textContent += tr('保存后立即启用新指纹，并从保存时开始计时。');
      else if (allGranted) {
        const when = MoeRules.nextRotation(savedRotation);
        next.textContent = tr('下次轮换 · ') + new Date(when).toLocaleString();
        next.hidden = false;
        nextTimer = setTimeout(() => rotationPreview(mode.value, savedGroups[mode.value]),
          Math.max(1000, when - Date.now() + 100));
      }
    }
    return same;
  }

  function previewDefault() {
    const selected = mode.value;
    const group = savedGroups[selected];
    const hints = {
      native: tr('不应用默认站点偏好。手动规则和域名规则集照常生效。'),
      site: tr('按网站固定 Canvas、WebGL 和音频读数。其他偏好保持原生，精确编辑可能受影响。'),
      strict: tr('按网站固定媒体指纹，限制本地字体探测和设备提示，阻止新建后台线程和加载框架，仅允许同源连接。其他偏好保持原生。登录、视频或在线编辑可能失效。'),
    };
    $('fallbackHint').textContent = group ?
      tr('使用此分组已保存的全部偏好，之后修改分组也会同步影响未匹配的网站。') +
        [MoeRules.fonts[group.font], MoeRules.languages[group.language],
          tr('指纹偏好 ') + describe(group).count + tr(' 项'), guardSummary(group)].join(' · ') :
      hints[selected];
    const grantNeeded = selected !== 'native' && !allGranted;
    const retry = rotationPreview(selected, group) && selected !== 'native';
    applyDefault.textContent = grantNeeded ? tr('授权并保存') : retry ? tr('重新应用') : tr('保存默认保护');
    applyDefault.disabled = saving || (selected === 'native' && savedMode === 'native');
  }

  async function showFallback() {
    const token = ++revision;
    const [{fallback = 'native', fallbackRotation}, current, granted] = await Promise.all([
      api.storage.local.get(['fallback', 'fallbackRotation']), read(), api.permissions.contains({origins: MoeLists.all}),
    ]);
    if (revision !== token || saving) return;
    const schedule = MoeRules.rotation(fallbackRotation);
    const same = savedMode === fallback && JSON.stringify(schedule) === JSON.stringify(savedRotation);
    const selected = same ? mode.value : fallback;
    if (!same) {
      interval.value = String(schedule?.days ?? 0);
      if (!mode.disabled) fallbackMessage.textContent = '';
    }
    savedRotation = schedule;
    savedMode = fallback;
    savedGroups = current.groups;
    fallbackModes = ['native', ...Object.keys(savedGroups), 'site', 'strict'];
    allGranted = granted;
    choices(mode, Object.fromEntries(fallbackModes.map(key => [key, MoeRules.fallbackLabel(key, savedGroups)])));
    mode.value = fallbackModes.includes(selected) ? selected : 'native';
    mode.disabled = false;
    const badge = $('fallbackState');
    const invalid = !fallbackModes.includes(savedMode);
    const pending = !invalid && savedMode !== 'native' && !allGranted;
    badge.classList.toggle('warning', invalid || pending);
    badge.textContent = invalid ? tr('设置无效') :
      (pending ? tr('待授权 · ') : tr('已选 · ')) + MoeRules.fallbackLabel(savedMode, savedGroups);
    previewDefault();
  }

  mode.onchange = interval.onchange = () => {
    fallbackMessage.textContent = '';
    previewDefault();
  };
  $('fallbackReview').onclick = review;
  applyDefault.onclick = () => run(async () => {
    if (saving || !fallbackModes.includes(mode.value)) return;
    const next = mode.value;
    const days = Number(interval.value);
    clearTimeout(nextTimer);
    saving = mode.disabled = interval.disabled = applyDefault.disabled = true;
    ++revision;
    fallbackMessage.textContent = '';
    try {
      if (next !== 'native') {
        // Keep the actual request inside the click gesture in Firefox.
        if (!confirmGrant(MoeLists.all)) return;
        if (!allGranted && !await api.permissions.request({origins: MoeLists.all})) {
          throw Error(tr('未获得全站访问权限，设置保持原样。'));
        }
        if (!await api.permissions.contains({origins: MoeLists.all})) throw Error(tr('全站权限已变化，请重试。'));
      }
      if (MoeRules.isGroup(next) && !MoeRules.isGroup(next, (await read()).groups)) {
        throw Error(tr('分组已变动，请重新选择。'));
      }
      const old = await api.storage.local.get(['fallback', 'fallbackRotation']);
      if ((old.fallback ?? 'native') !== savedMode ||
          JSON.stringify(MoeRules.rotation(old.fallbackRotation)) !== JSON.stringify(savedRotation)) {
        throw Error(tr('其他页面已修改默认保护，请重新选择。'));
      }
      const keep = next === savedMode && savedRotation?.days === days;
      const fallbackRotation = days && MoeRules.canRotate(next, savedGroups) ?
        (keep ? savedRotation : MoeRules.rotation({days, start: Date.now()})) : null;
      await api.storage.local.set({fallback: next, fallbackRotation});
      const state = await sync('refresh');
      if (state.error) throw Error(state.error);
      if (state.fallbackPending) throw Error(tr('默认保护仍缺少全站访问权限，请核对后重试。'));
      fallbackMessage.classList.remove('error');
      fallbackMessage.textContent = next === 'native' ?
        tr('已关闭默认保护。请刷新相关网页，可在「管理网站权限」中收回多余授权。') :
        tr('默认保护已保存，请刷新相关网页。');
    } finally {
      saving = false;
      await showFallback();
    }
  }, fallbackMessage);

  async function grantedDependencies(deps) {
    const granted = await Promise.all(deps.map(dep => api.permissions.contains({origins: dep.origins})));
    return new Set(deps.filter((_, index) => granted[index]).map(dep => JSON.stringify(dep.origins)));
  }

  async function revoke(patterns, onlyUnused) {
    const before = await snapshot();
    const unused = new Set(before.unused);
    if (onlyUnused && patterns.some(pattern => !unused.has(pattern))) {
      await showPermissions();
      throw Error(tr('权限依赖已变化，请重新核对。'));
    }
    const activeBefore = await grantedDependencies(before.deps);
    const removing = new Set(patterns);
    const keep = before.origins.filter(origin => !removing.has(origin));
    const affected = MoeLists.impact(before.deps, keep, patterns).activated;
    const warning = affected.length ? tr('可能暂停以下项目，收窄授权后可能需要重新授权。\n') + affected.join('\n') :
      tr('现有已授权规则预计不受影响。按需下载列表时可能再次申请访问。');
    if (!confirm(tr('撤回以下网站权限？\n') + patterns.join('\n') + '\n' + warning)) return;
    if (!await api.permissions.remove({origins: patterns})) throw Error(tr('请在浏览器扩展管理页中撤回此授权。'));
    await refresh(tr('已重新核对权限，请查看权限管理中的结果。'));
    const after = await snapshot();
    const activeAfter = await grantedDependencies(after.deps);
    const lost = after.deps.filter(dep => {
      const key = JSON.stringify(dep.origins);
      return activeBefore.has(key) && !activeAfter.has(key);
    });
    const retained = patterns.filter(pattern => after.origins.includes(pattern));
    result.textContent = retained.length ? tr('浏览器保留了部分所选权限。') :
      tr('所选授权已移除。其他已授权范围仍可能覆盖这些网站。');
    if (lost.length) {
      result.textContent += tr('需重新授权的项目有 ') + lost.map(dep => dep.label).join(tr('、')) + tr('。');
      const narrow = lost.filter(dep => dep.origins !== MoeLists.all);
      const origins = [...new Set(narrow.flatMap(dep => dep.origins))];
      if (origins.length) result.append(action('narrow', tr('仅重新授权仍需的具体网站'), async () => {
        if (JSON.stringify(access?.deps) !== JSON.stringify(after.deps)) {
          throw Error(tr('权限依赖已变化，请逐项重新授权。'));
        }
        if (!confirmGrant(origins)) return;
        if (!await api.permissions.request({origins})) throw Error(tr('未重新授权，请按需逐项授权。'));
        await refresh(tr('已重新核对网站权限。'));
        result.textContent = await api.permissions.contains({origins}) ?
          tr('已恢复具体网站权限，请刷新相关网页。') : tr('部分权限未恢复，请按需逐项授权。');
      }));
    }
  }

  async function showPermissions() {
    const revision = ++accessRevision;
    const next = await snapshot();
    if (revision !== accessRevision) return;
    access = next;
    const {origins, unused} = access;
    const unusedSet = new Set(unused);
    const bySite = new Map();
    for (const origin of origins) {
      const label = origin.replace(/^https?:\/\//, '').replace(/\/\*$/, '');
      if (!bySite.has(label)) bySite.set(label, []);
      bySite.get(label).push(origin);
    }
    $('permissions').replaceChildren();
    if (!bySite.size) $('permissions').append(node('p', tr('暂无已授权的网站。')));
    if (unused.length) {
      $('permissions').append(action('clean', tr('检查并撤回 ') + unused.length + tr(' 项未使用的权限'),
        () => revoke(unused, true)));
    }
    for (const [label, patterns] of bySite) {
      const row = node('div', '', 'entry');
      const title = node('div');
      title.append(node('strong', label === '*' ? tr('所有网站') : label),
        node('p', patterns.join(tr('、')) + (patterns.every(origin => unusedSet.has(origin)) ? tr(' · 无规则依赖') : '')));
      row.append(title, action('revoke', tr('撤回授权'), () => revoke(patterns, false)));
      $('permissions').append(row);
    }
  }

  function invalidate() {
    access = null;
    run(showPermissions);
    run(showFallback);
  }
  for (const change of [api.permissions.onAdded, api.permissions.onRemoved]) {
    change.addListener(invalidate);
  }
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.config || changes.domainLists || changes.tracking || changes.groupIsolation || changes.fallback || changes.fallbackRotation ||
        changes.exitZone?.newValue?.url !== changes.exitZone?.oldValue?.url ||
        JSON.stringify(changes.exitZone?.newValue?.urls) !== JSON.stringify(changes.exitZone?.oldValue?.urls))) invalidate();
  });

  async function refresh(message) {
    const state = await sync('refresh');
    await Promise.all([showRules(), showPermissions()]);
    if (!state.error) notice(message);
  }

  // A toolbar action may have changed the rules while this page was in the background.
  window.addEventListener('focus', () => run(async () => {
    if (!config || $('editor').open) return;
    const current = await read();
    if (JSON.stringify(current) !== JSON.stringify(config)) {
      if (!$('saveGroups').disabled) {
        notice(tr('其他页面已更新设置。请先记录未保存的分组修改，再刷新此页。'), true);
        return;
      }
      config = current;
      showGroups();
    }
    await Promise.all([showRules(), showPermissions(), sync()]);
  }));

  async function commit(next, resetGroups = false) {
    const validated = MoeRules.validate(next);
    await save(config, validated);
    config = validated;
    if (resetGroups) showGroups();
    $('editor').close();
    await refresh(tr('设置已保存。请刷新相关网页以应用新设置。'));
  }

  $('groups').oninput = $('groups').onchange = () => { $('saveGroups').disabled = false; };
  $('groups').onsubmit = event => {
    event.preventDefault();
    if (!MoeTemplates.confirmSave()) return;
    run(() => {
      const next = {...config, groups: {}};
      for (const {id} of cards.children) {
        next.groups[id] = {
          name: $(id + 'Name').value, font: $(id + 'Font').value, language: $(id + 'Language').value,
          ...readFields(id, fingerprintKeys), ...readFields(id, guardKeys),
        };
      }
      return commit(next, true);
    });
  };

  function showScope() {
    const native = $('ruleGroup').value === 'native';
    const subdomains = $('ruleMatch').value === 'subdomains';
    $('overrides').hidden = native;
    $('ruleFingerprint').hidden = native;
    $('ruleGuard').hidden = native;
    if (!native) {
      const parent = config.groups[$('ruleGroup').value];
      for (const [key, options] of Object.entries(MoeRules.fingerprints)) {
        const inherited = $(field('rule', key)).options[0];
        inherited.textContent = tr('跟随分组 · ') + options[parent[key] ?? ''];
      }
      preview('rule');
    }
    $('scopeHint').textContent = native ? tr('保持原生设置，无需新增权限。') :
      $('ruleMatch').value === 'domain' ? tr('匹配输入的域名和所有层级的子域。其他根域名请用规则集关联。') :
      subdomains ? tr('规则仅匹配子域。浏览器授予的网站访问权限还包含根域。') :
      tr('保存时会申请此主机的 HTTP 和 HTTPS 访问权限。');
  }

  function openEditor(index) {
    editing = index;
    const rule = config.rules[index];
    $('editorTitle').textContent = rule ? tr('编辑规则') : tr('添加规则');
    $('ruleHost').value = rule?.host ?? '';
    $('ruleMatch').value = rule?.match ?? 'exact';
    choices($('ruleGroup'), {
      ...Object.fromEntries(Object.entries(config.groups).map(([id, group]) => [id, group.name])), native: tr('原生')
    });
    $('ruleGroup').value = rule?.group ?? 'personal';
    $('ruleFont').value = rule?.font ?? 'inherit';
    $('ruleLanguage').value = rule?.language ?? 'inherit';
    fillFingerprint('rule', rule);
    fillGuard('rule', rule);
    $('ruleFingerprint').open = fingerprintKeys.some(key => rule && Object.hasOwn(rule, key));
    $('ruleGuard').open = guardKeys.some(key => rule && Object.hasOwn(rule, key));
    showScope();
    $('editorError').hidden = true;
    $('editor').showModal();
    $('editor').scrollTop = 0;
    $('ruleHost').focus();
  }

  $('addRule').onclick = () => openEditor(config.rules.length);
  $('cancelEditor').onclick = () => $('editor').close();
  $('ruleMatch').onchange = $('ruleGroup').onchange = showScope;
  $('ruleForm').onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const rule = {
        host: MoeRules.normalizeHost($('ruleHost').value),
        match: $('ruleMatch').value,
        group: $('ruleGroup').value
      };
      if (rule.group !== 'native') {
        if ($('ruleFont').value !== 'inherit') rule.font = $('ruleFont').value;
        if ($('ruleLanguage').value !== 'inherit') rule.language = $('ruleLanguage').value;
        Object.assign(rule, readFields('rule', fingerprintKeys), readFields('rule', guardKeys));
      }
      const next = structuredClone(config);
      next.rules[editing] = rule;
      MoeRules.validate(next);
      if (rule.group !== 'native' && !confirmGrant(MoeRules.patterns(rule))) return;
      if (!await grant(rule)) throw new Error(tr('未授予网站权限，规则尚未保存。'));
      await commit(next);
    }, $('editorError'));
  };

  $('exportConfig').onclick = () => run(async () => {
    const json = JSON.stringify(await read(), null, 2);
    const file = new Blob([json], {type: 'application/json'});
    const link = node('a');
    link.href = URL.createObjectURL(file);
    link.download = 'moemask.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
  $('importConfig').onclick = () => $('importFile').click();
  $('importFile').onchange = event => run(async () => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) throw new Error(tr('请选择不超过 1 MB 的 JSON 配置。'));
    let value;
    try {
      value = JSON.parse(await file.text());
    } catch {
      throw new Error(tr('无法解析文件，请选择有效的 JSON 配置。'));
    }
    const next = MoeRules.validate(value);
    if (!confirm(tr('导入 ') + Object.keys(next.groups).length + tr(' 个分组和 ') + next.rules.length + tr(' 条规则并覆盖当前分组和规则（含未保存的修改）？\n已授权站点的规则将立即启用，其他站点需要逐条授权。默认保护如跟随分组，也将采用导入后的偏好。'))) return;
    await commit(next, true);
  });

  run(async () => {
    config = await read();
    showGroups();
    await Promise.all([showRules(), showPermissions(), showFallback(), sync()]);
  });
})();
