// All cloud model requests share an account queue; keys do not multiply its capacity.
// Implements gateway probe-backoff (cooldown -> single-request probe -> gradual AIMD recovery)
// and local-only rate-limit telemetry persisted in chrome.storage.local (never stores keys or text).
(function (global) {
  'use strict';
  const groups = new Map();
  const events = [];
  const MAX_EVENTS = 80;
  const TELEMETRY_KEY = 'gatewayTelemetry';
  const RATE_LIMIT_HEADERS = [
    'retry-after',
    'x-ratelimit-limit-requests', 'x-ratelimit-remaining-requests', 'x-ratelimit-reset-requests',
    'x-ratelimit-limit-tokens', 'x-ratelimit-remaining-tokens', 'x-ratelimit-reset-tokens',
    'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset',
    'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset'
  ];
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const bound = (v, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(v)) ? Number(v) : fallback));

  let persistTimer = null;
  let hydrated = false;
  const persistedSummaries = new Map();

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.local;
  }

  function pruneWindow(arr, now) {
    const cutoff = now - 60000;
    while (arr.length && arr[0] < cutoff) arr.shift();
    return arr.length;
  }

  function groupId(engine) {
    if (String(engine.quotaGroup || '').trim()) return String(engine.quotaGroup).trim();
    try { return new URL(engine.baseUrl).host; } catch (_) { return String(engine.baseUrl || engine.id || 'default'); }
  }

  function applyPersisted(g) {
    const saved = persistedSummaries.get(g.id);
    if (!saved) return;
    g.totalRequests = Math.max(g.totalRequests, Number(saved.totalRequests) || 0);
    g.successCount = Math.max(g.successCount, Number(saved.successCount) || 0);
    g.rateLimitCount = Math.max(g.rateLimitCount, Number(saved.rateLimitCount) || 0);
    g.serverErrorCount = Math.max(g.serverErrorCount, Number(saved.serverErrorCount) || 0);
    g.timeoutCount = Math.max(g.timeoutCount, Number(saved.timeoutCount) || 0);
    g.probeCount = Math.max(g.probeCount, Number(saved.probeCount) || 0);
    g.probeSuccessCount = Math.max(g.probeSuccessCount, Number(saved.probeSuccessCount) || 0);
    g.probeFailCount = Math.max(g.probeFailCount, Number(saved.probeFailCount) || 0);
    g.maxObservedConcurrency = Math.max(g.maxObservedConcurrency, Number(saved.maxObservedConcurrency) || 0);
    g.last429At = Math.max(g.last429At, Number(saved.lastRateLimitAt) || 0);
    g.lastSuccessAt = Math.max(g.lastSuccessAt, Number(saved.lastSuccessAt) || 0);
    if (!g.lastRateLimitConcurrency && saved.lastRateLimitConcurrency) g.lastRateLimitConcurrency = saved.lastRateLimitConcurrency;
    if (!g.lastRateLimitSpacingMs && saved.lastRateLimitSpacingMs) g.lastRateLimitSpacingMs = saved.lastRateLimitSpacingMs;
    if (!g.lastRetryAfterMs && saved.lastRetryAfterMs) g.lastRetryAfterMs = saved.lastRetryAfterMs;
    if (!Object.keys(g.lastRateLimitHeaders).length && saved.lastRateLimitHeaders) g.lastRateLimitHeaders = Object.assign({}, saved.lastRateLimitHeaders);
    if (!g.lastError && saved.lastError) g.lastError = saved.lastError;
    if (saved.blockedUntil && saved.blockedUntil > Date.now()) {
      g.blockedUntil = Math.max(g.blockedUntil, saved.blockedUntil);
      g.state = 'cooldown';
      g.limit = Math.min(g.limit, Math.max(1, Number(saved.effectiveConcurrency) || 1));
      g.spacing = Math.max(g.spacing, Number(saved.requestSpacingMs) || g.initialSpacing);
    }
  }

  function hydrateTelemetry() {
    if (hydrated || !hasChromeStorage()) return;
    hydrated = true;
    try {
      chrome.storage.local.get(TELEMETRY_KEY).then(stored => {
        const data = stored && stored[TELEMETRY_KEY];
        if (!data || typeof data !== 'object') return;
        if (Array.isArray(data.events) && !events.length) {
          events.push(...data.events.slice(-MAX_EVENTS));
        }
        if (data.gateways && typeof data.gateways === 'object') {
          Object.keys(data.gateways).forEach(id => {
            persistedSummaries.set(id, data.gateways[id]);
            if (groups.has(id)) applyPersisted(groups.get(id));
          });
        }
      }).catch(() => {});
    } catch (_) {}
  }

  function serializeGroup(g) {
    const now = Date.now();
    return {
      account: g.id,
      state: g.state,
      configuredCeiling: g.ceiling,
      effectiveConcurrency: g.limit,
      active: g.active,
      queued: g.queue.length,
      keyCount: g.keys.size,
      requestSpacingMs: g.spacing,
      blockedUntil: g.blockedUntil,
      cooldownRemainingMs: Math.max(0, g.blockedUntil - now),
      consecutiveRateLimits: g.consecutive429,
      probeInFlight: g.probeInFlight,
      totalRequests: g.totalRequests,
      successCount: g.successCount,
      rateLimitCount: g.rateLimitCount,
      serverErrorCount: g.serverErrorCount,
      timeoutCount: g.timeoutCount,
      probeCount: g.probeCount,
      probeSuccessCount: g.probeSuccessCount,
      probeFailCount: g.probeFailCount,
      maxObservedConcurrency: g.maxObservedConcurrency,
      recentMinuteRequests: pruneWindow(g.recentTimestamps, now),
      recentMinuteRateLimits: pruneWindow(g.recent429Timestamps, now),
      lastRateLimitAt: g.last429At || 0,
      lastSuccessAt: g.lastSuccessAt || 0,
      lastRateLimitConcurrency: g.lastRateLimitConcurrency || 0,
      lastRateLimitSpacingMs: g.lastRateLimitSpacingMs || 0,
      lastRetryAfterMs: g.lastRetryAfterMs || 0,
      lastRateLimitHeaders: Object.assign({}, g.lastRateLimitHeaders),
      lastError: g.lastError || ''
    };
  }

  function buildTelemetryPayload() {
    const gateways = {};
    persistedSummaries.forEach((summary, id) => {
      if (!groups.has(id)) gateways[id] = summary;
    });
    groups.forEach((g, id) => {
      gateways[id] = serializeGroup(g);
    });
    return {
      version: 1,
      updatedAt: Date.now(),
      gateways: gateways,
      events: events.slice(-MAX_EVENTS)
    };
  }

  function schedulePersist(immediate) {
    if (!hasChromeStorage()) return;
    const write = () => {
      persistTimer = null;
      try {
        chrome.storage.local.set({ [TELEMETRY_KEY]: buildTelemetryPayload() }).catch(() => {});
      } catch (_) {}
    };
    if (immediate) {
      if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
      write();
      return;
    }
    if (!persistTimer) persistTimer = setTimeout(write, 1200);
  }

  function recordEvent(entry) {
    events.push(entry);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    schedulePersist(true);
  }

  function getGroup(engine, ctx) {
    hydrateTelemetry();
    const id = groupId(engine), ceiling = Math.floor(bound(ctx.accountConcurrency, 2, 1, 32));
    const initialSpacing = Math.floor(bound(ctx.staggerMs, 180, 0, 1000));
    if (!groups.has(id)) {
      const g = {
        id, ceiling, limit: ceiling, active: 0, queue: [], keys: new Map(), round: 0,
        blockedUntil: 0, recovered: 0, spacing: initialSpacing, initialSpacing, lastStarted: 0, drainTimer: null,
        state: 'normal', probeInFlight: false, consecutive429: 0, cooldownEpoch: 0,
        totalRequests: 0, successCount: 0, rateLimitCount: 0, serverErrorCount: 0, timeoutCount: 0,
        probeCount: 0, probeSuccessCount: 0, probeFailCount: 0, maxObservedConcurrency: 0,
        last429At: 0, lastSuccessAt: 0, lastRateLimitConcurrency: 0, lastRateLimitSpacingMs: 0,
        lastRetryAfterMs: 0, lastRateLimitHeaders: {}, lastError: '',
        recentTimestamps: [], recent429Timestamps: []
      };
      groups.set(id, g);
      applyPersisted(g);
    }
    const g = groups.get(id);
    g.initialSpacing = initialSpacing; g.spacing = Math.max(g.spacing, initialSpacing);
    if (g.ceiling !== ceiling) { g.ceiling = ceiling; g.limit = Math.min(ceiling, g.limit); }
    return g;
  }

  function cancelled() { const error = new Error('翻译已停止'); error.name = 'AbortError'; return error; }

  function scheduleDrain(g, delayMs) {
    if (g.drainTimer) clearTimeout(g.drainTimer);
    g.drainTimer = setTimeout(() => { g.drainTimer = null; drain(g); }, Math.max(1, delayMs));
  }

  function drain(g) {
    const now = Date.now();
    const due = Math.max(g.blockedUntil, g.lastStarted + g.spacing);
    if (now < due) {
      if (!g.drainTimer) scheduleDrain(g, due - now);
      return;
    }
    if (g.state === 'cooldown') {
      g.state = 'probing';
      g.probeInFlight = false;
    }
    g.queue.sort((a, b) => a.priority - b.priority || a.created - b.created);
    while (g.queue.length) {
      if (g.state === 'probing') {
        if (g.probeInFlight || g.active > 0) return;
        const waiter = g.queue.shift();
        waiter.cleanup();
        g.active++;
        g.probeInFlight = true;
        g.probeCount++;
        g.lastStarted = Date.now();
        let released = false;
        const activeAtStart = g.active;
        const epoch = g.cooldownEpoch;
        waiter.resolve({
          isProbe: true,
          epoch,
          activeAtStart,
          release: () => {
            if (released) return;
            released = true;
            g.active = Math.max(0, g.active - 1);
            if (g.state === 'probing') g.probeInFlight = false;
            drain(g);
          }
        });
        return;
      }
      if (g.active >= g.limit) return;
      const waiter = g.queue.shift();
      waiter.cleanup();
      g.active++;
      g.maxObservedConcurrency = Math.max(g.maxObservedConcurrency, g.active);
      g.lastStarted = Date.now();
      let released = false;
      const activeAtStart = g.active;
      const epoch = g.cooldownEpoch;
      waiter.resolve({
        isProbe: false,
        epoch,
        activeAtStart,
        release: () => {
          if (released) return;
          released = true;
          g.active = Math.max(0, g.active - 1);
          drain(g);
        }
      });
      if (g.spacing && g.queue.length) { drain(g); return; }
    }
  }

  function acquire(g, ctx, deadline) {
    return new Promise((resolve, reject) => {
      if (ctx.signal?.aborted) return reject(cancelled());
      if (Date.now() >= deadline) { const e = new Error('翻译等待超时，请重试'); e.timeout = true; return reject(e); }
      let timer;
      const waiter = { resolve, priority: Number(ctx.priority) || 0, created: Date.now(), cleanup: () => { clearTimeout(timer); ctx.signal?.removeEventListener('abort', abort); } };
      const remove = error => { const index = g.queue.indexOf(waiter); if (index < 0) return; g.queue.splice(index, 1); waiter.cleanup(); reject(error); };
      const abort = () => remove(cancelled());
      timer = setTimeout(() => { const e = new Error('翻译等待超时，请重试'); e.timeout = true; remove(e); }, Math.max(1, deadline - Date.now()));
      ctx.signal?.addEventListener('abort', abort, { once: true });
      g.queue.push(waiter); drain(g);
    });
  }

  function keys(engine) {
    return [...new Set([engine.apiKey, ...(Array.isArray(engine.apiKeys) ? engine.apiKeys : [])].filter(k => typeof k === 'string' && k.trim()).map(k => k.trim()))];
  }

  function pickKey(g, engine) {
    const available = keys(engine);
    if (!available.length) return { value: '', state: { active: 0 } };
    const candidates = available.map(value => {
      if (!g.keys.has(value)) g.keys.set(value, { active: 0, unavailableUntil: 0 });
      return { value, state: g.keys.get(value) };
    }).filter(k => k.state.unavailableUntil <= Date.now());
    if (!candidates.length) throw new Error('此账户的已配置密钥暂不可用，请检查设置');
    const min = Math.min(...candidates.map(k => k.state.active));
    const idle = candidates.filter(k => k.state.active === min);
    return idle[g.round++ % idle.length];
  }

  function redact(text, engine) {
    let safe = String(text || ''); for (const key of keys(engine)) safe = safe.split(key).join('[已隐藏]');
    return safe.slice(0, 220);
  }

  function parseDurationMs(raw) {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const num = Number(s);
    if (Number.isFinite(num)) {
      if (num > 1e9) return Math.max(0, num * 1000 - Date.now());
      return Math.max(0, num * 1000);
    }
    const date = Date.parse(s);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
    let total = 0, matched = false;
    const re = /(\d+(?:\.\d+)?)(ms|s|m|h)/gi;
    let m;
    while ((m = re.exec(s))) {
      matched = true;
      const v = Number(m[1]), u = m[2].toLowerCase();
      total += u === 'ms' ? v : u === 's' ? v * 1000 : u === 'm' ? v * 60000 : v * 3600000;
    }
    return matched ? Math.max(0, total) : null;
  }

  function extractRateLimitHeaders(res) {
    const out = {};
    if (!res || !res.headers || typeof res.headers.get !== 'function') return out;
    for (const name of RATE_LIMIT_HEADERS) {
      const value = res.headers.get(name);
      if (value != null && String(value).trim() !== '') out[name] = String(value).trim().slice(0, 80);
    }
    return out;
  }

  function retryDelayFromHeaders(headers) {
    if (!headers || typeof headers !== 'object') return null;
    for (const key of ['retry-after', 'x-ratelimit-reset-requests', 'x-ratelimit-reset', 'ratelimit-reset']) {
      if (headers[key] !== undefined) {
        const ms = parseDurationMs(headers[key]);
        if (ms !== null) return Math.min(60000, Math.max(250, Math.round(ms)));
      }
    }
    return null;
  }

  function validateEndpoint(base) {
    let parsed;
    try { parsed = new URL(base); } catch (_) { throw new Error('翻译服务地址无效'); }
    if (parsed.username || parsed.password || (parsed.protocol !== 'https:' &&
        !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)))) {
      throw new Error('翻译服务必须使用 HTTPS；本机服务可使用 HTTP');
    }
    return parsed;
  }

  async function request(engine, body, ctx) {
    ctx = ctx || {}; const g = getGroup(engine, ctx);
    const base = String(engine.baseUrl || '').trim().replace(/\/+$/, '');
    validateEndpoint(base);
    const timeout = bound(engine.timeoutMs || ctx.timeoutMs, 30000, 100, 180000);
    const deadline = Date.now() + bound(ctx.deadlineMs, Math.max(120000, timeout), 100, 180000);
    let last;
    for (let attempt = 0; attempt < 4; attempt++) {
      const slot = await acquire(g, ctx, deadline);
      let selected, timer, externalAbort;
      const startedAt = Date.now();
      g.totalRequests++;
      g.recentTimestamps.push(startedAt);
      pruneWindow(g.recentTimestamps, startedAt);
      try {
        selected = pickKey(g, engine); selected.state.active++;
        const controller = new AbortController();
        const duration = Math.max(1, Math.min(timeout, deadline - Date.now()));
        externalAbort = () => controller.abort();
        ctx.signal?.addEventListener('abort', externalAbort, { once: true });
        if (ctx.signal?.aborted) throw cancelled();
        const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
        const headers = { 'Content-Type': 'application/json' };
        if (selected.value) headers.Authorization = 'Bearer ' + selected.value;
        const expiry = new Promise((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            const e = new Error('翻译请求超时，请重试');
            e.timeout = true;
            reject(e);
          }, duration);
        });
        const data = await Promise.race([expiry, (async () => {
          const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal, redirect: 'error' });
          const rlHeaders = extractRateLimitHeaders(res);
          if (Object.keys(rlHeaders).length) Object.assign(g.lastRateLimitHeaders, rlHeaders);
          if (!res.ok) {
            const e = new Error('AI HTTP ' + res.status);
            e.status = res.status;
            e.rateLimitHeaders = rlHeaders;
            if (res.status === 429 || res.status === 503) {
              const headerMs = retryDelayFromHeaders(rlHeaders);
              if (headerMs !== null) e.delay = headerMs;
            }
            try { const json = await res.json(); e.message += ': ' + redact(json.error?.message || json.message || '', engine); } catch (_) {}
            throw e;
          }
          const json = await res.json();
          if (json.error) { const e = new Error('AI ' + redact(json.error.message || '请求失败', engine)); e.code = json.error.code; throw e; }
          return json;
        })()]);
        const now = Date.now();
        g.successCount++;
        g.lastSuccessAt = now;
        if (slot.isProbe) {
          g.probeSuccessCount++;
          g.state = 'normal';
          g.probeInFlight = false;
          g.consecutive429 = 0;
          recordEvent({
            ts: now,
            type: 'probe_ok',
            gateway: g.id,
            model: (body && body.model) || engine.model || '',
            status: 200,
            latencyMs: now - startedAt,
            effectiveConcurrency: g.limit,
            spacingMs: g.spacing,
            headers: Object.assign({}, g.lastRateLimitHeaders)
          });
        } else {
          g.recovered++;
          if (g.recovered >= 6 && now >= g.blockedUntil) {
            if (g.limit < g.ceiling) g.limit++;
            g.spacing = g.spacing <= 500 ? g.initialSpacing : Math.max(g.initialSpacing, Math.floor(g.spacing / 2));
            g.recovered = 0;
          }
          schedulePersist(false);
        }
        return data;
      } catch (e) {
        if (ctx.signal?.aborted) e = cancelled();
        if (!e.status && !e.timeout && e.name !== 'AbortError') e.transport = true;
        last = e;
        g.recovered = 0;
        const now = Date.now();
        if (e.timeout) g.timeoutCount++;
        if (e.status >= 500) g.serverErrorCount++;
        if ((e.status === 401 || e.status === 403) && selected && selected.value) {
          selected.state.unavailableUntil = now + 5 * 60 * 1000;
        }
        const isRateLimit = e.status === 429 || (e.status === 503 && (Number.isFinite(e.delay) || /rate\s*limit|too many|限流/i.test(e.message || '')));
        if (isRateLimit) {
          e.rateLimited = true;
          g.rateLimitCount++;
          g.last429At = now;
          g.recent429Timestamps.push(now);
          pruneWindow(g.recent429Timestamps, now);
          g.lastRateLimitConcurrency = slot.activeAtStart;
          if (e.rateLimitHeaders && Object.keys(e.rateLimitHeaders).length) {
            Object.assign(g.lastRateLimitHeaders, e.rateLimitHeaders);
          }
          g.lastError = redact(e.message, engine);
          const sameCooldownBurst = !slot.isProbe && g.state === 'cooldown' && slot.epoch < g.cooldownEpoch;
          if (slot.isProbe) {
            g.probeFailCount++;
            g.probeInFlight = false;
          }
          if (!sameCooldownBurst) {
            g.consecutive429++;
            g.cooldownEpoch++;
            g.limit = Math.max(1, Math.floor(g.limit / 2));
            g.spacing = Math.min(15000, Math.max(500, g.spacing * 2));
          }
          const explicitDelay = Number.isFinite(e.delay) && e.delay > 0 ? e.delay : null;
          const expDelay = Math.min(30000, 1000 * Math.pow(2, Math.min(Math.max(0, g.consecutive429 - 1), 4)));
          const waitMs = explicitDelay !== null ? Math.max(explicitDelay, g.spacing) : Math.max(expDelay, g.spacing);
          g.lastRetryAfterMs = explicitDelay || 0;
          g.lastRateLimitSpacingMs = g.spacing;
          g.state = 'cooldown';
          g.blockedUntil = Math.max(g.blockedUntil, now + waitMs);
          if (g.queue.length) scheduleDrain(g, Math.max(1, g.blockedUntil - now) + 1);
          recordEvent({
            ts: now,
            type: slot.isProbe ? 'probe_429' : 'rate_limit',
            gateway: g.id,
            model: (body && body.model) || engine.model || '',
            status: e.status,
            latencyMs: now - startedAt,
            concurrencyAtEvent: slot.activeAtStart,
            effectiveConcurrency: g.limit,
            spacingMs: g.spacing,
            retryAfterMs: explicitDelay,
            backoffMs: waitMs,
            streak: g.consecutive429,
            headers: Object.assign({}, e.rateLimitHeaders || {}),
            message: g.lastError
          });
        } else if (e.status === 503) {
          g.limit = Math.max(1, Math.floor(g.limit / 2));
          g.lastError = redact(e.message, engine);
          if (slot.isProbe) {
            g.probeFailCount++;
            g.probeInFlight = false;
            g.state = 'cooldown';
            const waitMs = Math.max(g.spacing, 1000);
            g.blockedUntil = Math.max(g.blockedUntil, now + waitMs);
            if (g.queue.length) scheduleDrain(g, waitMs + 1);
          }
          schedulePersist(false);
        } else if (e.name !== 'AbortError') {
          g.lastError = redact(e.message, engine);
          schedulePersist(false);
        }
        const maxRetries = isRateLimit ? 3 : 2;
        const retry = isRateLimit || e.status >= 500 || ((e.status === 401 || e.status === 403) && keys(engine).length > 1);
        if (!retry || attempt >= maxRetries) throw e;
      } finally {
        if (timer) clearTimeout(timer);
        if (externalAbort) ctx.signal?.removeEventListener('abort', externalAbort);
        if (selected) selected.state.active = Math.max(0, selected.state.active - 1);
        slot.release();
      }
      if (!last.rateLimited) await sleep(Math.min(1500, 300 * (attempt + 1)));
    }
    throw last;
  }

  async function probe(engine, ctx) {
    const startedAt = Date.now();
    const g = getGroup(engine, ctx || {});
    const body = {
      model: engine.model || '',
      max_tokens: 16,
      temperature: 0,
      stream: false,
      messages: [
        { role: 'system', content: 'Reply with OK.' },
        { role: 'user', content: 'ping' }
      ]
    };
    try {
      await request(engine, body, Object.assign({ priority: -10, deadlineMs: 25000 }, ctx || {}));
      return {
        ok: true,
        gateway: g.id,
        status: 200,
        latencyMs: Date.now() - startedAt,
        state: g.state,
        effectiveConcurrency: g.limit,
        requestSpacingMs: g.spacing,
        rateLimitHeaders: Object.assign({}, g.lastRateLimitHeaders)
      };
    } catch (e) {
      return {
        ok: false,
        gateway: g.id,
        status: e.status || 0,
        latencyMs: Date.now() - startedAt,
        error: redact(e.message || String(e), engine),
        state: g.state,
        effectiveConcurrency: g.limit,
        requestSpacingMs: g.spacing,
        cooldownRemainingMs: Math.max(0, g.blockedUntil - Date.now()),
        rateLimitHeaders: Object.assign({}, e.rateLimitHeaders || g.lastRateLimitHeaders)
      };
    }
  }

  function snapshot() {
    hydrateTelemetry();
    return [...groups.values()].map(serializeGroup);
  }

  function telemetry() {
    hydrateTelemetry();
    return buildTelemetryPayload();
  }

  async function clearTelemetry() {
    events.length = 0;
    persistedSummaries.clear();
    groups.forEach(g => {
      g.totalRequests = 0; g.successCount = 0; g.rateLimitCount = 0;
      g.serverErrorCount = 0; g.timeoutCount = 0;
      g.probeCount = 0; g.probeSuccessCount = 0; g.probeFailCount = 0;
      g.maxObservedConcurrency = 0; g.last429At = 0; g.lastSuccessAt = 0;
      g.lastRateLimitConcurrency = 0; g.lastRateLimitSpacingMs = 0;
      g.lastRetryAfterMs = 0; g.lastRateLimitHeaders = {}; g.lastError = '';
      g.recentTimestamps = []; g.recent429Timestamps = [];
    });
    if (hasChromeStorage()) {
      try { await chrome.storage.local.remove(TELEMETRY_KEY); } catch (_) {}
    }
    return buildTelemetryPayload();
  }

  global.EduTransScheduler = { request, probe, snapshot, telemetry, clearTelemetry, groupId };
})(typeof self !== 'undefined' ? self : this);
