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
/**
 * Parses the simple YAML frontmatter block at the start of a skill file
 * without external dependencies. Scalar `key: value` pairs are supported,
 * including indented continuation lines folded into the previous value.
 */
export declare function parseSkillFrontmatter(content: string): Record<string, string>;
/** Alias for {@link parseSkillFrontmatter}. */
export declare const parseFrontmatter: typeof parseSkillFrontmatter;
/**
 * Scans `skills/<dir>/SKILL.md` under the package root and returns the
 * bundled skills sorted by directory name. Missing directories yield an
 * empty list; the directory name is the fallback skill name.
 */
export declare function loadBundledSkills(packageRoot: string): BundledSkill[];
/**
 * Adds bundled skills through the skill editor, skipping any skill whose id
 * (or name) is already registered so user skills always shadow bundled ones.
 * Returns the ids that were added.
 */
export declare function registerBundledSkills(editor: SkillEditorLike, skills: readonly BundledSkill[]): string[];
//# sourceMappingURL=skills.d.ts.map