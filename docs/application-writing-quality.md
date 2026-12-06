# Application writing quality & detector philosophy

Irreducible product boundaries for writing guidance and optional AI-text detectors (schemas and integrations live in `packages/core/src/detectors.ts` and `packages/orchestrator/src/detectors/`).

- **Detectors are strictly optional and advisory:** BYOK AI-text detectors never block packet approval, export, or submission.
- **Excluded from resumes:** Run detector checks only on prose documents (cover letters, essays, answers), never on structured resumes where terse bullet syntax produces false positives.
- **Detectors never teach preferences:** Detector scores must never automatically rewrite user writing preferences or inject anti-detector tricks into style guides. Optimize for truthful, evidence-backed human prose grounded in the user's Profile.
