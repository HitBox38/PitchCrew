import type { WritingGuide, WritingCorrection, CareerPlan } from './application-quality.ts';
import type { DeepReview, ReviewSubagent } from './deep-reviews.ts';
import type { WorkQueue, QueueSettings } from './work-queue.ts';
import type { UserInputRequest } from './user-input.ts';
import type {
  Conversation,
  ChatRequest,
  AgentMemory,
  ConversationSession,
} from './conversations.ts';
import type { ProfileMaintenanceProposal } from './profile-maintenance.ts';
import type { FormAssessment, SubmissionAttempt } from './submissions.ts';
import type { PipelineReview } from './pipeline-reviews.ts';
import type { Card } from './cards.ts';
import type { ChatMessage } from './chat.ts';
import type { ComputerApproval, BrowserSitePermission } from './computer.ts';
import type { Role, RoleProposal } from './roles.ts';
import type { AgentTask, Run } from './runs.ts';
import type { Routine } from './routines.ts';
import type { Skill, SkillProposal } from './skills.ts';
import type { Approval } from './workspace.ts';
import type { TrackingSignal, TrackingScan } from './tracking.ts';
import type { DelegationRound } from './delegation-rounds.ts';
export const decodeEvent = (raw: string): BoardEvent => {
  const event = JSON.parse(raw) as BoardEvent;
  if (
    event.version !== 1 &&
    event.version !== 2 &&
    event.version !== 3 &&
    event.version !== 4 &&
    event.version !== 5 &&
    event.version !== 6 &&
    event.version !== 7 &&
    event.version !== 8 &&
    event.version !== 9 &&
    event.version !== 10 &&
    event.version !== 11 &&
    event.version !== 12 &&
    event.version !== 13 &&
    event.version !== 14 &&
    event.version !== 15 &&
    event.version !== 16 &&
    event.version !== 17 &&
    event.version !== 18 &&
    event.version !== 19 &&
    event.version !== 20 &&
    event.version !== 21 &&
    event.version !== 22 &&
    event.version !== 23 &&
    event.version !== 24 &&
    event.version !== 25 &&
    event.version !== 26 &&
    event.version !== 27 &&
    event.version !== 28 &&
    event.version !== 29 &&
    event.version !== 30 &&
    event.version !== 31 &&
    event.version !== 32 &&
    event.version !== 33 &&
    event.version !== 34 &&
    event.version !== 35 &&
    event.version !== 36 &&
    event.version !== 37 &&
    event.version !== 38 &&
    event.version !== 39 &&
    event.version !== 40 &&
    event.version !== 41 &&
    event.version !== 42 &&
    event.version !== 43 &&
    event.version !== 44 &&
    event.version !== 45 &&
    event.version !== 46 &&
    event.version !== 47 &&
    event.version !== 48 &&
    event.version !== 49 &&
    event.version !== 50 &&
    event.version !== 51 &&
    event.version !== 52 &&
    event.version !== 53 &&
    event.version !== 54
  )
    throw new Error(`Unsupported event version: ${event.version}`);
  return event;
};

export interface BoardEvent {
  id: number;
  version:
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21
    | 22
    | 23
    | 24
    | 25
    | 26
    | 27
    | 28
    | 29
    | 30
    | 31
    | 32
    | 33
    | 34
    | 35
    | 36
    | 37
    | 38
    | 39
    | 40
    | 41
    | 42
    | 43
    | 44
    | 45
    | 46
    | 47
    | 48
    | 49
    | 50
    | 51
    | 52
    | 53
    | 54;
  kind:
    | 'writing_guide'
    | 'writing_correction'
    | 'career_plan'
    | 'work_queue'
    | 'queue_settings'
    | 'deep_review'
    | 'review_subagent'
    | 'user_input'
    | 'conversation_session'
    | 'conversation'
    | 'chat_request'
    | 'agent_memory'
    | 'pipeline_review'
    | 'card'
    | 'role'
    | 'run'
    | 'approval'
    | 'message'
    | 'proposal'
    | 'task'
    | 'routine'
    | 'tracking_signal'
    | 'tracking_scan'
    | 'skill'
    | 'skill_proposal'
    | 'computer_approval'
    | 'browser_site_permission'
    | 'profile_proposal'
    | 'form_assessment'
    | 'submission_attempt'
    | 'delegation_round';
  entityId: string;
  actor: string;
  message: string;
  data:
    | WritingGuide
    | WritingCorrection
    | CareerPlan
    | WorkQueue
    | QueueSettings
    | DeepReview
    | ReviewSubagent
    | UserInputRequest
    | ConversationSession
    | Conversation
    | ChatRequest
    | AgentMemory
    | PipelineReview
    | Card
    | Role
    | Run
    | Approval
    | ChatMessage
    | RoleProposal
    | AgentTask
    | Routine
    | TrackingSignal
    | TrackingScan
    | Skill
    | SkillProposal
    | ComputerApproval
    | BrowserSitePermission
    | ProfileMaintenanceProposal
    | FormAssessment
    | SubmissionAttempt
    | DelegationRound;
  createdAt: string;
}
/**
 * Version 54 records optional skill delivery on individual agent runs.
 * Version 53 records optional Writer skill delivery on cards with a saved packet.
 * Version 52 records optional choice group identity on inspected form controls.
 * Version 51 records support for next-step suggestions on the originating chat request.
 * Version 50 marks chat requests started from agent handoffs.
 * Version 49 adds optional next-step proposals and handoff receipts to conversations.
 * Version 48 adds the optional per-job PDF font setting and font verification findings.
 * Version 47 adds optional per-job PDF style and paper settings and the first Writer style offer.
 * Version 46 records whether a routine run or queued routine request started from the Run button.
 * Version 45 stores run `configuration.role` and `configuration.skills` and card `packet` and
 * `formAssessments` once in the board's `blobs` table, keyed by digest, and records a `{ blob }`
 * marker in their place (only on boards in the blob format; the board decodes markers in any
 * version). Card events in that format also carry `sourceRevision`.
 * Version 44 records the job status when a Writer workflow follow-up is queued.
 * Version 43 adds runtime usage-limit metadata to runs and limit pauses to queues.
 * Version 42 adds the optional personal application answer marker to user input requests.
 * Version 41 adds optional exact profile-edit confirmation data to saved user questions.
 * Version 40 adds optional tool kind, public detail and failure reason to run activity entries.
 * Version 39 adds the Accept edits, Auto and Full access browser modes and the mode that approved an
 * automatic browser action. Earlier versions remain readable.
 */
export const currentEventVersion = 54 as const;
