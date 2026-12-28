import type {Colour} from '../app/contract.ts';

/** Telephone enamels, in pairs. Arabic wears the deep one and the other language the pale one, and each is the other's ink. */
type Look = {deep: string; onDeep: string; pale: string; onPale: string};
const pair = (deep: string, pale: string): Look => ({deep, onDeep: pale, pale, onPale: deep});

export const looks: Record<Colour, Record<'light' | 'dark', Look>> = {
  blue: {light: pair('#1a37b8', '#ffd9c7'), dark: {deep: '#13258c', onDeep: '#ffd0b8', pale: '#1b1d2b', onPale: '#b9c8ff'}},
  red: {light: pair('#c0201f', '#dcf0f7'), dark: {deep: '#560d10', onDeep: '#cfe7f1', pale: '#11303d', onPale: '#ffb5ac'}},
  yellow: {light: pair('#1c2757', '#ffcb3d'), dark: {deep: '#10173a', onDeep: '#c6d0f7', pale: '#2b2410', onPale: '#f3c44f'}},
  green: {light: pair('#0e4b3c', '#f9ccd2'), dark: {deep: '#08271f', onDeep: '#f3c3ca', pale: '#3c1822', onPale: '#b9dccb'}},
};
export const COLOURS = Object.keys(looks) as Colour[];
