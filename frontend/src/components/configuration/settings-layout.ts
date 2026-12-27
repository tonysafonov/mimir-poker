import { createContext, useContext } from 'react';

/**
 * Where a section's heading line goes on the Settings page. `slot`: the group's title line, for a
 * section that is alone in its group (its ⓘ and Reset sit beside the group's title, its own title
 * would repeat the group's). `titleShown`: the section's title is already drawn above it (search
 * results), so its heading line leaves it out.
 */
export interface SectionPlace {
  slot: HTMLElement | null;
  titleShown: boolean;
  /** The group's explanation (where it applies, rebuild), added to the ⓘ of a section alone in its group. */
  extraHelp?: string;
  /** The section's caption is already said above it (an editor dialog's description): no ⓘ for it. */
  captionShown?: boolean;
}

export const SectionPlaceContext = createContext<SectionPlace>({ slot: null, titleShown: false });

export const useSectionPlace = () => useContext(SectionPlaceContext);
