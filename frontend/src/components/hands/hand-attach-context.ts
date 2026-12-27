/**
 * Attaching a hand to a spot being worked on, as a shared block: the modern layout provides the
 * active saved spots, a hand row's menu reads them. Default null, so hand lists outside it and
 * the landing show no such item.
 */
import { createContext, useContext } from 'react';

export interface HandAttach {
  /** The spots being worked on: one by default, more when the user keeps them alongside. */
  spots: readonly { id: number; name: string; hand_ids: readonly string[] }[];
  attach: (spotId: number, handId: string) => void;
}

export const HandAttachContext = createContext<HandAttach | null>(null);

export function useHandAttach(): HandAttach | null {
  return useContext(HandAttachContext);
}
