import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** A bundled skill discovered on disk, shaped like host `Skill.Info`. */
export interface BundledSkill {
  id: string;
  name: string;
  description?: string;
  path: string;
  content: string;
}

/** Structural view of a skill record accepted by the host skill editor. */
export interface SkillInfoLike {
  id: string;
  name: string;
  description?: string;
  path: string;
  content: string;
}

/** Structural view of the host skill editor used during transforms. */
export interface SkillEditorLike {
  get(id: string): unknown;
  add(skill: SkillInfoLike): void;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parses the simple YAML frontmatter block at the start of a skill file
 * without external dependencies. Scalar `key: value` pairs are supported,
 * including indented continuation lines folded into the previous value.
 */
export function parseSkillFrontmatter(content: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return fields;
  let lastKey: string | undefined;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() === "---") break;
    if (/^\s+\S/.test(line) && lastKey) {
      const continuation = line.trim();
      if (continuation.length > 0) {
        fields[lastKey] = `${fields[lastKey] ?? ""} ${continuation}`.trim();
      }
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) {
      lastKey = undefined;
      continue;
    }
    const key = match[1] ?? "";
    lastKey = key;
    fields[key] = stripQuotes(match[2] ?? "");
  }
  return fields;
}

/** Alias for {@link parseSkillFrontmatter}. */
export const parseFrontmatter = parseSkillFrontmatter;

function skillsRoot(packageRoot: string): string | undefined {
  const nested = join(packageRoot, "skills");
  if (existsSync(nested)) return nested;
  if (basename(packageRoot) === "skills") return packageRoot;
  return nested;
}

/**
 * Scans `skills/<dir>/SKILL.md` under the package root and returns the
 * bundled skills sorted by directory name. Missing directories yield an
 * empty list; the directory name is the fallback skill name.
 */
export function loadBundledSkills(packageRoot: string): BundledSkill[] {
  const root = skillsRoot(packageRoot);
  if (!root || !existsSync(root)) return [];
  let dirNames: string[] = [];
  try {
    dirNames = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }

  const skills: BundledSkill[] = [];
  for (const dirName of dirNames) {
    const path = join(root, dirName, "SKILL.md");
    if (!existsSync(path)) continue;
    let content: string;
    try {
      content = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    const frontmatter = parseSkillFrontmatter(content);
    const name = frontmatter.name?.trim() ? frontmatter.name.trim() : dirName;
    const description = frontmatter.description?.trim();
    skills.push({
      id: name,
      name,
      ...(description ? { description } : {}),
      path,
      content,
    });
  }
  return skills;
}

/**
 * Adds bundled skills through the skill editor, skipping any skill whose id
 * (or name) is already registered so user skills always shadow bundled ones.
 * Returns the ids that were added.
 */
export function registerBundledSkills(
  editor: SkillEditorLike,
  skills: readonly BundledSkill[],
): string[] {
  const added: string[] = [];
  for (const skill of skills) {
    const existing: unknown = editor.get(skill.id);
    if (existing !== undefined && existing !== null) continue;
    if (skill.name !== skill.id) {
      const byName: unknown = editor.get(skill.name);
      if (byName !== undefined && byName !== null) continue;
    }
    editor.add({
      id: skill.id,
      name: skill.name,
      ...(skill.description ? { description: skill.description } : {}),
      path: skill.path,
      content: skill.content,
    });
    added.push(skill.id);
  }
  return added;
}
