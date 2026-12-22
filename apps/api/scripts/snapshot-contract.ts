// Snapshots the web client's types out of Hono so apps/web no longer imports
// hono for types. Reads the hono-exit census endpoint list on stdin and
// type-checks packages/libs/src/hono.ts with apps/web's own compiler options,
// the configuration the web app is compiled with.
//
// From the workspace root, while packages/libs/src/hono.ts still exists:
//   python3 hono-exit-census.py . --endpoints | bun apps/api/scripts/snapshot-contract.ts
//
// Writes apps/api/src/contract.ts (the Api type) and
// apps/api/src/contract.equality.ts (one equality assertion per endpoint
// against Hono's hc<AppType>). Both files are generated: never edit them by
// hand, and both are excluded from Biome in biome.json. Re-run this script on
// every API route or schema change; contract.equality.ts then fails
// `bun run --filter @kaneo/api typecheck` if the snapshot drifts from Hono.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const EXPECTED_ENDPOINTS = 140;
const CONTRACT_PATH = "apps/api/src/contract.ts";
const EQUALITY_PATH = "apps/api/src/contract.equality.ts";
const HONO_VERSION = "4.12.31";

const endpoints = readFileSync(0, "utf8").trim().split(/\r?\n/);
if (
  endpoints.length !== EXPECTED_ENDPOINTS ||
  new Set(endpoints).size !== EXPECTED_ENDPOINTS
) {
  throw Error(
    `Expected ${EXPECTED_ENDPOINTS} distinct census entries, got ${endpoints.length}`,
  );
}

const config = ts.readConfigFile("apps/web/tsconfig.app.json", ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(
  config.config,
  ts.sys,
  resolve("apps/web"),
);
const clientSource = resolve("packages/libs/src/hono.ts");
const program = ts.createProgram([clientSource], options);
const checker = program.getTypeChecker();
const clientFile = program.getSourceFile(clientSource);
const moduleSymbol = clientFile && checker.getSymbolAtLocation(clientFile);
const clientSymbol =
  moduleSymbol &&
  checker.getExportsOfModule(moduleSymbol).find((s) => s.name === "client");
if (!clientSymbol || !clientFile) throw Error("Missing original client");
const clientType = checker.getTypeOfSymbolAtLocation(clientSymbol, clientFile);

const honoDist = dirname(fileURLToPath(import.meta.resolve("hono")));
const honoLicense = readFileSync(`${honoDist}/../LICENSE`, "utf8");

// Copies whole declaration slices out of hono's .d.ts files. The line ranges
// are the declarations ClientResponse and its helpers need; a Hono upgrade
// that moves them changes the snapshot and fails the equality check.
function honoLines(path: string, first: number, last: number): string {
  return readFileSync(`${honoDist}/types/${path}.d.ts`, "utf8")
    .split("\n")
    .slice(first - 1, last)
    .join("\n");
}

const typesSource = readFileSync(`${honoDist}/types/types.d.ts`, "utf8");
const header = `// Snapshot of the web client. Header from Hono ${HONO_VERSION}.
/*
${honoLicense}*/
${honoLines("utils/http-status", 5, 32)}
${honoLines("utils/types", 11, 16)}
${honoLines("utils/types", 25, 25)}
${typesSource.match(/export type Endpoint = \{[^}]+\};/)?.[0]}
${typesSource.match(/export type (?:Known)?ResponseFormat = .+;/g)?.join("\n")}
${honoLines("client/types", 105, 123)}
${honoLines("client/types", 149, 150)}
${honoLines("client/types", 152, 168)}
`;

// typeToString needs a source file for context; the header alone is enough.
const scope = ts.createSourceFile(
  "contract.ts",
  header,
  ts.ScriptTarget.Latest,
  true,
);

// The checker retains two exported literal unions even outside their module,
// and prints them as import("<path>").Name, so resolve those by name.
function expandLiteralUnion(_text: string, path: string, name: string): string {
  const mod = program.getSourceFile(`${path}.ts`);
  const symbol = mod && checker.getSymbolAtLocation(mod);
  const alias =
    symbol && checker.getExportsOfModule(symbol).find((s) => s.name === name);
  const type = alias && checker.getDeclaredTypeOfSymbol(alias);
  if (!type?.isUnion() || !type.types.every((t) => t.isStringLiteral())) {
    throw Error(`Unresolved ${name}`);
  }
  return `(${type.types.map((t) => checker.typeToString(t)).join(" | ")})`;
}

function printType(type: ts.Type): string {
  return checker
    .typeToString(type, scope, ts.TypeFormatFlags.NoTruncation)
    .replace(
      /import\("[^"]*\/hono\/dist\/types\/[^"\n]*"\)\.(JSONValue|ContentfulStatusCode|StatusCode|ResponseFormat)/g,
      "$1",
    )
    .replace(/import\("([^"]+)"\)\.(\w+)/g, expandLiteralUnion);
}

function responseType(type: ts.Type): string {
  const args = checker.getTypeArguments(type as ts.TypeReference);
  if (type.symbol?.name !== "ClientResponse" || args.length !== 3) {
    throw Error(printType(type));
  }
  return `ClientResponse<${args.map(printType).join(", ")}>`;
}

interface Tree {
  [key: string]: string | Tree;
}

function renderTree(tree: Tree): string {
  return `{${Object.entries(tree)
    .map(
      ([key, value]) =>
        `${JSON.stringify(key)}: ${typeof value === "string" ? value : renderTree(value)};`,
    )
    .join("\n")}}`;
}

// The equality file is a type-level test: it fails to compile when any
// request, response, status or optional-argument shape differs from Hono's.
let parity = `import type { Api, ClientResponse as NewResponse, InferRequestType, InferResponseType, JSONValue } from "./contract";
import type { AppType } from "./index";
import type { hc, ClientResponse, InferRequestType as OldReq, InferResponseType as OldRes } from "hono/client";

type Old = ReturnType<typeof hc<AppType>>;
type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type NewFace<R> = R extends NewResponse<infer Body, infer S, infer F> ? [S, F, R["ok"], Body] : never;
type Face<R> = R extends ClientResponse<infer Body, infer S, infer F> ? [S, F, R["ok"], Body] : never;
type Method = (...args: never[]) => unknown;
type Whole<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
type Same<A extends Method, B extends Method> = Whole<Awaited<ReturnType<A>>, Awaited<ReturnType<B>>> extends true ? Equal<
 [InferRequestType<A>, InferResponseType<A>, InferResponseType<A, 200>, InferResponseType<A, 404>, NewFace<Awaited<ReturnType<A>>>, [] extends Parameters<A> ? true : false],
 [OldReq<B>, OldRes<B>, OldRes<B, 200>, OldRes<B, 404>, Face<Awaited<ReturnType<B>>>, [] extends Parameters<B> ? true : false]
> : false;

type Tasks = Api["task"]["tasks"][":boardId"]["$get"];
type Metadata = InferResponseType<Tasks, 200>["data"]["columns"][number]["tasks"][number]["externalLinks"][number]["metadata"];
export type Cases = [
 Assert<Equal<Metadata, Record<string, JSONValue> | null>>,
 Assert<Equal<"json" extends keyof InferRequestType<Api["initiative"][":id"]["$patch"]> ? true : false, true>>,
 Assert<Equal<[{param:{boardId:string}}] extends Parameters<Tasks> ? true : false, true>>,
 Assert<Equal<[{}] extends Parameters<Tasks> ? true : false, false>>,
];
export type Parity = [
`;

const tree: Tree = {};
for (const endpoint of endpoints) {
  const [verb, path] = endpoint.split(" ");
  if (!verb || !path) throw Error(endpoint);
  const keys = path.slice(1).split("/");
  const method = `$${verb.toLowerCase()}`;
  let node = tree;
  let type = clientType;
  for (const key of [...keys, method]) {
    const prop = type.getProperty(key);
    if (!prop) throw Error(`${endpoint}: missing ${key}`);
    type = checker.getTypeOfSymbolAtLocation(prop, clientFile);
    if (key !== method) {
      node[key] ??= {};
      node = node[key] as Tree;
    }
  }
  const calls = type.getCallSignatures();
  const signature = calls[0];
  const arg = signature?.parameters[0];
  const result = signature && checker.getAwaitedType(signature.getReturnType());
  if (calls.length !== 1 || !result || !arg) throw Error(endpoint);
  const input = checker.getTypeOfSymbolAtLocation(arg, clientFile);
  const output = (result.isUnion() ? result.types : [result])
    .map(responseType)
    .join(" | ");
  const optional =
    arg.valueDeclaration &&
    ts.isParameter(arg.valueDeclaration) &&
    arg.valueDeclaration.questionToken;
  node[method] =
    `(args${optional ? "?" : ""}: ${printType(input)}) => Promise<${output}>`;
  const lookup = [...keys, method]
    .map((k) => `[${JSON.stringify(k)}]`)
    .join("");
  parity += `// ${endpoint}\nAssert<Same<Api${lookup}, Old${lookup}>>,\n`;
}

writeFileSync(
  CONTRACT_PATH,
  `${header}export type Api = ${renderTree(tree)};\n`,
);
writeFileSync(EQUALITY_PATH, `${parity}];\n`);
