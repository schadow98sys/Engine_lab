import type { AppController } from '../../app/controller';
import { SIM_RATES } from '../../app/protocol';
import { loadSetting, saveSetting } from '../../app/storage';
import { analyzeSegment, compareAnalyses, type SpectrumAnalysis } from '../../audio/analysis/orders';
import { analyzeRunUp, type RunUpAnalysis } from '../../audio/analysis/runup';
import { PROFILE_KEYS, type ProfileKey } from '../../audio/dsp/engine-synth';
import { renderOffline, type ScenarioEvent } from '../../audio/offline';
import type { SoundProfile } from '../../data/engines/types';
import { NORM_LABEL, type CorrectionNorm } from '../../sim/correction';
import { EngineSim } from '../../sim/engine-sim';
import { h, setText } from '../dom';

const SLIDERS: Record<ProfileKey, { label: string; max: number }> = {
  master: { label: 'Master', max: 1.5 },
  exhaust: { label: 'Auspuff', max: 3 },
  exhaustDepth: { label: 'Auspuff-Tiefe', max: 1 },
  exhaustResonance: { label: 'Auspuff-Resonanz', max: 1 },
  intake: { label: 'Ansaugung', max: 3 },
  nail: { label: 'Nageln', max: 3 },
  pdTick: { label: 'PD-Ticken', max: 3 },
  turboWhistle: { label: 'Turbo-Pfeifen', max: 3 },
  turboWhoosh: { label: 'Turbo-Schnaufen', max: 3 },
  mechanical: { label: 'Mechanik', max: 3 },
  starter: { label: 'Anlasser', max: 2 },
  reverb: { label: 'Hall', max: 1.5 },
};

const PROFILE_STORE_KEY = 'soundProfile:';

/** SETTINGS: sound, sound debug panel, recording comparison, simulation performance. */
export class SettingsScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly sliderEls = new Map<ProfileKey, { input: HTMLInputElement; out: HTMLOutputElement }>();
  private readonly perfEls: Record<string, HTMLElement> = {};
  private readonly muteBtn: HTMLButtonElement;
  private readonly rateBtns = new Map<string, HTMLButtonElement>();
  private readonly analysisOut: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private fps = 0;
  private readonly normBtns = new Map<CorrectionNorm, HTMLButtonElement>();
  private damageBtn!: HTMLButtonElement;
  private readonly shiftBtns = new Map<'auto' | 'manual', HTMLButtonElement>();
  private readonly ronBtns = new Map<number, HTMLButtonElement>();
  private syncAmbient: () => void = () => undefined;
  private frames = 0;
  private fpsT = 0;

  constructor(app: AppController) {
    this.app = app;
    // --- sound ---
    this.muteBtn = h('button.btn', { text: 'Ton aus', onclick: () => this.toggleMute() });
    const kv = (key: string, label: string) => {
      const dd = h('dd', { text: '—' });
      this.perfEls[key] = dd;
      return [h('dt', { text: label }), dd];
    };
    const sound = h('section.panel', {},
      h('h2', { text: 'Sound' }),
      h('div.row', {}, this.muteBtn, h('span.note', { text: 'Auf dem iPhone startet der Ton mit dem ersten Tipp. Stummschalter wird ab iOS 17 ignoriert.' })),
      h('dl.kv', {}, ...kv('audio', 'Audio'), ...kv('sr', 'Samplerate'), ...kv('lat', 'Latenz'), ...kv('stalls', 'Aussetzer (Sim > 50 ms still)')),
    );

    // --- sound debug ---
    const sliders = h('div.sliders');
    for (const k of PROFILE_KEYS) {
      const cfg = SLIDERS[k];
      const input = h('input', { type: 'range', min: 0, max: cfg.max, step: 0.01, 'aria-label': cfg.label });
      const out = h('output', { text: '' }) as HTMLOutputElement;
      input.addEventListener('input', () => {
        const v = Number(input.value);
        out.value = v.toFixed(2);
        app.audio.setProfile({ [k]: v });
        void this.persistProfile();
      });
      this.sliderEls.set(k, { input, out });
      sliders.append(h('label.sl', {}, h('span', { text: cfg.label }), input, out));
    }
    const fileImport = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
    fileImport.addEventListener('change', () => void this.importProfile(fileImport));
    const debug = h('section.panel', { 'data-section': 'sound-debug' },
      h('h2', { text: 'Sound-Debug: Klangschichten' }),
      h('p', { text: 'Alle Regler sind sofort hörbar. 1.00 = Werkseinstellung aus dem Klangprofil. Mit Export bekommst du die Werte als JSON, die kann ich 1:1 ins Klangprofil übernehmen.' }),
      sliders,
      h('div.row', {},
        h('button.btn.primary', { text: 'JSON exportieren', onclick: () => this.exportProfile() }),
        h('button.btn', { text: 'JSON importieren', onclick: () => fileImport.click() }),
        h('button.btn', { text: 'Zurücksetzen', onclick: () => this.applyProfile(app.def.sound) }),
        fileImport,
      ),
    );

    // --- recording comparison ---
    const recFile = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.m4a,.aac,.caf' });
    const mode = h('select', {}, h('option', { value: 'steady', text: 'Leerlauf / konstante Drehzahl' }), h('option', { value: 'blip', text: 'Gasstoß aus Leerlauf' }));
    const from = h('input', { type: 'number', min: 0, step: 0.1, value: 0 });
    const to = h('input', { type: 'number', min: 0, step: 0.1, value: 6 });
    const rpm = h('input', { type: 'number', min: 500, max: 6000, step: 10, placeholder: 'auto' });
    const blipLen = h('input', { type: 'number', min: 0.1, max: 3, step: 0.1, value: 0.6 });
    this.analysisOut = h('div');
    this.canvas = h('canvas', { width: 1200, height: 300 });
    this.canvas.style.display = 'none';
    const analysis = h('section.panel.analysis', { 'data-section': 'analysis' },
      h('h2', { text: 'Aufnahme-Vergleich (Spektrum + Motorordnungen)' }),
      h('p', { text: 'Lade eine echte Aufnahme (Leerlauf oder Gasstoß). Die App rechnet Spektrum und Motorordnungen aus und vergleicht sie mit der Synthese bei gleicher Drehzahl. Handy-Mikros färben den Klang, die Abweichungen sind also Hinweise, keine Messwerte.' }),
      h('div.row', {}, recFile),
      h('div.row', {},
        h('label.field', {}, 'Modus', mode),
        h('label.field', {}, 'von s', from),
        h('label.field', {}, 'bis s', to),
        h('label.field', {}, 'rpm', rpm),
        h('label.field', {}, 'Gasstoß s', blipLen),
        h('button.btn.primary', { text: 'Analysieren', onclick: () => void this.runAnalysis(recFile, mode.value, Number(from.value), Number(to.value), rpm.value ? Number(rpm.value) : undefined, Number(blipLen.value)) }),
      ),
      this.canvas,
      this.analysisOut,
    );

    // --- simulation ---
    const rateRow = h('div.row');
    for (const r of ['auto', ...SIM_RATES.map(String)]) {
      const b = h('button.btn', {
        text: r === 'auto' ? 'Auto' : `${Number(r) / 1000} kHz`,
        onclick: () => app.send({ type: 'rateMode', mode: r === 'auto' ? 'auto' : Number(r) }),
      });
      this.rateBtns.set(r, b);
      rateRow.append(b);
    }
    const sim = h('section.panel', { 'data-section': 'simulation' },
      h('h2', { text: 'Simulation & Performance' }),
      h('dl.kv', {}, ...kv('rate', 'Physik-Rate'), ...kv('load', 'Worker-Auslastung'), ...kv('down', 'Automatische Absenkungen'), ...kv('fps', 'Bildrate (UI/3D)')),
      h('p', { text: 'Auto: liegt die Auslastung über 60 %, geht die Physik stufenweise runter (20 → 15 → 10 → 7,5 kHz), unter 25 % wieder hoch. Lies hier auf dem iPhone ab, was dein Gerät schafft.' }),
      rateRow,
      h('div.row', {},
        h('span.note', { text: 'Motor zurücksetzen:' }),
        h('button.btn', { text: 'warm (85 °C)', onclick: () => app.resetEngine(85) }),
        h('button.btn', { text: 'kalt (20 °C)', onclick: () => app.resetEngine(20) }),
        h('button.btn', { text: 'Frost (0 °C)', onclick: () => app.resetEngine(0) }),
      ),
    );

    // --- test cell: ambient, correction norm, damage switch ---
    const tc = app.testCell;
    const pIn = h('input', { type: 'range', min: 900, max: 1050, step: 1, value: tc.pMbar, 'aria-label': 'Luftdruck' }) as HTMLInputElement;
    const pOut = h('output', { text: `${tc.pMbar} mbar` }) as HTMLOutputElement;
    const tIn = h('input', { type: 'range', min: -10, max: 40, step: 1, value: tc.tC, 'aria-label': 'Lufttemperatur' }) as HTMLInputElement;
    const tOut = h('output', { text: `${tc.tC} °C` }) as HTMLOutputElement;
    pIn.addEventListener('input', () => { pOut.value = `${pIn.value} mbar`; app.setTestCell({ pMbar: Number(pIn.value) }); });
    tIn.addEventListener('input', () => { tOut.value = `${tIn.value} °C`; app.setTestCell({ tC: Number(tIn.value) }); });
    const normSeg = h('div.seg.norm-seg');
    for (const n of ['none', 'din', 'ewg', 'sae'] as const) {
      const b = h('button', { text: NORM_LABEL[n], onclick: () => app.setTestCell({ norm: n }) });
      this.normBtns.set(n, b);
      normSeg.append(b);
    }
    this.damageBtn = h('button.btn.dmg-switch', { onclick: () => app.setTestCell({ damage: !app.testCell.damage }) });
    const shiftSeg = h('div.seg.norm-seg');
    for (const [m, label] of [['auto', 'ohne Kupplung'], ['manual', 'mit Kupplung']] as const) {
      const b = h('button', { text: label, onclick: () => app.setTestCell({ shiftMode: m }) });
      this.shiftBtns.set(m, b);
      shiftSeg.append(b);
    }
    const ronSeg = h('div.seg.norm-seg');
    for (const r of [91, 95, 98, 102]) {
      const b = h('button', { text: `ROZ ${r}`, onclick: () => app.setTestCell({ ron: r }) });
      this.ronBtns.set(r, b);
      ronSeg.append(b);
    }
    const cell = h('section.panel', { 'data-section': 'testcell' },
      h('h2', { text: 'Prüfstand & Umgebung' }),
      h('div.sliders', {},
        h('label.sl', {}, h('span', { text: 'Luftdruck' }), pIn, pOut),
        h('label.sl', {}, h('span', { text: 'Lufttemperatur' }), tIn, tOut)),
      h('p', { text: 'Wirkt echt auf die Physik: dünnere oder wärmere Luft = weniger Sauerstoff, der Lader muss mehr arbeiten, der Rauchbegrenzer nimmt Menge weg. Das Dyno-Sheet rechnet mit der gewählten Norm auf Normbedingungen zurück.' }),
      h('div.row', {}, h('span.note', { text: 'Korrektur Dyno-Sheet:' }), normSeg),
      h('div.row', {}, h('span.note', { text: 'Schäden:' }), this.damageBtn,
        h('span.note', { text: 'Aus = Belastung und Warnungen laufen weiter, aber nichts geht kaputt.' })),
      ...(app.def.fuel === 'petrol' ? [h('div.row', {}, h('span.note', { text: 'Sprit:' }), ronSeg,
        h('span.note', { text: 'Weniger Oktan = klopft früher. Die Klopfregelung nimmt dann Zündung weg und der Motor verliert Leistung.' }))] : []),
      ...(app.def.drivetrain?.transmission === 'automatic' ? [h('div.row', {}, h('span.note', { text: 'Schalten (Rolle):' }),
        h('span.note', { text: `Wandler-Automatik (${app.def.drivetrain.gears.length} Gänge): du schaltest mit ▲/▼, ein Kupplungspedal gibt es nicht. Eigenes Automatik-Schaltprogramm kommt später.` }))] : []),
      ...(app.def.drivetrain && app.def.drivetrain.transmission !== 'automatic' ? [h('div.row', {}, h('span.note', { text: 'Schalten (Rolle):' }), shiftSeg,
        h('span.note', { text: 'Ohne = Kupplung geht automatisch. Mit = du trittst selbst (Slider KUPPL oder Taste c). Schalten ohne Kupplung oder Überdrehen beim Runterschalten kracht und schadet dem Getriebe.' }))] : []),
    );
    this.syncAmbient = () => {
      const t = app.testCell;
      if (document.activeElement !== pIn) { pIn.value = String(t.pMbar); pOut.value = `${t.pMbar} mbar`; }
      if (document.activeElement !== tIn) { tIn.value = String(t.tC); tOut.value = `${t.tC} °C`; }
    };
    this.syncTestCell();
    app.onChange(() => this.syncTestCell());

    this.root = h('section.screen.settings', { 'data-screen': 'settings' }, sound, debug, analysis, cell, sim);
    this.applyProfile(app.audio.getProfile(), false);
    void this.restoreProfile();
  }

  private syncTestCell(): void {
    const t = this.app.testCell;
    this.syncAmbient();
    for (const [n, b] of this.normBtns) b.classList.toggle('on', n === t.norm);
    setText(this.damageBtn, t.damage ? 'an' : 'aus (Sandbox)');
    this.damageBtn.classList.toggle('on', t.damage);
    for (const [m, b] of this.shiftBtns) b.classList.toggle('on', m === t.shiftMode);
    for (const [r, b] of this.ronBtns) b.classList.toggle('on', r === (t.ron ?? 98));
  }

  private toggleMute(): void {
    const m = !this.app.audio.isMuted;
    this.app.audio.setMuted(m);
    setText(this.muteBtn, m ? 'Ton an' : 'Ton aus');
  }

  private applyProfile(p: Partial<SoundProfile>, persist = true): void {
    this.app.audio.setProfile(p);
    const cur = this.app.audio.getProfile();
    for (const [k, { input, out }] of this.sliderEls) {
      input.value = String(cur[k]);
      out.value = cur[k].toFixed(2);
    }
    if (persist) void this.persistProfile();
  }

  private async persistProfile(): Promise<void> {
    await saveSetting(PROFILE_STORE_KEY + this.app.def.id, this.app.audio.getProfile());
  }

  private async restoreProfile(): Promise<void> {
    const p = await loadSetting<Partial<SoundProfile>>(PROFILE_STORE_KEY + this.app.def.id);
    if (p) this.applyProfile(p, false);
  }

  private exportProfile(): void {
    const data = { engine: this.app.def.id, exportedAt: new Date().toISOString(), sound: this.app.audio.getProfile() };
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `klangprofil-${this.app.def.id}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    void navigator.clipboard?.writeText(json).catch(() => undefined);
  }

  private async importProfile(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as { sound?: Partial<SoundProfile> } & Partial<SoundProfile>;
      const p = data.sound ?? data;
      const clean: Partial<SoundProfile> = {};
      for (const k of PROFILE_KEYS) if (typeof p[k] === 'number') clean[k] = p[k];
      this.applyProfile(clean);
    } catch {
      this.analysisOut.replaceChildren(h('p', { text: 'Import fehlgeschlagen: Die Datei ist kein gültiges Klangprofil-JSON.' }));
    }
    input.value = '';
  }

  // ---------------- recording comparison ----------------

  private async runAnalysis(file: HTMLInputElement, mode: string, from: number, to: number, rpm: number | undefined, blipLen: number): Promise<void> {
    const out = this.analysisOut;
    const f = file.files?.[0];
    if (!f) {
      out.replaceChildren(h('p', { text: 'Erst eine Aufnahme auswählen.' }));
      return;
    }
    out.replaceChildren(h('p', { text: 'Dekodiere Aufnahme …' }));
    let mono: Float32Array;
    const sr = 48000;
    try {
      const ctx = new OfflineAudioContext(1, 1, sr);
      const buf = await ctx.decodeAudioData(await f.arrayBuffer());
      mono = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels;
      }
    } catch {
      out.replaceChildren(h('p', { text: 'Das Format kann dieser Browser nicht dekodieren. WAV oder M4A probieren.' }));
      return;
    }
    const dur = mono.length / sr;
    const a = Math.max(0, Math.min(dur, from));
    const b = Math.max(a + 0.5, Math.min(dur, to || dur));
    const s0 = Math.floor(a * sr);
    const s1 = Math.floor(b * sr);
    const def = this.app.def;
    await new Promise((r) => setTimeout(r, 20));
    out.replaceChildren(h('p', { text: 'Rechne Synthese und Spektren …' }));
    await new Promise((r) => setTimeout(r, 20));

    if (mode === 'blip') {
      const rec = analyzeRunUp(mono, sr, s0, s1, def.cylinders);
      const synth = renderOffline(def, 6.5, [
        { at: 0, do: (s) => { s.setKey(true); s.start(); } },
        { at: 2.5, do: (s) => s.setPedal(100) },
        { at: 2.5 + blipLen, do: (s) => s.setPedal(0) },
      ], { profile: this.app.audio.getProfile() });
      const syn = analyzeRunUp(synth.left, sr, Math.floor(2.0 * sr), Math.floor(6.5 * sr), def.cylinders);
      this.drawRunUp(rec, syn);
      const devs = compareAnalyses(
        { orders: rec.orders, bands: analyzeSegment(mono, sr, s0, s1, def.cylinders, rec.peakRpm).bands } as SpectrumAnalysis,
        { orders: syn.orders, bands: analyzeSegment(synth.left, sr, Math.floor(2.0 * sr), Math.floor(6.5 * sr), def.cylinders, syn.peakRpm).bands } as SpectrumAnalysis,
      );
      const lines = [
        `Aufnahme: ${rec.startRpm} → ${rec.peakRpm} rpm, Anstieg 10→90 % in ${rec.riseTime.toFixed(2)} s`,
        `Synthese: ${syn.startRpm} → ${syn.peakRpm} rpm, Anstieg 10→90 % in ${syn.riseTime.toFixed(2)} s`,
      ];
      this.showResult(lines, devs.map((d) => d.text));
      return;
    }

    const rec = analyzeSegment(mono, sr, s0, s1, def.cylinders, rpm);
    const target = rec.rpm;
    // synthesise the same speed: idle, or a "driver" holding the revs without load
    const events: ScenarioEvent[] = [{ at: 0, do: (s) => { s.setKey(true); s.start(); } }];
    const sim = new EngineSim(def);
    if (target > def.idleRpm + 120) {
      for (let t = 1.0; t < 7; t += 0.01) {
        events.push({ at: t, do: (s) => s.setPedal(s.pedal + (target - s.rpmAvg) * 0.004) });
      }
    }
    const synth = renderOffline(def, 7, events, { sim, profile: this.app.audio.getProfile() });
    const syn = analyzeSegment(synth.left, sr, Math.floor(4.5 * sr), Math.floor(7 * sr), def.cylinders, undefined);
    this.drawSpectra(rec, syn);
    const devs = compareAnalyses(rec, syn);
    const lines = [
      `Aufnahme: ${rec.rpmEstimated ? 'geschätzt' : 'vorgegeben'} ${rec.rpm} rpm (Zündfrequenz ${((rec.rpm / 60) * def.cylinders / 2).toFixed(1)} Hz)`,
      `Synthese: ${syn.rpm} rpm (aus dem Sound geschätzt)`,
    ];
    if (Math.abs(syn.rpm - rec.rpm) > rec.rpm * 0.05) lines.push('Achtung: Drehzahlen weichen > 5 % ab, Ordnungsvergleich nur bedingt aussagekräftig.');
    this.showResult(lines, devs.map((d) => d.text));
  }

  private showResult(lines: string[], devs: string[]): void {
    const list = h('ul.dev-list');
    if (devs.length === 0) list.append(h('li', { text: 'Keine Abweichung über 6 dB (Ordnungen) bzw. 4 dB (Oktavbänder) gefunden.' }));
    for (const d of devs.slice(0, 12)) list.append(h('li', { text: d }));
    this.analysisOut.replaceChildren(...lines.map((l) => h('p', { text: l })), h('p', { text: 'Wo es abweicht (größte zuerst):' }), list);
  }

  private drawSpectra(rec: SpectrumAnalysis, syn: SpectrumAnalysis): void {
    const c = this.canvas;
    c.style.display = 'block';
    const g = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    g.fillStyle = '#0a0d12';
    g.fillRect(0, 0, W, H);
    const fx = (f: number) => (Math.log10(f / 20) / Math.log10(16000 / 20)) * (W - 40) + 30;
    const fy = (db: number) => H - 20 - ((db + 80) / 80) * (H - 30);
    g.strokeStyle = '#1e242d';
    g.fillStyle = '#7d8794';
    g.font = '18px JetBrains Mono, monospace';
    for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      g.beginPath();
      g.moveTo(fx(f), 5);
      g.lineTo(fx(f), H - 20);
      g.stroke();
      g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), fx(f) + 2, H - 4);
    }
    const plot = (a: SpectrumAnalysis, color: string) => {
      let mx = 1e-12;
      for (let i = 1; i < a.magnitude.length; i++) mx = Math.max(mx, a.magnitude[i]);
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.beginPath();
      let started = false;
      for (let i = 1; i < a.magnitude.length; i++) {
        const f = (i * a.sampleRate) / a.fftSize;
        if (f < 20 || f > 16000) continue;
        const y = fy(20 * Math.log10(Math.max(1e-12, a.magnitude[i]) / mx));
        if (!started) {
          g.moveTo(fx(f), y);
          started = true;
        } else g.lineTo(fx(f), y);
      }
      g.stroke();
    };
    plot(rec, '#8fd0f5');
    plot(syn, '#ff7a4f');
    g.fillStyle = '#8fd0f5';
    g.fillText('Aufnahme', W - 260, 24);
    g.fillStyle = '#ff7a4f';
    g.fillText('Synthese', W - 130, 24);
  }

  private drawRunUp(rec: RunUpAnalysis, syn: RunUpAnalysis): void {
    const c = this.canvas;
    c.style.display = 'block';
    const g = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    g.fillStyle = '#0a0d12';
    g.fillRect(0, 0, W, H);
    const tMax = Math.max(rec.times.at(-1) ?? 1, syn.times.at(-1) ?? 1);
    const rMax = Math.max(5000, rec.peakRpm, syn.peakRpm);
    const fx = (t: number) => 30 + (t / tMax) * (W - 40);
    const fy = (r: number) => H - 20 - (r / rMax) * (H - 30);
    g.strokeStyle = '#1e242d';
    g.fillStyle = '#7d8794';
    g.font = '18px JetBrains Mono, monospace';
    for (let r = 1000; r < rMax; r += 1000) {
      g.beginPath();
      g.moveTo(30, fy(r));
      g.lineTo(W - 10, fy(r));
      g.stroke();
      g.fillText(`${r / 1000}k`, 2, fy(r) + 6);
    }
    const plot = (a: RunUpAnalysis, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = 2.5;
      g.beginPath();
      a.times.forEach((t, i) => (i ? g.lineTo(fx(t), fy(a.rpms[i])) : g.moveTo(fx(t), fy(a.rpms[i]))));
      g.stroke();
    };
    plot(rec, '#8fd0f5');
    plot(syn, '#ff7a4f');
    g.fillStyle = '#8fd0f5';
    g.fillText('Aufnahme (rpm aus Sound)', W - 520, 24);
    g.fillStyle = '#ff7a4f';
    g.fillText('Synthese', W - 130, 24);
  }

  update(now: number): void {
    this.frames++;
    if (now - this.fpsT > 1000) {
      this.fps = (this.frames * 1000) / (now - this.fpsT);
      this.frames = 0;
      this.fpsT = now;
    }
    if (this.app.screen !== 'settings') return;
    const a = this.app.audio;
    const p = this.app.perf;
    const st = a.ctx ? a.ctx.state : a.state === 'idle' ? 'startet beim ersten Tipp' : a.state;
    setText(this.perfEls.audio, a.state === 'error' ? `Fehler: ${a.error}` : st);
    setText(this.perfEls.sr, a.sampleRate ? `${a.sampleRate} Hz` : '—');
    setText(this.perfEls.lat, a.ctx ? `${a.outputLatencyMs.toFixed(1)} ms` : '—');
    setText(this.perfEls.stalls, String(a.stalls));
    setText(this.perfEls.rate, p.rate ? `${(p.rate / 1000).toFixed(1)} kHz ${p.auto ? '(auto)' : '(fest)'}` : '—');
    setText(this.perfEls.load, `${(p.load * 100).toFixed(1)} %`);
    setText(this.perfEls.down, String(p.downgrades));
    setText(this.perfEls.fps, `${this.fps.toFixed(0)} fps`);
    for (const [k, b] of this.rateBtns) b.classList.toggle('primary', k === 'auto' ? p.auto : !p.auto && Number(k) === p.rate);
  }
}
