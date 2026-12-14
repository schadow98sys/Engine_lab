import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/jetbrains-mono/700.css';
import './styles/app.css';
import { AppController } from './app/controller';
import { defForSlot } from './data/engines';
import { GarageStore } from './app/garage';
import { DynoScreen } from './ui/screens/dyno';
import { BuilderScreen } from './ui/screens/builder';
import { GarageScreen } from './ui/screens/garage';
import { LogsScreen } from './ui/screens/logs';
import { SettingsScreen } from './ui/screens/settings';
import { TuneScreen } from './ui/screens/tune';
import { Shell } from './ui/shell';
import { DamagePanel } from './ui/damage-panel';

const garage = new GarageStore();
await garage.load();
const slot = garage.current;
const def = defForSlot(slot.baseId, slot.id, slot.name, slot.build);
void garage.markLoaded(slot.id);
const app = new AppController(def, slot.build ?? null);
const shell = new Shell(app);
const dyno = new DynoScreen(app);
const settings = new SettingsScreen(app);
const tune = new TuneScreen(app);
const logs = new LogsScreen(app);
const damage = new DamagePanel(app);
const garageScreen = new GarageScreen(app, garage);
const builder = new BuilderScreen(app, garage);
garageScreen.onOpenBuilder = (s) => builder.openSlot(s);
shell.setSlot(garage.slots.indexOf(slot) + 1, slot.name);
dyno.onCondition = () => damage.showStatus();
shell.main.append(garageScreen.root, builder.root, dyno.root, tune.root, logs.root, settings.root, damage.root);
document.getElementById('app')!.append(shell.root);

function syncScreens(): void {
  dyno.root.classList.toggle('active', app.screen === 'dyno');
  tune.root.classList.toggle('active', app.screen === 'tune');
  logs.root.classList.toggle('active', app.screen === 'logs');
  settings.root.classList.toggle('active', app.screen === 'settings');
  garageScreen.root.classList.toggle('active', app.screen === 'garage');
  builder.root.classList.toggle('active', app.screen === 'builder');
}
app.onChange(syncScreens);
syncScreens();

// first touch anywhere unlocks audio (iOS policy)
// iOS only counts some events as a gesture (touchend/click, not always pointerdown) and may
// suspend the context after a reload or interruption, so every tap retries until it runs
for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(ev, () => app.ensureAudio(), { capture: true, passive: true });
}

// keyboard shortcuts for desktop
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
  if (ev.key === 'k') app.toggleKey();
  else if (ev.key === 's') app.startStop();
  else if (ev.key === 'ArrowUp') app.setPedal(app.pedal + 10);
  else if (ev.key === 'ArrowDown') app.setPedal(app.pedal - 10);
  else if (ev.key === 'e') app.shift(1);
  else if (ev.key === 'q') app.shift(-1);
  else if (ev.key === 'n') app.setGear(0);
  else if (ev.key === 'c' && !ev.repeat) app.setClutch(1);
  else if (ev.key === ' ') {
    ev.preventDefault();
    app.setPedal(app.pedal > 0 ? 0 : 100);
  }
});

window.addEventListener('keyup', (ev) => {
  if (ev.key === 'c') app.setClutch(0);
});

function frame(now: number): void {
  const s = app.snap;
  if (s) {
    shell.update(s);
    damage.update(s);
    dyno.update(s, now, app.screen === 'dyno');
    tune.update(s, now, app.screen === 'tune');
  }
  logs.update(now, app.screen === 'logs');
  settings.update(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// test hooks (used by the Playwright checks; harmless in production)
Object.assign(window, {
  __engineLab: {
    glbSelfTest: async () => (await import('./render/glb-selftest')).glbSelfTest(def),
    snapshot: () => app.snap,
    maps: () => ({ active: app.maps.active.name, list: app.maps.maps.map((m) => m.name) }),
    perf: () => app.perf,
    camera: (pos: [number, number, number], target: [number, number, number]) => dyno.debugCamera(pos, target),
    renderInfo: () => dyno.renderInfo(),
    sceneStats: () => dyno.sceneStats(),
    send: (m: Parameters<typeof app.send>[0]) => app.send(m),
    smokeParticles: () => dyno.smokeParticles(),
    logChannels: () => app.logChannels.map((c) => c.id),
    /** scale/offset/set whole tables of the active map (Serie → copy), for damage tests */
    tune: (edits: { id: string; mul?: number; add?: number; set?: number }[]) => {
      for (const e of edits) {
        const v = app.maps.values(e.id).map((x) => (e.set !== undefined ? e.set : x * (e.mul ?? 1) + (e.add ?? 0)));
        app.maps.setTable(e.id, v, 'test');
      }
    },
  },
});
