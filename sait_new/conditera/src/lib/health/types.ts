// Общие типы Health Center
export type FindingInsert = {
  check_id: string;
  module: string;
  severity: 'critical' | 'major' | 'minor' | 'info';
  title: string;
  impact: string;
  repro: string;
  evidence: Record<string, unknown>;
};

export type TaskState = 'detected' | 'triaged' | 'planned' | 'awaiting_approval' | 'in_progress' | 'verification' | 'resolved' | 'rejected' | 'blocked';
export const FORBIDDEN_STATES: TaskState[] = ['resolved']; // переход в resolved только через verifyTask()
