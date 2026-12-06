# Packet exports

When you request export approval, Pitchcrew can render the resume and cover letter as PDF and DOCX files. Those files, and their Markdown copies, are named from the full name in the resume's first heading: `Ada_Lovelace_CV.pdf` and `Ada_Lovelace_Cover_Letter.md`. Spaces become underscores. A resume with no usable heading keeps `resume` and `cover_letter`. Form answers, the note and claims stay `form_answers.md`, `note.md` and `claims.json`. Downloads and the file an employer form receives use these names. Agent tools still choose `resume.pdf` or `cover_letter.md`; the server maps that id to the named file. A folder exported before this naming still matches, and an upload from it sends the named file. Approval requires user-confirmed application context and a packet review bound to that context and exact packet bytes. Existing packets need these checks before another export or managed browser submission. Approval freezes the exact bytes and their SHA-256 manifest. Export, upload and preview all use those frozen bytes. The daemon loads PDF, DOCX and font-rendering engines only when rendering, checking layout or counting a frozen PDF’s pages; ordinary startup and snapshots without documents do not initialize them.

## Inbox review and submission

Inbox presents each frozen file as an attachment with a read-only viewer. Packet approval covers the whole packet. It does not export or start application work. Choose **Export to apply myself** to export and open the manual follow-up, or **Let an agent submit** to choose an agent (Submitter by default) and explicitly start preparation. Both paths export the same approved files before continuing; individual downloads then become available. See [Inbox redesign](inbox-redesign.md) for the complete flow.

A failed export stays on the request for retry. Recovery of an already-consumed approval is limited to its unfinished export, rechecks the current reviewed packet and normal export gates, and writes to one stable directory for that approval. An already-completed matching directory can be recovered after a persistence interruption. Reusing an existing export checks the complete filenames and exact bytes. Changed files require a fresh approval; recovery never grants another application submission.

`pitchcrew_read_job` returns `card.currentExportApproval` with the ID and status for a matching `pending` or `export_incomplete` request. Both `pitchcrew_read_job` and the attached agent's ordinary `pitchcrew_get_card` return the ID, packet digest, confirmed context revision, approval time and status for matching `approved` or `exported` requests. Rejected and stale approvals return `null`. The attached agent's `pitchcrew_get_card` also returns `null` for pending and incomplete requests. Submitter uses the ID to export an approved packet or to identify the exported packet in an upload or final submission request. The final browser action still requires its own exact-action approval under the run's browser mode.

In an ordinary job chat, the Reviewer can call `pitchcrew_request_export_approval` without formats to check the current request. For a reviewed job in Agreed or Awaiting approval, passing `formats` (`pdf`, `docx`, both, or an empty array for Markdown only) and an optional layout creates a pending request in Decisions or returns the matching request. An `export_incomplete` status identifies the already-approved request to retry if export stops. The same file verification applies as when you request it from the job. Only you can approve the export.

Submitter reads the ID from the live job record. If the field is `null`, it directs the user to the packet review in Pitchcrew. The question tool redirects requests for pasted export approval IDs to the job record.

Crew handoffs and delegated tasks for Submitter require a current approved or exported packet. A user pause blocks new handoffs. Dispatch cancels a queued follow-up if its export approval is missing or stale. References to `@submitter` in agent replies are informational. Users can launch pre-draft inspection from the job's form inspection control.

Source and brief revisions send a job awaiting approval back to Changes requested in the same transaction that invalidates its review and unused approvals. An inspection that finds a different form URL or control structure makes the approval unavailable immediately. Saving a brief that adopts the new requirements moves the job back for review. The packet and any completed exports remain available. Existing stale records return no current approval on read. Saving their brief also sends them back to Changes requested if the packet lacks review evidence for that revision.

A legacy brief confirmed against a form without any usable application controls needs a successful inspection or an explicit manual-check choice, then fresh brief confirmation and packet review before the next approval or export.

## Opening saved files

The job sheet offers **Open packet folder** beside the posting control when `packets/<card id>/` in the data folder contains saved files. Draft versions and approved exports live in that directory. The action opens it in the system file manager. A file manager that fails immediately is reported on the sheet; Explorer on Windows counts as opened once it starts, because it exits with an error code after a successful open. Unfinished staging directories do not count, and the request never accepts a path.

## Verification before approval

Each requested PDF/DOCX is checked from its actual bytes before it reaches
Inbox. Unreadable files, empty text and missing expected content block that file;
an essential extraction failure or timeout also blocks it until a successful
retry. Valid alternative files can still proceed, so DOCX remains usable when
PDF fonts/scripts are unsupported. If every requested file fails, the approval
request returns the findings instead of creating an unusable approval.

Inbox shows per-file findings, with page numbers where available. Large gaps,
possible stranded headings, unusual extraction order and page-target overruns
are warnings. An unavailable advisory check warns that layout was not checked.
DOCX text is verified, but final Word layout is not; its page count is an estimate.

PDF verification and attachment text extraction share a local-only PDF.js
configuration. Standard-font paths use forward slashes, including the trailing
slash required by PDF.js on Windows; fonts still load from the installed package.

Content retention compares normalized character counts against the expected
visible text, tolerating wrapping, Unicode compatibility glyphs and bidi ordering.
It detects omissions but cannot prove sentence order or compatibility with every
ATS. Factual review and exact user export approval remain separate checks.

Drafting and review can make one automatic Writer formatting correction followed
by independent Reviewer recheck, within the original time budget. Renderer and
font failures are reported directly. Remaining warnings stay advisory; essential
failures block only the affected files. Final export checks the frozen bytes again
and rechecks current permissions, Profile and packet rules before consuming approval.
See [application process quality](application-process-quality.md) for check limits,
source isolation and writing preferences.

## Layouts

**Formatted** is the default. It reads the Markdown and lays it out as a one-column document:

- The resume uses US Letter, 0.35 inch margins, 10 point body text and 12 point lines. Level 2 headings get a thin rule.
- The cover letter uses 1 inch margins and 11 point body text.
- Headings go from level 1 to 4. Levels 5 and 6 render as level 4.
- Bold, italic and bold italic text. Bullet lists, numbered lists and nested lists, all with hanging indents.
- Links print in blue. PDFs get clickable link annotations and DOCX files get Word hyperlinks.
- Horizontal rules, hard line breaks and pandoc-style `--` and `---` dashes.

**Plain text** prints the Markdown literally, syntax included, in Helvetica. It is the layout every export used before formatted layouts existed. For the same packet, plain PDF bytes match those earlier exports exactly.

Writer prompts ask for standard Markdown in new drafts and revisions, including converting LaTeX from source notes or earlier drafts to readable Markdown or plain text.

## What the parser accepts

Pandoc resumes often carry settings for another renderer, so the parser removes them:

- YAML frontmatter at the top of the file is ignored. Its title and other values are not printed.
- Raw LaTeX layout commands such as `\vspace{-8pt}`, `\pagestyle{empty}` and `\raggedright` are removed with their arguments. A line made only of these commands disappears.
- `\textbf{}`, `\emph{}`, `\href{}{}` and `\url{}` become bold, italic and links. `\section{}` becomes a heading. `\hfill` pushes the rest of the line to the right margin, which suits dates. Other unknown commands disappear, but the words in their braces stay.
- `{=latex}` fenced blocks are read as the same raw LaTeX.

Pitchcrew never executes HTML and never fetches URLs. HTML tags stay visible as text, except `<br>`, which becomes a line break. Images print their alternative text. A link target can be an `http`, `https`, `mailto` or `tel` URL, a bare domain or an email address. Other targets print their text without a link. Bare web addresses and email addresses in text become links too.

## Fonts and characters

Formatted PDFs embed subsets of Liberation Sans, which has the same metrics as Arial. The font files come from `pdfjs-dist`, which the UI already bundles for previews. Liberation Sans uses the GPL v2 with a font exception, so documents can embed it without changing their own terms. It covers Latin, Greek, Cyrillic, curly quotes, dashes and common symbols. Text is normalized to composed Unicode before layout.

Characters Liberation Sans lacks get a fallback font, one character at a time. Latin letters, digits, spaces and punctuation always stay in Liberation Sans, so a mixed line keeps one look.

| Script                            | Where the font comes from                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| Hebrew                            | Bundled Noto Sans Hebrew, regular and bold (SIL Open Font License, in `packages/packet/fonts`) |
| Japanese, Chinese, Korean         | An installed font, found when the export needs it                                              |
| Arabic, Indic and similar scripts | Not supported in PDF; use DOCX                                                                 |

### Installed fonts

Pitchcrew reads font files directly. It never downloads fonts and never runs another program to find them. It looks in this order:

1. Files or folders named in `PITCHCREW_FONTS`, separated like `PATH`. The daemon must be started with it, so the background service does not see a value set only in your shell.
2. The `fonts` folder in the Pitchcrew data folder, such as `~/.pitchcrew/fonts`. This works for every way of starting Pitchcrew, including the background service.
3. Common Japanese, Chinese and Korean fonts in the system font folders:
   - Windows `%WINDIR%\Fonts` and per-user fonts: Yu Gothic, Meiryo, MS Gothic, Microsoft YaHei, Microsoft JhengHei, Malgun Gothic.
   - macOS `/System/Library/Fonts`, `/Library/Fonts` and `~/Library/Fonts`: Hiragino Sans, Hiragino Sans GB, PingFang, Apple SD Gothic Neo, Arial Unicode.
   - Linux `~/.local/share/fonts`, `~/.fonts`, `/usr/local/share/fonts` and `/usr/share/fonts`: Noto Sans CJK, Noto Sans JP, Source Han Sans, IPA, Takao, VL Gothic, WenQuanYi, Nanum Gothic, Droid Sans Fallback.

Japanese fonts come first, so Han characters shared with Chinese take Japanese forms. The first font that has a character wins. Bold text uses the bold face of the same family when one exists, such as `YuGothB.ttc` or a bold face in the same collection. TrueType (`.ttf`), OpenType (`.otf`) and collections (`.ttc`, `.otc`) work. Variable fonts and bitmap-only color fonts are skipped.

To add a font, copy its file into the `fonts` folder of the data folder and request export approval again. On Linux you can also install a package such as `fonts-noto-cjk`. Use a font whose license allows embedding; the PDF carries a subset of it.

### Right-to-left text

Hebrew paragraphs run right to left. Pitchcrew applies the Unicode bidirectional algorithm to each paragraph, wraps lines in reading order and then reorders each line for display, so English words, numbers and punctuation inside Hebrew land where a browser or Word puts them. A paragraph, heading or list item takes its direction from its first letter. Right-to-left paragraphs are right-aligned, list markers sit on the right with mirrored indents, and a `\hfill` date moves to the left edge. Brackets are mirrored. Links and bold text keep working. Hebrew points are placed with the font's horizontal offsets; their height is the font's default. Hebrew has no italic face, so italic Hebrew prints upright.

Directional marks such as U+200E and U+200F are respected and not printed. Directional isolates keep embedded text separate; their contents do not determine the surrounding paragraph's direction.

### Characters PDF cannot show

PDF export stops with an error that names the first character no available font has, such as `"日" (U+65E5)`. For Japanese, Chinese and Korean characters the error says to install a font. Arabic, Persian, Urdu, Hindi and other scripts whose letters join, combine or reorder also stop with an error that names the character. fontkit can shape them, but the PDF text map would not survive copying or resume parsers, because fonts such as Noto Sans Arabic share one glyph between several letters. DOCX keeps every character.

### DOCX

DOCX names Arial and leaves layout to Word. Right-to-left paragraphs get `w:bidi`, which also mirrors indents and list numbers in Word. Runs the bidirectional algorithm resolves right to left get `w:rtl` and a Hebrew or Arabic language tag; English words inside stay left to right. Japanese, Chinese and Korean runs get an East Asian font hint with Yu Gothic, Microsoft YaHei or Malgun Gothic, chosen from the kana or Hangul in the document, and a matching language tag.

## Page counts

Pitchcrew counts pages from the frozen bytes, so approvals made before this feature also show counts. PDF counts are exact. A formatted DOCX stores the page count of the matching formatted PDF layout in `docProps/app.xml`. Word may lay it out differently and rewrites that value when it saves. Plain text DOCX files have no count.

The resume target is one page. Inbox shows each document's page count and a warning when a resume runs longer. `pitchcrew_lint_packet` also reports formatted page counts and layout warnings so Writer and Reviewer can shorten the resume before review. The warning does not block approval, because some resumes are meant to be longer.

Targeted deep-review children lint only their supplied resume. Their lint result identifies `scope: "resume"`, omits hidden-document verification reports and sets `layout.coverLetterPages` to `null`. It does not render or certify the hidden cover letter. Full-packet lint, final review and approval-gated export retain the complete document checks.

## Deterministic output

The same packet and layout always produce the same bytes, given the same available fonts. PDFs use fixed metadata dates and fixed font subset names, and they do not replace ligatures, so extracted text matches the source words. Bundled fonts have fixed subset tags. Installed fonts are tagged by order of first use and named by their PostScript name, such as `PCRXAA+YuGothic-Regular`, so the PDF records which font was used without recording a file path. Approvals freeze the bytes, so installing or removing a font later does not change an approved document. DOCX files get fixed document dates, ordered hyperlink IDs and a ZIP writer with fixed timestamps.

## Contributor rules

**Packet.** Versioned export files named `{Name}_CV` and `{Name}_Cover_Letter` from the resume's first heading, or `resume` and `cover_letter` when that heading is missing, plus form_answers.md, note.md and claims.json. Stored artifact ids stay `resume.pdf` and `cover_letter.pdf`. The job post is stored on its card. Users select Markdown, PDF and/or DOCX and a layout before requesting export approval. The default Formatted layout parses Markdown into a small document model (headings 1-4, paragraphs, bold/italic, bullet/numbered lists, links, rules, line breaks) and renders a one-column resume or cover letter template: PDF through pdf-lib with embedded Liberation Sans subsets from pdfjs-dist and URI link annotations, DOCX with Word heading styles, numbering and hyperlinks. PDF picks a font per character: Liberation Sans, then bundled Noto Sans Hebrew (OFL, `packages/packet/fonts`), then installed fonts read directly with fontkit from `PITCHCREW_FONTS`, the data folder's `fonts` folder and known Japanese/Chinese/Korean system fonts (an injectable `FontSearch`; tests use fixture fonts). Paragraphs follow the Unicode bidirectional algorithm (bidi-js): lines wrap in logical order and reorder for display, and right-to-left paragraphs align right with mirrored list indents. Arabic and Indic scripts stay DOCX only. DOCX marks right-to-left paragraphs and runs (`w:bidi`, `w:rtl`) and East Asian runs (font hint and language). It ignores YAML frontmatter and strips raw LaTeX layout commands without printing them. Plain text keeps the original literal Helvetica rendering; its PDF bytes match earlier exports. Neither layout fetches links, executes markup or silently drops words: HTML stays visible text and PDF names the first character no available font can show, with the kind of font to install; DOCX preserves Unicode. Identical input and available fonts give identical bytes (fixed dates, subset names, hyperlink IDs and ZIP timestamps). Page counts in `artifactPages` come from frozen bytes and are keyed by artifact digest. Workspace snapshots include counts for pending and approved packets, and opening a settled approval retrieves its counts with its files. The formatted DOCX stores the matching PDF layout's count in `docProps/app.xml`. Decisions and `pitchcrew_lint_packet` warn, without blocking, when the resume exceeds its one-page target. See [docs/packet-exports.md](packet-exports.md). Frozen artifact bytes and SHA-256 manifest are reviewed, exported and uploaded through the existing gates. The lazy PDF.js preview renders every page from those bytes using only bundled worker/font resources, with cancellation and visible errors; no native PDF plugin or remote asset loading is needed. The lazy DOCX preview renders those exact bytes with docx-preview in a sandboxed iframe, with scripts, navigation links and remote resources disabled. Embedded images use data URLs; embedded fonts and HTML chunks are disabled. Closing or replacing a document discards unfinished renders; loading and errors are visible. Browser layout can differ from Word and the complete literal source text remains available.
