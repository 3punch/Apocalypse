import {
  formatChokeName,
  getFavoriteDoor,
  getFavoriteHidingSpot,
  getHidingTypePreference,
  getSprintTendency,
  getTopChoke,
  getTopNoisyChoke,
} from '../core/BehaviorTracker';
import type { GameState } from '../core/GameState';
import type { ActiveAdaptation } from '../types';
import type { World } from '../world/WorldMap';

export type ScreenName = 'title' | 'tutorial' | 'playing' | 'paused' | 'dead' | 'night_complete' | 'victory' | 'dashboard' | 'erase_confirm';

export interface UIActions {
  newRun: () => void;
  continueRun: () => void;
  resume: () => void;
  retry: () => void;
  nextNight: () => void;
  toTitle: () => void;
  openDashboard: (returnTo: ScreenName) => void;
  closeDashboard: () => void;
  erase: () => void;
  eraseConfirmed: () => void;
  cancelErase: () => void;
  settings: (partial: Partial<import('../types').GameSettings>) => void;
}

export interface HUDData {
  roomName: string;
  prompt: string;
  promptAvailable: boolean;
  fusesCollected: number;
  totalFuses: number;
  stamina: number;
  night: number;
  attempt: number;
  hidden: boolean;
  hidingSpotName: string;
  sprinting: boolean;
  debug: string;
  debugVisible: boolean;
  clickHint: boolean;
}

function esc(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function seconds(value: number): string {
  return `${Math.round(value)}s`;
}

function adaptationRows(adaptations: readonly ActiveAdaptation[]): string {
  if (adaptations.length === 0) return '<p class="muted">No adaptations have activated yet.</p>';
  return `<div class="adaptation-list">${adaptations.map((ad) => `
    <article class="adaptation-card">
      <div class="eyebrow">NIGHT ${ad.activatedOnNight} · ${esc(ad.id.replaceAll('_', ' '))}</div>
      <h3>${esc(ad.title)}</h3>
      <p>${esc(ad.reason)}</p>
    </article>`).join('')}</div>`;
}

function dashboardHTML(state: GameState, world: World): string {
  const p = state.profile;
  const favorite = getFavoriteHidingSpot(p, world.hidingSpots);
  const spotName = favorite ? world.getHidingSpot(favorite.spotId)?.name ?? favorite.spotId : null;
  const type = getHidingTypePreference(p);
  const choke = getTopChoke(p);
  const noisy = getTopNoisyChoke(p);
  const sprint = getSprintTendency(p);
  const door = getFavoriteDoor(p);
  const doorName = door ? world.getDoor(door.doorId)?.def.name ?? door.doorId : null;
  const nights = p.nights.length > 0
    ? `<table class="stats-table"><thead><tr><th>Night</th><th>Deaths</th><th>Escapes</th><th>Hiding entries</th><th>Sprint</th><th>Doors</th></tr></thead><tbody>${p.nights.map((n) => `
      <tr><td>${n.night}</td><td>${n.deaths}</td><td>${n.escapes}</td><td>${n.hidingEntries}</td><td>${seconds(n.sprintSeconds)}</td><td>${n.doorsOpened}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">No completed night records yet.</p>';
  const timeline = p.timeline.length > 0
    ? `<ol class="timeline">${p.timeline.slice().reverse().map((event) => `
      <li class="timeline-${esc(event.kind)}"><span>N${event.night} · ${esc(event.kind)}</span><p>${esc(event.text)}</p></li>`).join('')}</ol>`
    : '<p class="muted">The timeline will fill as you play.</p>';

  return `
    <section class="screen dashboard-screen">
      <div class="dashboard-header">
        <div>
          <div class="eyebrow">POST-RUN ANALYSIS · CURRENT RUN ${esc(p.runId.slice(0, 8))}</div>
          <h1>WHAT IT LEARNED<br><span>ABOUT YOU</span></h1>
          <p class="subtitle">Transparent statistics, not a black box. Night records and timeline are for this run; weighted preferences are retained across runs.</p>
        </div>
        <div class="memory-stamp">MEMORY<br><strong>RETAINED</strong></div>
      </div>
      <div class="dashboard-grid">
        <article class="data-card">
          <div class="eyebrow">01 / HIDING</div>
          <h2>${spotName ? esc(spotName) : 'No reliable favorite yet'}</h2>
          ${favorite ? `<p><strong>${favorite.entries}</strong> entries · <strong>${seconds(favorite.seconds)}</strong> hidden · <strong>${pct(favorite.share)}</strong> of hiding weight</p><p class="muted">Evidence threshold met: ${favorite.entries} entries, ${favorite.weight.toFixed(1)} weighted uses.</p>` : '<p class="muted">Not enough repeated hiding evidence to claim a favorite.</p>'}
          <p class="small">Preferred hiding type: <strong>${type ? esc(type) : 'undetermined'}</strong></p>
        </article>
        <article class="data-card">
          <div class="eyebrow">02 / MOVEMENT</div>
          <h2>${choke ? esc(formatChokeName(choke.key)) : 'No dominant choke point'}</h2>
          ${choke ? `<p><strong>${choke.count}</strong> crossings · <strong>${pct(choke.share)}</strong> of movement weight</p><p class="muted">Noisy route: ${noisy ? esc(formatChokeName(noisy.key)) : 'not yet established'}.</p>` : '<p class="muted">Cross more routes to reveal a preferred path.</p>'}
          <p class="small">The monster intercepts only after evidence thresholds are met.</p>
        </article>
        <article class="data-card">
          <div class="eyebrow">03 / NOISE</div>
          <h2>${sprint.hasEvidence ? `${pct(sprint.ratio)} sprinting` : 'Noise tendency unclear'}</h2>
          <p>${seconds(sprint.sprintSeconds)} sprinting · ${seconds(sprint.walkSeconds)} walking</p>
          <p class="muted">${sprint.bursts} sprint bursts recorded. Sprinting creates larger noise events.</p>
          <div class="meter"><span style="width:${Math.round(sprint.ratio * 100)}%"></span></div>
        </article>
        <article class="data-card">
          <div class="eyebrow">04 / DOORS & EXIT</div>
          <h2>${doorName ? esc(doorName) : p.exitApproaches.count >= 2 ? 'Exit approach' : 'No preferred door yet'}</h2>
          ${door ? `<p><strong>${door.count}</strong> openings · ${door.weight.toFixed(1)} weighted uses</p>` : `<p>${p.exitApproaches.count} exit-bay approaches recorded.</p>`}
          <p class="muted">Door habits are learned separately from general movement.</p>
        </article>
      </div>
      <div class="dashboard-lower">
        <section class="panel">
          <div class="eyebrow">NIGHT RECORD</div>
          <h2>Deaths, escapes & activity</h2>
          ${nights}
        </section>
        <section class="panel">
          <div class="eyebrow">ADAPTATIONS</div>
          <h2>What changed between nights</h2>
          ${adaptationRows(p.adaptations)}
        </section>
      </div>
      <section class="panel timeline-panel">
        <div class="eyebrow">BEHAVIOR TIMELINE</div>
        <h2>How it changed</h2>
        ${timeline}
      </section>
      <div class="screen-actions">
        <button class="primary" data-action="close-dashboard">Back</button>
        <button data-action="new-run">Start a new run</button>
      </div>
    </section>`;
}

/** DOM screens and HUD. The simulation never depends on this module. */
export class UIController {
  private readonly root: HTMLElement;
  private readonly actions: UIActions;
  private currentScreen: ScreenName = 'title';
  private dashboardReturn: ScreenName = 'title';

  constructor(root: HTMLElement, actions: UIActions) {
    this.root = root;
    this.actions = actions;
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLElement>('[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      switch (action) {
        case 'new-run': this.actions.newRun(); break;
        case 'continue': this.actions.continueRun(); break;
        case 'resume': this.actions.resume(); break;
        case 'retry': this.actions.retry(); break;
        case 'next-night': this.actions.nextNight(); break;
        case 'title': this.actions.toTitle(); break;
        case 'tutorial': this.showTutorial(); break;
        case 'dashboard': this.actions.openDashboard(this.currentScreen); break;
        case 'close-dashboard': this.actions.closeDashboard(); break;
        case 'erase': this.showEraseConfirm(this.currentScreen); break;
        case 'erase-confirm': this.actions.eraseConfirmed(); break;
        case 'cancel-erase': this.actions.cancelErase(); break;
      }
    });
    this.root.addEventListener('input', (event) => {
      const target = event.target as HTMLInputElement;
      const setting = target.dataset.setting;
      if (!setting) return;
      const value = target.type === 'checkbox' ? target.checked : Number(target.value);
      this.actions.settings({ [setting]: value });
      const label = this.root.querySelector(`[data-value-for="${setting}"]`);
      if (label) {
        label.textContent = target.type === 'checkbox'
          ? (value ? 'ON' : 'OFF')
          : setting === 'volume' ? `${Math.round(Number(value) * 100)}%` : String(value);
      }
    });
  }

  get screen(): ScreenName {
    return this.currentScreen;
  }

  private setScreen(screen: ScreenName, html: string): void {
    this.currentScreen = screen;
    this.root.innerHTML = html;
    this.root.className = `screen-root screen-${screen}`;
  }

  private settingsHTML(state: GameState): string {
    const s = state.settings;
    return `<div class="settings-grid">
      <label>Mouse sensitivity <output data-value-for="sensitivity">${s.sensitivity.toFixed(1)}</output><input data-setting="sensitivity" type="range" min="0.4" max="2" step="0.1" value="${s.sensitivity}"></label>
      <label>Volume <output data-value-for="volume">${Math.round(s.volume * 100)}%</output><input data-setting="volume" type="range" min="0" max="1" step="0.05" value="${s.volume}"></label>
      <label class="check-label"><input data-setting="invertY" type="checkbox" ${s.invertY ? 'checked' : ''}> Invert mouse Y</label>
      <label class="check-label"><input data-setting="debug" type="checkbox" ${s.debug ? 'checked' : ''}> Debug overlay <span class="muted">(F3)</span></label>
    </div>`;
  }

  showTitle(state: GameState): void {
    const saved = state.hasSavedRun;
    const observations = Object.values(state.profile.hiding).reduce((sum, h) => sum + h.entries, 0)
      + Object.values(state.profile.transitions).reduce((sum, t) => sum + t.count, 0);
    this.setScreen('title', `
      <section class="screen title-screen">
        <div class="title-mark">AN INTERACTIVE HORROR STUDY</div>
        <h1>DON'T LET IT<br><span>LEARN</span></h1>
        <p class="tagline">Every mistake teaches it something.</p>
        <p class="title-copy">Three nights. Three fuses. One thing in the dark that remembers your habits.</p>
        <div class="title-actions">
          <button class="primary" data-action="new-run">BEGIN NIGHT 1</button>
          ${saved ? '<button data-action="continue">CONTINUE SAVED RUN</button>' : ''}
          <button data-action="tutorial">CONTROLS & HOW TO PLAY</button>
          <button data-action="dashboard">VIEW LEARNED PROFILE</button>
          <button class="danger-text" data-action="erase">ERASE LEARNED BEHAVIOR</button>
        </div>
        <div class="title-footer"><span>DESKTOP · KEYBOARD + MOUSE</span><span>LOCAL SAVE · NO NETWORK AI</span><span>${observations} OBSERVATIONS RETAINED</span></div>
      </section>`);
  }

  showTutorial(): void {
    this.setScreen('tutorial', `
      <section class="screen tutorial-screen">
        <div class="eyebrow">FIELD MANUAL / READ BEFORE ENTERING</div>
        <h1>HOW TO SURVIVE</h1>
        <div class="tutorial-grid">
          <div class="panel">
            <h2>CONTROLS</h2>
            <dl class="controls-list">
              <div><dt>W A S D</dt><dd>Move</dd></div>
              <div><dt>MOUSE</dt><dd>Look around</dd></div>
              <div><dt>SHIFT</dt><dd>Sprint — faster, much noisier</dd></div>
              <div><dt>E</dt><dd>Collect / open / hide / leave</dd></div>
              <div><dt>ESC</dt><dd>Pause and settings</dd></div>
              <div><dt>F3</dt><dd>Toggle debug overlay</dd></div>
            </dl>
          </div>
          <div class="panel">
            <h2>THE JOB</h2>
            <p>Find <strong>three fuses</strong> in different rooms. Return to the <strong>Exit Bulkhead</strong> in the Exit Bay and press E to escape.</p>
            <p>Doors can be opened or closed with E. Lockers, crates and alcoves are hiding places. While hidden, press E to leave.</p>
            <p class="warning-copy">It hears footsteps and doors, and sees only what is in its field of view. Break line of sight. Do not trust a familiar hiding place.</p>
          </div>
          <div class="panel">
            <h2>THE TRAP</h2>
            <p>Between nights it uses weighted statistics from your actual play to check favorite hiding spots, predict routes and watch doors.</p>
            <p><strong>Deliberate deception works.</strong> Teach it a locker habit, then avoid lockers on the next night. A wrong prediction costs it time.</p>
            <p class="muted">Old habits decay gradually. It cannot see your current position through walls.</p>
          </div>
        </div>
        <div class="screen-actions"><button class="primary" data-action="title">BACK</button></div>
      </section>`);
  }

  showPause(state: GameState): void {
    this.setScreen('paused', `
      <section class="screen pause-screen">
        <div class="eyebrow">NIGHT ${state.night} / 3 · ATTEMPT ${state.progress.attempt}</div>
        <h1>PAUSED</h1>
        <p class="subtitle">The dark can wait.</p>
        ${this.settingsHTML(state)}
        <div class="screen-actions vertical-actions">
          <button class="primary" data-action="resume">RESUME</button>
          <button data-action="dashboard">VIEW LEARNED PROFILE</button>
          <button data-action="new-run">RESTART NEW RUN</button>
          <button class="danger-text" data-action="erase">ERASE LEARNED BEHAVIOR</button>
          <button data-action="title">SAVE & RETURN TO TITLE</button>
        </div>
      </section>`);
  }

  showDeath(state: GameState): void {
    this.setScreen('dead', `
      <section class="screen death-screen">
        <div class="eyebrow">NIGHT ${state.night} / 3 · ATTEMPT ${state.progress.attempt}</div>
        <h1>IT FOUND YOU</h1>
        <p class="death-quote">“Every mistake teaches it something.”</p>
        <p>Your learned profile is preserved. The current night will restart with fresh fuse placement and capped difficulty.</p>
        <div class="screen-actions"><button class="primary" data-action="retry">RETRY NIGHT ${state.night}</button><button data-action="title">SAVE & TITLE</button></div>
      </section>`);
  }

  showNightComplete(state: GameState, adaptations: readonly ActiveAdaptation[]): void {
    this.setScreen('night_complete', `
      <section class="screen transition-screen">
        <div class="eyebrow">NIGHT ${state.night} COMPLETE</div>
        <h1>IT REMEMBERS</h1>
        <p class="subtitle">You escaped. It studied what you did.</p>
        <div class="next-night-label">NEXT: NIGHT ${Math.min(3, state.night + 1)}</div>
        ${adaptationRows(adaptations)}
        <p class="muted">These adaptations are selected only from evidence in your behavior profile.</p>
        <div class="screen-actions"><button class="primary" data-action="next-night">BEGIN NIGHT ${Math.min(3, state.night + 1)}</button><button data-action="dashboard">VIEW PROFILE</button></div>
      </section>`);
  }

  showVictory(state: GameState): void {
    this.setScreen('victory', `
      <section class="screen victory-screen">
        <div class="eyebrow">THREE NIGHTS SURVIVED</div>
        <h1>YOU GOT OUT</h1>
        <p class="tagline">But it learned your shape.</p>
        <p>You escaped Night ${state.night}. Open the final analysis to see exactly what it learned about you.</p>
        <div class="screen-actions"><button class="primary" data-action="dashboard">WHAT IT LEARNED ABOUT YOU</button><button data-action="new-run">NEW RUN</button><button data-action="title">TITLE</button></div>
      </section>`);
  }

  showDashboard(state: GameState, world: World, returnTo: ScreenName = this.currentScreen): void {
    this.lastState = state;
    this.dashboardReturn = returnTo;
    this.setScreen('dashboard', dashboardHTML(state, world));
  }

  closeDashboard(): void {
    const returnTo = this.dashboardReturn;
    if (returnTo === 'paused') this.showPause(this.lastState!);
    else if (returnTo === 'night_complete') this.showNightComplete(this.lastState!, this.lastState!.activeAdaptations);
    else if (returnTo === 'victory') this.showVictory(this.lastState!);
    else this.showTitle(this.lastState!);
  }

  private lastState: GameState | null = null;

  showEraseConfirm(returnTo: ScreenName): void {
    this.dashboardReturn = returnTo;
    this.setScreen('erase_confirm', `
      <section class="screen erase-screen">
        <div class="eyebrow">DESTRUCTIVE ACTION</div>
        <h1>ERASE LEARNED BEHAVIOR?</h1>
        <p>This removes the behavior profile and saved run progress. Your settings will be kept.</p>
        <div class="screen-actions"><button class="danger" data-action="erase-confirm">YES, ERASE MEMORY</button><button data-action="cancel-erase">CANCEL</button></div>
      </section>`);
  }

  showPlaying(state: GameState): void {
    this.lastState = state;
    this.setScreen('playing', `
      <div class="hud">
        <div class="hud-top-left">
          <div class="night-chip">NIGHT <strong id="hud-night">${state.night}</strong><span>/ 3</span></div>
          <div class="room-name" id="hud-room">EXIT BAY</div>
        </div>
        <div class="objective-panel">
          <div class="eyebrow">CURRENT OBJECTIVE</div>
          <div id="hud-objective">FIND 3 FUSES</div>
          <div class="fuse-pips" id="hud-fuses"></div>
        </div>
        <div class="hud-top-right"><span id="hud-attempt">ATTEMPT 1</span><span class="hud-help">ESC PAUSE · F3 DEBUG</span></div>
        <div class="crosshair" aria-hidden="true">+</div>
        <div class="interaction-prompt" id="hud-prompt"></div>
        <div class="hud-bottom-left">
          <div class="stamina-label">STAMINA <span id="hud-noise">QUIET</span></div>
          <div class="stamina-track"><div id="hud-stamina"></div></div>
        </div>
        <div class="hud-bottom-right"><span id="hud-hint">WASD MOVE · SHIFT SPRINT · E INTERACT</span></div>
        <div class="cue" id="hud-cue" role="status"></div>
        <div class="click-hint" id="hud-click-hint">CLICK TO CAPTURE MOUSE</div>
        <div class="hiding-overlay" id="hiding-overlay"><div class="slats"></div><strong id="hud-hidden-label"></strong></div>
        <div class="debug-overlay" id="debug-overlay"></div>
      </div>`);
    this.updateHUD({
      roomName: 'Exit Bay', prompt: '', promptAvailable: false,
      fusesCollected: 0, totalFuses: 3, stamina: 1, night: state.night, attempt: state.progress.attempt,
      hidden: false, hidingSpotName: '', sprinting: false, debug: '', debugVisible: state.settings.debug, clickHint: false,
    });
  }

  updateHUD(data: HUDData): void {
    const set = (id: string, text: string): void => {
      const el = this.root.querySelector<HTMLElement>(`#${id}`);
      if (el) el.textContent = text;
    };
    set('hud-night', String(data.night));
    set('hud-room', data.roomName.toUpperCase());
    set('hud-attempt', `ATTEMPT ${data.attempt}`);
    set('hud-objective', data.fusesCollected >= data.totalFuses ? 'RETURN TO THE EXIT BULKHEAD' : `FIND ${data.totalFuses - data.fusesCollected} MORE FUSE${data.totalFuses - data.fusesCollected === 1 ? '' : 'S'}`);
    set('hud-prompt', data.prompt);
    const prompt = this.root.querySelector<HTMLElement>('#hud-prompt');
    if (prompt) prompt.classList.toggle('available', data.promptAvailable);
    set('hud-noise', data.hidden ? 'HIDDEN' : data.sprinting ? 'LOUD' : 'QUIET');
    const stamina = this.root.querySelector<HTMLElement>('#hud-stamina');
    if (stamina) stamina.style.width = `${Math.round(data.stamina * 100)}%`;
    const pips = this.root.querySelector<HTMLElement>('#hud-fuses');
    if (pips) pips.innerHTML = Array.from({ length: data.totalFuses }, (_, i) => `<span class="fuse-pip ${i < data.fusesCollected ? 'collected' : ''}"></span>`).join('');
    const overlay = this.root.querySelector<HTMLElement>('#hiding-overlay');
    if (overlay) overlay.classList.toggle('active', data.hidden);
    set('hud-hidden-label', data.hidden ? `HIDDEN · ${data.hidingSpotName.toUpperCase()} · E TO LEAVE` : '');
    const debug = this.root.querySelector<HTMLElement>('#debug-overlay');
    if (debug) {
      debug.style.display = data.debugVisible ? 'block' : 'none';
      debug.textContent = data.debugVisible ? data.debug : '';
    }
    const clickHint = this.root.querySelector<HTMLElement>('#hud-click-hint');
    if (clickHint) clickHint.style.display = data.clickHint ? 'block' : 'none';
  }

  showCue(text: string): void {
    const cue = this.root.querySelector<HTMLElement>('#hud-cue');
    if (cue) {
      cue.textContent = text;
      cue.classList.add('visible');
      window.clearTimeout(this.cueTimer);
      this.cueTimer = window.setTimeout(() => cue.classList.remove('visible'), 2600);
    }
  }

  private cueTimer = 0;
}
