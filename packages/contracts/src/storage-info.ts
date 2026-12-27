import type { StorageInfo } from '@starter/core';
import type { Factory, TestApi } from './test-api.ts';

const bytesOrUnknown = (value: number | null): boolean => value === null || (Number.isFinite(value) && value >= 0);

export function storageInfoContract(make: Factory<StorageInfo>, { describe, it, expect }: TestApi): void {
  describe('StorageInfo contract', () => {
    it('says whether the data will be kept, and how much room there is or that it is unknown', async () => {
      const info = await make();
      const estimate = await info.estimate();
      expect(typeof estimate.persistent).toBe('boolean');
      expect(bytesOrUnknown(estimate.usedBytes)).toBe(true);
      expect(bytesOrUnknown(estimate.availableBytes)).toBe(true);
    });

    it('asks the platform to keep the data, and reports it as kept once the platform agrees', async () => {
      const info = await make();
      const agreed = await info.persist();
      expect(typeof agreed).toBe('boolean');
      if (agreed) expect((await info.estimate()).persistent).toBe(true);
      // Asking again is harmless, and an agreement is not taken back.
      expect((await info.persist()) || !agreed).toBe(true);
    });
  });
}
