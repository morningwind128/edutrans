// EduTrans options page controller - part 1.
(function () {
  'use strict';

  let settings = null;
  let editingId = null;

  const $ = function (id) { return document.getElementById(id); };

  function tagChip(text, cls) {
    const s = document.createElement('span');
    s.className = 'chip ' + cls;
    s.textContent = text;
    return s;
  }

  function engineName(id, eng) {
    const O = EduTransI18n.options;
    if (eng.type === 'device') return O.engineDevice;
    if (eng.type === 'google') return O.engineGoogle;
    if (eng.type === 'microsoft') return O.engineMs;
    return eng.name || id;
  }

  function engineRow(id, eng) {
    const row = document.createElement('label');
    row.className = 'engine-card' +
      (settings.defaultEngineId === id ? ' active' : '');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'default-engine';
    radio.checked = settings.defaultEngineId === id;
    radio.addEventListener('change', async function () {
      if (!radio.checked) return;
      settings.defaultEngineId = id;
      settings.defaultEngineExplicit = true;
      await EduTransCommon.saveSettings(settings);
      renderEngines();
    });
    row.appendChild(radio);
    const name = document.createElement('span');
    name.className = 'eng-name';
    name.textContent = engineName(id, eng);
    row.appendChild(name);
    if (eng.type === 'openai') {
      row.appendChild(tagChip(EduTransI18n.options.tagAI, 'chip-ai'));
    }
    if (eng.type === 'device') {
      row.appendChild(tagChip(EduTransI18n.options.tagOffline, 'chip-ok'));
    }
    if (eng.type === 'google' || eng.type === 'microsoft') {
      row.appendChild(tagChip(EduTransI18n.options.tagFree, 'chip-free'));
    }
    if (settings.defaultEngineId === id) {
      row.appendChild(tagChip(EduTransI18n.options.tagDefault, 'chip-def'));
    }
    const ops = document.createElement('span');
    ops.className = 'engine-ops';
    if (eng.type === 'openai') {
      const edit = document.createElement('button');
      edit.textContent = EduTransI18n.options.edit;
      edit.addEventListener('click', function (e) {
        e.preventDefault();
        openForm(id);
      });
      const del = document.createElement('button');
      del.className = 'danger';
      del.textContent = EduTransI18n.options.del;
      del.addEventListener('click', async function (e) {
        e.preventDefault();
        if (!confirm(EduTransI18n.options.delConfirm)) return;
        delete settings.engines[id];
        if (settings.defaultEngineId === id) {
          settings.defaultEngineId = 'device';
        }
        await EduTransCommon.saveSettings(settings);
        renderEngines();
      });
      ops.appendChild(edit);
      ops.appendChild(del);
    }
    row.appendChild(ops);
    return row;
  }

  function renderEngines() {
    const box = $('engine-list');
    box.textContent = '';
    EduTransCommon.engineOrder(settings).forEach(function (id) {
      box.appendChild(engineRow(id, settings.engines[id]));
    });
    updateCfgStatus();
  }

  function openForm(id) {
    editingId = id || null;
    const eng = id ? settings.engines[id] : null;
    $('ef-name').value = eng ? eng.name : '';
    $('ef-baseurl').value = eng ? (eng.baseUrl || '') : '';
    $('ef-apikey').value = eng ? (eng.apiKey || '') : '';
    $('ef-model').value = eng ? (eng.model || '') : '';
    $('ef-morekeys').value = eng && Array.isArray(eng.apiKeys) ? eng.apiKeys.filter(k => k !== eng.apiKey).join('\n') : '';
    $('ef-account').value = eng ? (eng.quotaGroup || '') : '';
    $('ef-role').value = eng ? (eng.translationRole || 'off') : 'off';
    $('ef-temp').value = eng && typeof eng.temperature === 'number'
      ? eng.temperature : 0.1;
    $('ef-sysprompt').value = eng ? (eng.systemPrompt || '') : '';
    $('engine-form').classList.remove('hidden');
    $('ef-test-out').textContent = '';
  }

  function closeForm() {
    $('engine-form').classList.add('hidden');
    editingId = null;
  }

  async function saveForm() {
    const baseUrl = $('ef-baseurl').value.trim();
    if (!baseUrl) {
      alert(EduTransI18n.options.needUrl);
      return;
    }
    const eng = {
      id: editingId || ('ai-' + Date.now().toString(36)),
      type: 'openai',
      name: $('ef-name').value.trim() || 'Custom AI',
      baseUrl: baseUrl,
      apiKey: $('ef-apikey').value.trim(),
      apiKeys: [...new Set(($('ef-morekeys').value || '').split(/[\s,;]+/).filter(Boolean))],
      quotaGroup: $('ef-account').value.trim(),
      translationRole: $('ef-role').value || 'off',
      model: $('ef-model').value.trim(),
      temperature: parseFloat($('ef-temp').value),
      systemPrompt: $('ef-sysprompt').value.trim()
    };
    settings.engines[eng.id] = eng;
    await EduTransCommon.saveSettings(settings);
    closeForm();
    renderEngines();
  }

  async function testForm() {
    const out = $('ef-test-out');
    out.classList.remove('err');
    out.textContent = EduTransI18n.options.testing;
    const eng = {
      type: 'openai',
      baseUrl: $('ef-baseurl').value.trim(),
      apiKey: $('ef-apikey').value.trim(),
      apiKeys: [...new Set(($('ef-morekeys').value || '').split(/[\s,;]+/).filter(Boolean))],
      quotaGroup: $('ef-account').value.trim(),
      translationRole: $('ef-role').value || 'off',
      model: $('ef-model').value.trim(),
      temperature: parseFloat($('ef-temp').value),
      systemPrompt: $('ef-sysprompt').value.trim()
    };
    const resp = await chrome.runtime.sendMessage({
      type: 'TEST_ENGINE',
      engine: eng
    }).catch(function (e) {
      return { ok: false, error: String((e && e.message) || e) };
    });
    if (resp && resp.ok) {
      out.textContent = EduTransI18n.options.testOk + ' ' + resp.texts[0];
    } else {
      out.classList.add('err');
      out.textContent = EduTransI18n.options.testFail + ' ' +
        ((resp && resp.error) || 'unknown');
    }
  }

  let flashTimer = null;
  let saveTimer = null;

  function flash(msg) {
    const f = $('flash');
    f.textContent = msg;
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { f.textContent = ''; }, 1800);
  }

  function scheduleBasicSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async function () {
      settings.targetLang = $('opt-lang').value;
      settings.mode = $('opt-mode').value;
      settings.selectionTranslate = $('opt-selection').checked;
      settings.hoverTranslate = $('opt-hover').checked;
      settings.inputTranslate = $('opt-input').checked;
      settings.blacklist = $('opt-blacklist').value.split('\n')
        .map(function (s) { return s.trim(); })
        .filter(Boolean);
      await EduTransCommon.saveSettings(settings);
      flash(EduTransI18n.options.autoSaved);
    }, 500);
  }

  function bindBasicAutoSave() {
    $('opt-lang').addEventListener('change', scheduleBasicSave);
    $('opt-mode').addEventListener('change', scheduleBasicSave);
    $('opt-selection').addEventListener('change', scheduleBasicSave);
    $('opt-hover').addEventListener('change', scheduleBasicSave);
    $('opt-input').addEventListener('change', scheduleBasicSave);
    $('opt-blacklist').addEventListener('input', scheduleBasicSave);
  }

  async function saveTermsNow() {
    const terms = [];
    $('terms-text').value.split('\n').forEach(function (line) {
      const idx = line.indexOf('=');
      if (idx < 1) return;
      const from = line.slice(0, idx).trim();
      const to = line.slice(idx + 1).trim();
      if (from && to) terms.push({ from: from, to: to });
    });
    settings.terms = terms;
    await EduTransCommon.saveSettings(settings);
    flash(EduTransI18n.options.autoSaved +
      ' (' + terms.length + ')');
  }

  function renderVocab() {
    const tb = $('vocab-body');
    tb.textContent = '';
    if (!settings.vocab.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.textContent = EduTransI18n.options.vocabEmpty;
      tr.appendChild(td);
      tb.appendChild(tr);
      return;
    }
    settings.vocab.forEach(function (v) {
      const tr = document.createElement('tr');
      [v.source, v.translation, v.title || ''].forEach(function (text) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });
      const td = document.createElement('td');
      const a = document.createElement('a');
      a.href = v.url || '#';
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.textContent = new Date(v.ts).toLocaleString();
      td.appendChild(a);
      tr.appendChild(td);
      tb.appendChild(tr);
    });
  }

  function exportVocab() {
    const esc = function (s) {
      return '"' + String(s || '').replace(/"/g, '""') + '"';
    };
    const head = 'source,translation,title,url,time';
    const rows = settings.vocab.map(function (v) {
      return [
        esc(v.source),
        esc(v.translation),
        esc(v.title),
        esc(v.url),
        esc(new Date(v.ts).toISOString())
      ].join(',');
    }).join('\n');
    const blob = new Blob(['\ufeff' + head + '\n' + rows], {
      type: 'text/csv'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'edutrans-vocab.csv';
    a.click();
  }

  async function clearVocab() {
    if (!confirm(EduTransI18n.options.vocabClearConfirm)) return;
    settings.vocab = [];
    await EduTransCommon.saveSettings(settings);
    renderVocab();
  }

  async function init() {
    settings = await EduTransCommon.getSettings();
    EduTransCommon.TARGET_LANGS.forEach(function (l) {
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = l.name;
      $('opt-lang').appendChild(o);
    });
    renderEngines();
    const pipeline = settings.translationPipeline || {};
    $('opt-pipeline').checked = pipeline.enabled !== false;
    $('opt-concurrency').value = pipeline.accountConcurrency || 2;
    $('opt-local-threshold').value = pipeline.localThreshold || 220;
    ['opt-pipeline', 'opt-concurrency', 'opt-local-threshold'].forEach(id => $(id).addEventListener('change', savePipeline));
    $('opt-lang').value = settings.targetLang;
    $('opt-mode').value = settings.mode;
    $('opt-selection').checked = !!settings.selectionTranslate;
    $('opt-hover').checked = settings.hoverTranslate !== false;
    $('opt-input').checked = settings.inputTranslate !== false;
    $('opt-blacklist').value = (settings.blacklist || []).join('\n');
    $('terms-text').value = (settings.terms || []).map(function (t) {
      return t.from + ' = ' + t.to;
    }).join('\n');
    renderVocab();
    $('btn-add-engine').addEventListener('click', function () {
      openForm(null);
    });
    $('btn-glm-preset').addEventListener('click', function () {
      openForm(null);
      $('ef-name').value = 'GLM';
      $('ef-baseurl').value = 'https://open.bigmodel.cn/api/paas/v4';
      $('ef-model').value = 'glm-4.5-flash';
      $('ef-apikey').value = '';
      $('ef-apikey').focus();
    });
    $('ef-save').addEventListener('click', saveForm);
    $('ef-cancel').addEventListener('click', closeForm);
    $('ef-test').addEventListener('click', testForm);
    bindBasicAutoSave();
    bindFiltersAutoSave();
    $('vocab-export').addEventListener('click', exportVocab);
    $('vocab-clear').addEventListener('click', clearVocab);
    bindGatewayTelemetry();
    refreshTelemetry();
    if (location.hash === '#vocab') {
      document.getElementById('sec-vocab').scrollIntoView();
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  let latestTelemetry = null;

  function stateChip(state, cooldownRemainingMs) {
    if (state === 'cooldown' || cooldownRemainingMs > 0) {
      const secs = Math.ceil((cooldownRemainingMs || 0) / 1000);
      return tagChip('退避冷却' + (secs ? ' ' + secs + 's' : ''), 'chip-err');
    }
    if (state === 'probing') return tagChip('单请求探测中', 'chip-warn');
    return tagChip('正常', 'chip-ok');
  }

  function renderTelemetry(data) {
    latestTelemetry = data || { gateways: {}, events: [] };
    const tb = $('gw-body');
    if (!tb) return;
    tb.textContent = '';
    const gateways = latestTelemetry.gateways || {};
    const names = Object.keys(gateways);
    if (!names.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.textContent = '尚无本机网关请求或限流记录。';
      tr.appendChild(td);
      tb.appendChild(tr);
      return;
    }
    names.forEach(function (name) {
      const g = gateways[name] || {};
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.textContent = g.account || name;
      tr.appendChild(tdName);

      const tdState = document.createElement('td');
      tdState.appendChild(stateChip(g.state, g.cooldownRemainingMs));
      tr.appendChild(tdState);

      const tdCounts = document.createElement('td');
      tdCounts.textContent = (g.totalRequests || 0) + ' / ' + (g.rateLimitCount || 0) +
        (g.recentMinuteRequests ? ' (1分钟:' + g.recentMinuteRequests + ', 429:' + (g.recentMinuteRateLimits || 0) + ')' : '');
      tr.appendChild(tdCounts);

      const tdPace = document.createElement('td');
      tdPace.textContent = (g.effectiveConcurrency || 1) + '/' + (g.configuredCeiling || 2) +
        ' · ' + (g.requestSpacingMs || 0) + 'ms';
      tr.appendChild(tdPace);

      const tdProbe = document.createElement('td');
      tdProbe.textContent = (g.probeSuccessCount || 0) + ' / ' + (g.probeFailCount || 0);
      tr.appendChild(tdProbe);

      const tdLast = document.createElement('td');
      if (g.lastRateLimitAt) {
        const hdr = g.lastRetryAfterMs ? (' · Retry-After ' + Math.round(g.lastRetryAfterMs / 1000) + 's') : '';
        tdLast.textContent = new Date(g.lastRateLimitAt).toLocaleString() +
          ' (并发' + (g.lastRateLimitConcurrency || 1) + hdr + ')';
      } else {
        tdLast.textContent = '无';
      }
      tr.appendChild(tdLast);
      tb.appendChild(tr);
    });
  }

  async function refreshTelemetry() {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_GATEWAY_TELEMETRY' }).catch(function () { return null; });
    if (resp && resp.ok && resp.telemetry) {
      renderTelemetry(resp.telemetry);
      return;
    }
    try {
      const stored = await chrome.storage.local.get('gatewayTelemetry');
      renderTelemetry(stored && stored.gatewayTelemetry);
    } catch (_) {
      renderTelemetry(null);
    }
  }

  async function probeDefaultGateway() {
    const out = $('gw-probe-out');
    if (out) out.textContent = '正在向当前默认 AI 网关发送单请求探测…';
    const resp = await chrome.runtime.sendMessage({ type: 'PROBE_GATEWAY' }).catch(function (e) {
      return { ok: false, error: String((e && e.message) || e) };
    });
    if (resp && resp.telemetry) renderTelemetry(resp.telemetry);
    if (!out) return;
    if (resp && resp.ok && resp.probe) {
      out.textContent = '探测成功：' + resp.probe.gateway + ' · ' + resp.probe.latencyMs + 'ms' +
        ' · 有效并发 ' + resp.probe.effectiveConcurrency + ' · 间隔 ' + resp.probe.requestSpacingMs + 'ms';
    } else if (resp && resp.probe) {
      out.textContent = '探测受限/失败：' + resp.probe.gateway + ' (HTTP ' + (resp.probe.status || 0) + ') ' + (resp.probe.error || '');
    } else {
      out.textContent = '探测失败：' + ((resp && resp.error) || '请先配置自定义 AI 服务');
    }
  }

  function exportTelemetry() {
    const blob = new Blob([JSON.stringify(latestTelemetry || { gateways: {}, events: [] }, null, 2)], {
      type: 'application/json'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'edutrans-gateway-rate-limits.json';
    a.click();
  }

  async function clearTelemetry() {
    const resp = await chrome.runtime.sendMessage({ type: 'CLEAR_GATEWAY_TELEMETRY' }).catch(function () { return null; });
    renderTelemetry(resp && resp.telemetry ? resp.telemetry : null);
    flash('已清空网关限流记录');
  }

  function bindGatewayTelemetry() {
    if ($('gw-refresh')) $('gw-refresh').addEventListener('click', refreshTelemetry);
    if ($('gw-probe')) $('gw-probe').addEventListener('click', probeDefaultGateway);
    if ($('gw-export')) $('gw-export').addEventListener('click', exportTelemetry);
    if ($('gw-clear')) $('gw-clear').addEventListener('click', clearTelemetry);
  }

  async function savePipeline() {
    const clamp = (value, fallback, min, max) => Math.max(min, Math.min(max, Math.floor(Number(value) || fallback)));
    settings.translationPipeline = Object.assign({}, settings.translationPipeline || {}, {
      enabled: $('opt-pipeline').checked,
      accountConcurrency: clamp($('opt-concurrency').value, 2, 1, 32),
      localThreshold: clamp($('opt-local-threshold').value, 220, 40, 400),
      staggerMs: 180,
      maxPendingParagraphs: 2
    });
    await EduTransCommon.saveSettings(settings);
    flash(EduTransI18n.options.autoSaved);
  }

  function bindFiltersAutoSave() {
    let tt = null;
    $('terms-text').addEventListener('input', function () {
      if (tt) clearTimeout(tt);
      tt = setTimeout(saveTermsNow, 700);
    });
  }

  function updateCfgStatus() {
    const el = $('cfg-status');
    if (!el || !settings) return;
    const def = settings.engines[settings.defaultEngineId];
    let aiCount = 0;
    Object.keys(settings.engines).forEach(function (id) {
      if (settings.engines[id].type === 'openai') aiCount += 1;
    });
    el.textContent = '当前默认: ' +
      (def ? engineName(settings.defaultEngineId, def) : '(未设置)') +
      ' | 已配置大模型服务: ' + aiCount + ' 个';
  }
})();
