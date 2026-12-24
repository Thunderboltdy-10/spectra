#!/usr/bin/env node
// A signed-in browser for a made-up student, for trying the local app by hand or by script.
//   node scripts/local/test-person.mjs ada 9333
// It makes the person in Clerk's development instance the first time and signs in with a one-time ticket, so no
// password is involved. The browser stays open until stopped; a script joins it with
// chromium.connectOverCDP("http://127.0.0.1:9333"). Each person keeps their own profile in .spectra-local.
// CHROME_PATH names a browser to use when Playwright's own isn't installed (/opt/pw-browsers/chromium in the cloud).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APP = process.env.SPECTRA_LOCAL_APP ?? "http://localhost:3000";

/** The people there are. Clerk treats "+clerk_test" addresses as tests and never mails them. */
export const PEOPLE = {
  operator: { email: "spectra-operator+clerk_test@example.com", first_name: "Olive", last_name: "Operator" },
  ada: { email: "spectra-ada+clerk_test@example.com", first_name: "Ada", last_name: "Tester" },
  ben: { email: "spectra-ben+clerk_test@example.com", first_name: "Ben", last_name: "Tester" },
};

/** Clerk's secret key, only ever a development one: this makes people and signs in as them. */
export function developmentKey(environment, file = "") {
  const key = environment.CLERK_SECRET_KEY || parseEnv(file).CLERK_SECRET_KEY;
  if (!key) throw new Error("No CLERK_SECRET_KEY in the shell or .env.local.");
  if (!key.startsWith("sk_test_")) throw new Error("CLERK_SECRET_KEY is not a development key. Test people are never made in the real Spectra.");
  return key;
}

async function clerk(key, method, route, body) {
  const response = await fetch(`https://api.clerk.com/v1/${route}`, {
    method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(`Clerk ${response.status}: ${answer.errors?.[0]?.message ?? "refused"}`);
  return answer;
}

async function main(name, port) {
  const person = PEOPLE[name];
  if (!person || !/^\d+$/.test(port ?? "")) throw new Error(`Use: node scripts/local/test-person.mjs <${Object.keys(PEOPLE).join("|")}> <port>`);
  const file = path.join(ROOT, ".env.local");
  const key = developmentKey(process.env, existsSync(file) ? readFileSync(file, "utf8") : "");
  const { email, ...names } = person;
  const [found] = await clerk(key, "GET", `users?email_address=${encodeURIComponent(email)}`);
  const user = found ?? await clerk(key, "POST", "users", { email_address: [email], ...names, skip_password_requirement: true });
  const { token } = await clerk(key, "POST", "sign_in_tokens", { user_id: user.id, expires_in_seconds: 300 });

  const { chromium } = await import("playwright");
  const context = await chromium.launchPersistentContext(path.join(ROOT, ".spectra-local/test-people", name), {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: [`--remote-debugging-port=${port}`], viewport: { width: 1440, height: 900 }, timezoneId: "Europe/Madrid", locale: "en-GB",
  });
  const page = context.pages()[0] ?? await context.newPage();
  // Someone still signed in from last time lands on Home; anyone else is sent to sign in.
  await page.goto(`${APP}/home`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForFunction(() => window.Clerk?.loaded, null, { timeout: 60_000 });
  if (!(await page.evaluate(() => Boolean(window.Clerk.user)))) await page.evaluate(async (ticket) => {
    const signIn = await window.Clerk.client.signIn.create({ strategy: "ticket", ticket });
    await window.Clerk.setActive({ session: signIn.createdSessionId });
  }, token);
  await page.goto(`${APP}/home`, { waitUntil: "domcontentloaded" });
  console.log(`${names.first_name} is signed in. Join on http://127.0.0.1:${port}; Ctrl+C closes the browser.`);
  await new Promise((resolve) => context.on("close", resolve));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2], process.argv[3]).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
