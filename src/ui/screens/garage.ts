import type { AppController } from '../../app/controller';
import { MAX_SLOTS, readSlotData, validateSlotImport, type GarageStore, type Slot } from '../../app/garage';
import { PRESETS, defForSlot } from '../../data/engines';
import { isNA } from '../../data/engines/firing';
import type { EngineDefinition, InjectionSystem } from '../../data/engines/types';
import { h, setText } from '../dom';

const INJ: Record<InjectionSystem, string> = {
  'pumpe-duese': 'Pumpe-Düse',
  'common-rail-solenoid': 'CR Magnetventil',
  'common-rail-piezo': 'CR Piezo',
  'petrol-port': 'Saugrohr',
  'petrol-direct': 'Direkteinspritzung',
  'distributor-pump': 'Verteilerpumpe VP44',
};

const PS_PER_KW = 1.35962;

/** "V6 90° · 2,5 l · 4V · Zahnriemen" */
export function layoutText(d: EngineDefinition): string {
  const l = d.layout === 'V' ? `V${d.cylinders} ${d.bankAngle ?? 90}°` : `R${d.cylinders}`;
  const ccm = (Math.PI / 4) * d.bore * d.bore * d.stroke * d.cylinders * 1e6;
  const drive = d.valvetrainDrive === 'chain' ? 'Steuerkette' : 'Zahnriemen';
  return `${l} · ${(ccm / 1000).toFixed(1).replace('.', ',')} l · ${d.valvesPerCylinder}V · ${drive}`;
}

export function chargeText(d: EngineDefinition): string {
  if (isNA(d)) return 'Sauger';
  if (d.turbo2 && d.eBooster) return 'Register-Biturbo + E-Verdichter';
  if (d.turbo2) return 'Register-Biturbo';
  return d.turbo.wastegate ? 'Turbo mit Wastegate' : 'VTG-Turbo';
}

interface SlotInfo {
  hours: number;
  km: number;
  mapName: string;
  /** 0 ok, 1 damaged, 2 broken */
  stage: number;
}

/**
 * GARAGE: every engine slot with its own maps, condition, counters, logs and runs.
 * Loading a slot saves the current one and restarts the app with the other engine
 * (the simulation, audio and 3D model are built for one engine at a time).
 */
export class GarageScreen {
  readonly root: HTMLElement;
  private readonly app: AppController;
  private readonly garage: GarageStore;
  private readonly grid: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly msgEl: HTMLElement;
  private readonly presetSel: HTMLSelectElement;
  private readonly fileIn: HTMLInputElement;
  private confirmDelete = '';
  private confirmTimer = 0;
  private renaming = '';
  private busy = false;
  private shown = false;
  /** generated definitions of Builder slots (building one is not free) */
  private readonly defCache = new Map<string, { build: unknown; def: EngineDefinition }>();
  /** set by main: opens a Builder slot in the Builder */
  onOpenBuilder: ((slot: Slot) => void) | null = null;

  constructor(app: AppController, garage: GarageStore) {
    this.app = app;
    this.garage = garage;
    this.presetSel = h('select.sel', { 'aria-label': 'Motor für neuen Slot' });
    for (const p of PRESETS) this.presetSel.append(h('option', { value: p.id, text: `${p.displayName} · ${Math.round(p.rated.powerKw * PS_PER_KW)} PS` }));
    this.fileIn = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
    this.fileIn.addEventListener('change', () => void this.importFile());
    this.countEl = h('span.g-count');
    this.msgEl = h('span.g-msg');
    this.grid = h('div.g-grid');
    this.root = h('div.screen.garage', {},
      h('div.g-head', {},
        h('h2', { text: 'Garage' }),
        this.countEl,
        h('span.head-spacer'),
        this.msgEl,
        h('label.g-new', {}, h('span.label', { text: 'Neuer Motor' }), this.presetSel),
        h('button.btn.primary', { text: 'Anlegen', onclick: () => void this.create() }),
        h('button.btn', { text: 'Import', onclick: () => this.fileIn.click(), title: 'Motor aus JSON-Datei (Export aus der Garage)' }),
        this.fileIn,
      ),
      this.grid,
    );
    app.onChange(() => {
      const on = app.screen === 'garage';
      if (on && !this.shown) void this.render();
      this.shown = on;
    });
  }

  private say(text: string, err = false): void {
    setText(this.msgEl, text);
    this.msgEl.classList.toggle('err', err);
  }

  private async info(slot: Slot): Promise<SlotInfo> {
    const d = await readSlotData(slot.id);
    const st = d.state as { hours?: number; odometerKm?: number } | undefined;
    const dm = d.damage as { stage?: number[] } | undefined;
    const maps = d.maps as { maps?: { id: string; name: string }[]; active?: string } | undefined;
    let mapName = 'Serie';
    if (maps?.active && maps.active !== 'serie') mapName = maps.maps?.find((m) => m.id === maps.active)?.name ?? 'Serie';
    let hours = st?.hours ?? 0;
    let km = st?.odometerKm ?? 0;
    let stage = Math.max(0, ...(dm?.stage ?? []));
    if (slot.id === this.app.def.id && this.app.snap) {
      // the loaded slot: live values
      const s = this.app.snap;
      hours = s.hours;
      km = s.odometerKm;
      stage = Math.max(0, ...s.damageStage);
      mapName = this.app.maps.active.name;
    }
    return { hours, km, mapName, stage };
  }

  private async render(): Promise<void> {
    const slots = this.garage.slots;
    setText(this.countEl, `${slots.length} / ${MAX_SLOTS} Slots`);
    const infos = await Promise.all(slots.map((s) => this.info(s)));
    const cards = slots.map((s, i) => this.card(s, i, infos[i]));
    this.grid.replaceChildren(...cards);
  }

  private defOf(slot: Slot): EngineDefinition {
    const c = this.defCache.get(slot.id);
    if (c && c.build === slot.build) return c.def;
    const def = defForSlot(slot.baseId, slot.id, slot.name, slot.build);
    this.defCache.set(slot.id, { build: slot.build, def });
    return def;
  }

  private card(slot: Slot, index: number, inf: SlotInfo): HTMLElement {
    const d = this.defOf(slot);
    const built = !!slot.build;
    const active = slot.id === this.app.def.id;
    const ps = Math.round(d.rated.powerKw * PS_PER_KW);
    const dt = d.drivetrain;
    const cond = inf.stage >= 2 ? 'kaputt' : inf.stage >= 1 ? 'beschädigt' : 'ok';
    const kv = (k: string, v: string, cls = '') => h('div.g-kv', {}, h('span.label', { text: k }), h(`span.g-v${cls ? '.' + cls : ''}` as 'span', { text: v }));

    let title: HTMLElement;
    if (this.renaming === slot.id) {
      const inp = h('input.g-name-in', { value: slot.name, maxlength: 32, 'aria-label': 'Name' });
      const done = async (ok: boolean) => {
        this.renaming = '';
        if (ok && inp.value.trim()) await this.garage.rename(slot.id, inp.value);
        void this.render();
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void done(true);
        if (e.key === 'Escape') void done(false);
      });
      setTimeout(() => inp.focus(), 0);
      title = h('div.g-title', {}, inp, h('button.pill-btn', { text: 'OK', onclick: () => void done(true) }));
    } else {
      title = h('div.g-title', {}, h('span.g-idx', { text: String(index + 1) }), h('b', { text: slot.name }), active ? h('span.g-badge', { text: 'GELADEN' }) : null);
    }

    const delLabel = this.confirmDelete === slot.id ? 'Wirklich?' : 'Löschen';
    return h(`section.panel.g-card${active ? '.active' : ''}` as 'section', { 'data-slot': slot.id },
      title,
      h('div.g-sub', { text: `${built ? 'Eigenbau' : d.displayName} · ${layoutText(d)}` }),
      h('div.g-specs', {},
        kv(built ? 'Prüflauf' : 'Serie', `${ps} PS · ${d.rated.torqueNm} Nm`),
        kv('Einspritzung', INJ[d.injection.system]),
        kv('Aufladung', chargeText(d)),
        kv('Fahrzeug', dt ? dt.vehicle : '–'),
        kv('Betrieb', `${inf.hours.toFixed(1).replace('.', ',')} h · ${Math.round(inf.km)} km`),
        kv('Map', inf.mapName),
        kv('Zustand', cond, inf.stage >= 2 ? 'crit' : inf.stage >= 1 ? 'warn' : 'ok'),
      ),
      h('div.g-actions', {},
        h('button.btn.primary', { text: active ? 'Geladen' : 'Laden', disabled: active || this.busy, onclick: () => void this.load(slot) }),
        built ? h('button.btn', { text: 'Im Builder', title: 'Im Builder öffnen und umbauen', onclick: () => this.onOpenBuilder?.(slot) }) : null,
        h('button.btn', { text: 'Umbenennen', onclick: () => { this.renaming = slot.id; void this.render(); } }),
        h('button.btn', { text: 'Kopieren', disabled: this.garage.slots.length >= MAX_SLOTS, onclick: () => void this.duplicate(slot) }),
        h('button.btn', { text: 'Export', onclick: () => void this.exportSlot(slot) }),
        h('button.btn.danger', {
          text: delLabel,
          disabled: active || this.garage.slots.length <= 1,
          title: active ? 'Der geladene Motor kann nicht gelöscht werden' : 'Löscht den Slot mit Maps, Logs, Läufen und Zustand',
          onclick: () => void this.remove(slot),
        }),
      ),
    );
  }

  private async load(slot: Slot): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.say(`Lade ${slot.name} …`);
    await this.app.persistNow();
    await this.garage.markLoaded(slot.id);
    await this.app.audio.close();
    location.reload();
  }

  private async create(): Promise<void> {
    try {
      const s = await this.garage.create(this.presetSel.value);
      this.say(`${s.name} angelegt (Werkszustand).`);
    } catch (e) {
      this.say((e as Error).message, true);
    }
    void this.render();
  }

  private async duplicate(slot: Slot): Promise<void> {
    try {
      if (slot.id === this.app.def.id) await this.app.persistNow();
      const s = await this.garage.duplicate(slot.id);
      this.say(`Kopie „${s.name}“ angelegt (Maps, Zustand, Zähler).`);
    } catch (e) {
      this.say((e as Error).message, true);
    }
    void this.render();
  }

  private async remove(slot: Slot): Promise<void> {
    if (this.confirmDelete !== slot.id) {
      this.confirmDelete = slot.id;
      clearTimeout(this.confirmTimer);
      this.confirmTimer = window.setTimeout(() => {
        this.confirmDelete = '';
        void this.render();
      }, 3000);
      void this.render();
      return;
    }
    this.confirmDelete = '';
    try {
      await this.garage.remove(slot.id);
      this.say(`${slot.name} gelöscht.`);
    } catch (e) {
      this.say((e as Error).message, true);
    }
    void this.render();
  }

  private async exportSlot(slot: Slot): Promise<void> {
    if (slot.id === this.app.def.id) await this.app.persistNow();
    const x = await this.garage.exportSlot(slot.id);
    const blob = new Blob([JSON.stringify(x, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${slot.name.replace(/[^\w.-]+/g, '_')}.engine.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this.say(`${slot.name} exportiert.`);
  }

  private async importFile(): Promise<void> {
    const f = this.fileIn.files?.[0];
    this.fileIn.value = '';
    if (!f) return;
    try {
      const x = validateSlotImport(JSON.parse(await f.text()));
      const s = await this.garage.importSlot(x);
      this.say(`${s.name} importiert.`);
    } catch (e) {
      this.say(e instanceof SyntaxError ? 'Die Datei ist kein gültiges JSON.' : (e as Error).message, true);
    }
    void this.render();
  }
}
