---
trigger: always_on
description: Mandatory Antigravity orchestration, AOM, OpenCode V2/AE skills, and Superpowers workflow for OC-Studio
---

# OC-Studio Antigravity Workspace Rule

1. **Read Root `AGENTS.md` First:** Always follow `/opt/hhc-workspace/oc-media/AGENTS.md` strictly (500-line module limit, zero import cycles, Rune Desktop GUI contract `1.23`, declarative `upstream-manifest.json`, `dist/` sync, EN/TR locale parity, zero `yarat*` Turkish root).
2. **Always Use AOM (`aom_*` MCP Tools) for Specialist Work:**
   - Do not absorb multi-file implementation, debugging, refactoring, GUI redesign, or deep code review directly in the coordinator.
   - Delegate to the right specialist roles via `aom_start_task` / `aom_steer_task` / `aom_wait_tasks`: `explorer` for repo discovery, `architect` for design & code review (`outputContractPreset: "review_findings"`), `sentinel` for security/trust-boundary audits, `coder` for TypeScript/server/test fixes, `designer` for Rune GUI (`gui-experimental/`) work, `writer` for docs/prompts, `vision` for visual inspection.
   - Respect the user's configured AOM role models and never downgrade or bypass healthy primaries.
3. **Always Use OpenCode V2 & AE Skills:**
   - Load and apply the owning specialist skills before designing, changing, or auditing any subsystem:
     - OpenCode V2: `opencode-v2-plugin-architecture`, `opencode-v2-server-plugin`, `opencode-v2-gui-plugin`, `opencode-v2-codemode-rpc-sdk`, `opencode-plugin-quality`, `opencode-orchestration-testing`, `opencode-agent-security-audit`.
     - AE engineering: `ae-concurrent-state-correctness`, `ae-failure-resilience`, `ae-contract-evolution`, `ae-llm-context-cache`, `ae-algorithm-design`, `ae-runtime-profiling`, `ae-advanced-test-design`.
4. **Always Follow Superpowers Discipline:**
   - Apply `systematic-debugging` before fixing defects (trace vertical end-to-end call chains against real runtime contracts), `test-driven-development` (failing regression test first), `brainstorming` / `writing-plans` for multi-step features, `requesting-code-review` via `architect`/`sentinel`, and `verification-before-completion` (`npm run verify`, `npm run check:upstream`, and real cross-OS/runtime evidence before claiming completion).
