import type { Change } from './change.ts';

/**
 * The order in which changes take effect. It must be total (no two different changes tie) and
 * the same on every device, or devices would disagree about the result.
 */
export interface ChangeOrder {
  /** Stored with the space. Devices that name different orders refuse to sync with each other. */
  readonly name: string;
  compare(left: Change, right: Change): number;
}

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** The default: by hybrid logical clock, then device ID, then change ID. */
export const hlcOrder: ChangeOrder = {
  name: 'hlc-device-id',
  compare: (left, right) => compareText(left.timestamp, right.timestamp) || compareText(left.deviceId, right.deviceId) || compareText(left.id, right.id),
};
