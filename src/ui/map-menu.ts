import type { AppController } from '../app/controller';
import { h, setText } from './dom';

/**
 * Map-Umschalter in der Kopfzeile: Maps wählen, kopieren, umbenennen, löschen,
 * als JSON exportieren/importieren. "Serie" ist schreibgeschützt.
 */
export class MapMenu {
  readonly chip: HTMLButtonElement;
  readonly pop: HTMLElement;
  private readonly app: AppController;
  private readonly list: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly msg: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly renameBtn: HTMLButtonElement;
  private readonly deleteBtn: HTMLButtonElement;

  constructor(app: AppController) {
    this.app = app;
    this.chip = h('button.chip.map-chip', { title: 'Aktive Map – tippen zum Wechseln', onclick: () => this.toggle() });
    this.list = h('div.mm-list');
    this.nameInput = h('input.mm-name', { type: 'text', maxlength: 40, placeholder: 'Name, z. B. Stage 1', enterkeyhint: 'done' });
    this.msg = h('div.mm-msg');
    this.fileInput = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
    this.fileInput.addEventListener('change', () => void this.importFile());
    this.renameBtn = h('button.btn', { text: 'Umbenennen', onclick: () => this.rename() });
    this.deleteBtn = h('button.btn', { text: 'Löschen', onclick: () => this.remove() });
    this.pop = h('div.mm-pop.panel', {},
      h('div.label', { text: 'MAPS' }),
      this.list,
      h('div.mm-row', {}, this.nameInput),
      h('div.mm-row', {},
        h('button.btn.primary', { text: 'Kopie anlegen', title: 'Aktive Map kopieren und aktivieren', onclick: () => this.copy() }),
        this.renameBtn, this.deleteBtn),
      h('div.mm-row', {},
        h('button.btn', { text: 'Export JSON', onclick: () => this.exportJson() }),
        h('button.btn', { text: 'Import JSON', onclick: () => this.fileInput.click() })),
      this.msg, this.fileInput);
    document.addEventListener('pointerdown', (ev) => {
      if (!this.pop.classList.contains('open')) return;
      const t = ev.target as Node;
      if (!this.pop.contains(t) && !this.chip.contains(t)) this.close();
    });
    app.maps.onChange(() => this.sync());
    this.sync();
  }

  private toggle(): void {
    if (this.pop.classList.contains('open')) this.close();
    else {
      this.pop.classList.add('open');
      setText(this.msg, '');
      this.sync();
    }
  }

  private close(): void {
    this.pop.classList.remove('open');
    this.nameInput.blur();
  }

  private sync(): void {
    const maps = this.app.maps;
    const act = maps.active;
    setText(this.chip, `${act.name}${act.readOnly ? ' 🔒' : ''} ▾`);
    this.list.replaceChildren(...maps.maps.map((m) =>
      h('button.mm-item', { class: m.id === act.id ? 'mm-item on' : 'mm-item', onclick: () => { maps.select(m.id); setText(this.msg, `„${m.name}“ aktiv – wirkt sofort im Motor.`); } },
        h('span', { text: m.name }),
        h('span.mm-tag', { text: m.readOnly ? 'Serie · schreibgeschützt' : new Date(m.modified).toLocaleDateString('de-DE') }))));
    this.renameBtn.disabled = act.readOnly;
    this.deleteBtn.disabled = act.readOnly;
  }

  private copy(): void {
    const m = this.app.maps.duplicate(this.nameInput.value || undefined);
    this.nameInput.value = '';
    setText(this.msg, `„${m.name}“ angelegt und aktiv.`);
  }

  private rename(): void {
    const n = this.nameInput.value.trim();
    if (!n) {
      setText(this.msg, 'Erst oben einen neuen Namen eintippen.');
      return;
    }
    this.app.maps.rename(this.app.maps.active.id, n);
    this.nameInput.value = '';
    setText(this.msg, `Umbenannt in „${n}“.`);
  }

  private remove(): void {
    const act = this.app.maps.active;
    if (act.readOnly) return;
    if (this.deleteBtn.dataset.confirm !== act.id) {
      this.deleteBtn.dataset.confirm = act.id;
      setText(this.deleteBtn, 'Sicher?');
      setText(this.msg, `Nochmal tippen, um „${act.name}“ zu löschen.`);
      setTimeout(() => {
        delete this.deleteBtn.dataset.confirm;
        setText(this.deleteBtn, 'Löschen');
      }, 3000);
      return;
    }
    delete this.deleteBtn.dataset.confirm;
    setText(this.deleteBtn, 'Löschen');
    this.app.maps.remove(act.id);
    setText(this.msg, `„${act.name}“ gelöscht, Serie ist aktiv.`);
  }

  private exportJson(): void {
    const data = this.app.maps.exportActive();
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${this.app.def.id}-${data.name.replace(/[^\w-]+/g, '_')}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setText(this.msg, `„${data.name}“ exportiert.`);
  }

  private async importFile(): Promise<void> {
    const f = this.fileInput.files?.[0];
    this.fileInput.value = '';
    if (!f) return;
    try {
      const m = this.app.maps.importJson(await f.text());
      setText(this.msg, `„${m.name}“ importiert und aktiv.`);
    } catch (e) {
      setText(this.msg, `Import abgelehnt: ${(e as Error).message}`);
    }
  }
}
