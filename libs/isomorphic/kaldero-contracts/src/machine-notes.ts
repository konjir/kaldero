import type { MachineNotes } from '@konjir/kaldero-core';
import { expectPortError, type Factory, type TestApi } from './test-api.ts';

export function machineNotesContract(make: Factory<MachineNotes>, { describe, it, expect }: TestApi): void {
  describe('MachineNotes contract', () => {
    it('gives back the last text written under a name, and null for a name never used', async () => {
      const notes = await make();
      expect(await notes.read('first')).toBe(null);
      await notes.write('first', 'one');
      await notes.write('second', '');
      await notes.write('first', 'línea\ntwo');
      expect([await notes.read('first'), await notes.read('second'), await notes.read('third')]).toEqual(['línea\ntwo', '', null]);
    });

    it('refuses a name that could be a path', async () => {
      const notes = await make();
      for (const name of ['../up', 'a/b', '', 'A', '.hidden']) {
        await expectPortError(expect, () => notes.write(name, 'x'), 'invalid');
        await expectPortError(expect, () => notes.read(name), 'invalid');
      }
    });
  });
}
