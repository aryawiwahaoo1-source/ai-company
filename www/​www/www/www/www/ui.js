/* Dashboard AI COMPANY ENGINE */
(function () {
  const { Engine, MemoryStorage, ORDER, DEFAULT_POLICY } = window.Engine;
  const { AGENTS, GATES } = window.Agents;
  const $ = (s, r) => (r || document).querySelector(s);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === 'class') e.className = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    kids.flat().forEach(c => {
      if (c == null || c === false) return;
      e.append(c.nodeType ? c : document.createTextNode(String(c)));
    });
    return e;
  }

  // ---------- penyimpanan: IndexedDB -> localStorage -> memori ----------
  class LocalStore {
    constructor() { this.p = 'ace:'; this.mem = new MemoryStorage(); }
    async get(k) { try { const v = localStorage.getItem(this.p + k); return v == null ? null : JSON.parse(v); } catch (e) { return this.mem.get(k); } }
    async set(k, v) { try { localStorage.setItem(this.p + k, JSON.stringify(v)); } catch (e) { await this.mem.set(k, v); } }
    async del(k) { try { localStorage.removeItem(this.p + k); } catch (e) { } await this.mem.del(k); }
    async keys(pre) { try { return Object.keys(localStorage).filter(k => k.startsWith(this.p + (pre || ''))).map(k => k.slice(this.p.length)); } catch (e) { return this.mem.keys(pre); } }
  }

  // ---------- provider demo ----------
  function demoProvider() {
    const F = window.DemoFixtures;
    return {
      async call(req) {
        await new Promise(r => setTimeout(r, 150));
        if (req.jsonMode === false) return '[DEMO] Saya menerima pesan Anda sebagai ' + req.agentId + '. Hubungkan kunci API Groq/Gemini di Pengaturan untuk jawaban AI sungguhan.';
        return JSON.stringify(F.good[req.agentId]());
      }
    };
  }

  const S = {
    engine: null, mode: 'none', store: null, sample: null, project: null, tab: 'control',
    running: false, err: '', persist: 'localStorage',
    selAgent: 'director', chatBusy: false, chatHistory: [], profiles: {},
    meetingBusy: false, meetings: [], mtgSel: ORDER.slice(),
    cal: { workDays: [1, 2, 3, 4, 5], holidays: [], events: [] }
  };

  const STCOL = { PENDING: 'st-pend', IN_PROGRESS: 'st-run', WAITING_FOR_REVIEW: 'st-wait', REVISION_REQUIRED: 'st-rev', COMPLETED: 'st-ok', FAILED: 'st-bad' };
  const ST_ID = { PENDING: 'Menunggu', IN_PROGRESS: 'Bekerja', WAITING_FOR_REVIEW: 'Menunggu persetujuan', REVISION_REQUIRED: 'Perlu revisi', COMPLETED: 'Selesai', FAILED: 'Gagal' };
  const badge = s => h('span', { class: 'badge ' + (STCOL[s] || 'st-pend'), text: s + ' · ' + (ST_ID[s] || '') });
  const intBadge = s => s && s !== 'READY' ? h('span', { class: 'badge ' + (s === 'COMPLETED' ? 'st-ok' : 'st-na'), text: s }) : null;

  let seq = 0;
  async function loadExtras() {
    if (!S.engine) return;
    const ps = {};
    for (const a of AGENTS) ps[a.id] = await S.engine.getAgentProfile(a.id);
    S.profiles = ps;
    S.chatHistory = await S.engine.getChat(S.selAgent);
    S.meetings = await S.engine.listMeetings();
    S.cal = await S.engine.getCalendar();
  }
  async function refresh() {
    const my = ++seq;
    if (S.project) { const p = await S.engine.load(S.project.id); if (my !== seq) return; S.project = p; }
    await loadExtras();
    render();
  }
  async function act(fn) { S.err = ''; try { await fn(); } catch (e) { S.err = String(e.message || e); } await refresh(); }
  async function run() {
    if (S.running || !S.project) return;
    S.running = true; S.err = ''; render();
    try { await S.engine.runUntilBlocked(S.project.id); } catch (e) { S.err = e.message || String(e); }
    S.running = false; await refresh();
  }
  function pre(o) { return h('pre', { class: 'json', text: JSON.stringify(o, null, 1) }); }
  const modeLabel = () => S.mode === 'live' ? 'LIVE · AI: ' + (S.aiLabel || '') : S.mode === 'demo' ? 'DEMO · keluaran contoh, BUKAN hasil AI' : 'Belum ada kunci AI · buka Pengaturan';
  function h2(box, t) { box.append(h('h3', { text: t })); }
  function val(id) { const e = document.getElementById(id); return e ? e.value : ''; }

  // ---------- Tab 1: Ruang Kontrol ----------
  function viewControl() {
    const p = S.project; const box = h('div', {});
    box.append(h('div', { class: 'grid' }, AGENTS.map(a => {
      const pf = S.profiles[a.id] || a;
      const t = p && p.tasks.find(x => x.agent === a.id);
      const st = t ? t.status : 'PENDING';
      return h('div', { class: 'card agent ' + (STCOL[st] || '') },
        h('div', { class: 'row' }, h('b', { text: (pf.avatar || '🤖') + ' #' + a.no + ' ' + pf.name }), badge(st)),
        h('div', { class: 'muted small', text: a.title }),
        h('div', { class: 'small', text: a.duties }),
        t ? h('div', { class: 'small' }, 'Revisi: ' + t.revision + ' · Percobaan: ' + (t.retries + 1) + ' · Versi tersimpan: ' + t.history.length, ' ', intBadge(t.integration_status)) : null,
        t && t.error ? h('div', { class: 'err', text: t.error }) : null,
        t && t.output ? h('details', {}, h('summary', { text: 'Hasil kerja' }), pre(t.output)) : null,
        h('div', { class: 'row gap' },
          h('button', { class: 'ghost small', onclick: () => { S.selAgent = a.id; S.tab = 'team'; refresh(); }, text: 'Chat / Profil' })),
        h('div', { class: 'small muted', text: 'Menerima dari: ' + (a.reads.length ? a.reads.join(', ') : 'perintah pemilik') + ' · tier: ' + a.config.modelTier }));
    })));
    return box;
  }

  // ---------- Tab 2: Proyek ----------
  function viewProject() {
    const box = h('div', {});
    const f = h('div', { class: 'card' },
      h('b', { text: 'Perintah baru untuk AI Director' }),
      h('input', { id: 'f_title', placeholder: 'Judul proyek', value: '' }),
      h('textarea', { id: 'f_brief', placeholder: 'Perintah, mis. Buatkan video Shorts 9:16 atau 16:9 tentang ...' }),
      h('textarea', { id: 'f_notes', placeholder: 'Catatan pemilik (opsional)' }),
      h('button', {
        onclick: () => act(async () => {
          const t = $('#f_title').value.trim(), b = $('#f_brief').value.trim();
          if (!t || !b) throw new Error('Judul dan perintah wajib diisi');
          const np = await S.engine.createProject({ title: t, brief: b, notes: $('#f_notes').value.trim() });
          S.project = np; S.tab = 'control';
        }),
        text: 'Buat proyek'
      }));
    box.append(f);
    h2(box, 'Daftar proyek');
    const list = h('div', { id: 'plist' }); box.append(list);
    S.engine.listProjects().then(ps => {
      list.replaceChildren(...ps.reverse().map(x =>
        h('div', { class: 'card row click', onclick: () => { S.project = x; S.tab = 'control'; render(); } },
          h('div', {}, h('b', { text: x.title }), h('div', { class: 'small muted', text: x.id })),
          badge(x.status === 'ESCALATED' ? 'WAITING_FOR_REVIEW' : x.status === 'ABORTED' ? 'FAILED' : x.status))));
      if (!ps.length) list.append(h('div', { class: 'muted', text: 'Belum ada proyek.' }));
    });
    return box;
  }

  function viewProjectHead() {
    const p = S.project;
    if (!p) return h('div', { class: 'card muted', text: 'Belum ada proyek terpilih. Buka tab Proyek untuk membuat perintah baru.' });
    const done = p.tasks.filter(t => t.status === 'COMPLETED').length;
    return h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('div', {}, h('b', { text: p.title }), h('div', { class: 'small muted', text: p.id })),
        badge(p.status === 'ESCALATED' ? 'WAITING_FOR_REVIEW' : p.status === 'ABORTED' ? 'FAILED' : p.status)),
      h('div', { class: 'bar' }, h('i', { style: 'width:' + (done * 10) + '%' })),
      h('div', { class: 'small', text: done + ' dari 10 karyawan selesai' + (p.status === 'ESCALATED' ? ' · ESKALASI: butuh keputusan pemilik' : '') + (p.status === 'ABORTED' ? ' · DIBATALKAN' : '') }),
      h('div', { class: 'row gap' },
        h('button', { onclick: run, text: S.running ? 'Sedang bekerja...' : 'Jalankan / lanjutkan', disabled: S.running || S.mode === 'none' ? 'disabled' : null }),
        h('button', { class: 'ghost', onclick: refresh, text: 'Segarkan' }),
        p.status === 'FAILED' ? h('button', { onclick: () => act(async () => { await S.engine.retryFailed(p.id); await S.engine.runUntilBlocked(p.id); }), text: 'Coba lagi yang gagal' }) : null),
      S.err ? h('div', { class: 'err', text: S.err }) : null);
  }

  // ---------- Tab 3: Tim & Chat Pribadi ----------
  function viewTeam() {
    const box = h('div', {});
    const pf = S.profiles[S.selAgent] || AGENTS.find(a => a.id === S.selAgent) || AGENTS[0];
    box.append(h('h3', { text: 'Pilih Karyawan AI' }),
      h('div', { class: 'chips' }, AGENTS.map(a => {
        const p = S.profiles[a.id] || a;
        return h('button', {
          class: a.id === pf.id ? 'on small' : 'ghost small',
          onclick: () => { S.selAgent = a.id; refresh(); },
          text: (p.avatar || '🤖') + ' ' + p.name.split(' ')[0]
        });
      })));

    box.append(h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('b', { text: (pf.avatar || '🤖') + ' #' + pf.no + ' ' + pf.name }),
        h('span', { class: 'badge st-na', text: pf.title })),
      h('div', { class: 'small muted', text: 'Kepribadian: ' + (pf.personality || '-') }),
      h('div', { class: 'chat-box' },
        S.chatHistory.length ? S.chatHistory.map(m =>
          h('div', { class: 'bubble ' + (m.role === 'owner' ? 'owner' : 'agent') },
            h('div', { class: 'small muted', text: (m.role === 'owner' ? 'Owner' : (m.name || pf.name)) + ' · ' + (m.at || '').slice(11, 16) }),
            h('div', { text: m.text })))
          : h('div', { class: 'small muted', text: 'Belum ada percakapan dengan ' + pf.name + '. Mulai kirim pesan di bawah.' })),
      h('textarea', { id: 'chat-input', placeholder: 'Tulis pesan untuk ' + pf.name + '...' }),
      h('div', { class: 'row gap' },
        h('button', {
          disabled: S.chatBusy || S.mode === 'none' ? 'disabled' : null,
          onclick: () => act(async () => {
            const msg = val('chat-input').trim();
            if (!msg) throw new Error('Pesan tidak boleh kosong');
            S.chatBusy = true; render(true);
            try { await S.engine.chatWithAgent(pf.id, msg); } finally { S.chatBusy = false; }
          }),
          text: S.chatBusy ? 'Mengirim...' : 'Kirim pesan'
        }),
        h('button', { class: 'ghost', onclick: () => act(() => S.engine.clearChat(pf.id)), text: 'Bersihkan chat' })),
      S.err ? h('div', { class: 'err', text: S.err }) : null));

    box.append(h('details', { class: 'card' },
      h('summary', { text: 'Edit Profil & Model AI (' + pf.name + ')' }),
      h('input', { id: 'pf-name', placeholder: 'Nama karyawan', value: pf.name || '' }),
      h('input', { id: 'pf-avatar', placeholder: 'Emoji / Avatar', value: pf.avatar || '' }),
      h('input', { id: 'pf-model', placeholder: 'Model spesifik (opsional, mis. llama-3.1-8b-instant)', value: pf.model || '' }),
      h('textarea', { id: 'pf-pers', placeholder: 'Kepribadian', text: pf.personality || '' }),
      h('textarea', { id: 'pf-style', placeholder: 'Gaya komunikasi', text: pf.style || '' }),
      h('textarea', { id: 'pf-inst', placeholder: 'Instruksi khusus dari Owner', text: pf.ownerInstruction || '' }),
      h('button', {
        onclick: () => act(async () => {
          await S.engine.updateAgentProfile(pf.id, {
            name: val('pf-name'), avatar: val('pf-avatar'), model: val('pf-model'),
            personality: val('pf-pers'), style: val('pf-style'), ownerInstruction: val('pf-inst')
          });
          S.msg = 'Profil ' + pf.name + ' disimpan';
        }),
        text: 'Simpan profil karyawan'
      })));
    return box;
  }

  // ---------- Tab 4: Meeting Perusahaan ----------
  function viewMeeting() {
    const box = h('div', {});
    box.append(h('div', { class: 'card' },
      h('b', { text: 'Buat Meeting Baru' }),
      h('input', { id: 'mtg-topic', placeholder: 'Topik meeting, mis. Evaluasi retensi Shorts minggu ini' }),
      h('textarea', { id: 'mtg-prompt', placeholder: 'Arahan atau pertanyaan Owner untuk peserta rapat...' }),
      h('div', { class: 'small muted', text: 'Peserta (' + S.mtgSel.length + ' dipilih):' }),
      h('div', { class: 'chips' }, AGENTS.map(a => {
        const pf = S.profiles[a.id] || a;
        const on = S.mtgSel.includes(a.id);
        return h('label', { class: 'chip' },
          h('input', {
            type: 'checkbox', checked: on ? 'checked' : null,
            onchange: ev => {
              if (ev.target.checked) { if (!S.mtgSel.includes(a.id)) S.mtgSel.push(a.id); }
              else S.mtgSel = S.mtgSel.filter(x => x !== a.id);
              render(true);
            }
          }),
          h('span', { text: (pf.avatar || '🤖') + ' ' + pf.name.split(' ')[0] }));
      })),
      h('div', { class: 'row gap' },
        h('button', {
          disabled: S.meetingBusy || S.mode === 'none' ? 'disabled' : null,
          onclick: () => act(async () => {
            const topic = val('mtg-topic').trim(), prompt = val('mtg-prompt').trim();
            if (!topic || !prompt) throw new Error('Topik dan arahan Owner wajib diisi');
            if (!S.mtgSel.length) throw new Error('Pilih minimal 1 peserta rapat');
            S.meetingBusy = true; render(true);
            try { await S.engine.holdMeeting({ topic, participantIds: S.mtgSel.slice(), ownerPrompt: prompt }); }
            finally { S.meetingBusy = false; }
          }),
          text: S.meetingBusy ? 'Meeting berlangsung...' : 'Mulai Meeting'
        }),
        h('button', { class: 'ghost', onclick: () => { S.mtgSel = ORDER.slice(); render(true); }, text: 'Pilih semua 10' })),
      S.err ? h('div', { class: 'err', text: S.err }) : null));

    h2(box, 'Notulensi Meeting Tersimpan');
    if (!S.meetings.length) box.append(h('div', { class: 'muted small', text: 'Belum ada catatan meeting.' }));
    S.meetings.forEach(m => {
      box.append(h('details', { class: 'card' },
        h('summary', { text: m.topic + ' · ' + (m.at || '').slice(0, 10) + ' (' + m.transcript.length + ' tanggapan)' }),
        h('div', { class: 'small muted', text: 'Arahan Owner: ' + m.ownerPrompt }),
        ...m.transcript.map(t => h('div', { class: 'bubble agent' },
          h('b', { text: t.name + ' (' + t.title + ')' }),
          h('div', { text: t.text })))));
    });
    return box;
  }

  // ---------- Tab 5: Kalender ----------
  function viewCalendar() {
    const box = h('div', {});
    const evs = (S.cal && S.cal.events) || [];
    box.append(h('div', { class: 'card' },
      h('b', { text: 'Tambah Jadwal Produksi / Hari Libur' }),
      h('input', { id: 'cal-date', type: 'date' }),
      h('input', { id: 'cal-title', placeholder: 'Nama jadwal, mis. Rilis Shorts Sains #12 atau Libur' }),
      h('select', { id: 'cal-kind', style: 'width:100%' },
        h('option', { value: 'production', text: 'Jadwal Produksi' }),
        h('option', { value: 'upload', text: 'Jadwal Upload YouTube' }),
        h('option', { value: 'holiday', text: 'Hari Libur Perusahaan' })),
      h('button', {
        onclick: () => act(async () => {
          const d = val('cal-date'), t = val('cal-title').trim();
          if (!d || !t) throw new Error('Tanggal dan nama jadwal wajib diisi');
          await S.engine.addCalendarEvent({ date: d, title: t, kind: val('cal-kind') });
        }),
        text: 'Simpan jadwal'
      })));
    h2(box, 'Daftar Jadwal');
    if (!evs.length) box.append(h('div', { class: 'muted small', text: 'Belum ada jadwal di kalender.' }));
    evs.slice().reverse().forEach(e => {
      box.append(h('div', { class: 'card row small' },
        h('div', {}, h('b', { text: e.date + ' — ' + e.title })),
        h('span', { class: 'badge ' + (e.kind === 'holiday' ? 'st-wait' : 'st-ok'), text: e.kind })));
    });
    return box;
  }

  // ---------- Tab 6: Pesan & Log ----------
  function viewMessages() {
    const p = S.project;
    if (!p) return h('div', { class: 'muted', text: 'Pilih proyek dulu.' });
    return h('div', {},
      h('h3', { text: 'Serah terima & komunikasi antaragent' }),
      ...p.messages.slice().reverse().map(m => h('div', { class: 'card small' }, h('b', { text: m.from + ' → ' + m.to }), ' ', h('span', { class: 'badge st-na', text: m.kind }), h('div', { text: m.summary }), h('div', { class: 'muted', text: m.t }))),
      h('h3', { text: 'Log kejadian' }),
      ...p.events.slice().reverse().slice(0, 80).map(e => h('div', { class: 'small log' }, h('span', { class: 'muted', text: e.t.slice(11, 19) + ' ' }), h('b', { text: e.type + ' ' }), (e.agent ? '[' + e.agent + '] ' : '') + e.msg)));
  }

  // ---------- Tab 7: Persetujuan ----------
  function viewApprove() {
    const p = S.project;
    if (!p) return h('div', { class: 'muted', text: 'Pilih proyek dulu.' });
    const box = h('div', {});
    box.append(h('h3', { text: 'Gerbang persetujuan' }));
    ['producer', 'publisher'].forEach(g => {
      const s = p.gates[g];
      box.append(h('div', { class: 'card' },
        h('b', { text: g === 'producer' ? 'Gerbang 1 · Produksi' : 'Gerbang 2 · Publikasi' }),
        h('div', { class: 'small', text: GATES[g] }),
        h('div', { class: 'small', text: 'Status: ' + s.status + (s.by ? ' oleh ' + s.by : '') }),
        s.status === 'PENDING' ? h('div', { class: 'row gap' },
          h('button', { onclick: () => act(async () => { await S.engine.approve(p.id, g, 'PEMILIK'); await S.engine.runUntilBlocked(p.id); }), text: 'Setujui' }),
          h('button', { class: 'ghost', onclick: () => act(() => S.engine.reject(p.id, g, 'PEMILIK')), text: 'Tolak' })) : null));
    });
    if (p.escalation) {
      box.append(h('div', { class: 'card warn' },
        h('b', { text: 'Eskalasi: ' + p.escalation.from + ' menolak ' + p.escalation.target }),
        h('div', { class: 'small', text: p.escalation.reason }), pre(p.escalation.issues),
        h('div', { class: 'row gap' },
          h('button', { onclick: () => act(() => S.engine.resolveEscalation(p.id, 'accept')), text: 'Terima hasil apa adanya' }),
          h('button', { class: 'ghost', onclick: () => act(() => S.engine.resolveEscalation(p.id, 'retry')), text: 'Beri 1 revisi lagi' }),
          h('button', { class: 'ghost', onclick: () => act(() => S.engine.resolveEscalation(p.id, 'abort')), text: 'Batalkan' }))));
    }
    const vo = p.manual.voiceover;
    box.append(h('h3', { text: 'Tindakan manual' }),
      h('div', { class: 'card' },
        h('b', { text: 'Voice-over MP3' }),
        h('div', { class: 'small', text: vo ? vo.status : 'Belum diminta (menunggu AI Audio & Editor)' }),
        vo && vo.note ? h('div', { class: 'small muted', text: vo.note }) : null,
        vo && vo.status === 'MANUAL_ACTION_REQUIRED' ? h('div', {},
          h('input', { id: 'v_path', placeholder: 'Path file MP3 di mesin render' }),
          h('input', { id: 'v_dur', placeholder: 'Durasi detik, mis. 58.4', inputmode: 'decimal' }),
          h('button', { onclick: () => act(() => S.engine.provideVoiceover(p.id, { path: $('#v_path').value.trim(), duration_sec: parseFloat($('#v_dur').value) })), text: 'Simpan voice-over' })) : null));
    return box;
  }

  // ---------- Tab 8: Video ----------
  function viewVideo() {
    const p = S.project; const pay = p && p.artifacts.bridge_payload; const r = p && p.artifacts.render; const box = h('div', {});
    box.append(h('h3', { text: 'Jembatan mesin video' }),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', { text: 'Validator kontrak (JS)' }), h('span', { class: 'badge st-ok', text: 'AKTIF' })), h('div', { class: 'small', text: 'Memeriksa paket adegan sebelum render.' })),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', { text: 'Render MP4' }), h('span', { class: 'badge st-na', text: r ? r.integration_status : 'NOT_CONNECTED' })), h('div', { class: 'small', text: 'Mesin render belum terhubung (butuh server/API).' })));
    if (pay) box.append(h('details', { class: 'card' }, h('summary', { text: 'Paket adegan terakhir (lolos validator, audio menunggu)' }), pre(pay)));
    return box;
  }

  // ---------- Tab 9: YouTube ----------
  function viewYT() {
    const p = S.project; const y = p && p.artifacts.youtube; const box = h('div', {});
    box.append(h('h3', { text: 'Akun YouTube' }),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', { text: 'OAuth 2.0 / YouTube Data API v3' }), h('span', { class: 'badge st-na', text: 'NOT_CONNECTED' })), h('div', { class: 'small', text: 'Belum ada akun terhubung.' })),
      h('h3', { text: 'Izin Publisher' }),
      h('div', { class: 'card' }, ...['allow', 'needs_approval', 'deny'].map(k =>
        h('div', { class: 'small' }, h('span', { class: 'badge ' + (k === 'allow' ? 'st-ok' : k === 'deny' ? 'st-bad' : 'st-wait'), text: k === 'allow' ? 'BOLEH' : k === 'deny' ? 'DILARANG' : 'BUTUH PERSETUJUAN' }), ' ' + DEFAULT_POLICY[k].join(', ')))));
    if (y) box.append(h('h3', { text: 'Paket unggah terakhir' }), h('div', { class: 'card' }, h('div', { class: 'small', text: 'Hasil: ' + y.result.integration_status + ' — ' + (y.result.note || '') }), pre(y.package), pre(y.actions)));
    return box;
  }

  // ---------- Tab 10: Pengaturan ----------
  const tokFmt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' jt' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' rb' : String(n);
  async function saveAi() {
    const cfg = { preset: val('ai-preset'), base: val('ai-base').trim(), models: { quick: val('ai-mq').trim(), default: val('ai-md').trim(), complex: val('ai-mc').trim() } };
    await S.store.set('cfg:ai', cfg); const k = val('ai-key').trim(); if (k) await S.vault.put('ai-key', k); await setupProvider();
    S.msg = S.aiMsg = 'Pengaturan AI disimpan' + (k ? ' (kunci dienkripsi di perangkat ini)' : ''); render(true);
  }
  const DEFAULT_PROFILE = 'Channel YouTube: "logika muda" (Indonesia).\nFormat utama: Shorts animasi 9:16 bergaya drama kampung, 30-60 detik, bahasa Indonesia santai dan mudah dimengerti.\nTema: fakta sains sehari-hari, pelajaran hidup, kisah kampung dengan pesan moral.\nPenonton: Indonesia (97%), pria 56%, usia 13-17 dan 25-34 terbanyak, menonton lewat HP; sebagian besar penonton baru.\nGaya narasi: hook kuat di 3 detik pertama, kalimat pendek, akhir ada kejutan atau pelajaran.\nAturan: jangan menyebut produk atau merek, hindari topik SARA, kekerasan grafis, dan konten dewasa; fakta harus bisa dipertanggungjawabkan.';
  async function saveProfile() { const t = val('ai-profile'); await S.store.set('cfg:profile', t); S.profile = t; S.aiMsg = 'Profil channel disimpan. Semua agen akan membacanya di proyek berikutnya.'; S.msg = S.aiMsg; render(true); }
  async function saveAi2() {
    const cfg = { preset: val('ai2-preset'), base: val('ai2-base').trim(), models: { quick: val('ai2-mq').trim(), default: val('ai2-md').trim(), complex: val('ai2-mc').trim() } };
    await S.store.set('cfg:ai2', cfg); const k = val('ai2-key').trim(); if (k) await S.vault.put('ai-key2', k); await setupProvider();
    S.aiMsg2 = S.second ? 'Otak kedua disimpan dan siap dipakai.' : 'Tersimpan, tapi belum lengkap: isi kunci dan nama model.'; render(true);
  }
  async function testAi2() {
    S.aiMsg2 = 'Menguji otak kedua...'; render(true);
    try { if (!S.second) throw new Error('Simpan kunci dan model otak kedua dulu'); const r = await S.second.testConnection(); S.aiMsg2 = 'Otak kedua berhasil (' + r.latencyMs + 'ms): ' + r.reply; }
    catch (e) { S.aiMsg2 = 'Otak kedua GAGAL: ' + (e.message || e); }
    render(true);
  }
  async function setAssign(agentId, v) { S.assign = Object.assign({}, S.assign || {}); if (v === '2') S.assign[agentId] = '2'; else delete S.assign[agentId]; await S.store.set('cfg:assign', S.assign); render(true); }
  async function testAi() {
    S.aiMsg = 'Menguji koneksi...'; S.msg = S.aiMsg; render(true);
    try {
      if (!S.provider || S.mode !== 'live') throw new Error('Simpan kunci dan model dulu');
      const r = await S.provider.testConnection();
      S.msg = S.aiMsg = 'Koneksi berhasil (' + r.latencyMs + 'ms): ' + r.reply;
    } catch (e) { S.msg = S.aiMsg = 'Koneksi GAGAL: ' + (e.message || e); }
    render(true);
  }
  async function setupProvider() {
    const cfg = (await S.store.get('cfg:ai')) || { preset: 'groq', base: '', models: {} };
    S.aiCfg = cfg;
    const pfv = await S.store.get('cfg:profile'); S.profile = pfv == null ? DEFAULT_PROFILE : pfv;
    const key = await S.vault.get('ai-key'); S.hasKey = !!key;
    S.assign = (await S.store.get('cfg:assign')) || {};
    S.ai2cfg = (await S.store.get('cfg:ai2')) || { preset: 'gemini', base: '', models: {} };
    const key2 = await S.vault.get('ai-key2'); S.hasKey2 = !!key2; S.second = null;
    {
      const c2 = S.ai2cfg, p2 = window.Providers.PRESETS[c2.preset] || window.Providers.PRESETS.custom;
      const m2 = Object.assign({}, p2.models, Object.fromEntries(Object.entries(c2.models || {}).filter(e => e[1])));
      if (key2 && (c2.base || p2.base) && (m2.default || m2.quick)) {
        S.second = window.Providers.create({ preset: c2.preset, base: c2.base, apiKey: key2, models: m2 }, { before: () => S.usage.guard(), after: r => S.usage.record(r).then(u => { S.use = u; }) });
      }
    }
    const pr = window.Providers.PRESETS[cfg.preset] || window.Providers.PRESETS.custom;
    const models = Object.assign({}, pr.models, Object.fromEntries(Object.entries(cfg.models || {}).filter(e => e[1])));
    if (key && (cfg.base || pr.base) && (models.default || models.quick)) {
      const base = window.Providers.create({ preset: cfg.preset, base: cfg.base, apiKey: key, models }, { before: () => S.usage.guard(), after: r => S.usage.record(r).then(u => { S.use = u; }) });
      S.provider = {
        async call(req) {
          const pf = (S.profile || '').trim();
          const pv = (S.second && (S.assign || {})[req.agentId] === '2') ? S.second : base;
          return pv.call(pf ? Object.assign({}, req, { system: 'PROFIL CHANNEL PEMILIK (patuhi dan sesuaikan semua keluaran dengannya):\n' + pf + '\n\n' + req.system }) : req);
        },
        testConnection: () => base.testConnection()
      };
      S.mode = 'live'; S.aiLabel = pr.label.split(' (')[0] + ' · ' + (models.default || models.quick);
    } else if (S.mode === 'live') {
      S.mode = 'none';
      S.provider = { async call() { throw new Error('Kunci AI belum diisi di Pengaturan'); }, async testConnection() { throw new Error('Kunci AI belum diisi di Pengaturan'); } };
    }
    if (S.engine) S.engine.provider = S.provider;
  }

  function viewSettings() {
    const box = h('div', {}); const cfg = S.aiCfg || { preset: 'groq', base: '', models: {} };
    const P = window.Providers.PRESETS; const pol = S.pol || {};
    const u = S.use || { calls: 0, inTok: 0, outTok: 0, usd: 0, estimated: 0, byAgent: {} };
    box.append(h('h3', { text: 'Mode & penyimpanan' }),
      h('div', { class: 'card' },
        h('div', { class: 'small', text: 'Mode: ' + modeLabel() }),
        h('div', { class: 'small', text: 'Penyimpanan: ' + S.persist }),
        S.msg ? h('div', { class: 'small', id: 'msg', text: S.msg }) : null,
        S.mode !== 'live' ? h('div', { class: 'small' }, h('button', { class: 'ghost', onclick: () => { S.mode = 'demo'; S.engine.provider = demoProvider(); render(); }, text: 'Aktifkan mode DEMO (keluaran contoh, bukan AI)' })) : null));
    box.append(h('h3', { text: 'Penyedia AI' }),
      h('div', { class: 'card' },
        h('div', { class: 'small muted', text: 'Kunci API milik Anda sendiri. Disimpan terenkripsi di perangkat ini.' }),
        h('select', { id: 'ai-preset', style: 'width:100%', onchange: ev => { cfg.preset = ev.target.value; cfg.models = {}; S.aiCfg = cfg; render(true); } }, Object.keys(P).map(k => h('option', { value: k, text: P[k].label, selected: cfg.preset === k ? 'selected' : null }))),
        h('input', { id: 'ai-base', placeholder: 'Alamat layanan (kosong = bawaan ' + ((P[cfg.preset] || {}).base || '-') + ')', value: cfg.base || '' }),
        h('input', { id: 'ai-mq', placeholder: 'Model tier quick', value: (cfg.models || {}).quick || (P[cfg.preset].models.quick || '') }),
        h('input', { id: 'ai-md', placeholder: 'Model tier default', value: (cfg.models || {}).default || (P[cfg.preset].models.default || '') }),
        h('input', { id: 'ai-mc', placeholder: 'Model tier complex', value: (cfg.models || {}).complex || (P[cfg.preset].models.complex || '') }),
        h('input', { id: 'ai-key', type: 'password', autocomplete: 'off', placeholder: S.hasKey ? 'Kunci tersimpan (isi untuk mengganti)' : 'Tempel kunci API di sini' }),
        h('div', { class: 'row gap' },
          h('button', { onclick: () => act(saveAi), text: 'Simpan' }),
          h('button', { class: 'ghost', onclick: testAi, text: 'Tes koneksi' }),
          S.hasKey ? h('button', { class: 'ghost', onclick: () => act(async () => { await S.vault.del('ai-key'); await setupProvider(); S.msg = 'Kunci dihapus'; }), text: 'Hapus kunci' }) : null),
        S.aiMsg ? h('div', { class: S.aiMsg.indexOf('GAGAL') >= 0 ? 'err' : 'small', id: 'aimsg', text: S.aiMsg }) : null));
    {
      const c2 = S.ai2cfg || { preset: 'gemini', base: '', models: {} }, p2 = P[c2.preset] || P.custom;
      box.append(h('h3', { text: 'Otak kedua (opsional)' }),
        h('div', { class: 'card' },
          h('select', { id: 'ai2-preset', style: 'width:100%', onchange: ev => { c2.preset = ev.target.value; c2.models = {}; S.ai2cfg = c2; render(true); } }, Object.keys(P).map(k => h('option', { value: k, text: P[k].label, selected: c2.preset === k ? 'selected' : null }))),
          h('input', { id: 'ai2-base', placeholder: 'Alamat layanan (kosong = bawaan ' + (p2.base || '-') + ')', value: c2.base || '' }),
          h('input', { id: 'ai2-mq', placeholder: 'Model tier quick', value: (c2.models || {}).quick || p2.models.quick || '' }),
          h('input', { id: 'ai2-md', placeholder: 'Model tier default', value: (c2.models || {}).default || p2.models.default || '' }),
          h('input', { id: 'ai2-mc', placeholder: 'Model tier complex', value: (c2.models || {}).complex || p2.models.complex || '' }),
          h('input', { id: 'ai2-key', type: 'password', autocomplete: 'off', placeholder: S.hasKey2 ? 'Kunci tersimpan (isi untuk mengganti)' : 'Tempel kunci API otak kedua' }),
          h('div', { class: 'row gap' },
            h('button', { onclick: () => act(saveAi2), text: 'Simpan otak kedua' }),
            h('button', { class: 'ghost', onclick: testAi2, text: 'Tes otak kedua' }),
            S.hasKey2 ? h('button', { class: 'ghost', onclick: () => act(async () => { await S.vault.del('ai-key2'); await setupProvider(); S.aiMsg2 = 'Kunci otak kedua dihapus'; }), text: 'Hapus kunci' }) : null),
          S.aiMsg2 ? h('div', { class: S.aiMsg2.indexOf('GAGAL') >= 0 ? 'err' : 'small', id: 'aimsg2', text: S.aiMsg2 }) : null));
    }
    box.append(h('h3', { text: 'Profil channel (dibaca semua agen)' }),
      h('div', { class: 'card' },
        h('textarea', { id: 'ai-profile', rows: '8', style: 'width:100%', text: S.profile == null ? DEFAULT_PROFILE : S.profile }),
        h('div', { class: 'row gap' }, h('button', { onclick: () => act(saveProfile), text: 'Simpan profil' }))));
    box.append(h('h3', { text: 'Biaya & pemakaian (bulan ini)' }),
      h('div', { class: 'card' },
        h('div', { class: 'small', text: 'Panggilan AI: ' + u.calls + ' · token masuk: ' + tokFmt(u.inTok) + ' · token keluar: ' + tokFmt(u.outTok) }),
        h('div', { class: 'small muted', text: 'Penyimpanan: ' + (S.storageUse || 'tidak diketahui') }),
        h('label', { class: 'small row' }, h('span', { text: 'Akun AI ini BERBAYAR' }), h('input', { type: 'checkbox', id: 'pol-paid', checked: pol.paid ? 'checked' : null, style: 'width:auto' })),
        h('label', { class: 'small row' }, h('span', { text: 'Saya setujui biaya (Owner)' }), h('input', { type: 'checkbox', id: 'pol-ok', checked: pol.approved ? 'checked' : null, style: 'width:auto' })),
        h('input', { id: 'pol-cap', type: 'number', step: '0.01', placeholder: 'Batas biaya bulanan (USD)', value: pol.monthlyUsdCap || '' }),
        h('input', { id: 'pol-in', type: 'number', step: '0.01', placeholder: 'USD per juta token masuk', value: pol.usdPerMInput || '' }),
        h('input', { id: 'pol-out', type: 'number', step: '0.01', placeholder: 'USD per juta token keluar', value: pol.usdPerMOutput || '' }),
        h('input', { id: 'pol-day', type: 'number', placeholder: 'Maks panggilan AI per hari', value: pol.maxCallsPerDay || 200 }),
        h('button', { onclick: () => act(async () => { const c = n => document.getElementById(n); await S.usage.setPolicy({ paid: c('pol-paid').checked, approved: c('pol-ok').checked, monthlyUsdCap: +c('pol-cap').value || 0, usdPerMInput: +c('pol-in').value || 0, usdPerMOutput: +c('pol-out').value || 0, maxCallsPerDay: +c('pol-day').value || 200 }); S.pol = await S.usage.policy(); S.msg = 'Kontrol biaya disimpan'; }), text: 'Simpan kontrol biaya' })));
    box.append(h('h3', { text: 'Cadangan data' }),
      h('div', { class: 'card' },
        h('div', { class: 'row gap' },
          h('button', { class: 'ghost', onclick: () => act(async () => { S.backup = JSON.stringify(await S.store.exportAll()); }), text: 'Ekspor' }),
          h('button', { class: 'ghost', onclick: () => act(async () => { const t = val('bk'); if (!t.trim()) throw new Error('Tempel JSON cadangan dulu'); await S.store.importAll(JSON.parse(t)); S.project = null; const ps = await S.engine.listProjects(); if (ps.length) S.project = ps[ps.length - 1]; S.msg = 'Cadangan dipulihkan: ' + ps.length + ' proyek'; }), text: 'Pulihkan' })),
        h('textarea', { id: 'bk', placeholder: 'Hasil ekspor muncul di sini', text: S.backup || '' })));
    box.append(h('h3', { text: 'Konfigurasi per karyawan' }),
      ...AGENTS.map(a => h('div', { class: 'card small row' },
        h('b', { text: '#' + a.no + ' ' + a.name }),
        h('select', { class: 'brain', onchange: ev => act(() => setAssign(a.id, ev.target.value)) },
          h('option', { value: '', text: 'Otak utama', selected: (S.assign || {})[a.id] === '2' ? null : 'selected' }),
          h('option', { value: '2', text: S.second ? 'Otak kedua' : 'Otak kedua (belum diisi)', selected: (S.assign || {})[a.id] === '2' ? 'selected' : null })),
        h('select', { onchange: ev => { a.config.modelTier = ev.target.value; } },
          ['quick', 'default', 'complex'].map(t => h('option', { value: t, text: t, selected: a.config.modelTier === t ? 'selected' : null }))))));
    return box;
  }

  const TABS = [
    ['control', 'Ruang Kontrol', viewControl],
    ['project', 'Proyek', viewProject],
    ['team', 'Tim & Chat', viewTeam],
    ['meeting', 'Meeting', viewMeeting],
    ['calendar', 'Kalender', viewCalendar],
    ['msg', 'Pesan & Log', viewMessages],
    ['approve', 'Persetujuan', viewApprove],
    ['video', 'Video', viewVideo],
    ['yt', 'YouTube', viewYT],
    ['set', 'Pengaturan', viewSettings]
  ];

  function render(force) {
    const ae = document.activeElement;
    if (!force && ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.closest('#app')) { S.pending = true; return; }
    S.pending = false;
    const root = $('#app');
    const cur = TABS.find(t => t[0] === S.tab) || TABS[0];
    root.replaceChildren(
      h('header', {}, h('h1', { text: 'AI COMPANY ENGINE' }), h('div', { class: 'mode ' + S.mode, text: modeLabel() })),
      h('nav', {}, TABS.map(t => h('button', { class: t[0] === S.tab ? 'on' : '', onclick: () => { S.tab = t[0]; render(); }, text: t[1] }))),
      ['control', 'msg', 'approve', 'video', 'yt'].includes(cur[0]) ? viewProjectHead() : null,
      cur[2]());
  }

  async function init() {
    const q = new URLSearchParams(location.search);
    let storage = null; S.persist = 'IndexedDB perangkat ini';
    try {
      const st = new window.AceStore.IdbStore('ace');
      await st.set('selftest', { t: Date.now() });
      const r = await st.get('selftest');
      if (!r || !r.t) throw new Error('baca gagal');
      storage = st;
      try { if (navigator.storage && navigator.storage.persist) S.persistGranted = await navigator.storage.persist(); } catch (e) { }
      S.persist = 'IndexedDB perangkat ini (lulus tes tulis-baca)' + (S.persistGranted ? ', permanen' : '');
    } catch (e) {
      storage = new LocalStore();
      S.persist = 'IndexedDB gagal (' + (e.message || e) + '); pakai localStorage';
      storage.exportAll = async () => ({}); storage.importAll = async () => { };
    }
    S.store = storage;
    S.vault = new window.Vault(new window.AceStore.RawKeyStore('ace'), storage);
    S.usage = new window.UsageMeter.Usage(storage);
    S.provider = { async call() { throw new Error('Kunci AI belum diisi di Pengaturan'); }, async testConnection() { throw new Error('Kunci AI belum diisi di Pengaturan'); } };
    S.engine = new Engine({ storage, provider: S.provider, onEvent: () => { refresh(); } });
    try { await setupProvider(); } catch (e) { S.msg = 'Brankas kunci gagal: ' + (e.message || e); }
    if (S.mode !== 'live' && q.get('demo') === '1') { S.mode = 'demo'; S.engine.provider = demoProvider(); }
    S.pol = await S.usage.policy(); S.use = await S.usage.get();
    try { const e = await navigator.storage.estimate(); S.storageUse = (e.usage / 1024).toFixed(0) + ' KB dari ' + (e.quota / 1048576).toFixed(0) + ' MB'; } catch (e) { }
    const ps = await S.engine.listProjects();
    if (ps.length) S.project = ps[ps.length - 1];
    await loadExtras();
    render();
  }

  document.addEventListener('focusout', () => setTimeout(() => { if (S.pending) render(); }, 50));
  window.ACE = { S, init, render };
  document.addEventListener('DOMContentLoaded', init);
})();
