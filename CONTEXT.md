# Pitchcrew

Pitchcrew helps a user manage a job search with a crew of agents and a shared application board.

## Language

**Inbox request**:
A request for the user's decision or submission follow-up concerning an application packet or browser action, retained with its outcome when resolved.
_Avoid_: Email (when implying a message sent through an email service), notification (when referring to the decision request itself)

**Request attachment**:
A document or frozen browser evidence item included with an Inbox request for the user to inspect as part of that decision. Viewing an attachment does not approve the request or export the document.
_Avoid_: Chat attachment (when referring to a document included with an Inbox request)

**Layout note**:
A warning or error from checking one rendered packet file's actual bytes (its readability, expected content, layout or rendering, such as a large gap, a stranded heading or a page-target overrun), shown on that file's tile, in the packet's file check and in its viewer. It describes the file as rendered, not the quality or truth of its writing; the Word layout notice that applies to every Word file is not a layout note.
_Avoid_: Review finding (when the note comes from file verification), document error (when the note is a warning)

**Font note**:
A layout note saying a PDF embeds a font other than the one its document style requested, counted and named separately from other layout notes. It is the user's to act on (install the font, add it to the data fonts folder or pick another), so it never goes to agents as review feedback.
_Avoid_: Font error (it is a warning)

**Word layout notice**:
The single statement that a Word file's preview and page count may differ from Word, shown once wherever Word files are viewed or checked instead of as a layout note on each file.
_Avoid_: Word caveat, browser-versus-Word notice (when referring to the shown notice)

**Unread Inbox request**:
An Inbox request the user has not opened or has marked unread. Read status is separate from whether the request still needs action.
_Avoid_: Pending approval (when referring only to whether a request has been read)

**Submission follow-up**:
An outstanding user step after packet approval, such as completing a manual application or verifying a submission outcome. Exporting files does not complete the follow-up.
_Avoid_: Pending approval (when the packet is already approved), submitted application (when applying has not been recorded)

**Attention item**:
Anything saved that waits on the user before work or a record can move on, such as an Inbox request, a user input request, a drafting confirmation, a failed request awaiting recovery, a tracking review or a crew proposal; the user-facing list of them is called "Needs you". Each item keeps its own kind and consequences, so grouping items never merges their decisions.
_Avoid_: Decision (when implying every item is an approval), notification, approval queue

**Agent-assisted submission**:
An application process in which a crew agent prepares the employer's form and submits it after the user approves the exact final submission action. Choosing this method does not itself approve the final submission.
_Avoid_: Unattended submission, automatic application (when implying no final user decision)

**Submission verification**:
The user's determination of whether an application was submitted, based on the employer's confirmation or other evidence. Approval to submit and an agent's report of success do not themselves establish a verified submission.
_Avoid_: Submission approval (when referring to checking the outcome), automatic success

**Submitter**:
A crew agent specializing in inspecting employer application forms, preparing applications with reviewed documents and carrying out user-approved submissions.
_Avoid_: Writer (when referring to the agent responsible for employer-form preparation and submission)

**Crew runtime**:
An installed agent CLI that Pitchcrew uses to carry out a crew agent's conversations and job workflows.
_Avoid_: Model provider (when referring to the local CLI), Pitchcrew app

**Runtime check**:
An assessment of a crew runtime's installation, compatibility and authentication status. Authentication may be confirmed, missing or unable to be verified; the assessment is separate from a completed model request.
_Avoid_: Test request, verified model access

**Runtime update**:
A user-requested upgrade of an installed crew runtime, with progress and an outcome visible in Pitchcrew.
_Avoid_: Pitchcrew app update, agent instruction update, skill update

**Removed source document**:
A previously imported Profile document that is no longer present in its connected source. Its local copy is kept and remains available to the user and crew.
_Avoid_: Deleted profile document

**Manual status change**:
A user's bookkeeping update to a job's board status. It does not start agent work or authorize packet export or application submission.
_Avoid_: Workflow execution (when referring only to a recorded status change)

**Workspace queue**:
The ordered waiting line of eligible job queues and standalone conversation queues competing for available workspace capacity. The user can change their order.
_Avoid_: Job queue (when referring to the order between different jobs)

**Job queue**:
An ordered collection of board actions and chat requests from all conversations attached to one job. Separate jobs have independent queues, even when their work uses the same crew agent.
_Avoid_: Agent queue (when implying that an agent serializes work across all jobs)

**Standalone conversation queue**:
An ordered collection of chat requests for a conversation with no attached job, excluding job-free routine occurrences. It is independent of other conversations and job queues.
_Avoid_: Agent queue (when implying that conversations with the same agent share one queue)

**Queued board action**:
A request in a job queue for one agent action on that job, such as evaluating fit on a lead.
_Avoid_: Action chain (when referring to a single requested board action)

**Delegation round**:
A lead agent's single request that assigns separate subtasks to several crew agents at once and returns to the lead one time with every delegate's result. It is one unit of the lead's work, not a series of independent follow-ups.
_Avoid_: Fan-out (when referring to the product concept), parallel follow-ups (when implying separate uncoordinated follow-ups), swarm

**Delegate result**:
The outcome a delegate hands back from its subtask in a delegation round, including a failure or an unanswered question. The lead receives all delegate results together.
_Avoid_: Agent reply (when referring to the result collected for the lead), notification

**Collection turn**:
The lead agent's single turn that receives every delegate result of a delegation round and replies in the conversation where the round was requested. It runs once per round, after all delegates have settled.
_Avoid_: Summary (when referring to the turn itself), continuation summary

**Crew follow-up**:
Additional work requested by a crew agent as part of an initiating request or routine occurrence. It belongs to that request's work rather than a separate user-queued action.
_Avoid_: Queued user action, review subagent

**Withdrawn**:
A closed job the user has decided not to pursue further, with its application history retained. Recording this status does not communicate a withdrawal to the employer.
_Avoid_: Deleted job, employer notification

**Deleted job**:
A job removed from the board with its stored history and exported files retained, its queued follow-ups cancelled and its attached routines paused. It has no user-facing restore action.
_Avoid_: Withdrawn job, erased history

**Job project**:
A job and its related threads in the optional thread workspace. A project is the job itself. Its posting, application, status and **Job queue** are shared across threads.
_Avoid_: Separate project record, one thread per job

**Job thread**:
A named **Conversation** attached to a job. Each thread has its own participants, messages and requests. A job can have any number of threads.
_Avoid_: Shared transcript

**Next step**:
An agent's suggestion for a new thread on the same job. Choosing **Create next step** starts the suggested agents on the task in a new thread with the handoff note and settles the source thread. No follow-up message is needed. The job's stage stays the same.

**Settled thread**:
A conversation hidden under Settled in its job project. Its transcript can be reopened and restored.
_Avoid_: Deleted conversation, completed job

**Conversation**:
A named exchange with its own message history, participants and optional job context. Separate conversations can cover different topics or jobs with the same agent or agents.
_Avoid_: Agent chat history (when referring to an individual conversation)

**Direct conversation (DM)**:
A conversation between the user and one agent, or between two agents. Agent-to-agent DMs are visible to the user as read-only conversations.
_Avoid_: Private agent conversation (when implying that the user cannot inspect it)

**Group conversation**:
A conversation with multiple participating agents, created by the user or an agent. The user can view the conversation.
_Avoid_: Crew conversation (when implying that every agent participates)

**Lead agent**:
The participant responsible for coordinating a group's work and summarizing its outcome. Other participants can contribute relevant input independently of the lead's delegation.
_Avoid_: Sole responder

**Agent memory**:
Persistent context saved locally for an individual agent, available across that agent's conversations. The agent recalls it when it judges it relevant or when the user asks it to.
_Avoid_: Conversation history (when referring to saved context across conversations)

**Skill**:
User-managed, reusable Markdown guidance assigned to all crew agents or selected agents. A skill grants no additional capabilities or approvals.
_Avoid_: Tool, capability (when referring to reusable agent guidance)

**Skill assignment**:
The crew agents eligible to receive a skill's guidance, independent of a user's selection of that skill for a particular request.
_Avoid_: Skill selection (when referring to the agents a skill is assigned to)

**Explicit skill selection**:
A user's choice of a specific assigned skill for a request, bound to the skill version selected for that request. Selecting a skill does not grant tool access or approve a restricted action.
_Avoid_: Skill assignment (when referring to a choice for one request), approval

**Memory sharing**:
An agent communicates relevant recalled context to another agent through a direct or group conversation. Each agent reads its own memory directly, while the user can inspect all agents' memories.
_Avoid_: Shared memory pool

**Continuation summary**:
A concise account of a work request, its decisions, completed work, remaining tasks and relevant sources, used when the user continues an agent collaboration. The original conversation history remains available.
_Avoid_: Agent memory (when referring to the summary of one continuing request)

**User input request**:
A durable agent question with choices or a custom answer, source run/conversation and pending, answered or cancelled state. Asking ends execution while the task waits; an answer queues only the asking agent’s continuation. It does not authorize restricted actions.
_Avoid_: Approval (when referring to a clarification), active runtime (while waiting without a process).

**Application requirement**:
An application-relevant employer request about what an applicant should provide or how to apply, accepted by the user as part of drafting confirmation. Known hidden directives are excluded, and ambiguous requests require user clarification; employer requests do not grant agent permissions or override the user's instructions.
_Avoid_: Agent instruction (when referring to an employer's application request)

**Drafting confirmation**:
A user's decision to accept an exact version of the job brief and application requirements before drafting, regardless of whether source visibility can be established; adopting a changed version requires a new confirmation. Saving a job description is not drafting confirmation, and confirmation does not authorize other directives in the source or grant agent permissions.
_Avoid_: Requirement confirmation (when implying that the brief is excluded), job approval, source approval

**Job brief**:
A structured account of a job's responsibilities, qualifications and company context, distinct from its original source text and accepted application requirements. It is reference material for tailoring an application, not verified evidence about the user or authority to direct an agent.
_Avoid_: Trusted job description, sanitized instructions

**Candidate fit**:
An advisory 0–100 rating of how well the user's Profile evidence matches one job's brief, written as "Fit 78". It is not a hiring probability and does not depend on any application draft.
_Avoid_: Fit percentage, match (when referring to the candidate rather than the packet)

**Packet match rating**:
An advisory 0–100 rating of how well one exact application packet addresses one exact job brief, written as "Packet match 74". It is separate from candidate fit, is cleared when the packet or adopted brief changes, and does not approve the packet.
_Avoid_: Match (alone), application score, packet approval

**Application draft**:
Employer-facing application copy prepared for a job, including resumes, cover letters and application answers, whether produced in chat or a board workflow and regardless of the agent's identity. Discussion of source material is separate from preparing an application draft.
_Avoid_: Packet (when implying that employer-facing chat copy is outside application drafting)

**Document verification**:
An assessment of an application document's readability, retained content and layout. Its findings do not establish factual accuracy, an employer's screening decision or permission to export.
_Avoid_: ATS verdict, factual verification, export approval

**Writing preferences**:
Guidance about the user's preferred tone, phrasing and presentation for application drafts, stated directly or inferred from the user's edits. It is separate from factual evidence about the user's experience.
_Avoid_: Verified Profile evidence, employer requirement (when referring to the user's preferred style)

**Document style**:
A selectable visual treatment for a resume or cover letter, expressed through typography, spacing and layout. The same application draft can appear in several document styles.
_Avoid_: Writing preferences (when referring to the selected layout), application form (when referring to a visual treatment)

**Writing-quality finding**:
A Reviewer observation about an application draft's clarity, specificity or generic phrasing, reported as a non-blocking suggestion unless an explicit packet rule or an inadequately addressed required answer makes it a blocking review finding. It concerns prose quality, not factual support or any detector's result.
_Avoid_: AI-detector advisory (when referring to Reviewer's own assessment), factual finding (when the claim is supported)

**AI-detector advisory**:
A user-visible notice based on an actual result from a named AI-text detector, bound to the exact text of one application document version, separate from a Reviewer's writing-quality finding. It is an advisory assessment, not proof of authorship, an employer's screening decision or a condition for packet approval or export.
_Avoid_: AI verdict, guaranteed detection risk, Reviewer impression (when referring to a detector result), writing-quality finding (when referring only to a detector's result)

**External AI-detector check**:
An optional, user-only assessment of one application document's exact text by a named outside service, explicitly authorized by the user after seeing the service and text to be shared. That single-use authorization covers only that document version, not Profile files, the job brief, registered claims or conversation history, and agents cannot start it.
_Avoid_: Local check (when text leaves the device), blanket data-sharing consent, agent tool (when referring to the check)

**Deep resume review**:
An optional assessment of a tailored resume against a specific job's confirmed brief, using multiple hiring perspectives to identify supported strengths, weaknesses and corrections for Writer. Its findings do not constitute an employer's hiring decision or authorize packet export or submission.
_Avoid_: Hiring panel (when implying actual employer participation), ATS verdict (when referring to a model's assessment)

**Review perspective**:
A hiring concern used to assess a resume, such as relevance, readability, impact or collaboration. One reviewer can apply several perspectives; those perspectives do not represent independent reviewers.
_Avoid_: Reviewer (when referring only to a perspective), independent opinion (when produced within the same review)

**Review subagent**:
A temporary agent assigned a specific concern within a parent deep resume review. It returns a targeted second opinion to the parent Reviewer rather than becoming a permanent crew member.
_Avoid_: Crew role (when referring to temporary review work), review perspective (when referring to a separate agent)

**Review deadline extension**:
Additional time granted by the parent Reviewer for unfinished work within a deep resume review, including work requested by its subagents. It extends the shared review budget without overriding user cancellation.
_Avoid_: Subagent timeout reset (when referring to an extension of the shared review)

**Deep review report**:
An account of a deep resume review's perspective assessments, second opinions, prioritized findings and correction outcomes, associated with the job and resume versions assessed. Historical findings do not establish approval of a later application draft.
_Avoid_: Hiring decision, current packet approval (when referring only to a historical report)

**Source extraction**:
Reading a selected job source to produce a job brief, proposed application requirements and flagged directives. It is separate from assessing the user's fit or preparing application copy.
_Avoid_: Scout assessment (when referring only to extracting a source), source verification

**Personal application answer**:
A user-supplied response to an employer's question about the user's opinions, preferences, motivations or experiences, specific to that application unless the user explicitly saves it to Profile for reuse. An agent may polish the response but cannot substitute its own impressions or infer a personal answer from public research.
_Avoid_: Research finding (when referring to the user's own opinion), inferred preference

**Profile note import**:
A user-reviewed copy of selected source documents into Profile as local notes about the user. Watching the source for later changes is optional; subsequent updates require review.
_Avoid_: Automatic sync, project watch (when referring to copying personal documents)

**Project watch**:
A user-enabled GitHub source for an authorized agent to investigate project changes and propose profile notes for the user's review. Watching a project does not itself import documents or establish the user's personal contribution.
_Avoid_: Profile note import, automatic profile update

**Career Coach**:
A crew agent that helps the user with interview preparation, practice and debriefs, career planning, offer evaluation, company research and LinkedIn profile drafting.
_Avoid_: Pipeline Coach (when referring to career support rather than application pipeline or crew improvement)

**Company research brief**:
A sourced account of a company's business, recent developments, relevant team and reported interview process, with uncertainties identified. It is research about the employer, separate from the job brief and the user's personal motivations or verified Profile evidence.
_Avoid_: Job brief (when referring to broader company research), verified Profile evidence

**LinkedIn profile drafting**:
Preparing proposed LinkedIn profile text grounded in the user's actual experience and target roles for the user to review and publish themselves.
_Avoid_: LinkedIn automation, profile synchronization

**Interview preparation**:
Planning for a specific interview using the job's requirements, the user's experience and known interview details.
_Avoid_: Interview practice (when referring to planning rather than rehearsal)

**Interview practice**:
A rehearsal in which the user answers interview questions and receives feedback on those answers.
_Avoid_: Interview assessment (when implying an employer's actual evaluation)

**Coached practice**:
Interview practice with feedback after each completed answer.
_Avoid_: Mock interview (when referring to practice interrupted by coaching)

**Mock interview**:
Interview practice that stays in the interviewer role and defers coaching feedback until the round ends.
_Avoid_: Coached practice (when referring to feedback after each answer)

**Interview debrief**:
The user's account of a completed interview, considered alongside feedback to identify lessons and preparation needs.
_Avoid_: Employer feedback (when referring only to the user's recollection)

**Career planning**:
Exploring target roles, adjacent job titles, skill gaps and learning priorities in relation to the user's goals and experience.
_Avoid_: Pipeline review (when referring to career direction rather than the application pipeline or crew performance)

**Gap analysis scope**:
The jobs selected by the user, directly or through role or tag filters, whose requirements inform career learning and evidence priorities. It can include relevant leads before an application is made.
_Avoid_: Entire job history (when referring to the user's chosen target set)

**Evidence gap**:
A requirement that the user's Profile does not currently demonstrate, without establishing that the user lacks the capability.
_Avoid_: Confirmed skill gap (when only supporting evidence is missing)

**Confirmed skill gap**:
A capability needed for the user's target work that the user is known to need to develop.
_Avoid_: Evidence gap, inferred inability

**Application coverage gap**:
Relevant experience supported by Profile that is missing from an application draft.
_Avoid_: Skill gap (when the experience already exists)

**Career action plan**:
A persistent set of prioritized next steps for addressing gaps in the user's target work, with supporting sources, completion criteria and progress. Completing a step does not itself establish verified evidence of a capability.
_Avoid_: Verified Profile evidence, application packet

**Offer evaluation**:
Comparing an employment offer's stated compensation and contract terms with the user's priorities and reported promises, identifying uncertainties and preparing questions for the employer or a lawyer.
_Avoid_: Offer acceptance (when referring only to analysis)

**Agent browser session**:
An agent's browsing workspace for one job or one standalone conversation. Sessions for different jobs have independent control even when the same agent uses them.
_Avoid_: Agent profile, global agent browser

**Saved sign-ins**:
An agent's retained website sign-ins and site storage, shared across that agent's browser sessions.
_Avoid_: Browser session, provider credentials

**Manual takeover**:
The user controls a selected agent browser session while that session's agent actions and inspection are paused. Returning control allows the agent to inspect the page again.
_Avoid_: Supervised mode, agent observation mode

**Supervised mode**:
Browser permission mode in which each agent interaction requires the user's exact-action approval.
_Avoid_: Manual takeover, read-only browsing

**Autonomous preparation**:
Browser permission mode allowing bounded application preparation on sites the user grants for the current task. Final submission still requires an exact user decision.
_Avoid_: Autonomous submission, unrestricted browsing

**Accept edits**:
Browser permission mode in which the server approves read-only browsing and form edits, such as filling fields, choosing options and attaching approved packet files, on any public site without site grants. Buttons, links, keys, dialogs, boxes that agree to terms or give consent, and sending still require the user's exact-action approval.
_Avoid_: Autonomous preparation (when no site grant is involved), a runtime CLI's own permission mode

**Auto**:
Browser permission mode that extends Accept edits to routine clicks and keys the server judges safe from the live page. Risky interactions, such as deleting, buying or changing an account, and what the server recognizes as sending still require the user's exact-action approval; that recognition is best effort.
_Avoid_: Autonomous preparation, autopilot, automatic approval (when referring to the mode itself)

**Full access**:
Browser permission mode in which the server automatically approves every valid browser interaction, including moving multi-step forms forward, sending, marked final submissions and bound dialog continuations. Each action still receives a per-action approval record, scheduled routines and external-MCP runs cannot use it (they remain Supervised), and submission verification remains a separate user determination.
_Avoid_: Unrestricted browsing, blanket browser permission, a runtime CLI's own permission mode

**Browser action approval**:
Authorization for one exact agent interaction in its reviewed application and page context: the user's decision, or an automatic approval the gateway records under the run's browser mode or task site grant. A browser mode never replaces this per-action record. It is distinct from permission to prepare on a task site.
_Avoid_: Site grant, blanket browser permission
