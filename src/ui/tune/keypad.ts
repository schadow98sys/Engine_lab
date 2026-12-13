import { h, setText } from '../dom';

/**
 * Eigener Ziffernblock im App-Look (statt iOS-Tastatur, die im Querformat die halbe App verdeckt).
 */
export class Keypad {
  readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly display: HTMLElement;
  private readonly unitEl: HTMLElement;
  private text = '';
  private resolve: ((v: number | null) => void) | null = null;

  constructor() {
    this.titleEl = h('div.kp-title');
    this.display = h('div.kp-display.val');
    this.unitEl = h('span.unit');
    const key = (label: string, fn: () => void, cls = '') => h(`button.kp-key${cls ? '.' + cls : ''}` as 'button', { text: label, onclick: fn });
    const digit = (d: string) => key(d, () => this.type(d));
    const pad = h('div.kp-grid', {},
      digit('7'), digit('8'), digit('9'), key('⌫', () => this.back(), 'fn'),
      digit('4'), digit('5'), digit('6'), key('±', () => this.neg(), 'fn'),
      digit('1'), digit('2'), digit('3'), key('C', () => this.set(''), 'fn'),
      digit('0'), key(',', () => this.type('.')), key('Abbr.', () => this.close(null), 'fn'), key('OK', () => this.ok(), 'ok'),
    );
    const panel = h('div.kp-panel.panel', {}, this.titleEl, h('div.kp-row', {}, this.display, this.unitEl), pad);
    this.root = h('div.kp-overlay', { onpointerdown: (ev: Event) => { if (ev.target === this.root) this.close(null); } }, panel);
    window.addEventListener('keydown', (ev) => {
      if (!this.resolve) return;
      if (/^[0-9]$/.test(ev.key)) this.type(ev.key);
      else if (ev.key === '.' || ev.key === ',') this.type('.');
      else if (ev.key === '-') this.neg();
      else if (ev.key === 'Backspace') this.back();
      else if (ev.key === 'Enter') this.ok();
      else if (ev.key === 'Escape') this.close(null);
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    }, true);
  }

  open(title: string, unit: string, initial: string): Promise<number | null> {
    setText(this.titleEl, title);
    setText(this.unitEl, unit);
    this.set(initial);
    this.root.classList.add('open');
    return new Promise((res) => (this.resolve = res));
  }

  get isOpen(): boolean {
    return this.resolve !== null;
  }

  private set(t: string): void {
    this.text = t;
    setText(this.display, (t || '0').replace('.', ','));
  }

  private type(c: string): void {
    if (c === '.' && this.text.includes('.')) return;
    if (this.text.replace('-', '').length >= 8) return;
    this.set(this.text === '0' && c !== '.' ? c : this.text + c);
  }

  private back(): void {
    this.set(this.text.slice(0, -1));
  }

  private neg(): void {
    this.set(this.text.startsWith('-') ? this.text.slice(1) : `-${this.text}`);
  }

  private ok(): void {
    const v = Number.parseFloat(this.text);
    this.close(Number.isFinite(v) ? v : null);
  }

  private close(v: number | null): void {
    this.root.classList.remove('open');
    const r = this.resolve;
    this.resolve = null;
    r?.(v);
  }
}
