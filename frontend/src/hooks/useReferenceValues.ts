/** Personal Stats ranges stay in this browser profile, outside the hand database. */
import { useState } from 'react';
import { toast } from 'sonner';
import { t } from '@/lib/i18n';
import { DEFAULT_RANGES, readReferenceRanges, type ReferenceRanges } from '@/lib/statistics/reference-values';
import { PERSONAL_RANGES_KEY as KEY } from '@/lib/statistics/range-storage';
export const REFERENCE_DEMO = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-demo');

interface Preference {
  on: boolean;
  ranges: ReferenceRanges;
}

export function readReferenceValues(storage?: Pick<Storage, 'getItem'>, demo = REFERENCE_DEMO): Preference {
  const initial = { on: false, ranges: DEFAULT_RANGES };
  if (demo) return initial;
  try {
    const target = storage ?? localStorage;
    const raw = target.getItem(KEY);
    if (raw === null) return { ...initial, on: target.getItem('ohm.stats.referenceValues') === '1' };
    const saved = JSON.parse(raw);
    if (saved?.preset === true) return { ...initial, on: saved.on === true };
    if (!saved?.ranges || typeof saved.ranges !== 'object' || Array.isArray(saved.ranges)) return initial;
    const ranges = readReferenceRanges(saved?.ranges);
    return { on: saved?.on === true && Object.keys(ranges).length > 0, ranges };
  } catch {
    return initial;
  }
}

export function writeReferenceValues(pref: Preference, storage?: Pick<Storage, 'setItem' | 'removeItem'>, demo = REFERENCE_DEMO) {
  if (demo) return;
  const target = storage ?? localStorage;
  // An explicitly empty selection must stay empty after reloading.
  const value = pref.ranges === DEFAULT_RANGES ? { on: pref.on, preset: true } : pref;
  target.setItem(KEY, JSON.stringify(value));
}

export function useReferenceValues() {
  const [pref, setPref] = useState(readReferenceValues);
  function update(on: boolean, ranges = pref.ranges) {
    const next = { on: on && Object.keys(ranges).length > 0, ranges };
    try {
      writeReferenceValues(next);
    } catch {
      toast.error(t('Could not save your ranges on this device.'));
      return false;
    }
    setPref(next);
    return true;
  }
  return { ...pref, update };
}
