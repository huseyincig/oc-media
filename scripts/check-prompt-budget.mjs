#!/usr/bin/env node
/**
 * Keeps the role prompts and the oc_delegate schema within their token budgets.
 * Exit codes: 0 within budget, 1 over budget, 2 unreadable input.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PROMPTS_DIR = "packages/oc-studio/prompts";
const SCHEMA_FILE = "packages/oc-studio/src/delegation.ts";
const SCHEMA = /OC_DELEGATE_INPUT_SCHEMA\s*=\s*(\{[\s\S]*?\})\s*as const/;

export const BUDGETS = {
  prompts: {
    "creative-director.md": 5600,
    "motion-designer.md": 3700,
    "brand-guardian.md": 2700,
    "art-director.md": 2100,
    "brand-strategist.md": 1850,
    "copywriter.md": 1450,
    "creative-lab-seat.md": 450,
  },
  total: 17750,
  schema: 1150,
};

const estimateTokens = (text) => Math.ceil(text.length / 4);

export function checkPromptBudgets({ root = ROOT, budgets = BUDGETS } = {}) {
  const errors = [];
  const rows = [];
  const dir = join(root, PROMPTS_DIR);
  const present = readdirSync(dir).filter((name) => name.endsWith(".md"));
  for (const name of present) {
    if (!Object.hasOwn(budgets.prompts, name)) errors.push(`unbudgeted prompt: ${name}`);
  }
  for (const [file, cap] of Object.entries(budgets.prompts)) {
    if (!present.includes(file)) {
      errors.push(`missing budgeted prompt: ${file}`);
      continue;
    }
    const text = readFileSync(join(dir, file), "utf8");
    const tokens = estimateTokens(text);
    rows.push({ file, chars: text.length, tokens, cap, ok: tokens <= cap });
    if (tokens > cap) errors.push(`${file} exceeds its token cap: ${tokens} > ${cap}`);
  }
  const totalTokens = rows.reduce((sum, row) => sum + row.tokens, 0);
  if (totalTokens > budgets.total) errors.push(`total prompt tokens exceed the cap: ${totalTokens} > ${budgets.total}`);

  const schemaPath = join(root, SCHEMA_FILE);
  const schema = existsSync(schemaPath) ? SCHEMA.exec(readFileSync(schemaPath, "utf8"))?.[1] : undefined;
  const schemaChars = schema?.length ?? 0;
  if (!schema) errors.push(`OC_DELEGATE_INPUT_SCHEMA not found in ${SCHEMA_FILE}`);
  else if (schemaChars > budgets.schema) {
    errors.push(`delegate schema exceeds its cap: ${schemaChars} chars > ${budgets.schema}`);
  }
  return { ok: errors.length === 0, rows, totalTokens, totalCap: budgets.total, schemaChars, errors };
}

export function main(argv = process.argv.slice(2), { root, write = (text) => process.stdout.write(text) } = {}) {
  let result;
  try {
    result = checkPromptBudgets({ root });
  } catch (error) {
    write(`prompt budget check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (argv.includes("--json")) write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const row of result.rows) write(`${row.ok ? "ok  " : "OVER"} ${row.file}: ${row.tokens}/${row.cap} tokens\n`);
    write(`total: ${result.totalTokens}/${result.totalCap} tokens; delegate schema: ${result.schemaChars} chars\n`);
    for (const error of result.errors) write(`error: ${error}\n`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  process.exitCode = main();
}
