/* AI COMPANY ENGINE — inti: orkestrasi 10 agen, profil kustom, chat pribadi, meeting, kalender, serah terima, revisi, persetujuan, memori, penyimpanan. */
(function (root) {
  const isNode = typeof module !== 'undefined';
  const Agents = isNode ? require('./agents.js') : root.Agents;
  const Bridge = isNode ? require('./bridge.js') : root.Bridge;
  const STATUS = ['PENDING', 'IN_PROGRESS', 'WAITING_FOR_REVIEW', 'REVISION_REQUIRED', 'COMPLETED', 'FAILED'];
  const ORDER = Agents.AGENTS.map(a => a.id);
  const clone = o => JSON.parse(JSON.stringify(o));

  // ---------- Penyimpanan ----------
  class MemoryStorage {
    constructor() { this.m = new Map(); }
    async get(k) { return this.m.has(k) ? clone(this.m.get(k)) : null; }
    async set(k, v) { this.m.set(k, clone(v)); }
    async del(k) { this.m.delete(k); }
    async keys(prefix) { return [...this.m.keys()].filter(k => k.startsWith(prefix || '')); }
  }

  class FileStorage { // hanya Node
    constructor(dir) { this.fs = require('fs'); this.path = require('path'); this.dir = dir; this.fs.mkdirSync(dir, { recursive: true }); }
    f(k) { return this.path.join(this.dir, encodeURIComponent(k) + '.json'); }
    async get(k) { try { return JSON.parse(this.fs.readFileSync(this.f(k), 'utf8')); } catch (e) { return null; } }
    async set(k, v) { const t = this.f(k) + '.tmp'; this.fs.writeFileSync(t, JSON.stringify(v)); this.fs.renameSync(t, this.f(k)); }
    async del(k) { try { this.fs.unlinkSync(this.f(k)); } catch (e) { } }
    async keys(prefix) { return this.fs.readdirSync(this.dir).filter(n => n.endsWith('.json')).map(n => decodeURIComponent(n.slice(0, -5))).filter(k => k.startsWith(prefix || '')); }
  }

  // ---------- Kebijakan izin YouTube ----------
  const DEFAULT_POLICY = {
    allow: ['upload', 'set_metadata', 'set_thumbnail', 'set_visibility_private', 'set_visibility_unlisted', 'read_status'],
    needs_approval: ['set_visibility_public', 'schedule_publish', 'update_published_video'],
    deny: ['delete_video', 'change_channel_settings', 'change_monetization', 'manage_other_channel']
  };
  function checkPolicy(action, policy) {
    policy = policy || DEFAULT_POLICY;
    if (policy.deny.includes(action)) return 'deny';
    if (policy.needs_approval.includes(action)) return 'needs_approval';
    if (policy.allow.includes(action)) return 'allow';
    return 'deny';
  }

  // ---------- Alat (tool) bawaan ----------
  const NullTools = {
    videoBridge: {
      validate: (p, o) => Bridge.validate(p, o),
      render: async () => ({ integration_status: 'NOT_CONNECTED', note: 'Mesin render belum terhubung (butuh server/API).' })
    },
    youtube: {
      upload: async () => ({ integration_status: 'NOT_CONNECTED', note: 'OAuth YouTube belum dikonfigurasi.' })
    }
  };

  function parseJSON(raw) {
    if (raw && typeof raw === 'object') return raw;
    let s = String(raw == null ? '' : raw).trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('tidak ada objek JSON');
    return JSON.parse(s.slice(a, b + 1));
  }

  class Engine {
    constructor(o) {
      this.storage = o.storage;
      this.provider = o.provider;
      this.tools = Object.assign({}, NullTools, o.tools || {});
      this.now = o.now || (() => new Date().toISOString());
      this.sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
      this.slowBackoff = o.slowBackoff !== undefined ? o.slowBackoff : !o.sleep;
      this.onEvent = o.onEvent || (() => { });
      this.policy = o.policy || DEFAULT_POLICY;
      this.maxRevisions = o.maxRevisions == null ? 2 : o.maxRevisions;
      this.configs = {};
      this._n = 0; this._q = {}; this._run = {};
    }
    uid(p) { this._n++; return p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + this._n; }
    _lock(id, fn) { const prev = this._q[id] || Promise.resolve(); const next = prev.catch(() => { }).then(fn); this._q[id] = next; return next; }

    // --- Profil Karyawan Kustom ---
    async getAgentProfile(agentId) {
      const base = Agents.byId(agentId);
      if (!base) return null;
      const custom = (await this.storage.get('profile:' + agentId)) || {};
      return Object.assign({}, base, {
        name: custom.name || base.name,
        avatar: custom.avatar || base.avatar || '🤖',
        personality: custom.personality || base.personality || '',
        style: custom.style || base.style || '',
        ownerInstruction: custom.ownerInstruction || '',
        model: custom.model || (base.config && base.config.model) || '',
        config: Object.assign({}, base.config, custom.model ? { model: custom.model } : {})
      });
    }
    async updateAgentProfile(agentId, patch) {
      const base = Agents.byId(agentId);
      if (!base) throw new Error('karyawan tidak dikenal: ' + agentId);
      const cur = (await this.storage.get('profile:' + agentId)) || {};
      const next = Object.assign({}, cur, {
        name: patch.name !== undefined ? String(patch.name).trim() || base.name : cur.name,
        avatar: patch.avatar !== undefined ? String(patch.avatar).trim() || base.avatar : cur.avatar,
        personality: patch.personality !== undefined ? String(patch.personality).trim() : cur.personality,
        style: patch.style !== undefined ? String(patch.style).trim() : cur.style,
        ownerInstruction: patch.ownerInstruction !== undefined ? String(patch.ownerInstruction).trim() : cur.ownerInstruction,
        model: patch.model !== undefined ? String(patch.model).trim() : cur.model,
        updatedAt: this.now()
      });
      await this.storage.set('profile:' + agentId, next);
      return this.getAgentProfile(agentId);
    }

    // --- Chat Pribadi 1-on-1 dengan Karyawan ---
    async getChat(agentId) { return (await this.storage.get('chat:' + agentId)) || []; }
    async clearChat(agentId) { await this.storage.del('chat:' + agentId); return []; }
    async chatWithAgent(agentId, ownerMessage) {
      const text = String(ownerMessage || '').trim();
      if (!text) throw new Error('pesan kosong');
      const profile = await this.getAgentProfile(agentId);
      if (!profile) throw new Error('karyawan tidak dikenal: ' + agentId);
      const mem = await this.getMemory(agentId);
      const history = await this.getChat(agentId);
      const projects = await this.listProjects();
      const activeSummary = projects.slice(-3).map(p => ({
        title: p.title, status: p.status,
        myTask: (() => { const t = this.task(p, agentId); return t ? { status: t.status, revision: t.revision, error: t.error } : null; })()
      }));

      const system = Agents.CHAT_COMMON +
        '\nIDENTITAS: Nama=' + profile.name + ', Jabatan=' + profile.title + ' (karyawan #' + profile.no + ').' +
        '\nKEPRIBADIAN: ' + profile.personality +
        '\nGAYA KOMUNIKASI: ' + profile.style +
        '\nTUGAS UTAMA: ' + profile.duties +
        (profile.ownerInstruction ? '\nINSTRUKSI KHUSUS OWNER: ' + profile.ownerInstruction : '');

      const payload = {
        konteks_proyek_terakhir: activeSummary,
        memori_kerjamu: mem.notes.slice(-6).map(n => n.note),
        riwayat_chat_terakhir: history.slice(-8),
        pesan_owner: text
      };

      const reply = await this.provider.call({
        agentId: profile.id,
        system,
        user: JSON.stringify(payload),
        jsonMode: false,
        config: profile.config
      });

      const now = this.now();
      history.push({ role: 'owner', text, at: now });
      history.push({ role: 'agent', name: profile.name, text: reply, at: now });
      await this.storage.set('chat:' + agentId, history.slice(-60));
      return { agentId, name: profile.name, reply, at: now };
    }

    // --- Meeting Perusahaan ---
    async listMeetings() { return (await this.storage.get('meetings:list')) || []; }
    async holdMeeting({ topic, participantIds, ownerPrompt }) {
      const ids = (Array.isArray(participantIds) && participantIds.length ? participantIds : ORDER).filter(id => Agents.byId(id));
      if (!topic || !ownerPrompt) throw new Error('topic dan ownerPrompt wajib');
      const projects = await this.listProjects();
      const companySnapshot = projects.slice(-3).map(p => ({ title: p.title, status: p.status }));
      const transcript = [];

      for (const id of ids) {
        const profile = await this.getAgentProfile(id);
        const mem = await this.getMemory(id);
        const system = Agents.CHAT_COMMON +
          '\nKamu hadir dalam MEETING perusahaan dengan topik: "' + topic + '".' +
          '\nIDENTITAS: ' + profile.name + ' — ' + profile.title +
          '\nKEPRIBADIAN: ' + profile.personality +
          '\nTUGAS: ' + profile.duties +
          '\nBerikan tanggapan atau laporan singkat (2-4 kalimat) sesuai peran dan tanggung jawabmu sendiri. Jangan mengulang tanggapan karyawan lain secara generik.';
        const user = JSON.stringify({
          arahan_owner: ownerPrompt,
          status_proyek: companySnapshot,
          memori_terakhir: mem.notes.slice(-3).map(n => n.note),
          pembicaraan_sebelumnya: transcript.slice(-5).map(x => x.name + ': ' + x.text)
        });
        let reply;
        try {
          reply = await this.provider.call({ agentId: id, system, user, jsonMode: false, config: profile.config });
        } catch (e) {
          reply = '[Gagal merespons: ' + (e.message || e.code || e) + ']';
        }
        transcript.push({ agentId: id, name: profile.name, title: profile.title, text: reply, at: this.now() });
      }

      const meeting = { id: this.uid('MTG'), topic, ownerPrompt, participants: ids, transcript, at: this.now() };
      const list = await this.listMeetings();
      list.unshift(meeting);
      await this.storage.set('meetings:list', list.slice(0, 30));
      return meeting;
    }

    // --- Kalender & Hari Kerja/Libur ---
    async getCalendar() {
      return (await this.storage.get('company:calendar')) || { workDays: [1, 2, 3, 4, 5], holidays: [], events: [] };
    }
    async saveCalendar(cal) {
      await this.storage.set('company:calendar', cal);
      return cal;
    }
    async addCalendarEvent({ date, title, kind }) {
      const cal = await this.getCalendar();
      cal.events.push({ id: this.uid('EVT'), date, title, kind: kind || 'production', createdAt: this.now() });
      await this.saveCalendar(cal);
      return cal;
    }

    // --- simpan/muat proyek ---
    async save(p) {
      p.updatedAt = this.now();
      const { tasks, ...meta } = p;
      await this.storage.set('proj:' + p.id + ':meta', meta);
      for (const t of tasks) await this.storage.set('proj:' + p.id + ':task:' + t.agent, t);
      const idx = (await this.storage.get('idx:projects')) || [];
      if (!idx.includes(p.id)) { idx.push(p.id); await this.storage.set('idx:projects', idx); }
    }

    async load(id) {
      const meta = await this.storage.get('proj:' + id + ':meta');
      if (!meta) return null;
      const tasks = []; let rebuilt = -1;
      for (let i = 0; i < ORDER.length; i++) {
        const a = ORDER[i];
        let t = await this.storage.get('proj:' + id + ':task:' + a);
        if (!t || t.agent !== a) {
          t = { id: this.uid('TASK'), agent: a, status: 'PENDING', revision: 0, retries: 0, output: null, prev: null, notes: null, error: null, startedAt: null, finishedAt: null, history: [], integration_status: 'READY' };
          if (rebuilt < 0) rebuilt = i;
          meta.events.push({ t: this.now(), type: 'task_rebuilt', msg: 'Data tugas ' + a + ' hilang/rusak; dibangun ulang dan dijalankan ulang', agent: a });
        }
        tasks.push(t);
      }
      if (rebuilt >= 0) {
        tasks.forEach((t, i) => { if (i > rebuilt && t.status !== 'PENDING') { t.status = 'PENDING'; t.prev = t.output || t.prev; t.output = null; } });
        if (meta.status === 'COMPLETED') meta.status = 'IN_PROGRESS';
      }
      return Object.assign(meta, { tasks });
    }

    async listProjects() {
      const idx = (await this.storage.get('idx:projects')) || [];
      const out = [];
      for (const id of idx) { const p = await this.load(id); if (p) out.push(p); }
      return out;
    }

    async getMemory(agent) { return (await this.storage.get('mem:' + agent)) || { notes: [] }; }
    async addMemory(agent, project, note) {
      const m = await this.getMemory(agent);
      m.notes.push({ at: this.now(), project, note });
      m.notes = m.notes.slice(-20);
      await this.storage.set('mem:' + agent, m);
    }

    ev(p, type, msg, agent) {
      const e = { t: this.now(), type, msg, agent: agent || null };
      p.events.push(e);
      if (p.events.length > 300) p.events.shift();
      this.onEvent(e, p);
    }
    msg(p, from, to, kind, summary, taskId) {
      p.messages.push({ t: this.now(), from, to, kind, summary, taskId: taskId || null });
    }

    // --- proyek ---
    async createProject({ title, brief, notes }) {
      if (!title || !brief) throw new Error('title dan brief wajib');
      const p = {
        id: this.uid('PRJ'), title, brief, notes: notes || '', status: 'PENDING', createdAt: this.now(), updatedAt: this.now(),
        gates: { producer: { status: 'PENDING' }, publisher: { status: 'PENDING' } }, manual: {}, artifacts: {}, escalation: null, messages: [], events: [],
        tasks: ORDER.map(a => ({ id: this.uid('TASK'), agent: a, status: 'PENDING', revision: 0, retries: 0, output: null, prev: null, notes: null, error: null, startedAt: null, finishedAt: null, history: [], integration_status: 'READY' }))
      };
      this.msg(p, 'OWNER', 'director', 'command', brief);
      this.ev(p, 'project_created', 'Proyek dibuat: ' + title);
      await this.save(p);
      return p;
    }

    retryFailed(id) {
      return this._lock(id, async () => {
        const p = await this.load(id);
        if (!p) throw new Error('proyek tidak ditemukan');
        const t = p.tasks.find(x => x.status === 'FAILED');
        if (!t) return p;
        t.status = 'PENDING'; t.error = null; t.retries = 0; p.status = 'IN_PROGRESS';
        this.ev(p, 'owner_retry_failed', 'Pemilik mengulang tugas yang gagal: ' + t.agent, 'OWNER');
        await this.save(p); return p;
      });
    }

    recover(id) { return this._lock(id, () => this._recover(id)); }
    async _recover(id) {
      const p = await this.load(id); let n = 0;
      p.tasks.forEach(t => { if (t.status === 'IN_PROGRESS') { t.status = 'PENDING'; n++; } });
      if (n) { this.ev(p, 'recovered', n + ' tugas IN_PROGRESS dikembalikan ke PENDING setelah gangguan'); await this.save(p); }
      return p;
    }
    task(p, a) { return p.tasks.find(t => t.agent === a); }
    out(p, a) { const t = this.task(p, a); return t && t.status === 'COMPLETED' ? t.output : null; }

    runUntilBlocked(id) {
      if (this._run[id]) return this._run[id];
      const pr = this._lock(id, () => this._runUntilBlocked(id));
      this._run[id] = pr;
      const clear = () => { delete this._run[id]; };
      pr.then(clear, clear);
      return pr;
    }

    async _runUntilBlocked(id) {
      let p = await this.load(id);
      if (!p) throw new Error('proyek tidak ditemukan');
      for (let guard = 0; guard < 80; guard++) {
        if (['ABORTED', 'FAILED'].includes(p.status) || p.escalation) { await this.save(p); return p; }
        const t = p.tasks.find(x => x.status !== 'COMPLETED');
        if (!t) { p.status = 'COMPLETED'; this.ev(p, 'project_completed', 'Semua 10 karyawan selesai'); await this.save(p); return p; }
        if (t.status === 'FAILED') { p.status = 'FAILED'; await this.save(p); return p; }
        const gate = Agents.GATES[t.agent];
        if (gate) {
          const g = p.gates[t.agent];
          if (g.status === 'REJECTED') { p.status = 'ABORTED'; this.ev(p, 'aborted', 'Pemilik menolak gerbang ' + t.agent); await this.save(p); return p; }
          if (g.status !== 'APPROVED') {
            t.status = 'WAITING_FOR_REVIEW'; p.status = 'WAITING_FOR_REVIEW';
            if (!g.requestedAt) { g.requestedAt = this.now(); this.ev(p, 'gate_waiting', gate, t.agent); }
            await this.save(p); return p;
          }
        }
        p.status = 'IN_PROGRESS'; await this.execute(p, t); await this.save(p);
      }
      throw new Error('guard loop terlampaui');
    }

    async buildPrompt(p, t, agent, errors) {
      const mem = await this.getMemory(agent.id);
      const profile = await this.getAgentProfile(agent.id);
      const inputs = {};
      agent.reads.forEach(r => { const o = this.out(p, r); if (o) inputs[r] = o; });
      const system = Agents.COMMON +
        '\n\nJABATAN: ' + agent.title + ' (' + profile.name + ', karyawan #' + agent.no + ').' +
        (profile.personality ? '\nKEPRIBADIAN: ' + profile.personality : '') +
        (profile.ownerInstruction ? '\nINSTRUKSI KHUSUS OWNER: ' + profile.ownerInstruction : '') +
        '\nTUGAS: ' + agent.duties +
        '\nATURAN KHUSUS: ' + agent.rules +
        '\nKONTRAK KELUARAN (JSON): ' + agent.contract;
      const user = {
        project: { id: p.id, title: p.title, brief: p.brief, owner_notes: p.notes },
        inputs,
        revision_notes: t.notes || null,
        previous_attempt: t.prev || null,
        validator_errors_to_fix: errors && errors.length ? errors : null,
        your_memory: mem.notes.slice(-5).map(n => n.note)
      };
      return { system, user: JSON.stringify(user), config: profile.config };
    }

    ctx(p) { return { script: this.out(p, 'scriptwriter'), project: p }; }
    assemblePayload(p, prodOut) {
      const dir = this.out(p, 'director') || {}, sw = this.out(p, 'scriptwriter') || {}, vis = this.out(p, 'visual') || {};
      const au = p.manual.voiceover && p.manual.voiceover.status === 'PROVIDED' ? p.manual.voiceover.data : null;
      return {
        project_id: p.id,
        aspect_ratio: dir.format || '9:16',
        fps: 24,
        style_lock: vis.style_lock || '',
        title: sw.title || p.title,
        key_words: sw.key_words || [],
        audio: au ? { path: au.path, duration_sec: au.duration_sec } : { path: null, duration_sec: null, pending: true },
        scenes: prodOut.scenes
      };
    }

    async execute(p, t) {
      const agent = Agents.byId(t.agent);
      const profile = await this.getAgentProfile(t.agent);
      t.status = 'IN_PROGRESS'; t.startedAt = this.now(); t.error = null;
      this.ev(p, 'task_start', profile.name + (t.revision ? ' (revisi ' + t.revision + ')' : '') + ' mulai bekerja', agent.id);
      let errors = [], obj = null, lastErr = null;
      const max = (agent.config.maxRetries || 2);
      for (let attempt = 0; attempt <= max; attempt++) {
        t.retries = attempt;
        const { system, user, config } = await this.buildPrompt(p, t, agent, errors);
        let raw;
        try {
          raw = await this.provider.call({ agentId: agent.id, taskId: t.id, system, user, config });
        } catch (e) {
          lastErr = 'provider: ' + (e && (e.message || e.code) || e);
          errors = [lastErr];
          this.ev(p, 'provider_error', lastErr, agent.id);
          if (e && ['rate_limited', 'server', 'network', 'timeout'].includes(e.code) && attempt < max) {
            await this.sleep(e.code === 'rate_limited' ? 1500 * (attempt + 1) * (this.slowBackoff ? 4 : 1) : (this.slowBackoff ? [8000, 25000, 45000][attempt] || 45000 : 1500 * (attempt + 1)));
          }
          continue;
        }
        try { obj = parseJSON(raw); } catch (e) { errors = ['keluaran bukan JSON valid: ' + e.message]; lastErr = errors[0]; obj = null; this.ev(p, 'invalid_output', lastErr, agent.id); continue; }
        let errs = agent.check(obj, this.ctx(p));
        if (!errs.length && agent.id === 'producer') {
          const payload = this.assemblePayload(p, obj);
          errs = Bridge.validate(payload, { pendingAudio: true }).map(m => 'validator mesin video: ' + m);
        }
        if (errs.length) {
          errors = errs; lastErr = errs.join('; ');
          this.ev(p, 'validation_failed', 'percobaan ' + (attempt + 1) + ': ' + errs.slice(0, 3).join(' | '), agent.id);
          obj = null; continue;
        }
        lastErr = null; break;
      }
      if (!obj) {
        t.status = 'FAILED'; t.error = lastErr || 'gagal'; t.finishedAt = this.now(); p.status = 'FAILED';
        this.ev(p, 'task_failed', profile.name + ' gagal: ' + t.error, agent.id);
        return;
      }
      t.output = obj; t.prev = null; t.notes = null; t.finishedAt = this.now(); t.status = 'COMPLETED';
      t.history.push({ revision: t.revision, at: t.finishedAt, output: obj });
      this.ev(p, 'task_done', profile.name + ' selesai', agent.id);
      const nxt = ORDER[ORDER.indexOf(agent.id) + 1];
      if (nxt) this.msg(p, agent.id, nxt, 'handoff', 'Hasil ' + profile.name + ' diserahkan', t.id);
      if (typeof obj.memory_note === 'string' && obj.memory_note.trim()) await this.addMemory(agent.id, p.id, obj.memory_note.trim());
      await this.postprocess(p, t, agent, obj);
    }

    async postprocess(p, t, agent, obj) {
      if (agent.reviewer && obj.verdict === 'REVISION_REQUIRED') return this.handleRevision(p, t, agent, obj);
      if (agent.reviewer) {
        await this.addMemory(agent.id, p.id, 'Proyek "' + p.title + '": disetujui' + (this.revCount(p) ? ' setelah ' + this.revCount(p) + ' putaran revisi' : ' tanpa revisi'));
      }
      if (agent.id === 'producer') {
        p.artifacts.bridge_payload = this.assemblePayload(p, obj);
        t.integration_status = 'READY';
        this.ev(p, 'bridge_validated', 'Paket mesin video lolos validator (audio menunggu voice-over)', agent.id);
      }
      if (agent.id === 'audio') {
        if (!(p.manual.voiceover && p.manual.voiceover.status === 'PROVIDED')) {
          p.manual.voiceover = { status: 'MANUAL_ACTION_REQUIRED', note: 'Buat voice-over MP3 dari voice_script, lalu unggah path dan durasinya.' };
          t.integration_status = 'MANUAL_ACTION_REQUIRED';
          this.ev(p, 'manual_required', 'Voice-over MP3 harus dibuat pemilik', agent.id);
        } else await this.renderIfReady(p);
      }
      if (agent.id === 'publisher') await this.publish(p, t, obj);
    }
    revCount(p) { return p.tasks.reduce((n, x) => n + x.revision, 0); }

    handleRevision(p, rt, agent, obj) {
      const target = this.task(p, obj.send_back_to);
      if (!target || !agent.canReviseTo.includes(target.agent)) {
        rt.status = 'FAILED'; rt.error = 'send_back_to tidak valid: ' + obj.send_back_to; p.status = 'FAILED'; return;
      }
      const issues = obj.issues;
      if (target.revision >= this.maxRevisions) {
        p.escalation = { from: agent.id, target: target.agent, issues, at: this.now(), reason: 'batas revisi (' + this.maxRevisions + ') terlampaui' };
        p.status = 'ESCALATED'; rt.status = 'WAITING_FOR_REVIEW';
        this.ev(p, 'escalated', agent.name + ' menolak lagi; batas revisi tercapai, menunggu keputusan pemilik', agent.id);
        return;
      }
      target.revision++; target.status = 'REVISION_REQUIRED'; target.prev = target.output;
      target.notes = JSON.stringify({ dari: agent.name, masalah: issues });
      const ti = ORDER.indexOf(target.agent);
      p.tasks.forEach((x, i) => { if (i > ti) { x.status = 'PENDING'; if (x.output) x.prev = x.output; x.output = null; x.notes = null; x.integration_status = 'READY'; } });
      delete p.artifacts.bridge_payload; delete p.artifacts.render;
      this.msg(p, agent.id, target.agent, 'revision', 'Revisi #' + target.revision + ': ' + issues.map(i => i.problem).join('; ').slice(0, 300), rt.id);
      this.ev(p, 'revision_requested', agent.name + ' mengembalikan ke ' + Agents.byId(target.agent).name + ' (revisi ' + target.revision + ')', agent.id);
    }

    resolveEscalation(id, decision, note) { return this._lock(id, () => this._resolveEscalation(id, decision, note)); }
    async _resolveEscalation(id, decision, note) {
      const p = await this.load(id); if (!p.escalation) throw new Error('tidak ada eskalasi');
      const rt = this.task(p, p.escalation.from);
      if (decision === 'accept') {
        rt.status = 'COMPLETED'; rt.integration_status = 'READY';
        this.msg(p, 'OWNER', rt.agent, 'owner_override', 'Pemilik menerima hasil walau ditolak reviewer. ' + (note || ''));
        this.ev(p, 'owner_accepted', 'Pemilik menerima walau reviewer menolak', 'OWNER');
        p.escalation = null; p.status = 'IN_PROGRESS';
      } else if (decision === 'retry') {
        const tg = this.task(p, p.escalation.target);
        tg.revision = Math.max(0, this.maxRevisions - 1); p.escalation = null; rt.status = 'COMPLETED';
        this.ev(p, 'owner_retry', 'Pemilik memberi satu putaran revisi tambahan', 'OWNER');
        const o = rt.output; await this.save(p);
        const q = await this.load(id);
        this.handleRevision(q, this.task(q, rt.agent), Agents.byId(rt.agent), o);
        q.status = 'IN_PROGRESS'; await this.save(q); return q;
      } else {
        p.status = 'ABORTED'; p.escalation = null;
        this.ev(p, 'aborted', 'Pemilik membatalkan proyek', 'OWNER');
      }
      await this.save(p); return p;
    }

    approve(id, gate, by, note) { return this._lock(id, () => this._approve(id, gate, by, note)); }
    async _approve(id, gate, by, note) {
      const p = await this.load(id); const g = p.gates[gate]; if (!g) throw new Error('gerbang tidak dikenal');
      g.status = 'APPROVED'; g.by = by || 'OWNER'; g.at = this.now(); g.note = note || '';
      const t = this.task(p, gate); if (t.status === 'WAITING_FOR_REVIEW') t.status = 'PENDING';
      p.status = 'IN_PROGRESS'; this.ev(p, 'gate_approved', 'Gerbang ' + gate + ' disetujui', 'OWNER');
      await this.save(p); return p;
    }

    reject(id, gate, by, note) { return this._lock(id, () => this._reject(id, gate, by, note)); }
    async _reject(id, gate, by, note) {
      const p = await this.load(id);
      p.gates[gate] = { status: 'REJECTED', by: by || 'OWNER', at: this.now(), note: note || '' };
      p.status = 'ABORTED'; this.ev(p, 'gate_rejected', 'Gerbang ' + gate + ' ditolak', 'OWNER');
      await this.save(p); return p;
    }

    provideVoiceover(id, data) { return this._lock(id, () => this._provideVoiceover(id, data)); }
    async _provideVoiceover(id, data) {
      const p = await this.load(id);
      if (!data || !data.path || !(data.duration_sec > 0)) throw new Error('voice-over butuh path dan duration_sec > 0');
      p.manual.voiceover = { status: 'PROVIDED', data: { path: data.path, duration_sec: data.duration_sec }, at: this.now() };
      this.ev(p, 'voiceover_provided', 'Voice-over diterima', 'OWNER');
      if (this.out(p, 'audio')) await this.renderIfReady(p);
      await this.save(p); return p;
    }

    async renderIfReady(p) {
      const pay = p.artifacts.bridge_payload; if (!pay) return;
      pay.audio = p.manual.voiceover.data;
      const errs = this.tools.videoBridge.validate(pay, {});
      const at = this.task(p, 'audio');
      if (errs.length) {
        p.artifacts.render = { integration_status: 'FAILED', errors: errs };
        this.ev(p, 'render_invalid', 'Paket tidak lolos validator penuh: ' + errs.join(' | '), 'audio');
        return;
      }
      let r;
      try { r = await this.tools.videoBridge.render(pay); } catch (e) { r = { integration_status: 'FAILED', note: String(e.message || e) }; }
      p.artifacts.render = r;
      at.integration_status = r.integration_status === 'NOT_CONNECTED' ? 'NOT_CONNECTED' : at.integration_status;
      this.ev(p, 'render_' + r.integration_status.toLowerCase(), 'Render: ' + r.integration_status + (r.note ? ' — ' + r.note : ''), 'audio');
    }

    async publish(p, t, obj) {
      const pkg = Object.assign({}, obj.upload_package); const acts = [];
      const rec = (action, extra) => { const d = checkPolicy(action, this.policy); acts.push(Object.assign({ action, decision: d }, extra || {})); return d; };
      if (pkg.visibility === 'public' && rec('set_visibility_public') !== 'allow') {
        pkg.visibility_requested = 'public'; pkg.visibility = 'private';
        acts[acts.length - 1].status = 'DOWNGRADED_TO_PRIVATE_PENDING_OWNER_APPROVAL';
      }
      if (pkg.schedule_iso) {
        if (rec('schedule_publish') !== 'allow') {
          pkg.schedule_requested = pkg.schedule_iso; pkg.schedule_iso = null;
          acts[acts.length - 1].status = 'WAITING_OWNER_APPROVAL';
        }
      }
      rec('set_metadata'); rec('set_thumbnail'); const up = rec('upload', {});
      let res;
      if (up === 'deny') res = { integration_status: 'FAILED', note: 'ditolak kebijakan' };
      else if (!p.artifacts.render || p.artifacts.render.integration_status !== 'COMPLETED' || !p.artifacts.render.file)
        res = { integration_status: 'MANUAL_ACTION_REQUIRED', note: 'Belum ada file MP4 final (render belum selesai/terhubung).' };
      else {
        try { res = await this.tools.youtube.upload(Object.assign({}, pkg, { file: p.artifacts.render.file })); }
        catch (e) { res = { integration_status: 'FAILED', note: String(e.message || e) }; }
      }
      p.artifacts.youtube = { package: pkg, actions: acts, result: res };
      t.integration_status = res.integration_status;
      this.ev(p, 'publish_' + res.integration_status.toLowerCase(), 'Publisher: ' + res.integration_status + (res.note ? ' — ' + res.note : ''), 'publisher');
    }

    requestYouTubeAction(action) {
      const d = checkPolicy(action, this.policy);
      if (d === 'deny') throw new Error('DITOLAK kebijakan izin: ' + action);
      return d;
    }
  }

  const api = { Engine, MemoryStorage, FileStorage, DEFAULT_POLICY, checkPolicy, parseJSON, STATUS, ORDER, NullTools };
  if (isNode) module.exports = api; else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
