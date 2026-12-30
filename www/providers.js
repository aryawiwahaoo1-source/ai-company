/* Penyedia AI mandiri (tanpa Claude Artifact). Kunci API milik pemilik, dimasukkan saat dipakai, tidak ada di dalam kode/APK. */
(function (root) {
  const PRESETS = {
    gemini: {
      label: 'Google Gemini (ada paket gratis, perlu kunci dari AI Studio)',
      kind: 'gemini',
      base: 'https://generativelanguage.googleapis.com/v1beta',
      models: { quick: 'gemini-flash-latest', default: 'gemini-flash-latest', complex: 'gemini-flash-latest' },
      choices: ['gemini-flash-latest', 'gemini-2.0-flash', 'gemini-2.5-flash'],
      free: true
    },
    groq: {
      label: 'Groq (ada paket gratis, sangat cepat, kompatibel OpenAI)',
      kind: 'openai',
      base: 'https://api.groq.com/openai/v1',
      models: { quick: 'llama-3.1-8b-instant', default: 'llama-3.3-70b-versatile', complex: 'llama-3.3-70b-versatile' },
      choices: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'gemma2-9b-it', 'mixtral-8x7b-32768'],
      free: true
    },
    openrouter: {
      label: 'OpenRouter (ada model gratis, kompatibel OpenAI)',
      kind: 'openai',
      base: 'https://openrouter.ai/api/v1',
      models: { quick: '', default: '', complex: '' },
      choices: [],
      free: true
    },
    custom: {
      label: 'Kustom (alamat kompatibel OpenAI, mis. server lokal Anda)',
      kind: 'openai',
      base: '',
      models: { quick: '', default: '', complex: '' },
      choices: [],
      free: true
    }
  };

  class ProviderError extends Error {
    constructor(msg, code, status) { super(msg); this.code = code; this.status = status; }
  }

  function mapStatus(status, body) {
    const t = String(body || '').slice(0, 300);
    if (status === 429) return new ProviderError('Batas pemakaian layanan AI tercapai (429). ' + t, 'rate_limited', status);
    if (status === 401 || status === 403) return new ProviderError('Kunci API ditolak (' + status + '). Periksa kunci di Pengaturan.', 'auth', status);
    if (status === 400 || status === 404) return new ProviderError('Permintaan ditolak (' + status + '): ' + t, 'bad_request', status);
    return new ProviderError('Layanan AI error (' + status + '): ' + t, 'server', status);
  }

  // cfg: {preset, base, apiKey, models:{tier:model}, agentModels:{agentId:model}, fetch, timeoutMs}
  function create(cfg, hooks) {
    hooks = hooks || {};
    const P = PRESETS[cfg.preset] || PRESETS.custom;
    const kind = cfg.kind || P.kind;
    const base = (cfg.base || P.base || '').replace(/\/+$/, '');
    const f = cfg.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);

    const modelFor = (tier, req) => {
      if (req && req.config && req.config.model && String(req.config.model).trim()) return String(req.config.model).trim();
      if (req && req.agentId && cfg.agentModels && cfg.agentModels[req.agentId]) return String(cfg.agentModels[req.agentId]).trim();
      return (cfg.models && (cfg.models[tier] || cfg.models.default)) || (P.models && (P.models[tier] || P.models.default)) || '';
    };

    async function call(req) {
      if (!f) throw new ProviderError('fetch tidak tersedia', 'bad_request', 0);
      if (!cfg.apiKey) throw new ProviderError('Kunci API belum diisi di Pengaturan', 'auth', 0);
      if (!base) throw new ProviderError('Alamat layanan belum diisi', 'bad_request', 0);
      const tier = (req.config && req.config.modelTier) || 'default';
      const model = modelFor(tier, req);
      if (!model) throw new ProviderError('Nama model belum diisi di Pengaturan', 'bad_request', 0);

      const jsonMode = req.jsonMode !== false; // default true agar alur JSON agen tetap kompatibel
      const userText = jsonMode ? (req.user + '\n\nBalas HANYA dengan satu objek JSON sesuai kontrak.') : req.user;
      if (hooks.before) await hooks.before({ model, agentId: req.agentId });

      let url, init, parse;
      if (kind === 'gemini') {
        url = base + '/models/' + encodeURIComponent(model) + ':generateContent';
        const genCfg = jsonMode ? { responseMimeType: 'application/json' } : { temperature: 0.7 };
        init = {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.system }] },
            contents: [{ role: 'user', parts: [{ text: userText }] }],
            generationConfig: genCfg
          })
        };
        parse = j => {
          const c = j.candidates && j.candidates[0];
          const text = c && c.content && c.content.parts ? c.content.parts.map(p => p.text || '').join('') : '';
          const u = j.usageMetadata || {};
          return { text, inTok: u.promptTokenCount || 0, outTok: u.candidatesTokenCount || 0 };
        };
      } else {
        url = base + '/chat/completions';
        const bodyObj = {
          model,
          messages: [{ role: 'system', content: req.system }, { role: 'user', content: userText }],
          temperature: jsonMode ? 0.3 : 0.7
        };
        if (jsonMode) bodyObj.response_format = { type: 'json_object' };
        init = {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.apiKey },
          body: JSON.stringify(bodyObj)
        };
        parse = j => {
          const m = j.choices && j.choices[0] && j.choices[0].message;
          const u = j.usage || {};
          return { text: (m && m.content) || '', inTok: u.prompt_tokens || 0, outTok: u.completion_tokens || 0 };
        };
      }

      const TO = cfg.timeoutMs || 90000;
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ac ? setTimeout(() => ac.abort(), TO) : null;
      if (ac) init.signal = ac.signal;

      let res, raw;
      try {
        res = await f(url, init);
        raw = await res.text();
      } catch (e) {
        if (timer) clearTimeout(timer);
        if (e && e.name === 'AbortError') {
          throw new ProviderError('Layanan AI tidak menjawab dalam ' + Math.round(TO / 1000) + ' detik (waktu habis). Coba lagi.', 'timeout', 0);
        }
        throw new ProviderError('Tidak bisa menghubungi layanan AI (jaringan): ' + (e.message || e), 'network', 0);
      }
      if (timer) clearTimeout(timer);
      if (!res.ok) throw mapStatus(res.status, raw);

      let j;
      try { j = JSON.parse(raw); } catch (e) { throw new ProviderError('Balasan layanan bukan JSON', 'server', res.status); }
      const r = parse(j);
      if (!r.text) throw new ProviderError('Balasan AI kosong', 'server', res.status);
      if (!r.inTok && !r.outTok) {
        r.inTok = Math.ceil((req.system.length + req.user.length) / 3.5);
        r.outTok = Math.ceil(r.text.length / 3.5);
        r.estimated = true;
      }
      if (hooks.after) await hooks.after({ model, agentId: req.agentId, inTok: r.inTok, outTok: r.outTok, estimated: !!r.estimated });
      return r.text;
    }

    async function testConnection() {
      const t0 = Date.now();
      const text = await call({
        agentId: '_test',
        system: 'Kamu asisten uji koneksi.',
        user: 'Balas dengan satu kata: OK',
        jsonMode: false,
        config: { modelTier: 'quick' }
      });
      return { ok: true, latencyMs: Date.now() - t0, reply: String(text).slice(0, 60) };
    }

    return { kind, base, modelFor, call, testConnection };
  }

  const API = { PRESETS, create, ProviderError };
  if (typeof module !== 'undefined') module.exports = API; else root.Providers = API;
})(typeof window !== 'undefined' ? window : globalThis);
