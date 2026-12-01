# BS Bets

JD vs Bryan golf bets. Live site: https://bonhamjd.github.io/bs-bets/

Open the same event link on both phones, tap I am JD or I am Bryan, and draft by tapping a name. Picks show up on the other phone in a couple of seconds. Scores come from ESPN after play starts.

## Hero World Challenge 2026

https://bonhamjd.github.io/bs-bets/hero-2026/

JD picks first, then Bryan, then JD, then Bryan, 10 each. Lowest team total to par wins. Dec 3 to 6 at Albany.

## Add a new bet

No app code changes. Do this in the repo:

1. Copy `event-template/index.html` to a new folder named after the event, such as `masters-2027/index.html`.
2. Copy `bets/hero-2026.json` to `bets/masters-2027.json` and edit it: event name, dates, field, ESPN event id, how many picks each, pick order (`alternating` or `snake`), and scoring (`lowest_team_total_to_par`, `lowest_team_total_strokes`, or `best_n_to_par` with `bestN`).
3. Add a card to `bets/index.json`.
4. Commit and push. GitHub Pages updates on its own. The first time someone opens the new page, an empty shared draft room is created.

The new URL will be `https://bonhamjd.github.io/bs-bets/masters-2027/`.
