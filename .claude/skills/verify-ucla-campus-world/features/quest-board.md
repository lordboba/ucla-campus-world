# Quest board

All quests are opt-in. J (or Menu › Quest Board, or a notice board in the world) opens the quest board; Start on a card begins a quest, a tracker chip with the current objective and a waypoint appear, and the quest can be abandoned at any time with no penalty.

## Sub-features

- `quest-free-roam` nothing quest-related is on screen until the board is opened.
- `quest-board` J opens / closes `.qs-panel` with tabs All / Solo / Multiplayer and one card per quest and activity.
- `quest-start` Start on a card begins the quest: tracker chip `.qs-tracker`, objective, waypoint, guide bar.
- `quest-abandon` Abandon (tracker chip or board) ends it; Undo restores it for 8 s (Undo not driven).

## How to get to it (user POV)

- Press **J**; or **Esc › Quest Board**; or walk to a wooden notice board (Bruin Plaza, De Neve Plaza, Court of Sciences, Rose Bowl shuttle stop) and press **E**. Only J is driven.

## Driving it with Playwright (bin/drive)

Preconditions:

- Joined with a fresh profile (no running quest).

- **Free roam.** `t.visible('.qs-tracker') === false`.
- **Open.** `t.press('KeyJ')`. `__game.quests.state().view === 'board'` and `.qs-panel` visible; shot `1-board.png`.
- **Start.** `t.page.click('.qs-panel [data-fk="card-first-day"]')`. `quests.state().solo.questId === 'first-day'`, status `active`, objective `Period 1: … (floor N)`.
- **Tracker.** Close the board (J). `.qs-tracker` visible with `First Day Schedule`, a timer and Abandon; `getState().waypoint` set; the guide bar shows the room and distance; shot `2-tracker.png`.
- **Abandon.** Reopen the board (J) and click its Drop / Abandon button. `quests.state().solo` becomes null; shot `3-dropped.png`.
- **Proof.** `bin/drive <run-id> quest-board`.

## Gotchas

- No board button is focused by default, so Enter on the open board starts nothing; click the card button.
- First Day Schedule picks four random real classrooms; assert the objective shape, not a specific room.
- `__game.quests.start(...)` starts a quest without the board: not the player path.
- "Find a lobby" cards (Bear Tag, Hide and Seek) need other players; a single client cannot prove them.
