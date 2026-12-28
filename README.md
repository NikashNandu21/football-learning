# football-learning

Every night a GitHub Action replays the latest finished matches with the Live Football site's own prediction
engine (only using what was known before each kick-off), trains the learning model on the results, and saves
it to `learned.json`. The site loads that file when it opens, so it's up to date even if nobody opened it.

- `index.html` – a copy of the site (the engine that gets run)
- `learn.mjs` – runs the replay and writes `learned.json`
- `.github/workflows/learn.yml` – the nightly schedule (03:30 UTC) – can also be started by hand from the Actions tab

## Learning that switches itself on and off (new prediction model)

Nobody has to remember anything here. GitHub does all of this by itself:

1. **Odds** (`save-odds.mjs`, after every snapshot): saves each match's bookmaker odds before kick-off, on the `odds` branch.
2. **Team ratings** (`ratings.mjs`, 04:30 UTC): adds the latest results and refreshes every team's attack and defence rating,
   on the `ratings` branch.
3. **Learning on or off** (`learning.mjs`, after the ratings): tests whether learning from results makes the predictions
   better, and writes the answer in `learning/status.json` on the `learning` branch.

**When it switches on:** at least 1,000 finished matches had their odds saved before kick-off, and the learning clearly
helped on at least 500 matches it had not seen. **When it switches off again:** it made the latest 500 matches worse.
It decides at most once a week, so one lucky or unlucky night can't flip it.

**Where to look:** `learning/status.json` on the `learning` branch. `on` is true or false, `why` says the reason in words,
`matches` counts towards `needed`, `checked` is the last check, and `history` lists every switch.

The site reads that file and the ratings when it opens, so a switch needs no new upload to Netlify. If a file is missing or
old, the site carries on without it.

- `site-new.html` – a copy of the site with the new prediction model, used only by the learning check. If the prediction
  model in the site changes, replace this copy too. If it's removed, the check uses `index.html`.
- `learned.json` (`learn.mjs`) belongs to the earlier version of the site. The new model doesn't use it.

## Price moves (odds alerts)

`track-odds.mjs` runs right after the odds are saved and keeps **every** price seen before kick-off, in the `history` folder
on the `odds` branch: one file per month for good, plus `now.json` with only the matches still to come. The site loads
`now.json` to warn when a bookmaker's price moves sharply. It makes no extra requests to ESPN.

The predictions don't use this history yet. Once a few months of prices and results are saved, it can be tested whether a
sharp move makes a bet more or less likely to land, and only added if it clearly helps.

## Team news: who is missing in every match

`team-news.mjs` runs after every snapshot and writes `teamnews/news.json` on the `teamnews` branch. For every match in the
next 5 days it lists players who are banned (sent off in an earlier match of the same kind of competition; a straight red
is followed for up to three matches; five yellow cards in the leagues that ban for it), injured (named in a story from the last 7 days and not in a squad since), or regular
starters who haven't been in the matchday squad for two matches or more. The site shows the list and reads it when it opens.

There is no free official injury list for these leagues, so an injury nobody has reported can still be missed.

**Why a price moved:** `why.mjs` (workflow "Why prices moved", after every team news update) looks for news that came out before the price
moved and writes `why/why.json` on the `why` branch. It needs no key and nobody has to run it. It reads the Fantasy Premier League and EFL
Fantasy injury and ban lists, the "managerial changes" tables on Wikipedia, the BBC Sport feed of each club and the `teamnews` branch. The list is made from scratch each
time, so old reasons disappear by themselves, and the site ignores a reason older than four days. A reason is always called "possible": the
sources say what was known before the move, not why the bookmaker changed the price. Outside England there are no injury lists, only squad
lists, manager changes and a few stories, and the reason then says that something may have been missed.
## More prices: Polymarket

`prices.mjs` (workflow "Find each match on Polymarket", after every snapshot and every three hours) finds each match of the
next 5 days on Polymarket, a prediction market with open data that needs no key. It writes `prices/links.json` on the `prices`
branch: only which markets belong to which match. The site asks Polymarket for the price itself, so a price is never old.
A match is linked only when the kick-off time and both team names agree; otherwise it's left out. If a club never links
because of its name, add it to `ALIAS` in `prices.mjs`.

## Team stats for the Bets page

`team-stats.mjs` (workflow "Team stats for Bets", after every snapshot) saves the season numbers (corners, cards, fouls) and the results of
every team with a match in the next 6 days, in `stats/stats.json` on the `stats` branch. The Bets page reads that one file instead of asking ESPN
for each team. It holds plain facts only, so the picks don't depend on it: for a team that has played since the file was made, or if the
file is missing or over a day old, the site asks ESPN itself.
