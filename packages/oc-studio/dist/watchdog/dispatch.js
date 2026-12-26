/** Layer 5: applies one in-turn event to a supervised child. */
import { formatModelRef } from "../variants.js";
import { appendBoundedTail } from "../worker-watchdog-detectors.js";
import { clearWarning, hasSubstantialOutputProgressSinceNudge, healSilentAfterWork, } from "./escalation.js";
import { deltaString, endedTextString, explicitToolName, isMeaningfulDelta, knownToolName, shellIdOf, toolCallIdOf, } from "./payload.js";
import { processStreamOutput, scanStream } from "./stream-loops.js";
import { maybePublishDetail } from "./telemetry.js";
import { handleToolCalled, handleToolFailed, handleToolProgress, handleToolSuccess, } from "./tool-events.js";
import { phaseAfterWork, touch } from "./turns.js";
import { MAX_TOOL_NAMES, TAIL_MAX_CHARS } from "./types.js";
import { isRecord, nonEmpty } from "./util.js";
/** Host metadata reaches the GUI, so it is stripped and capped like seat model refs. */
function servedSegment(value) {
    return nonEmpty(nonEmpty(value)?.replace(/[\p{Cc}\p{Cf}\s;]/gu, "").slice(0, 80));
}
/** The model a step actually ran on, which can be a fallback. */
function servedModelOf(data) {
    if (!isRecord(data.model))
        return undefined;
    const providerID = servedSegment(data.model.providerID);
    const id = servedSegment(data.model.id);
    if (!providerID || !id)
        return undefined;
    const variant = servedSegment(data.model.variant);
    return { model: formatModelRef(providerID, id), ...(variant ? { variant } : {}) };
}
export function dispatchChildEvent(rt, state, type, data, now) {
    switch (type) {
        case "session.reasoning.started": {
            state.phase = "thinking";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.reasoning.delta": {
            const delta = deltaString(data);
            state.phase = "thinking";
            state.executionStarted = true;
            touch(state, now, isMeaningfulDelta(delta));
            if (isMeaningfulDelta(delta)) {
                state.reasoningChars += delta.length;
                state.reasoningTail = appendBoundedTail(state.reasoningTail, delta, TAIL_MAX_CHARS);
                processStreamOutput(rt, state, "reasoning", delta, now);
            }
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.reasoning.ended": {
            const text = endedTextString(data);
            state.phase = "thinking";
            state.executionStarted = true;
            touch(state, now, true);
            if (state.reasoningChars === 0 && isMeaningfulDelta(text)) {
                state.reasoningChars += text.length;
                state.reasoningTail = appendBoundedTail(state.reasoningTail, text, TAIL_MAX_CHARS);
                processStreamOutput(rt, state, "reasoning", text, now);
            }
            scanStream(rt, state, "reasoning", "", now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.text.started": {
            state.finalText = "";
            state.phase = "streaming";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.text.delta": {
            const delta = deltaString(data);
            state.phase = "streaming";
            state.executionStarted = true;
            touch(state, now, isMeaningfulDelta(delta));
            // The head is kept: a tail cut could drop an opening `<think>` and expose its body.
            if (state.finalText.length < TAIL_MAX_CHARS) {
                state.finalText = (state.finalText + delta).slice(0, TAIL_MAX_CHARS);
            }
            if (isMeaningfulDelta(delta)) {
                state.outputChars += delta.length;
                state.textTail = appendBoundedTail(state.textTail, delta, TAIL_MAX_CHARS);
                processStreamOutput(rt, state, "text", delta, now);
            }
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.text.ended": {
            const text = endedTextString(data);
            state.phase = "streaming";
            state.executionStarted = true;
            touch(state, now, true);
            if (isMeaningfulDelta(text))
                state.finalText = text.slice(0, TAIL_MAX_CHARS);
            if (state.outputChars === 0 && isMeaningfulDelta(text)) {
                state.outputChars += text.length;
                state.textTail = appendBoundedTail(state.textTail, text, TAIL_MAX_CHARS);
                processStreamOutput(rt, state, "text", text, now);
            }
            scanStream(rt, state, "text", "", now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.step.started": {
            if (state.phase === "starting")
                state.phase = "thinking";
            state.executionStarted = true;
            touch(state, now, true);
            const served = servedModelOf(data);
            const changed = !!served && (served.model !== state.served?.model || served.variant !== state.served?.variant);
            if (served)
                state.served = served;
            maybePublishDetail(rt, state, now, changed);
            return;
        }
        case "session.tool.input.delta": {
            const delta = deltaString(data);
            state.phase = "tool";
            state.executionStarted = true;
            touch(state, now, isMeaningfulDelta(delta));
            state.toolInputChars += delta.length;
            if (state.nudgeSentAt !== undefined &&
                state.nudgeReason === "silent" &&
                !state.interruptInFlight &&
                hasSubstantialOutputProgressSinceNudge(state)) {
                clearWarning(rt, state, now);
            }
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.tool.input.started": {
            const id = toolCallIdOf(data);
            const name = knownToolName(explicitToolName(data));
            if (id && name) {
                if (state.toolNames.size >= MAX_TOOL_NAMES && !state.toolNames.has(id)) {
                    const first = state.toolNames.keys().next().value;
                    if (first !== undefined)
                        state.toolNames.delete(first);
                }
                state.toolNames.set(id, name);
            }
            state.phase = "tool";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.tool.called": {
            state.finalText = "";
            handleToolCalled(rt, state, data, now);
            return;
        }
        case "session.tool.progress": {
            handleToolProgress(rt, state, data, now);
            return;
        }
        case "session.tool.success": {
            handleToolSuccess(rt, state, data, now);
            return;
        }
        case "session.tool.failed": {
            handleToolFailed(rt, state, data, now);
            return;
        }
        case "session.shell.started": {
            state.executionStarted = true;
            state.activeShellIds.add(shellIdOf(data));
            state.phase = "shell";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.shell.ended": {
            state.activeShellIds.delete(shellIdOf(data));
            state.phase = phaseAfterWork(state);
            touch(state, now, true);
            healSilentAfterWork(rt, state, now);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.compaction.started": {
            state.compacting = true;
            state.phase = "compacting";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.compaction.ended":
        case "session.compaction.failed": {
            state.compacting = false;
            state.phase = phaseAfterWork(state);
            touch(state, now, true);
            healSilentAfterWork(rt, state, now);
            maybePublishDetail(rt, state, now);
            return;
        }
        case "session.retry.scheduled": {
            if (state.phase === "starting")
                state.phase = "thinking";
            touch(state, now, true);
            maybePublishDetail(rt, state, now);
            return;
        }
        default:
            return;
    }
}
//# sourceMappingURL=dispatch.js.map