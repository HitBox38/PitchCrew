# Group independent threads by job in the optional workspace

## Thread identity

Each job is a project. The job record already owns the posting, application and queue. Each conversation is a thread with its own participants, draft, history, browser session and requests. A job can have zero or more threads. No records are combined or copied to group them.

Opening the job uses its highest-ranked request owner, then active work, then an open application conversation, then a pinned or recently active writable thread. A thread link always opens that exact conversation. Read-only crew history and isolated application work retain their existing boundaries. Settled threads appear under a closed disclosure and remain searchable.

The plus beside a job starts an independent draft even if other threads exist. The user can choose the name, participants and lead before sending. A draft started on a previously empty job remains recoverable if crew work arrives first. Opening a draft never queues work. Pin, snooze and settle on a job affect only the job's placement on this device.

## Agent handoff

The thread workspace opts in to suggestions on each job message. Classic chats omit this capability, so their turns receive no suggestion prompt and cannot save unsolicited proposals. The daemon keeps this choice with the queued request. An accepted handoff can suggest a further step. The initial agent-authored task and its follow-ups always use Supervised browsing. A separate user message uses the conversation's configured mode.

An agent finishing an ordinary direct or group job conversation can suggest a task title, participants with a lead, and a short note. Replies to the same group request share one suggestion. The lead takes priority, followed by participant order. A new user message supersedes the proposal. The workspace shows the proposal after work in that thread finishes. Only the user can accept it, using **Create next step**.

The daemon checks the current proposal and roles, creates a separate conversation for the same job, records the agent's note, queues one request for the suggested agents and archives only the source in one transaction. The originating thread and message IDs identify a retry. The job queue starts the task automatically after commit, respecting pauses and available slots. No transcript, browser session, runtime override or permission carries over. The task and note remain agent-authored. Accepting a step grants no approval for a profile edit or outward action and leaves the job stage unchanged.

## Sidebar and navigation

Jobs are the default list. Active lists unpinned requests in Needs you order, then queued work in the workspace waiting order, then other jobs by recent activity. A browser run waiting for approval is shown as blocked while its slot stays occupied. Other agents in its queue can keep working. Each job emphasizes its company and keeps the role and stage visible, so roles with the same title are easy to distinguish. Search and the Chats filter reveal standalone conversations and crew history. Manage jobs expands the thread list for bulk actions. The sidebar switches to stage counts and activity filters, which move above the list in narrow windows. The workspace queue starts with the waiting order. Blocked queues link to their requests in Needs you. Run details expand in place.

Settings groups Profile, Skills, Routines and Insights under Workspace. The three layout controls map T3 Code's details, drawer and right panel to a job summary, a scoped queue and job tools. The summary links to the posting and the next step for the current job stage. Following either link opens the relevant tool without starting any work. In small windows the same Thread details control opens the summary above the conversation. The first page retains the job's creation marker after the first message. As in stable T3 Code, a device setting can turn off the separate Working group while retaining progress on each row. The Workspace menu opens Manage jobs, Crew, the cross-job queue, Activity and new standalone chats. The filter menu only changes which threads are visible. Only the workspace queue orders jobs.

## Requests and approvals

An open thread shows a pending question once in its composer. The composer and Needs you share an answer form. The workspace has one ranked list for all pending decisions. Older decision links open that exact request in Needs you, a running job or its history. Selecting an option leaves it editable until Answer and continue. Job tools links back to the chat that owns the question. A browser approval opens in the same dock when it leads the thread's ranked requests and the browser is closed. The dock shows the exact action, requester, estimated deadline and decision controls. Details scrolls the captured page and evidence separately so the action stays next to its decision controls. Upload details start open. A final submission has no decision shortcut here.

## Shortcuts

The four workspace shortcuts lead to Needs you, Manage jobs, Crew and Profile in Settings. Ctrl or Command with N starts a standalone conversation. Adding Shift opens the job form. N by itself also opens the form outside text entry and menus. Ctrl or Command with J opens the current queue, or the workspace queue if there is no thread. Since last visit inside Needs you holds the notifications and decision history. It keeps unread notifications separate from ranked requests. On phones, the conversation menu contains Thread details and the queue drawer. When Job tools covers the lane, the queue shortcut opens the workspace waiting line.
