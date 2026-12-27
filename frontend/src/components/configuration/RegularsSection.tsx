import ClassRulesSection from './ClassRulesSection';
import GameTypesSection from './GameTypesSection';

/**
 * Regulars and fish: the rule that decides who is a regular (config.game_types), then the Fish and
 * Reg rules of the user's own (config.player_class_rules, docs/specs/FIELD.md §14.5). The two
 * classes and their colours are fixed (lib/config/types.ts PLAYER_CLASSES).
 */
export default function RegularsSection() {
  return (
    <>
      <GameTypesSection />
      <ClassRulesSection />
    </>
  );
}
