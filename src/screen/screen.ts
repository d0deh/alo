import './screen.css';
import type {Picture, Screen, ScreenOptions, Side, Tap} from '../app/contract.ts';
import {broken, coil, Cord, knot, WORD_ABOVE, WORD_BELOW, wordScale, type Colours} from './cord.ts';
import {looks} from './looks.ts';
import {follow, seamOf, topLine, Voice, wanted, type Edge, type Loop, type Scene} from './loops.ts';
import {buildSettings} from './settings.ts';
import {clock, textIn, type Text} from './text.ts';

const SIDES = ['far', 'near'] as const;
/** By the shape of the screen: how far a loud voice swings the cord, and the length of its waves, text sizes to try, room for loops beside words and without them, and the cord. */
const SHAPES = {
  phone: {swing: 5, wave: 130, large: [48, 42, 36, 32, 28], small: [22, 19, 17], band: 72, open: 108, stop: 88, weight: 11, pitch: 40, knot: 27},
  flat: {swing: 3, wave: 150, large: [36, 32, 28, 26], small: [19, 17], band: 50, open: 56, stop: 48, weight: 9, pitch: 40, knot: 19},
  /** A laptop: the buttons stand beside the words, as on a phone on its side, but there is room. */
  desk: {swing: 6, wave: 210, large: [56, 48, 42, 36, 32, 28, 26], small: [22, 19, 17], band: 84, open: 110, stop: 96, weight: 14, pitch: 58, knot: 34},
  wide: {swing: 7, wave: 230, large: [80, 68, 56, 48, 40], small: [28, 24, 20], band: 96, open: 140, stop: 120, weight: 17, pitch: 66, knot: 38},
};
const TYPEFACE = '500 20px "Readex Pro"';
const ICONS = {
  /** The phone, and its far half turning. */
  turn: 'M7 2.5h10a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM5 12h14M9.3 8.8a2.9 2.9 0 1 1 5.4 0M16.2 7.6l-1.5 1.4-1.6-1.2',
  hear: 'M4 9.5v5h3.5l4.5 4v-13l-4.5 4zM15.5 9.2a4 4 0 0 1 0 5.6M18.3 6.5a7.8 7.8 0 0 1 0 11',
  settings: 'M3.5 7.5h9M18.5 7.5h2M3.5 16.5h2M11.5 16.5h9M12.5 7.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M5.5 16.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
};

function make<K extends keyof HTMLElementTagNameMap>(parent: Element, tag: K, className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  parent.append(element);
  return element;
}

function icon(parent: Element, path: string, name: string, className = 'icon'): HTMLButtonElement {
  const button = make(parent, 'button', className), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  button.type = 'button'; button.title = name; button.setAttribute('aria-label', name);
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  line.setAttribute('d', path); svg.append(line); button.append(svg);
  return button;
}

function put(element: HTMLElement, text: string | undefined) {
  if (element.textContent !== (text ?? '')) element.textContent = text ?? '';
  element.hidden = !text;
}

/** A long number with the Latin letters that belong to it, as in a passport, an IBAN or an address, and the punctuation after it. */
const NUMBER = /((?:[A-Z]{1,4} |\p{Script=Latin}[\p{Script=Latin}.@_–-]*)?\(?\+?\p{N}(?:[-–.()\u00a0 ]{0,2}\p{N}){6,}(?:[-–.@_]?\p{Script=Latin}+)*)([^\s\p{L}\p{N}]*)/u;
/** Between Arabic words 248-555-0171 would be drawn as 0171-555-248, and any long number could be split over two lines. */
function laid(text: string): (string | Node)[] {
  const parts: (string | Node)[] = [], pieces = text.split(NUMBER);
  for (let i = 0; i < pieces.length; i += 3) {
    parts.push(pieces[i]!);
    if (i + 1 >= pieces.length) break;
    const whole = document.createElement('span'), number = make(whole, 'bdo');
    let digits = pieces[i + 1]!, after = pieces[i + 2]!;
    // Brackets around the whole number stay together.
    if (digits.startsWith('(') && !digits.includes(')') && after.startsWith(')')) { digits += ')'; after = after.slice(1); }
    whole.className = 'number'; number.dir = 'ltr'; number.textContent = digits.replaceAll('\u00a0', ' ');
    whole.append(after); parts.push(whole);
  }
  return parts;
}

/** Text that shrinks to fit. When it can't shrink further it scrolls by whole lines, unless the reader takes over. */
class Words {
  readonly box: HTMLElement;
  private readonly text: HTMLElement;
  private readonly words: HTMLElement;
  /** Stands after the last word. Tapping anywhere on short words does the same. Long ones are touched to scroll. */
  private readonly button?: HTMLButtonElement;
  /** Shows how much there is, and which part this is. */
  private readonly rail: HTMLElement;
  private readonly spacing: number;
  private fitted = '';
  private lines = 1;
  private shown = 1;
  private line = 0;
  private at = 0;
  private top = 0;
  private held = false;
  private width = 0;
  private said = '';

  constructor(parent: Element, kind: 'large' | 'small', arabic: boolean, label: string, hear?: {name: string; tap: () => void}) {
    this.box = make(parent, 'div', 'words ' + kind);
    this.text = make(this.box, 'p');
    this.words = make(this.text, 'span');
    if (hear) {
      this.button = icon(this.text, ICONS.hear, hear.name, 'hear');
      this.box.addEventListener('click', ({target}) => {
        const reading = this.box.classList.contains('long') || !getSelection()?.isCollapsed;
        if (!this.button!.inert && (!reading || this.button!.contains(target as Node))) hear.tap();
      });
    }
    this.spacing = arabic ? 1.6 : kind === 'large' ? 1.2 : 1.45;
    this.box.hidden = true;
    this.box.setAttribute('role', 'group');
    this.box.setAttribute('aria-label', label);
    this.rail = make(this.box, 'i');
    this.rail.setAttribute('aria-hidden', 'true');
    this.box.addEventListener('scroll', () => this.mark(), {passive: true});
    for (const type of ['touchmove', 'wheel', 'keydown']) this.box.addEventListener(type, () => { this.held = true; }, {passive: true});
  }

  get height() { return this.box.hidden ? 0 : this.box.offsetHeight; }

  show(text: string | undefined) {
    // A number stays with what it counts.
    const next = text?.replace(/(\p{N}) (?=\S)/gu, '$1\u00a0') ?? '', before = this.said;
    if (next === before) return;
    this.said = next;
    this.words.replaceChildren(...laid(next));
    this.box.hidden = !text;
    this.fitted = '';
    // The same translation, still arriving: the reader keeps their place.
    if (before && next.startsWith(before)) return;
    this.at = this.top = 0; this.held = false;
  }

  /** Whether it can be heard again. The button keeps its place, so the words don't move. */
  offer(can: boolean) { if (this.button) this.button.inert = !can; }

  fit(sizes: number[], room: number) {
    // Before the typeface has come, words are measured in another one.
    const key = [sizes, Math.round(room), this.box.parentElement!.clientWidth, document.fonts.check(TYPEFACE)].join();
    if (this.box.hidden || key === this.fitted) return;
    this.fitted = key;
    // How much text is above what is being read. That stays true when the size or the width changes.
    const above = this.line ? this.box.scrollTop * this.width / this.line ** 2 : 0;
    this.width = this.box.clientWidth;
    this.box.classList.remove('long');
    this.box.style.blockSize = this.text.style.paddingBlockEnd = '';
    for (const size of sizes) {
      this.line = Math.round(size * this.spacing);
      this.text.style.fontSize = size + 'px';
      this.text.style.lineHeight = this.line + 'px';
      if (this.text.offsetHeight <= room) break;
    }
    const long = this.text.offsetHeight > room;
    this.box.classList.toggle('long', long);
    this.box.tabIndex = long ? 0 : -1;
    if (!long) this.box.removeAttribute('tabindex');
    this.lines = Math.max(1, Math.round(this.text.offsetHeight / this.line));
    this.shown = this.lines;
    if (long) {
      // Whole lines, then a fading glimpse of the next one to show that there is more.
      this.shown = Math.max(1, Math.floor(room / this.line));
      const glimpse = Math.max(0, Math.floor(room - this.shown * this.line)) + 'px';
      this.box.style.blockSize = room + 'px';
      this.box.style.setProperty('--glimpse', this.text.style.paddingBlockEnd = glimpse);
    }
    // Whoever scrolled keeps their place. Everyone else follows the voice.
    this.box.scrollTop = this.at = Math.min(this.held ? above * this.line ** 2 / this.width : this.top, Math.max(0, this.lines - this.shown) * this.line);
    this.mark();
  }

  private mark() {
    const {scrollTop, scrollHeight, clientHeight} = this.box, all = this.lines / this.shown;
    if (all <= 1) return;
    const part = clientHeight / all, end = scrollHeight - clientHeight;
    this.rail.style.blockSize = part + 'px';
    this.rail.style.translate = `0 ${scrollTop + (end ? scrollTop / end : 0) * (clientHeight - part)}px`;
  }

  hear(progress: number) { this.top = topLine(progress, this.lines, this.shown) * this.line; }

  /** Moves towards the spoken line. Returns whether it still has to move. */
  scroll(share: number): boolean {
    if (this.held || this.at === this.top) return false;
    this.at = Math.abs(this.top - this.at) < 0.5 ? this.top : this.at + (this.top - this.at) * share;
    this.box.scrollTop = this.at;
    return this.at !== this.top;
  }
}

export function createScreen(root: HTMLElement, options: ScreenOptions): Screen {
  const text: Record<Side, Text> = {near: textIn(options.near), far: textIn(options.far)}, mine = text.near;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Arabic wears the deep colour, whichever side it is on.
  const enamel = (side: Side) => (options.far === 'ar' ? side === 'far' : side === 'near') ? 'deep' : 'pale';
  const speak = (element: HTMLElement, side: Side) => { element.lang = options[side]; element.dir = text[side].dir; element.classList.add(side, enamel(side)); };

  root.replaceChildren();
  let heard: (tap: Tap) => void = () => {};
  const stage = make(root, 'main', 'stage');
  stage.lang = options.near; stage.dir = mine.dir;
  stage.classList.add(enamel('near'));
  const cord = new Cord(make(stage, 'canvas'));
  cord.canvas.setAttribute('aria-hidden', 'true');

  const buildHalf = (side: Side) => {
    const half = make(stage, 'section', 'half');
    speak(half, side);
    const status = make(half, 'p', 'unseen');
    // Only whoever holds the phone can use its screen reader. Two languages at once would be noise.
    if (side === 'near') status.setAttribute('role', 'status');
    half.setAttribute('aria-label', text[side].own);
    const box = make(half, 'div', 'text'), told = make(box, 'div', 'told');
    return {half, status, box, told, call: make(told, 'p', 'call'), note: make(told, 'p', 'note'),
      large: new Words(box, 'large', options[side] === 'ar', text[side].translation, {name: text[side].hear, tap: () => heard({again: side})}),
      small: new Words(box, 'small', options[side] === 'ar', text[side].original), soon: make(box, 'p', 'soon')};
  };
  const title = make(stage, 'h1', 'unseen');
  title.textContent = mine.name; speak(title, 'near');
  const halves = {far: buildHalf('far'), near: buildHalf('near')};
  const head = make(stage, 'p', 'head');
  speak(head, 'far');

  const foot = make(stage, 'div', 'foot');
  speak(foot, 'near');
  const backup = make(foot, 'p', 'backup');
  const form = make(foot, 'form', 'passcode'), label = make(form, 'label'), field = make(form, 'div');
  const input = make(field, 'input'), enter = make(field, 'button'), message = make(form, 'p');
  label.textContent = mine.passcode; label.htmlFor = input.id = 'alo-passcode'; message.id = 'alo-passcode-message';
  input.type = 'password'; input.autocomplete = 'current-password'; input.enterKeyHint = 'go'; input.required = true;
  input.setAttribute('aria-describedby', message.id);
  enter.type = 'submit'; form.noValidate = true;
  const main = make(foot, 'button', 'main'), row = make(foot, 'div', 'row');
  main.type = 'button';
  const swap = make(row, 'button');
  swap.type = 'button'; swap.textContent = text.far.own; swap.lang = options.far; swap.dir = text.far.dir;
  const end = make(row, 'button');
  end.type = 'button'; end.textContent = mine.end;
  const turn = icon(row, ICONS.turn, mine.turn), choose = icon(row, ICONS.settings, mine.settings.title);
  const choices = buildSettings(stage, options.near, mine, options.settings, () => { paint(); refresh(); options.onSettings?.(); }, () => heard('report'));

  // Nothing can be tapped until it is known what can be done.
  foot.hidden = true;
  let picture: Picture = {show: 'passcode'}, drawnKey = '', facing = options.facing;
  let action: Tap = 'start', busy = false, waitUntil = 0, ticking = 0;
  let shape: 'phone' | 'flat' | 'wide' = 'phone', fit: keyof typeof SHAPES = 'phone', width = 0, height = 0, seam = 0, seamNow = -1, seamSpeed = 0, scale = 0;
  const colours: Colours = {near: {ground: '', ink: ''}, far: {ground: '', ink: ''}};
  const tall: Record<Side, number> = {near: 0, far: 0};
  let loops: Loop[] = [];
  let level = 0, shownLevel = 0, swing = 0, phase = 0, comingAt = 0, wordAt = -1, last = 0, frame = 0, words = 1, labelled = 0, rolling = false;
  const voice = new Voice();
  const night = matchMedia('(prefers-color-scheme: dark)');

  function paint() {
    const {colour, light} = options.settings, dark = light === 'auto' ? night.matches : light === 'dark', look = looks[colour][dark ? 'dark' : 'light'];
    for (const [name, value] of [['--deep', look.deep], ['--on-deep', look.onDeep], ['--pale', look.pale], ['--on-pale', look.onPale]] as const) stage.style.setProperty(name, value);
    stage.style.colorScheme = dark ? 'dark' : 'light';
    // The phone's own bar matches the far half beneath it.
    const bar = document.querySelector<HTMLMetaElement>('meta[name=theme-color]');
    if (bar) bar.content = enamel('far') === 'deep' ? look.deep : look.pale;
  }
  paint();

  // Taps
  const wait = (button: HTMLButtonElement) => {
    busy = true; button.textContent = mine.starting; button.setAttribute('aria-disabled', 'true');
  };
  main.addEventListener('click', () => { if (!busy) { wait(main); heard(action); } });
  swap.addEventListener('click', () => heard('swap'));
  end.addEventListener('click', () => heard('end'));
  choose.addEventListener('click', () => choices.open());
  turn.addEventListener('click', () => {
    facing = !facing;
    layout(); wake(); options.onTurn?.(facing); heard('turn-around');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || waitUntil) return;
    if (!input.value) return input.focus();
    wait(enter); heard({passcode: input.value});
  });

  function tick() {
    const left = (waitUntil - performance.now()) / 1000;
    if (left > 0) return put(message, `${mine.wait} ${clock(left)}`);
    clearInterval(ticking); waitUntil = 0;
    put(message, undefined); enter.removeAttribute('aria-disabled');
    layout(); wake();
  }

  function write() {
    foot.hidden = false;
    const p = picture, had = document.activeElement, showsNotice = p.show === 'first' && !p.problem;
    const talk = p.show === 'talk' ? p : null;
    busy = false;
    for (const side of SIDES) {
      const {told, call, note, large, small, soon, status} = halves[side], t = text[side];
      const stop = p.show === 'stopped' ? t.stopped[p.why] : p.show === 'first' && p.problem ? t.problem[p.problem] : null;
      const next = !stop ? undefined : stop[side] + (p.show === 'stopped' && p.begun && p.why !== 'interrupted' ? ' ' + t.listening : ''), w = talk?.words[side];
      const empty = !w?.large && !w?.small, coming = talk && (talk.coming === side || talk.coming === 'both') ? t.coming : undefined, // While someone talks, or a translation is on its way or being said, the cord shows it. Whoever talks is already saying it again.
        busyCord = !!talk && (!!talk.talking || !!talk.coming), repeat = busyCord ? undefined : talk?.unheard && !talk.speaking ? t.stopped.unheard.near : talk?.wait ? t.starting : undefined;
      const idle = talk && !talk.talking && !talk.coming && !talk.speaking && !talk.words.near.large && !talk.words.far.large;
      put(call, stop?.what ?? (empty ? repeat ?? coming ?? (idle ? t.talk : undefined) : undefined));
      put(note, showsNotice ? t.notice[p.by] + ' ' : next);
      if (showsNotice) { const link = make(note, 'a'); link.href = '/privacy#' + options[side]; link.textContent = t.privacy; }
      told.hidden = call.hidden && note.hidden;
      // A stop is explained beside the cord to whoever holds the buttons, and at the far reader's own edge.
      told.classList.toggle('outer', showsNotice || (side === 'far' && !!stop));
      large.show(w?.large); large.offer(!!talk && !w?.fresh && talk.speaking?.side !== side && talk.silent !== side); small.show(w?.small && t.quotes[0] + w.small + t.quotes[1]);
      const mute = talk?.silent === side ? t.silent : undefined;
      // Never where the loops are: a voice has the whole cord, and a translation on its way crosses it at the other reader's end.
      put(soon, empty || talk?.talking ? undefined : coming ?? repeat ?? (talk?.coming ? undefined : mute));
      // Once the conversation has moved on, the last translation steps back so nobody takes it for the new one.
      large.box.classList.toggle('past', !!talk && !w?.fresh && talk.speaking?.side !== side && (!!coming || !!talk.talking || (!!talk.newest && talk.newest !== side)));
      // A screen reader talks into the open microphone. It speaks only when ALO could not.
      const news = stop ? `${stop.what}. ${next}` : repeat ?? (mute && w?.large ? `${w.large} ${mute}` : '');
      if (side === 'near' && status.textContent !== news) status.textContent = news;
    }
    put(head, talk?.backup ? text.far.backup : undefined); put(backup, talk?.backup ? mine.backup : undefined);

    const asking = p.show === 'passcode', running = p.show === 'talk' || (p.show === 'stopped' && !!p.begun);
    form.hidden = !asking; row.hidden = asking; end.hidden = !running; turn.hidden = p.show === 'first' && !showsNotice;
    foot.classList.toggle('before', showsNotice);
    foot.classList.toggle('asking', asking); halves.near.half.classList.toggle('asking', asking);
    swap.hidden = !showsNotice;
    main.hidden = asking || !!talk || (p.show === 'first' && p.problem === 'unsupported');
    main.removeAttribute('aria-disabled');
    // The button people need now would be underneath.
    if (p.show === 'stopped') choices.close();
    if (p.show === 'first') {
      action = 'start';
      main.textContent = p.problem ? mine.again : mine.start;
      if (p.starting) wait(main);
    } else if (p.show === 'stopped') {
      action = 'resume';
      main.textContent = p.why === 'interrupted' ? mine.carryOn : mine.again;
    }
    clearInterval(ticking); waitUntil = 0;
    enter.textContent = mine.enter; enter.removeAttribute('aria-disabled');
    input.setAttribute('aria-invalid', String(asking && !!p.wrong));
    put(message, asking && p.wrong ? mine.wrong : undefined);
    if (asking && p.waitSeconds) {
      waitUntil = performance.now() + p.waitSeconds * 1000; ticking = window.setInterval(tick, 1000);
      enter.setAttribute('aria-disabled', 'true'); tick();
    }
    // Emptied first, so the same mistake twice is also said twice.
    if (asking) { const {status} = halves.near; status.textContent = ''; requestAnimationFrame(() => { if (picture === p) status.textContent = message.textContent; }); }
    else input.value = '';
    // Keyboard and screen-reader users keep their place when the button they pressed goes away.
    if (asking) { if (had !== input) input.focus(); if (p.wrong) input.select(); }
    else if (had instanceof HTMLElement && stage.contains(had) && !had.getClientRects().length) (main.hidden ? end : main).focus();
  }

  /** Everything that needs measuring. Runs when the words or the window change, never for a frame. */
  function layout() {
    const p = picture, asking = p.show === 'passcode', stopped = p.show === 'stopped' || (p.show === 'first' && !!p.problem), view = window.visualViewport;
    // Phone keyboards cover the page without resizing it. Only the visual viewport knows.
    const covered = asking && view && view.scale < 1.02;
    stage.style.blockSize = covered ? view.height + 'px' : '';
    stage.style.insetBlockStart = covered ? view.offsetTop + 'px' : '';
    width = stage.clientWidth; height = stage.clientHeight;
    if (!width || !height) return;
    // A phone on its side, or a small laptop: with this little height the buttons stand beside the words.
    shape = width > height && height < 860 ? 'flat' : width < 768 ? 'phone' : 'wide';
    stage.dataset.shape = shape;
    stage.classList.toggle('facing', facing);
    const scrolled = stage.scrollTop;
    stage.classList.remove('tight');
    // With room to spare, the button stands right under the words that explain it.
    const close = stopped && shape !== 'phone' && height >= 500;
    stage.classList.toggle('close', close);
    turn.setAttribute('aria-pressed', String(facing));
    fit = shape === 'flat' && height >= 500 ? 'desk' : shape;
    const s = SHAPES[fit], beside = shape === 'flat' && !asking, vary = (name: string, value: number) => stage.style.setProperty(name, Math.ceil(value) + 'px');
    vary('--foot', foot.offsetHeight); vary('--foot-wide', beside ? foot.offsetWidth : 0); vary('--head', head.hidden ? 0 : head.offsetHeight - parseFloat(getComputedStyle(head)[facing ? 'paddingBottom' : 'paddingTop']));

    const talk = p.show === 'talk' ? p : null, large = {near: !!talk?.words.near.large, far: !!talk?.words.far.large};
    const some = !!talk && SIDES.some(side => talk.words[side].large || talk.words[side].small);
    const band = talk ? some ? height < 640 && shape === 'phone' ? 60 : s.band : s.open : stopped ? s.stop : 0;
    vary('--band', band);
    halves.far.half.style.setProperty('--band', (stopped ? band * 0.6 : band) + 'px');
    seam = Math.round(height * seamOf(large, talk?.talking ?? null));
    if (stopped) {
      const under = beside ? 0 : foot.offsetHeight;
      seam = Math.round(Math.min(height * (height < 640 ? 0.36 : 0.3), height - under - s.stop - halves.near.told.offsetHeight));
    }
    scale = 0;
    if (asking || (p.show === 'first' && !stopped)) {
      // The name takes the room the words leave it.
      const edge = parseFloat(getComputedStyle(halves.far.half).paddingTop), above = edge + halves.far.told.offsetHeight + 8;
      const below = beside ? parseFloat(getComputedStyle(halves.near.half).paddingBottom) + halves.near.told.offsetHeight + 16 : foot.offsetHeight + halves.near.told.offsetHeight + 8;
      const word = options.near === 'ar' ? 'ar' : 'en', fits = wordScale(word, width, Math.min(height * 0.46, height - above - below));
      scale = fits < 0.25 ? 0 : fits;
      seam = Math.round(Math.max(above + WORD_ABOVE * scale, Math.min(height * 0.5, height - below - WORD_BELOW * scale)));
      if (asking && !scale) seam = 0;
    }
    // Text enlarged so far that it no longer fits: the halves follow each other and scroll, and the buttons stay in reach.
    if (stopped || p.show === 'first') {
      const margin = parseFloat(getComputedStyle(halves.far.half).paddingTop), under = beside ? parseFloat(getComputedStyle(halves.near.half).paddingBottom) + 16 : foot.offsetHeight;
      stage.classList.toggle('tight', margin + halves.far.told.offsetHeight + halves.near.told.offsetHeight + under + (stopped ? s.stop : 0) > height
        || stopped && margin + halves.far.told.offsetHeight + s.stop * 0.6 > seam
        || beside && (foot.offsetHeight > height - seam || halves.near.told.scrollWidth > halves.near.told.clientWidth));
      stage.scrollTop = scrolled;
    }
    vary('--seam', seam);
    if (close) vary('--under', seam + halves.near.told.offsetTop + halves.near.told.offsetHeight);

    const free = {} as Record<Side, number>;
    for (const side of SIDES) {
      const {box, told, large: big, small, half} = halves[side], style = getComputedStyle(box), upright = side === 'far' && !facing;
      const room = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom), gap = parseFloat(style.rowGap);
      // On a very small phone the translation needs the room more.
      small.fit(s.small, big.box.hidden ? room : Math.max(room * (height < 640 && shape === 'phone' ? 0.15 : 0.3), s.small.at(-1)! * 1.7));
      const sizes = height < 640 && shape === 'phone' ? [...s.large, 24] : s.large;
      big.fit(sizes, small.box.hidden ? room : room - small.height - gap);
      const nearest = [told, big.box, small.box].filter(element => !element.hidden).map(element => upright ? box.clientHeight - element.offsetTop - element.offsetHeight : element.offsetTop);
      free[side] = Math.min(half.clientHeight * 0.8, ...nearest);
      // Loops overshoot by a tenth, and the cord swings.
      tall[side] = Math.max(8, Math.min(190, height * 0.14, (free[side] - s.weight / 2 - s.swing - 10) / 2.1));
      const paint = getComputedStyle(half);
      colours[side] = {ground: paint.getPropertyValue('--ground').trim(), ink: paint.getPropertyValue('--ink').trim()};
    }
    if (talk?.speaking) words = talk.words[talk.speaking.side].large?.split(/\s+/).length ?? 1;
    const label = talk?.speaking && halves[talk.speaking.side].soon;
    labelled = label && !label.hidden ? label.offsetWidth + 8 : 0;
    cord.fit(width, height, s.weight);
    scrollToSpoken();
  }

  function scrollToSpoken() {
    if (picture.show !== 'talk' || !picture.speaking) return;
    const {side, progress} = picture.speaking;
    halves[side].large.hear(progress); halves[side === 'near' ? 'far' : 'near'].small.hear(progress);
  }

  function wake() { frame ||= requestAnimationFrame(animate); }

  function animate(now: number) {
    frame = 0;
    if (!width || !height) return;
    // Fast displays gain nothing from twice the work.
    if (now - last < 10) return wake();
    const still = calm.matches, p = picture;
    // With reduced motion the cord still answers a voice, in steps instead of movement.
    if (still && now - last < 400 && p.show === 'talk' && p.talking && loops.length && seamNow === seam) return wake();
    const share = still ? 1 : 1 - Math.exp(-Math.min(64, now - last) / 55);
    const ms = Math.min(64, now - last);
    // With reduced motion the steps are long on purpose.
    if (rolling && !still) cord.timed(now - last);
    last = now;
    let moving = false;

    if (seamNow !== seam) {
      // The border has the weight of the cord: it sets off gently, and settles without swinging past.
      if (seamNow < 0 || still) { seamNow = seam; seamSpeed = 0; }
      for (let left = ms; left > 0 && seamNow !== seam; left -= 8) {
        const seconds = Math.min(8, left) / 1000;
        seamSpeed += (420 * (seam - seamNow) - 38 * seamSpeed) * seconds;
        seamNow += seamSpeed * seconds;
        if (Math.abs(seam - seamNow) < 0.5 && Math.abs(seamSpeed) < 8) { seamNow = seam; seamSpeed = 0; }
      }
      const shift = seamNow === seam ? '' : `translateY(${seamNow - seam}px)`;
      for (const side of SIDES) halves[side].half.style.transform = shift;
      moving = seamNow !== seam;
    }
    for (const side of SIDES) moving = [halves[side].large.scroll(share), halves[side].small.scroll(share)].includes(true) || moving;

    const y = seamNow, s = SHAPES[fit], start = edges();
    if (p.show === 'talk') {
      if (p.talking) moving = voice.hear(level, now) || moving;
      shownLevel = level;
      const scene: Scene = {width, shape: fit, start, tall, label: labelled, talking: p.talking, coming: p.coming === 'both' ? null : p.coming, comingFor: still ? 1e4 : now - comingAt, beats: voice.beats, level: p.talking ? 0 : level,
        speaking: p.speaking && {...p.speaking, words}};
      const next = follow(loops, wanted(scene), still ? Infinity : ms);
      loops = next.loops;
      // New words may have taken the room of loops that were still standing.
      for (const loop of loops) { const most = tall[loop.side < 0 ? 'far' : 'near'] * 1.1; if (loop.r > most) { loop.r = most; loop.v = 0; } }
      // A person's voice swings the cord, and it dies away when they stop. ALO's own does not.
      const aim = still ? 0 : s.swing * (p.talking ? Math.min(1, level * 1.3) : 0), away = start[p.talking && p.talking !== 'unknown' ? p.talking : 'near'] === 'right' ? -1 : 1;
      swing += (aim - swing) * (1 - Math.exp(-ms / (aim > swing ? 60 : 260)));
      if (!aim && swing < 0.2) swing = 0; else moving = true;
      phase += away * ms * 0.012;
      // Held at both edges of the screen, like a string.
      const string = swing ? {by: swing, length: s.wave, phase} : undefined;
      cord.draw(y, colours, coil(loops, width, y, s.pitch, s.weight, string, still ? 0 : (now - comingAt) / 330 * (start[p.coming === 'far' ? 'far' : 'near'] === 'right' ? 1 : -1)), string);
      moving ||= next.moving || (!still && loops.some(loop => loop.mid));
    } else {
      loops = []; swing = 0;
      if (scale) {
        if (wordAt < 0) wordAt = now;
        const written = still ? 1 : Math.min(1, (now - wordAt) / 900);
        cord.word(y, colours, options.near === 'ar' ? 'ar' : 'en', scale, shape === 'phone' ? 24 : shape === 'flat' ? 32 : 56, written);
        moving ||= written < 1;
      } else if (p.show === 'stopped' && (p.why === 'limit' || p.why === 'failed')) cord.draw(y, colours, knot(width, y, s.knot, s.weight));
      else if (p.show === 'stopped' || (p.show === 'first' && p.problem)) cord.draw(y, colours, broken(width, y, s.knot * 0.85, s.pitch, s.weight, start.near === 'right'));
      else cord.draw(y, colours, coil([], width, y, s.pitch, s.weight));
    }
    rolling = moving;
    if (moving) wake();
  }

  /** Where each reader's lines begin on the screen. Turning a half around swaps its edges. */
  function edges(): Record<Side, Edge> {
    const right = (side: Side) => (text[side].dir === 'rtl') !== (side === 'far' && facing);
    return {near: right('near') ? 'right' : 'left', far: right('far') ? 'right' : 'left'};
  }

  // A canvas that changes size is empty, so it is drawn again at once.
  const refresh = () => { layout(); cancelAnimationFrame(frame); rolling = false; last = Math.min(last, performance.now() - (calm.matches ? 400 : 10)); animate(performance.now()); };
  cord.onFlat = refresh;
  new ResizeObserver(refresh).observe(stage);
  window.visualViewport?.addEventListener('resize', refresh);
  window.visualViewport?.addEventListener('scroll', () => { if (picture.show === 'passcode') refresh(); });
  night.addEventListener('change', () => { paint(); refresh(); });
  void Promise.all(SIDES.map(side => document.fonts.load(TYPEFACE, text[side].name))).then(refresh, () => {});

  return {
    draw(next) {
      const before = picture;
      picture = next;
      if (next.show === 'talk') {
        const was = before.show === 'talk' ? before : null;
        // A new voice starts a new line of loops. Learning whose voice it is does not.
        if (!next.talking || !was?.talking || (was.talking !== next.talking && was.talking !== 'unknown')) voice.clear();
        if (next.coming && was?.coming !== next.coming) comingAt = performance.now();
      }
      // How far a translation has been heard changes often and moves nothing that needs measuring.
      const key = next.show === 'talk' ? JSON.stringify({...next, speaking: next.speaking?.side}) : '';
      if (!key || key !== drawnKey) { drawnKey = key; write(); layout(); } else scrollToSpoken();
      wake();
    },
    level(value) {
      level = value;
      if (picture.show === 'talk' && Math.abs(value - shownLevel) > 0.03) wake();
    },
    onTap(listener) { heard = listener; },
  };
}
