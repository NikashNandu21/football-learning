# football-learning

Every night a GitHub Action replays the latest finished matches with the Live Football site's own prediction
engine (only using what was known before each kick-off), trains the learning model on the results, and saves
it to `learned.json`. The site loads that file when it opens, so it's up to date even if nobody opened it.

- `index.html` – a copy of the site (the engine that gets run)
- `learn.mjs` – runs the replay and writes `learned.json`
- `.github/workflows/learn.yml` – the nightly schedule (03:30 UTC) – can also be started by hand from the Actions tab
