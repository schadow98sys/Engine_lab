import { setText } from '../dom';

export interface GaugeOptions {
  size: number;
  min: number;
  max: number;
  major: number;
  minor: number;
  label: (v: number) => string;
  title: string;
  /** value formatter for the digital readout */
  format: (v: number) => string;
  redFrom?: number;
  amberFrom?: number;
  valueFontSize?: number;
}

const START = 150; // deg, SVG angle (0 = +x, clockwise)
const SWEEP = 240;
const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Round analog gauge in SVG. Only the needle transform and readout change per frame. */
export class Gauge {
  readonly root: SVGSVGElement;
  private readonly needle: SVGGElement;
  private readonly readout: SVGTextElement;
  private readonly o: GaugeOptions;
  private lastAngle = -9999;

  constructor(o: GaugeOptions) {
    this.o = o;
    const s = o.size;
    const c = s / 2;
    const r = s / 2 - 2;
    const svg = el('svg', { width: s, height: s, viewBox: `0 0 ${s} ${s}` });
    svg.append(el('circle', { cx: c, cy: c, r, fill: '#0b0e13', stroke: '#262d38', 'stroke-width': 1.5 }));
    const ang = (v: number) => ((START + ((v - o.min) / (o.max - o.min)) * SWEEP) * Math.PI) / 180;
    const arc = (from: number, to: number, rr: number) => {
      const a0 = ang(from);
      const a1 = ang(to);
      const large = a1 - a0 > Math.PI ? 1 : 0;
      return `M ${c + rr * Math.cos(a0)} ${c + rr * Math.sin(a0)} A ${rr} ${rr} 0 ${large} 1 ${c + rr * Math.cos(a1)} ${c + rr * Math.sin(a1)}`;
    };
    if (o.amberFrom !== undefined) {
      svg.append(el('path', { d: arc(o.amberFrom, o.redFrom ?? o.max, r - 4), stroke: '#e0b24a', 'stroke-width': 3, fill: 'none' }));
    }
    if (o.redFrom !== undefined) {
      svg.append(el('path', { d: arc(o.redFrom, o.max, r - 4), stroke: '#e5483a', 'stroke-width': 3, fill: 'none' }));
    }
    const tickR = r - 3;
    for (let v = o.min; v <= o.max + 1e-9; v += o.minor) {
      const isMajor = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
      const a = ang(v);
      const len = isMajor ? s * 0.07 : s * 0.035;
      svg.append(el('line', {
        x1: c + tickR * Math.cos(a), y1: c + tickR * Math.sin(a),
        x2: c + (tickR - len) * Math.cos(a), y2: c + (tickR - len) * Math.sin(a),
        stroke: isMajor ? '#e8ecf1' : '#7d8794', 'stroke-width': isMajor ? 1.6 : 1,
      }));
      if (isMajor) {
        const lr = tickR - len - s * 0.075;
        const t = el('text', {
          x: c + lr * Math.cos(a), y: c + lr * Math.sin(a) + s * 0.035,
          'text-anchor': 'middle', 'font-size': s * 0.1, fill: '#d9dee5', 'font-family': 'Inter, system-ui', 'font-weight': 600,
        });
        t.textContent = o.label(v);
        svg.append(t);
      }
    }
    const needle = el('g', {});
    needle.append(el('line', { x1: c - r * 0.12, y1: c, x2: c + r * 0.8, y2: c, stroke: '#ff5a3c', 'stroke-width': Math.max(1.6, s * 0.022), 'stroke-linecap': 'round' }));
    needle.append(el('circle', { cx: c, cy: c, r: s * 0.045, fill: '#1c2027', stroke: '#454d59', 'stroke-width': 1 }));
    svg.append(needle);
    const readout = el('text', {
      x: c, y: c + r * 0.64, 'text-anchor': 'middle', 'font-size': o.valueFontSize ?? s * 0.16,
      fill: '#f2f4f7', 'font-family': 'JetBrains Mono, monospace', 'font-weight': 700,
    });
    svg.append(readout);
    const title = el('text', {
      x: c, y: c + r * 0.84, 'text-anchor': 'middle', 'font-size': s * 0.075, fill: '#9aa3af', 'font-family': 'Inter, system-ui',
    });
    title.textContent = o.title;
    svg.append(title);
    this.root = svg;
    this.needle = needle;
    this.readout = readout;
    this.set(o.min);
  }

  set(v: number): void {
    const o = this.o;
    const cl = Math.min(o.max, Math.max(o.min, v));
    const a = START + ((cl - o.min) / (o.max - o.min)) * SWEEP;
    if (Math.abs(a - this.lastAngle) > 0.2) {
      this.lastAngle = a;
      const c = o.size / 2;
      this.needle.setAttribute('transform', `rotate(${a.toFixed(1)} ${c} ${c})`);
    }
    setText(this.readout, o.format(v));
  }
}
