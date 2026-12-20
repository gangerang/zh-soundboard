# ZH Soundboard

## What is this?
This is a soundboard for my favorite game, Command & Conquer Generals Zero Hour, which was released way back in 2003. In 2025, all the source code for the game was publically released by EA.

I created this for my friends so we can play those iconic unit lines at each other.

## Try it out

[Click here to try the soundboard](https://zh.al3x.au)

## About

A web-based soundboard for Command & Conquer Generals Zero Hour units. Pick a unit from the command bar, then play a random line for an action or choose an exact line. Search covers unit names and every spoken line.

It is plain HTML, CSS and JavaScript with no build step. To run it locally, serve the folder (for example `python3 -m http.server`) and open it in a browser. The data lives in three JSON files:

- units.json - Unit name, code, faction and type. Manually created. `Variant Of` folds a variant (such as Laser Ranger) into its main unit's page. `Image` and `Tag` let a unit without its own portrait use another image with a label, and the `Bonus` type holds extras found in the game files. `Special` and `Bonus` units are left out of the quizzes.
- voices.json - The sounds and volume for each unit's actions. Based on the original voice.ini file.
- transcripts.json - The words spoken in each sound file. Mostly machine-transcribed: `"check": true` marks lines that still need checking by ear, and labels such as `(laughs)` mark sounds without words.

### Links

Right-click or long-press a line to copy a link to it. "Share sound" sends the clip itself, or saves it where the browser can't share files.

- `u/Ranger/` opens a unit, and `u/Ranger/?sound=iangu1c` plays one of its lines
- `3d/OverlordTank/` opens a unit or building in 3D. `?version=Tao` picks a general's version. "Copy link" on the 3D page makes these
- `play/` is the "Take control" page, where you pick a unit to drive, and `play/OverlordTank/` starts driving it straight away
- `quiz/`, `quiz/daily/` and `quiz/who/?c=k7f3q-7` open the quizzes (also `finish` and `trivia`), and `board/?b=iangu1c,vbussea` opens a shared board

Those are small pages that hold a link preview card and then open the soundboard with one of these:

- `?unit=Ranger` opens a unit
- `?unit=Ranger&action=Attack` plays a random line for an action
- `?sound=iangu1c` plays an exact line
- `?q=general` searches
- `?board=iangu1c,vbussea` opens a shared set of favourites
- `?quiz` opens the quizzes, and `?quiz=daily` opens today's
- `?quiz=k7f3q-7` sets a challenge: the code picks the ten lines and 7 is the score to beat. A date such as `2026-12-15-7` does the same for a daily quiz, and `finish-k7f3q-7` for finish the quote

### 3D units

Units with a model stand at the top of their soundboard page and act out the lines you play. That is `viewer.html` in a frame, so "Drive it" works there too. "Hide 3D" goes back to the picture.

`3d/OverlordTank/` shows the game's own models, animated. Units and buildings can fire, move, take damage, change team colour, take upgrades and switch to a general's version, on different battlefields by day or night. "Drive it" hands you the controls, with vehicles and soldiers to shoot: `W` and `S` drive, `A` and `D` turn, the mouse aims, and `Q` or the number keys change weapon. When flying, click the ground to go there or a target to attack it, and `Space` shoots ahead. Aircraft turn up if the unit can shoot them down. Kills earn the game's ranks, GLA units pick up salvage, and Rangers, Red Guards, Rebels and Black Lotus can capture buildings.

- viewer.js is the page itself
- w3d.js reads the game's W3D models and animations
- unit3d.js works out which model, parts and animation to show for what a unit is doing
- weapons3d.js and effects.js handle firing, smoke and explosions
- stage3d.js is the ground, light and camera, and drive3d.js is the driving
- models/ holds the models, textures, weapon sounds and a rules file for each unit, all made from the game's files. Models are stripped down and gzipped

### Keyboard

`1` to `9` play the unit's orders, `←` and `→` change unit, `R` repeats the last line and `/` searches. In the quiz, `1` to `3` pick a faction, the arrows pick a unit and Enter locks it in.

Favourites and quiz scores are kept in the browser (localStorage).

## Acknowledgements

This website uses sounds and images sourced from the CnC_Generals_Zero_Hour repository by Electronic Arts, which is licensed under the GNU General Public License v3 (GPLv3).