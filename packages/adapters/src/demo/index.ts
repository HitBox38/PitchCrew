import { originalReviewPerspectives } from '@pitchcrew/core/deep-review-labels';
import { workflowSeat } from '@pitchcrew/core';
import type { Card, Packet, RuntimeAdapter } from '@pitchcrew/core';
import { lintPacket } from '@pitchcrew/packet';
import { setTimeout } from 'node:timers/promises';

type DemoDelay = (milliseconds: number, signal: AbortSignal) => Promise<void>;
const defaultDelay: DemoDelay = (milliseconds, signal) =>
  setTimeout(milliseconds, undefined, { signal });

const profileLines = (count: number) =>
  `${count} source-backed Profile ${count === 1 ? 'line' : 'lines'}`;
const demoReviewSummary = (card: Card, packet: Packet) => ({
  assessment: `Demo review: the ${card.company} packet passes your packet rules and every registered claim quotes your Profile. This is a fictional check, not a hiring judgment.`,
  highlights: [
    `The resume lists ${profileLines(packet.claims.length)} for ${card.title}.`,
    `The cover letter is addressed to the ${card.company} team.`,
  ],
  limitations: [
    ...(card.applicationContext?.form?.status === 'inspected'
      ? []
      : ['The application form was not inspected, so its fields and uploads are unchecked.']),
    'The form answers leave availability and compensation for you to confirm.',
  ],
  nextSteps: [
    'Open the resume and cover letter and check them against the posting.',
    'Confirm availability and compensation before you apply.',
  ],
});
export const createDemo = ({
  delay = defaultDelay,
}: { delay?: DemoDelay } = {}): RuntimeAdapter => ({
  applicationIsolation: true,
  reviewSubagents: { maxConcurrent: 4 },
  id: 'demo',
  models: [],
  detect: async () => ({
    id: 'demo',
    available: true,
    version: 'Built in',
    detail: 'Deterministic example workflow. No AI calls.',
  }),
  chat: async (context) => {
    if (context.purpose === 'source-extraction')
      return {
        reply: JSON.stringify({
          brief: {
            companyContext:
              'Fictional demo job. Review the source and complete this brief before confirming.',
            responsibilities: [],
            qualifications: [],
            constraints: [],
          },
          requirements: [],
          flagged: [],
        }),
      };
    context.onMessage('Preparing a deterministic demo reply.');
    context.onActivity?.({
      id: 'demo-progress',
      kind: 'commentary',
      label: 'Progress update',
      text: 'I’ll check the conversation context and the attached job before replying.',
      status: 'completed',
    });
    const contextStep = {
      id: 'demo-context',
      kind: 'tool',
      tool: 'read',
      detail: 'demo-conversation.md',
    } as const;
    context.onActivity?.({
      ...contextStep,
      label: 'Reading conversation context',
      status: 'running',
    });
    await delay(350, context.signal);
    context.onActivity?.({
      ...contextStep,
      label: 'Read conversation context',
      status: 'completed',
    });
    const latest = context.request ?? context.messages.at(-1)?.content ?? '';
    const reply = `I’m ${context.role.name}. ${context.role.description}\n\n${context.card ? `We’re discussing ${context.card.title} at ${context.card.company}. The current stage is “${context.card.state.replaceAll('_', ' ')}”.` : 'Attach a job to discuss its workflow, or ask about my role and capabilities.'}\n\n${context.fromHandoff ? 'Next step' : 'You said'}: “${latest}”\n\nThis is a demo reply. Use Claude Code or Codex for conversational reasoning and tool actions.`;
    for (let end = 32; end < reply.length; end += 32) {
      context.onReply?.(reply.slice(0, end));
      await delay(30, context.signal);
    }
    context.onReply?.(reply);
    if (
      context.card &&
      workflowSeat(context.role) === 'scout' &&
      context.nextStepAgents?.some((r) => r.id === 'writer')
    ) {
      return {
        reply,
        nextStep: {
          title: 'Choose examples for the application',
          participants: ['writer'],
          brief:
            `We discussed the ${context.card.title} role at ${context.card.company}. Compare the requirements with the available experience and identify examples to feature in the application.`.slice(
              0,
              1600,
            ),
        },
      };
    }
    return { reply };
  },
  run: async (context) => {
    context.onMessage('Running the deterministic demo workflow.');
    await delay(850, context.signal);
    if (workflowSeat(context.role) === 'scout') {
      const words = context.card.description
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 4);
      const profile = context.profile.map((p) => p.content.toLowerCase()).join(' ');
      const matches = new Set(words.filter((w) => profile.includes(w))).size;
      return {
        role: 'scout',
        ...(context.purpose === 'packet-evaluation'
          ? {
              packetFit: {
                score: 76,
                reasons: [
                  'Demo whole-packet rating: the resume, cover letter, form answers, note and claims need a job-specific evidence check.',
                ],
              },
            }
          : {}),
        fit: Math.min(96, 60 + matches * 4),
        reasons: [
          'Demo fit score based on keywords in your profile and this job.',
          'Review the job details before shortlisting.',
        ],
      };
    }
    if (workflowSeat(context.role) === 'reviewer') {
      if (!context.card.packet) throw new Error('Draft a packet first.');
      const feedback = context.deepReview?.subagent
        ? []
        : lintPacket(context.card.packet, context.profile, context.packetRules);
      return {
        role: 'reviewer',
        passed: feedback.length === 0,
        feedback,
        ...(feedback.length || context.deepReview?.subagent
          ? {}
          : { summary: demoReviewSummary(context.card, context.card.packet) }),
        ...(context.deepReview
          ? {
              assessment: {
                summary:
                  'Deterministic fictional review. Check the supported experience against this job.',
                perspectives: (context.deepReview.subagent
                  ? [context.deepReview.subagent.perspective]
                  : originalReviewPerspectives
                ).map((perspective) => ({
                  perspective,
                  verdict:
                    perspective === 'screen'
                      ? feedback.length
                        ? ('REJECT' as const)
                        : ('PASS' as const)
                      : perspective === 'interview'
                        ? feedback.length
                          ? ('NO' as const)
                          : ('INTERVIEW' as const)
                        : ('MAYBE' as const),
                  rationale: 'Demo assessment; no live hiring prediction.',
                  weakestLine: '',
                  interviewQuestions: [],
                })),
                findings: [],
              },
            }
          : {}),
      };
    }
    const facts = context.profile
      .flatMap((file) =>
        file.content
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('- '))
          .map((line) => ({ claim: line.slice(2), quote: line.slice(2), source: file.name })),
      )
      .slice(0, 6);
    if (!facts.length)
      throw new Error('Add at least one bullet point to your profile before drafting.');
    const name =
      context.profile
        .flatMap((file) => file.content.split('\n'))
        .find((line) => /^# /.test(line))
        ?.slice(2) ?? 'Candidate';
    const packet: Packet = {
      resume: `# ${name}\n\n## Application for ${context.card.title}\n\n${facts.map((f) => `- ${f.claim}`).join('\n')}`,
      coverLetter: `Dear ${context.card.company} team,\n\nI am interested in the ${context.card.title} opportunity.\n\n${facts
        .slice(0, 3)
        .map((f) => f.claim)
        .join('\n\n')}\n\nI would welcome a conversation about the role.\n\n${name}`,
      formAnswers: 'Availability and compensation: confirm with the candidate before applying.',
      note: `Application packet for ${context.card.company}. Review the source-backed experience and personalize this demo draft before using it.`,
      claims: facts,
    };
    const previous = context.card.packet;
    return {
      role: 'writer',
      packet,
      ...(previous
        ? {
            changes: [
              `Redrafted the packet from your current Profile for ${context.card.company}.`,
              ...(context.card.feedback.length
                ? [
                    `Addressed ${context.card.feedback.length} review note(s) on the previous draft.`,
                  ]
                : []),
            ],
          }
        : {}),
    };
  },
});

export const demo = createDemo();
