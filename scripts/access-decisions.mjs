/*
 * Who may call it: every public Convex function and every Next route has to
 * decide that itself. This finds the ones that don't, by following each
 * function through the helpers it calls until one of the guards below. It says
 * that somebody decides, not that they decide well.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** Each asks who is calling: the signed-in person, a paired computer, or one of our servers by its key. */
const GUARDS = new Set([
  "getAuthenticatedIdentity", "getAuthenticatedAccount", "getAuthenticatedActor", "getOptionalAuthenticatedActor", "resolveActorContext",
  "activeDevice", "requireDevice",
]);
/** Keys our own servers prove they hold. Others only sign what goes out. */
const SERVER_KEYS = /^process\.env\.(?:SPECTRA_(?:SECRET|COLLAB|CONNECTOR|AGENT_EVAL)_BRIDGE_KEY|TELEMETRY_READ_SECRET)$/;
const PUBLIC = /^(?:query|mutation|action|readingAction)$/;
/** The builders look at who calls, to count use; that decides nothing. */
const BUILDERS = new Set(["./functions", "./orgNodeMutation"]);

/** Open on purpose, each with why. */
export const OPEN_FUNCTIONS = {
  "bridge.confirmPairing": "A computer being paired: a secret the signed-in page made minutes ago, used once.",
  "bridge.resumePairing": "The same, for a computer that has its own key already.",
  "desktopSignIn.waiting": "The app's window waits under an id only it can work out; says yes or no.",
  "desktopSignIn.take": "The same window takes its sign-in, once, sealed with its own secret.",
  "changeGroups.commitRestore": "For old pages: always refuses.",
  "workStacks.members": "For old pages: always empty.",
  "memberships.invitationLanding": "An invitation: the hash of its emailed address is the key.",
};

const exported = (statement) => statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

/** @param {Record<string, string>} sources module name to its text */
export function unguardedFunctions(sources) {
  const modules = new Map();
  for (const [name, text] of Object.entries(sources)) {
    const source = ts.createSourceFile(`${name}.ts`, text, ts.ScriptTarget.Latest, true);
    const mod = { imports: new Map(), all: new Map(), declared: new Map(), open: [] };
    modules.set(name, mod);
    for (const statement of source.statements) {
      const from = statement.moduleSpecifier?.text;
      if (from?.startsWith("./") && !from.startsWith("./_") && !BUILDERS.has(from)) {
        const names = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : statement.exportClause;
        if (names && (ts.isNamedImports(names) || ts.isNamedExports(names)))
          for (const one of names.elements) mod.imports.set(one.name.text, [from.slice(2), (one.propertyName ?? one.name).text]);
        else if (names && ts.isNamespaceImport(names)) mod.all.set(names.name.text, from.slice(2));
      }
      if (ts.isFunctionDeclaration(statement) && statement.name) mod.declared.set(statement.name.text, statement);
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name: variable, initializer } of statement.declarationList.declarations) {
        if (!ts.isIdentifier(variable) || !initializer) continue;
        mod.declared.set(variable.text, initializer);
        if (exported(statement) && ts.isCallExpression(initializer) && PUBLIC.test(initializer.expression.getText(source))) mod.open.push(variable.text);
      }
    }
  }

  const known = new Map();
  /** Whether it asks by itself, and what it leans on. */
  function look(moduleName, name) {
    const key = `${moduleName}.${name}`;
    if (known.has(key)) return known.get(key);
    const found = { asks: GUARDS.has(name), next: [] };
    known.set(key, found);
    const mod = modules.get(moduleName);
    const node = mod?.declared.get(name);
    if (!node) {
      if (mod?.imports.has(name)) found.next.push(mod.imports.get(name));
      return found;
    }
    (function walk(at) {
      if (ts.isPropertyAccessExpression(at)) {
        const words = at.getText();
        if (at.name.text === "getUserIdentity" || SERVER_KEYS.test(words)) found.asks = true;
        const called = /^(?:internal|api)\.(\w+)\.(\w+)$/.exec(words);
        if (called) found.next.push([called[1], called[2]]);
        const whole = ts.isIdentifier(at.expression) && mod.all.get(at.expression.text);
        if (whole) found.next.push([whole, at.name.text]);
      } else if (ts.isStringLiteral(at)) {
        // makeFunctionReference<"query">("module:name")
        const named = /^(\w+):(\w+)$/.exec(at.text);
        if (named && modules.has(named[1])) found.next.push([named[1], named[2]]);
      } else if (ts.isIdentifier(at)) {
        const { parent } = at;
        const onlyName = (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) && parent.name === at;
        if (!onlyName && at.text !== name) {
          if (mod.declared.has(at.text)) found.next.push([moduleName, at.text]);
          else if (mod.imports.has(at.text)) found.next.push(mod.imports.get(at.text));
        }
      }
      ts.forEachChild(at, walk);
    })(node);
    return found;
  }

  const missing = [];
  for (const [moduleName, mod] of modules)
    for (const name of mod.open) {
      const waiting = [[moduleName, name]];
      const seen = new Set();
      let asks = false;
      while (waiting.length && !asks) {
        const [inModule, called] = waiting.pop();
        const key = `${inModule}.${called}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const { asks: here, next } = look(inModule, called);
        asks = here;
        waiting.push(...next);
      }
      if (!asks) missing.push(`${moduleName}.${name}`);
    }
  return missing;
}

export function convexSources(folder = "convex") {
  return Object.fromEntries(
    readdirSync(folder)
      .filter((file) => file.endsWith(".ts") && !/\.(?:test|d)\.ts$/.test(file))
      .map((file) => [file.slice(0, -3), readFileSync(join(folder, file), "utf8")]),
  );
}

/* ---------------------------------------------------------------- Next routes */

/** Each refuses whoever isn't signed in, doesn't own the connection, or didn't sign the request. */
const ROUTE_GUARDS =
  /^(?:requireActor|requireAccount|requireAccessPrincipal|own(?:Google|Microsoft|Notion)Connection|verifyScheduledCallback|verifyWorkerRequest|fetchVerifiedNativePayload(?:ByHash)?|auth)$/;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/** Open on purpose, each with why. */
export const OPEN_ROUTES = {
  "api/assistants/[...path] GET": "ChatGPT and Claude: only through our gateway's key, then the token of the person's grant.",
  "api/assistants/[...path] POST": "The same.",
  "api/assistants/[...path] PUT": "The same.",
  "api/assistants/[...path] PATCH": "The same.",
  "api/assistants/[...path] DELETE": "The same.",
  "api/contact POST": "The site's form, for anyone; keeps one request an address and answers floods with nothing.",
  "api/contact/school POST": "The same, for the letter to a school: fixed words, one letter an address.",
  "api/dev/events POST": "Development only; not there in production.",
  "api/health GET": "Says only whether Spectra answers.",
  "api/webhooks/clerk POST": "Signed by Clerk.",
  "api/spectra/connectors/google/callback GET": "Google sends the browser back here; takeSignIn keeps nothing for another account.",
  "api/spectra/connectors/microsoft/callback GET": "The same, from Microsoft.",
  "api/spectra/connectors/notion/callback GET": "The same, from Notion.",
  "api/spectra/lenses/onenote POST": "Each action reads the work as the person first (native-payload-server).",
  "api/spectra/public/calendar/[file] GET": "A calendar address: its secret is the key.",
  "api/spectra/run POST": "run/handler asks for the person, or for Convex's signature on work of its own.",
  "api/spectra/runtime/python/[...path] GET": "A file of a public package, the same for everyone.",
  "bridge/download/[platform] GET": "The app's installer, public.",
  "desktop/download/[platform] GET": "The app's installer, public.",
  "bridge/latest GET": "The app's newest version, public.",
  "desktop/latest GET": "The app's newest version, public.",
  "dev/document/fixtures GET": "Development only; not there in production.",
};

/** @param {Record<string, string>} sources route address to its text; the answer names address and method */
export function unguardedRoutes(sources) {
  const missing = [];
  for (const [route, text] of Object.entries(sources)) {
    const source = ts.createSourceFile("route.ts", text, ts.ScriptTarget.Latest, true);
    const declared = new Map();
    const handlers = [];
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        declared.set(statement.name.text, statement);
        if (exported(statement) && METHODS.has(statement.name.text)) handlers.push(statement.name.text);
      } else if (ts.isVariableStatement(statement)) {
        for (const { name, initializer } of statement.declarationList.declarations) {
          if (!ts.isIdentifier(name) || !initializer) continue;
          declared.set(name.text, initializer);
          if (exported(statement) && METHODS.has(name.text)) handlers.push(name.text);
        }
      } else if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const { name } of statement.exportClause.elements) if (METHODS.has(name.text)) handlers.push(name.text);
      }
    }
    for (const handler of handlers) {
      const waiting = [handler];
      const seen = new Set();
      let asks = false;
      while (waiting.length && !asks) {
        const name = waiting.pop();
        if (seen.has(name)) continue;
        seen.add(name);
        (function walk(at) {
          if (!at) return;
          if (ts.isCallExpression(at) && ts.isIdentifier(at.expression) && ROUTE_GUARDS.test(at.expression.text)) asks = true;
          if (ts.isIdentifier(at) && declared.has(at.text)) waiting.push(at.text);
          ts.forEachChild(at, walk);
        })(declared.get(name));
      }
      if (!asks) missing.push(`${route} ${handler}`);
    }
  }
  return missing;
}

export function routeSources(folder = "src/app") {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true })
      .map((file) => String(file).replaceAll("\\", "/"))
      .filter((file) => /(?:^|\/)route\.tsx?$/.test(file))
      .map((file) => [file.replace(/\/route\.tsx?$/, ""), readFileSync(join(folder, file), "utf8")]),
  );
}
