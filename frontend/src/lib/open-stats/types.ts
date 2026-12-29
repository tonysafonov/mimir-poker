export interface OpenExample {
  steps: string[];
  effect: 'case' | 'miss' | 'excluded' | 'input';
  explanation: string;
}

export interface OpenStat {
  id: string;
  auditId?: string;
  compareId?: string;
  rowId: string;
  rowTitle: string;
  slug: string;
  title: string;
  kind: 'action' | 'expression' | 'summary' | 'reference';
  section: string;
  group: string;
  column: string;
  formula: string;
  description: string;
  notes: string[];
  numerator: string;
  denominator: string;
  sample: string;
  aliases: string[];
  rules: string[];
  version: number;
  code: string;
  test: string;
  related: string[];
  prompt: string;
  examples: OpenExample[];
}
