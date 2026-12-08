import type { FMS_TEMPLATE_METRICS } from './data-import-template.ts';
import type { FmsObservation } from './fms-import.ts';

export type FmsMetricCode = (typeof FMS_TEMPLATE_METRICS)[number][1];

export type FmsEditValue =
  { kind: 'raw'; observation: FmsObservation } | { kind: 'final'; score: number };

export type FmsEditSession = {
  id: number;
  testDate: string;
  protocol: string;
  protocolVersion: string;
  context: string;
  attempt: number;
  revision: string;
  actions: Partial<Record<FmsMetricCode, FmsEditValue>>;
  unavailableActions: FmsMetricCode[];
};

export type FmsEditInput = Pick<FmsEditSession, 'revision'> & {
  changes: FmsEditSession['actions'];
};

export type FmsCreateInput = Pick<FmsEditSession, 'testDate'> & Pick<FmsEditInput, 'changes'>;
