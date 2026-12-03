# Coding standards

For reviewing a change. The rules every change follows are in [CONTEXT.md](CONTEXT.md#rules);
check the diff against all of them, and look hardest at these two, which no test fully covers:

- **Rule 4:** a new feature has a scenario and an e2e test that drives it.
- **Rule 7:** every number or choice that describes the world or a behaviour (distances, times,
  shares, speed factors) is a commented value in its module's settings file.

Judgement calls about people ([why](docs/people.md#drawing-many-people)):

- A loop over people handles those who are indoors (`away`) and those `wounded`: skipped, or
  treated as such on purpose.
- Code that moves, turns or re-poses someone's model from outside gets it drawn again (`revision`
  or `batches.redraw`), and gets the model with `people.posed` before reading its parts.

Privacy rules: see [AGENTS.md](AGENTS.md).
