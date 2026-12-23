import type { BodyDrift } from "./contract-guard";

/** Types only: known drifts the guard must report, and shapes it must accept. */
type Fits<Core, Contract> = [BodyDrift<Core, Contract>] extends [null]
  ? true
  : false;
type Assert<T extends true> = T;
type AssertNot<T extends false> = T;

export type Accepted = [
  Assert<Fits<{ id: string; at: Date }, { id: string; at: string }>>,
  // biome-ignore lint/suspicious/noExplicitAny: jsonb columns are `any` in the contract too
  Assert<Fits<{ metadata: any }, { metadata: any }>>,
  Assert<Fits<{ a: string; extra: number }, { a: string }>>,
];

export type Rejected = [
  // biome-ignore lint/suspicious/noExplicitAny: the drift under test
  AssertNot<Fits<{ name: any }, { name: string }>>,
  // biome-ignore lint/suspicious/noExplicitAny: the drift under test
  AssertNot<Fits<{ items: any[] }, { items: { id: string }[] }>>,
  // biome-ignore lint/suspicious/noExplicitAny: the drift under test
  AssertNot<Fits<{ a: { b: any } }, { a: { b: string | null } }>>,
  AssertNot<Fits<{ count: bigint | null }, { count: number | null }>>,
  AssertNot<Fits<{ count: bigint }, { count: number }>>,
  AssertNot<Fits<{ a: string | null }, { a: string }>>,
  AssertNot<Fits<{ a: string }, { a: string; b?: string }>>,
];
