import type { Packet } from '@pitchcrew/core';

const identity = `# Elena Márquez

**Senior Frontend Engineer**

Toronto, ON · [elena.marquez@example.com](mailto:elena.marquez@example.com) · [+1 416 555 0142](tel:+14165550142)`;

// The same fictional source is rendered in both styles, with the same link labels and content.
export const documentStyleSample: Packet = {
  resume: `${identity}

## Summary
Frontend engineer with eight years of experience building operations tools. I lead React migrations and make complex workflows easier to use with a keyboard, under load, and on slower connections.

## Experience
### Senior Frontend Engineer \\hfill Juniper Dispatch · 2022–Present
- Rebuilt the dispatch queue around incremental updates. The median time to see a vehicle assignment fell from 4.8 to 2.1 seconds.
- Worked with dispatchers to redesign exception triage. Kept keyboard focus and unsaved notes in place while new alerts arrived.
- Led a TypeScript migration across three applications and trained four engineers to maintain the shared components.

### Frontend Engineer \\hfill Signal Grove · 2019–2022
- Built a component library used by four product teams. Added keyboard behavior and accessibility checks for forms, dialogs, and menus.
- Reduced the initial bundle for the reporting tool by 31% by deferring chart modules.

### Web Developer \\hfill Harbourline Studio · 2017–2019
- Built accessible public websites for local cultural organizations, including event registration and open hours.

## Skills
React, TypeScript, CSS, Playwright, accessibility, performance profiling, realtime interfaces

## Education
BSc, Computer Science · Lakebridge College · 2017`,
  coverLetter: `${identity}

Hiring team, Bellwether Transit

Dear Bellwether Transit hiring team,

At Juniper Dispatch, I watched a dispatcher lose her place in the exception queue every time a new alert appeared. We fixed the focus and selection behavior, then rebuilt how updates arrived. Her team could finish the task in front of them, and the median time to see a new assignment dropped from 4.8 seconds to 2.1.

That experience drew me to the Senior Frontend Engineer role on your operations team. I’d bring the same approach to your routing tools. I’d start by watching how dispatchers handle delays, find where the interface costs them time, and test the smallest change that solves the problem.

I’ve also led a TypeScript migration across three applications and helped four engineers take ownership of the shared components. I’d be glad to talk through how we kept that work moving while the team continued to ship.

Elena Márquez`,
  formAnswers: '',
  note: '',
  claims: [],
};
