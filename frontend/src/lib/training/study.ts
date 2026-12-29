/** The desktop study contract. Only the assignment is portable. */
export const SEATS = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'] as const;
export type Seat = typeof SEATS[number];
export type Period = 'A' | 'B';
export type Bounds = { date_from: string; date_to: string };
export type StudyScope = Record<Period, Bounds> & {
  workspace_id: number; player_id: number; site_id: number; stakes: string;
};
export type StudyOption = Pick<StudyScope, 'player_id' | 'site_id' | 'stakes'> & Bounds & {
  username: string; site_name: string;
};
export type Metric = 'bb_vs_steal.fold' | 'bb_vs_steal.call' | 'bb_vs_steal.reraise';
export type Group = 'BTN' | 'SB' | 'all';
export type Cell = {
  hits: number; opps: number; pct: number | null;
  ci: [number, number] | null; share_pct: number | null;
};
export type Row = Record<Period, Cell> & { key: Group; delta_pp: number | null };
export type Report = {
  scope: StudyScope; revision: string; stat_version: number; metric: Metric; rows: Row[];
  mix_explains_gap: boolean; predicted_hits: number | null; warnings: string[];
};
export type Selection = Pick<Report, 'scope' | 'metric' | 'revision'> & {
  key: Group; period: Period; sample: 'hits' | 'opps';
};
export type Assignment = {
  kind: 'mimir-assignment'; version: 1; spot: 'vs_open' | 'rfi';
  position: Seat; opener: Seat | null; count: number; question: string;
};
export type PracticeRequest = Pick<Assignment, 'spot' | 'position' | 'opener'> & {
  scope: StudyScope; period: Period;
};
export type DecisionRef = { hand_id: string; action_index: number; fingerprint?: string };
export type Play = 'fold' | 'call' | 'raise';
export type Decision = DecisionRef & {
  opener: Seat | null; action: Play | 'reraise'; cards: [string, string] | null;
  effective_stack_bb: number; opener_stack_bb: number | null;
  open_bb: number | null; stack_bb: number; can_raise: boolean; played_at: string;
};
export type Page = { revision: string; total: number; decisions: Decision[] };
export type DrawResult = Page & { eligible: number; reasons: Record<string, number>; stat_version: number };
export type Weights = Record<Play, number>;
export type Chart = Pick<Assignment, 'position' | 'opener' | 'spot'> & {
  kind: 'mimir-chart'; version: 1; revision: string; format: 'cash_6max';
  open_bb: number | null; min_stack_bb: number; max_stack_bb: number;
  cells: Record<string, Weights>;
};
export type FixedScope = StudyScope & {
  period: Period; stat_version: number; revision: string; queue: DecisionRef[];
  checkpoint_id: number | null; checkpoint_date: string | null;
};
export type Exercise = {
  id: string; spot_id: number | null; spot_instance_id?: string | null; assignment: Assignment; scope: FixedScope;
  chart: Chart | null; created_at: string;
};
export type Attempt = DecisionRef & {
  exercise_id: string; choice: Play | 'unsure'; repeat: boolean; note: string; answered_at: string;
};
export type Journal = { version: 1; revision: number; exercises: Exercise[]; attempts: Attempt[] };
