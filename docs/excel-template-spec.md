# Algobatch Excel contract v1

[Blank template](algobatch-template.xlsx) · [Worked example](algobatch-sample.xlsx)

These column names are the proposed v1 import contract. The sample uses fictional content and placeholder dropdown values. Validate against the live organization before writing. The sample demonstrates the format and is separate from the 127-question pilot.

## Getting started

1. Download a copy. Keep the four worksheet names and row 3 headers. Paste values from row 4 down. Row 1 identifies the format and row 2 gives instructions. Blank rows are ignored.
2. Fill Modules first. Assign a short unique Ref such as BA1. Copy it to every associated question. Changing a module name leaves the Ref intact.
3. For an assessment, fill Assessment and arrange Modules in intended order. For modules only, leave Assessment empty. For library-only assembly use the app directly.
4. Save as .xlsx. Review import errors, edit and download a corrected copy. Local corrections never overwrite the source.

Headers and option letters stay stable across interface languages. Dropdowns are conveniences. Validate pasted data even when Excel accepts it. Reject formulas in input cells and export recruiter text as literal strings. Preserve leading whitespace and line breaks in content. Ignore only entirely empty rows. Ignore styling beyond the last value.

## Assessment

At most one populated row. A blank sheet selects module-only import by default. The wizard may add assessment details later.

| Field | Rule |
| --- | --- |
| Title | Required before assembly |
| Deadline | Optional Excel date or YYYY-MM-DD. Corrected copies preserve Excel dates with times as local ISO text (for example, 2028-02-29T12:30:00.000). A time alone is invalid. Check calendar validity and confirm the actual cutoff and timezone before approval. |
| Webcam, Screen | Optional Yes or No. Blank means unresolved, never silently disable a control. Review actual settings in the app. |
| Expected Minutes | Optional positive integer for local comparison with module totals |
| Passing Score | Optional 0–100. Report only unless discovery confirms a supported mapping and the recruiter approves it. |

## Modules

One row per selection in order. Existing modules require Ref, Name and Source. Confirm the exact library selection in the app. Do not attach question rows or overwrite source metadata for existing selections.

| Field | Rule |
| --- | --- |
| Ref | Unique local reference. Trim outer spaces and compare case-insensitively. |
| Name | Required for reuse. For new modules supply a name or generate one from Role, Paket and Level. New module names must be unique within the workbook after trimming outer spaces and ignoring case. Reused modules are identified in the library. |
| Source | New, Company or Algobash. Company and Algobash mean reuse. |
| Type | New modules require Multiple Choice or Essay. Discover reused types from the library. |
| Role, Paket, Level | Role abbreviation with original casing, variant letter and Beginner, Intermediate or Advanced |
| Minutes, Language | New modules require positive whole minutes and English or Indonesian |
| Difficulty | Optional override. Confirm a supported value or apply the configured level mapping. |
| Category, Positions | Resolve for new modules before preview. Separate multiple positions with a vertical bar. Check live choices. |
| Randomize Questions, Randomize Options | Optional Yes or No for compatible assessment selections. Review unset values in the app. |
| Description, Instructions | Optional plain text. Show any retained dashboard default in preview where observable. |

## Multiple Choice

Use one row per question in intended order. Ref must resolve to a new Multiple Choice module. Question is required. Supply contiguous options A through H starting at A, at least two, with no blank gaps or duplicate options. Ignore trailing whitespace when comparing options. Preserve leading indentation and flag options that differ only by indentation for review. Eight is workbook capacity, subject to the verified remote limit. Each new Multiple Choice module needs at least one question.

| Scoring | Answer | Score A through Score H |
| --- | --- | --- |
| Single | Exactly one populated option letter | All blank |
| Weighted | Blank | One nonnegative number per populated option, including explicit zeroes. At least one positive. Unused scores blank. |

Example error for an answer of E with options A–D — **Multiple Choice · row 18 · Answer**. Choose A–D or supply option E. Link the error to its editable cell.

## Essay

Exactly one row for each new Essay Ref. Question and Format are required. Format accepts Paragraph, File Upload, Paragraph + File Upload or Whiteboard, subject to discovery. Whiteboard stands alone. AI Scoring accepts None (default), Default, Hints or Custom Prompt. AI requires a paragraph response. For Hints, supply one hint per line in AI Guidance. For Custom Prompt, supply a prompt there. Otherwise leave guidance empty. Explain credit use before approval.

## Validation boundaries

Check structure, references, names, scoring, format combinations and duplicate rows locally. Flag repeated prompts for review. Require all references to resolve after edits or removal. Validate dashboard limits, categories, supported settings, name collisions and library identities online before writes. If a control is unavailable, show the affected field and an explicit resolution. Do not truncate content. A corrected export must round-trip the workbook fields, question order and module order without losing zeroes or indentation.
