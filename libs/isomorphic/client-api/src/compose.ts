import type { AnyMethod, Caller, Modules, NeedsOf } from '@konjir/core';
import { failed, refused, type Reply } from './reply.ts';

/** One method of the modules a shell hosts, with the name it is called by: "module.method". */
export interface NamedMethod extends AnyMethod {
  readonly name: string;
}

/** Every method of these modules. A host that shows what can be called reads this: the commands of a command line, the tools of an MCP server. */
export const methodsOf = (modules: Modules): NamedMethod[] => Object.entries(modules).flatMap(([module, methods]) => Object.entries(methods).map(([name, method]) => ({ ...method, name: `${module}.${name}` })));

/**
 * Takes a call from anywhere: the UI, another process, the network. The method name and the
 * input are untrusted. It never throws: a failure is a reply.
 */
export type Handle = (method: unknown, input: unknown, caller: Caller) => Promise<Reply>;

/**
 * Wires modules to the ports they need, and gives the one function every host calls. A port
 * that is missing or of the wrong type is a type error here, in the shell's composition root.
 *
 * A call runs only if the method exists, the caller may call it, and the input matches the
 * method's schema, in that order. Input that is left out is taken as `{}`.
 */
export function compose<M extends Modules>(modules: M, needs: NeedsOf<M>): Handle {
  const methods = new Map(methodsOf(modules).map((method) => [method.name, method]));
  return async (name, input, caller) => {
    const method = typeof name === 'string' ? methods.get(name) : undefined;
    if (method === undefined) return refused('unknown-method', 'There is no such method.');
    if (!method.access(caller)) return caller.id === null ? refused('not-signed-in', 'Sign in to do this.') : refused('not-allowed', 'You may not do this.');
    const checked = method.input.safeParse(input ?? {});
    if (!checked.success) {
      // Only the names of the fields are told. The schema's own messages could quote what was sent.
      const fields = [...new Set(checked.error.issues.map((issue) => issue.path[0]).filter((field) => typeof field === 'string'))];
      return refused('invalid-input', `The input of ${method.name} is not valid${fields.length > 0 ? `: ${fields.join(', ')}` : ''}.`);
    }
    try {
      return { ok: true, value: await (method.run as (needs: unknown, input: unknown, caller: Caller) => Promise<unknown>)(needs, checked.data, caller) };
    } catch (error) {
      return failed(error);
    }
  };
}
