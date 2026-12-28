import type {Settings} from '../app/contract.ts';
import {COLOURS, looks} from './looks.ts';
import type {Text} from './text.ts';

/** The choices, over the near side only: whoever is reading the other side is not disturbed. */
export function buildSettings(stage: HTMLElement, language: string, text: Text, settings: Settings, changed: () => void, report: () => void) {
  const t = text.settings, sheet = document.createElement('dialog');
  sheet.className = 'settings'; sheet.lang = language; sheet.dir = text.dir;
  sheet.setAttribute('aria-label', t.title);

  const add = <K extends keyof HTMLElementTagNameMap>(parent: Element, tag: K, words = '') => {
    const element = document.createElement(tag);
    element.textContent = words; parent.append(element);
    return element;
  };
  const choice = <K extends keyof Settings>(name: K, label: string, options: Record<Settings[K], string>, className = '') => {
    const group = add(sheet, 'fieldset');
    group.className = className;
    add(group, 'legend', label);
    const row = add(group, 'div');
    for (const [value, words] of Object.entries(options) as [Settings[K], string][]) {
      const option = add(row, 'label'), input = add(option, 'input'), face = add(option, 'span', className ? '' : words);
      input.type = 'radio'; input.name = 'alo-' + name; input.checked = settings[name] === value;
      if (className) { input.setAttribute('aria-label', words); face.className = value; }
      input.addEventListener('change', () => { settings[name] = value; changed(); });
    }
  };
  choice('colour', t.colour, t.colours, 'colours');
  choice('light', t.light, t.lights);
  choice('voice', t.voice, t.voices);
  choice('pace', t.pace, t.paces);
  for (const face of sheet.querySelectorAll<HTMLElement>('.colours span')) {
    const {deep, pale} = looks[COLOURS.find(colour => colour === face.className)!].light;
    face.style.setProperty('--deep', deep); face.style.setProperty('--pale', pale);
  }

  const last = add(sheet, 'div'), problem = add(last, 'button', text.report), rules = add(last, 'a', t.rules), done = add(sheet, 'button', t.done);
  last.className = 'more';
  problem.type = done.type = 'button';
  problem.addEventListener('click', report);
  // A conversation may be going on, so it opens beside ALO.
  rules.href = '/privacy#' + language; rules.target = '_blank'; rules.rel = 'noopener';
  done.className = 'main';
  done.addEventListener('click', () => sheet.close());
  // A tap beside the sheet closes it.
  sheet.addEventListener('click', event => { if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) sheet.close(); });
  stage.append(sheet);
  return {
    open() { sheet.showModal(); done.focus({preventScroll: true}); sheet.scrollTop = 0; },
    close() { if (sheet.open) sheet.close(); },
  };
}
