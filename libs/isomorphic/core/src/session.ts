import { z } from './zod.ts';
import { anyone, defineModule, method } from './module.ts';

/** Who a call is made as. A front end asks this to learn whether its person is signed in, and as whom. */
export const session = defineModule({
  whoAmI: method({
    description: 'Says who this call was made as: their id, or null for someone who has not signed in.',
    input: z.strictObject({}),
    access: anyone,
    run: async (_needs: object, _input, caller) => ({ id: caller.id }),
  }),
});
