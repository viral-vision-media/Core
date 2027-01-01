/**
 * v7 photo proofs — which care items are proven with a photo, and when the app should ask for it.
 *
 * The same rule serves the shell (a checkbox ticked on a page), the agent (log_care by voice) and
 * the coach's snapshot, so all three agree on what "done, but no photo yet" means.
 */
import type { DailyChecklist, ProofCategory, ProofPhoto } from '../types/core';

/** Care items that are proven with a photo, and the proof-vault category each one needs. */
export const CARE_PROOF_CATEGORY: Partial<Record<keyof DailyChecklist, ProofCategory>> = {
  makeBed: 'Make Bed',
  cleanRoom: 'Clean Room',
  brushAm: 'Brush Teeth',
  brushEve: 'Brush Teeth',
  brushNight: 'Brush Teeth',
  faceWashAm: 'Face Wash',
  faceWashEve: 'Face Wash',
  faceWashNight: 'Face Wash',
  coldShower: 'Cold Shower',
};

export interface CareProofGap {
  item: keyof DailyChecklist;
  category: ProofCategory;
}

/** True when a photo of `category` exists for the given day. */
export function hasProofFor(proofs: ProofPhoto[] | undefined, category: ProofCategory, dateKey: string): boolean {
  return Boolean(proofs?.some((p) => p.date === dateKey && p.category === category));
}

/**
 * Photo-proven care items that were switched ON between two checklist states and still have no
 * photo for that day — the moment to ask for the photo. An item that was already on, or a category
 * that has its photo, is not reported. Brushing again in the evening is a new tick and asks again
 * (a second chance, never more than the user ticks), and several items of one category in a single
 * change ask once.
 */
export function newlyDoneWithoutPhoto(
  prev: Partial<DailyChecklist> | undefined,
  next: Partial<DailyChecklist> | undefined,
  proofs: ProofPhoto[] | undefined,
  dateKey: string
): CareProofGap[] {
  const gaps: CareProofGap[] = [];
  const seen = new Set<ProofCategory>();
  for (const [item, category] of Object.entries(CARE_PROOF_CATEGORY) as Array<[keyof DailyChecklist, ProofCategory]>) {
    if (!next?.[item] || prev?.[item]) continue;
    if (seen.has(category)) continue;
    if (hasProofFor(proofs, category, dateKey)) continue;
    seen.add(category);
    gaps.push({ item, category });
  }
  return gaps;
}
