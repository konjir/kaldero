import { z } from './zod.ts';

/** Who makes a call. */
export interface Caller {
  /** Who they are, once they have signed in: the same text for the same person every time. Null when they have not. */
  readonly id: string | null;
  /** What sign-in vouches for about them besides who they are, such as roles or groups. An `access` rule reads these. */
  readonly claims: Readonly<Record<string, unknown>>;
}

/**
 * The person whose device this is. A shell that runs on their device makes every call as them:
 * nobody else can reach it, so there is nobody to sign in.
 */
export const deviceOwner: Caller = { id: 'device-owner', claims: {} };

/** Someone who has not signed in. */
export const nobody: Caller = { id: null, claims: {} };

/** Whether a caller may call a method. */
export type Access = (caller: Caller) => boolean;

/** Only someone who has signed in. This is what a method allows when it doesn't say. */
export const signedIn: Access = (caller) => caller.id !== null;

/** Everyone, signed in or not. */
export const anyone: Access = () => true;

/**
 * One thing an app can be asked to do. Everything that is true of it is here, and every host
 * is made from this: the check on a call, the UI's client, a command, a tool.
 */
export interface Method<Needs, Input, Output> {
  /** One sentence that says what it does, for a person or an agent choosing what to call. */
  readonly description: string;
  /** What it takes: one object. A call is checked against this before anything runs. */
  readonly input: z.ZodType<Input>;
  readonly access: Access;
  /** `needs` is the ports it uses: say which in the parameter's type, and the shell must supply them. */
  readonly run: (needs: Needs, input: Input, caller: Caller) => Promise<Output>;
}

/**
 * Defines a method. Give `run` the type of what it needs, and leave the rest to be inferred:
 *
 *     method({
 *       description: 'Adds a note.',
 *       input: noteInput,
 *       run: ({ sessions }: Pick<AppPorts, 'sessions'>, input) => …,
 *     })
 */
export function method<Needs, Input extends object, Output>(definition: {
  readonly description: string;
  readonly input: z.ZodType<Input>;
  /** Who may call it. `signedIn` when left out. */
  readonly access?: Access;
  readonly run: (needs: Needs, input: Input, caller: Caller) => Promise<Output>;
}): Method<Needs, Input, Output> {
  return { access: signedIn, ...definition };
}

/** A field of a method's input that holds bytes. Every transport carries them as they are. */
export const bytes: z.ZodType<Uint8Array> = z.instanceof(Uint8Array);

/** A method, whatever it needs, takes and gives. */
export interface AnyMethod {
  readonly description: string;
  readonly input: z.ZodType;
  readonly access: Access;
  readonly run: (needs: never, input: never, caller: Caller) => Promise<unknown>;
}

/** The methods of one feature, by name. */
export type Module = Readonly<Record<string, AnyMethod>>;

/** Defines a module. It returns what it is given, and is where a method of the wrong shape is reported. */
export const defineModule = <Methods extends Module>(methods: Methods): Methods => methods;

/** The modules a shell hosts, by name. A method is known outside as "module.method". */
export type Modules = Readonly<Record<string, Module>>;

type Intersection<Union> = (Union extends unknown ? (each: Union) => void : never) extends (all: infer All) => void ? All : never;
type NeedsOfMethod<M> = M extends { readonly run: (needs: infer Needs, input: never, caller: Caller) => unknown } ? Needs : never;

/** Every port the methods of these modules need. Whatever hosts them must supply all of it. */
export type NeedsOf<M extends Modules> = Intersection<{ [Name in keyof M]: { [Each in keyof M[Name]]: NeedsOfMethod<M[Name][Each]> }[keyof M[Name]] }[keyof M]>;

type Call<M> = M extends Method<never, infer Input, infer Output> ? (Record<never, never> extends Input ? (input?: Input) => Promise<Output> : (input: Input) => Promise<Output>) : never;

/**
 * What a caller sees of these modules: each method as a function of its input. A method whose
 * input has no required field can be called with nothing.
 */
export type ApiOf<M extends Modules> = { readonly [Name in keyof M]: { readonly [Each in keyof M[Name]]: Call<M[Name][Each]> } };
