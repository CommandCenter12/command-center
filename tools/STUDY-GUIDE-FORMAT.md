# How to write a Command Center study guide

The owner wants guides that are **simple, clear, visual, and printable**, like a one-page cheat sheet.
Write for a 9th grader. Short sentences. Bullet points. No walls of text.

## Sources (in this order)
1. The teacher's file for the exam: `.study/livetop/<ExamId>/attachment.txt` (what the test covers). Cover EVERY topic on it, using the teacher's own words and examples.
2. The class textbook (owner confirmed 2026-12-09):
   - World History: **AMSCO "AP World History: Modern"** (not HMH). Lesson numbers = AMSCO topics (1.1 East Asia, 1.2 Dar al-Islam, 1.3 South and Southeast Asia, 1.4 the Americas, …), c. 1200–1450 for Unit 1. Use its vocabulary.
   - Physics, Biology, Chemistry: HMH Ed, if a signed-in browser is available ("HMH Science Dimensions: Physics/Biology/Chemistry" — for Chemistry NOT the "J" book, that is 10th grade).
   - English: HMH Into Literature G9, plus any separate novel named on Livetop.
3. Standard course knowledge. Say in `source` what you used.

## Shape (save into data.json → study_guides, replacing any guide with the same id)
```
{ id: "sg-<course>-<slug>", assignment_id, exam_id, match: { course, due },
  title, course, created_at, updated_at, source,
  summary,                       // 2–4 sentences: what the test is about
  checklist: [ "topic", … ],     // "What's on the test" — one line per teacher topic
  el5: [ { title, text } ],      // "Explain it simply": everyday analogies
  figures: [ { src: "assets/guides/<name>.svg", caption } ],   // 3–6 diagrams, see below
  key_terms: [ { term, definition } ],
  concepts: [ { heading, text } ],          // big ideas
  compare: { title, left, right, rows: [[l, r], …] },   // optional 2-column table
  examples: [ { title, steps: [ … ] } ],    // worked examples, the teacher's own examples first
  practice: [ { q, a } ],                   // 10–15 questions; printed as a sheet with an answer key (none for Arabic)
  must_know: [ { group, items: [ … ] } ],    // "Things to know before the test": every definition, equation, date, rule as bullets
  tips }                                    // goes on the yellow "My Notes" sticky note
```

## Diagrams
Draw each as a clean SVG file in `assets/guides/` (viewBox ~760–900 wide, rounded light background,
font-family -apple-system/Helvetica, colours #0f4c5c ink, #328cc1 blue, #d64545 red, #2e9e5b green, #e08a1e orange).
Exact labels and numbers matter more than looks: graphs with gridlines and worked areas/slopes, number lines,
timelines, comparison boxes, cycles, labelled structures. Escape `&` as `&amp;`. Check the maths.

Also add 1–3 pictures (scenes, places, objects, processes that are easier to see than read) with
`node tools/guide-image.js <guide-slug>-<thing> "<prompt>"` — prompts must say 'educational illustration'
and 'no text, no letters'; caption them '(AI picture)'. Keep exact labelled diagrams as SVG; never let an
AI picture carry numbers or labels. If the script fails, skip pictures.

## Rules
Do not run publish.sh. Do not invent what the teacher said. Never print or store passwords.
