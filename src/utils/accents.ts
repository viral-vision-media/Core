import type { AccentId } from '../types/core';

export interface AccentDef {
  id: AccentId;
  label: string;
  /** Mid swatch shown in the picker (the 500 shade). */
  swatch: string;
  /** 600 shade — used for the browser / Android theme-colour. */
  meta: string;
}

export const ACCENTS: AccentDef[] = [
  { id: 'teal', label: 'Teal', swatch: '#14b8a6', meta: '#0D9488' },
  { id: 'ocean', label: 'Ocean', swatch: '#3b82f6', meta: '#2563EB' },
  { id: 'violet', label: 'Violet', swatch: '#8b5cf6', meta: '#7C3AED' },
  { id: 'emerald', label: 'Emerald', swatch: '#10b981', meta: '#059669' },
];

export const DEFAULT_ACCENT: AccentId = 'teal';

export function isAccent(value: unknown): value is AccentId {
  return ACCENTS.some((a) => a.id === value);
}

export function accentMetaColor(id?: string): string {
  return ACCENTS.find((a) => a.id === id)?.meta ?? ACCENTS[0].meta;
}

/** Teal is the stylesheet default, so it is expressed by removing the attribute. */
export function applyAccent(root: HTMLElement, id?: string): void {
  if (isAccent(id) && id !== DEFAULT_ACCENT) root.dataset.accent = id;
  else delete root.dataset.accent;
}
