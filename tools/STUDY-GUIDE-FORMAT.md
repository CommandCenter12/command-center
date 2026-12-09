# How to write a Command Center study guide

The owner wants guides that are **simple, clear, visual, and printable**, like a one-page cheat sheet.
Write for a 9th grader. Short sentences. Bullet points. No walls of text.

## Sources (in this order)
1. The teacher's file for the exam: `.study/livetop/<ExamId>/attachment.txt` (what the test covers). Cover EVERY topic on it, using the teacher's own words and examples.
2. The textbook on HMH Ed, if a signed-in browser is available (Physics = "HMH Science Dimensions: Physics", Biology, Chemistry = "HMH Science Dimensions: Chemistry" — NOT the "J" book, that is 10th grade). World History is not on HMH.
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

## Rules
Do not run publish.sh. Do not invent what the teacher said. Never print or store passwords.
