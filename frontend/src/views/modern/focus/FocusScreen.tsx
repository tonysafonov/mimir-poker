/**
 * Focus tab of the modern layout, the modern home: how the player plays against the field.
 * Cash and tournaments ask different questions of the same filter, so each format has its screen.
 */
import { useModernFilter } from '../filter/FilterContext';
import CashFocus from './cash/CashFocus';
import TournamentFocus from './tournament/TournamentFocus';

export default function FocusScreen() {
  const { sessionType } = useModernFilter();
  return sessionType === 'tournament' ? <TournamentFocus /> : <CashFocus />;
}
