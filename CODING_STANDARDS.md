# Coding standards

For reviewing a change. Check the diff against all [the rules every change follows](CONTEXT.md#rules);
look hardest at rules 4 (scenarios and tests) and 7 (numbers in settings), which no test fully covers.

Judgement calls about people ([drawing them](docs/people.md#drawing-many-people),
[who is indoors](docs/walkers.md)):

- A loop over people handles those who are indoors (`away`) and those `wounded`: skipped, or
  treated as such on purpose.
- Code that moves, turns or re-poses someone's model from outside gets it drawn again (`revision`
  or `batches.redraw`), and gets the model with `people.posed` before reading its parts.

Privacy rules: see [AGENTS.md](AGENTS.md).
