import {
  activityLimits,
  clipText,
  redactCredentials,
  redactValues,
  type ChatContext,
  type RunContext,
  type RuntimeActivity,
} from '@pitchcrew/core';
import { nativeToolTracker, type NativeToolEvent } from './native-tools.ts';

/** Turns with an activity callback stream live steps; headless runs report only failures. */
export const showsActivity = (context: RunContext | ChatContext) => Boolean(context.onActivity);

const bidiOverrides = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * Public text, phase signals, live thinking text and normalized tool steps. Thinking text is
 * redacted and emitted for the live frame only. Raw tool arguments and results stay private;
 * tool steps carry only a redacted one-line detail and failure reason. Runs that show no steps
 * report only failed calls, through `onToolFailure`, in closed words.
 */
export const activityStream = (
  context: RunContext | ChatContext,
  /** Exact secret values from the runtime's environment, removed from tool and thinking text. */
  secrets: readonly string[] = [],
) => {
  let sequence = 0;
  let commentary: RuntimeActivity | undefined;
  let thinking: RuntimeActivity | undefined;
  let thinkingRaw = '';
  let thinkingCleaned = '';
  let thinkingFrozen = false;
  /** Length of the buffer's end that is the start of a secret still arriving. */
  const pendingSecret = (text: string) => {
    let pending = 0;
    for (const secret of secrets)
      for (let at = Math.max(0, text.length - secret.length + 1); at < text.length - pending; at++)
        if (text.charCodeAt(at) === secret.charCodeAt(0) && secret.startsWith(text.slice(at))) {
          pending = text.length - at;
          break;
        }
    return pending;
  };
  // A live frame never shows part of a secret: the start of an env secret, and the last unfinished
  // word (where a credential pattern may still be arriving), wait for more text or the step's end.
  // shortcut: a quoted 3+ word secret shows its middle words until the closing quote arrives;
  // hold from an unclosed `key: "` if that ever matters.
  const shownThinking = (release: boolean) => {
    const pending = (text: string) =>
      Math.max(pendingSecret(text), text.length - text.search(/\S*$/));
    const text =
      release && !thinkingFrozen
        ? thinkingCleaned
        : thinkingCleaned
            .slice(0, thinkingCleaned.length - pending(thinkingCleaned))
            .replace(/[\uD800-\uDBFF]$/, '');
    if (!thinkingFrozen) return text;
    // A frozen step never releases its held tail: it may be the start of a secret cut off by the cap.
    return text.length > activityLimits.text
      ? clipText(text, activityLimits.text)
      : `${text.trimEnd()}…`;
  };
  const emit = (entry: RuntimeActivity) => {
    if (context.signal.aborted) return;
    if (showsActivity(context)) context.onActivity?.(entry);
    // A run without steps passes on only a failed call's closed failure, for diagnostics.
    else if (entry.status === 'failed' && entry.failure)
      context.onToolFailure?.({ ...entry.failure, kind: entry.tool ?? 'other' });
  };
  const endThinking = () => {
    const text = thinkingCleaned && shownThinking(true);
    if (thinking) emit({ ...thinking, ...(text ? { text } : {}), status: 'completed' });
    thinking = undefined;
    thinkingRaw = '';
    thinkingCleaned = '';
    thinkingFrozen = false;
  };
  const endText = () => {
    if (commentary) emit({ ...commentary, status: 'completed' });
    commentary = undefined;
  };
  const tools = nativeToolTracker(emit, secrets);
  const boundary = () => {
    endText();
    endThinking();
  };
  return {
    /**
     * Opens or updates the current thinking step. `append` adds to its raw buffer; otherwise
     * `text` replaces that buffer. The whole buffer is redacted, then clipped, on every change.
     */
    thinking: (text?: string, append = false) => {
      endText();
      if (text && !thinkingFrozen) {
        thinkingRaw = append ? thinkingRaw + text : text;
        thinkingCleaned = redactCredentials(redactValues(thinkingRaw, secrets)).replace(
          bidiOverrides,
          '',
        );
        // Past the cap the step is frozen so a later chunk cannot grow past the clipped text.
        if (thinkingCleaned.length > activityLimits.text) thinkingFrozen = true;
        const shown = shownThinking(false);
        if (!thinking) {
          thinking = {
            id: `thinking-${++sequence}`,
            kind: 'reasoning',
            label: 'Thinking',
            status: 'running',
            ...(shown ? { text: shown } : {}),
          };
          emit(thinking);
          return;
        }
        if (shown && shown !== thinking.text) {
          thinking = { ...thinking, text: shown };
          emit(thinking);
        }
        return;
      }
      if (!thinking) {
        thinking = {
          id: `thinking-${++sequence}`,
          kind: 'reasoning',
          label: 'Thinking',
          status: 'running',
        };
        emit(thinking);
      }
    },
    endThinking,
    boundary,
    /**
     * A normalized native tool call. A call that appears ends the current commentary or thinking:
     * its start, or a finish that describes the call (runtimes that report only finished calls),
     * so text after the call never overwrites the text before it.
     */
    tool: (event: NativeToolEvent) => {
      if (event.phase === 'start' || event.kind || event.pitchcrew) boundary();
      tools(event);
    },
    text: (raw: string) => {
      if (!raw) {
        endText();
        return;
      }
      endThinking();
      // Hold structured answers and partial code fences, including their opening characters.
      if (/^\s*[[{`]/.test(raw) || !raw.trim()) return;
      const text = raw.slice(0, 4000).replace(/[\uD800-\uDBFF]$/, '');
      if (commentary?.text === text) return;
      commentary = {
        id: commentary?.id ?? `commentary-${++sequence}`,
        kind: 'commentary',
        label: 'Progress update',
        text,
        status: 'running',
      };
      emit(commentary);
    },
  };
};
