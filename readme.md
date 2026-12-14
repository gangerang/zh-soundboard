# ZH Soundboard

## What is this?
This is a soundboard for my favorite game, Command & Conquer Generals Zero Hour, which was released way back in 2003. In 2025, all the source code for the game was publically released by EA.

I created this for my friends so we can play those iconic unit lines at each other.

## Try it out

[Click here to try the soundboard](https://zh.al3x.au)

## About

A web-based soundboard for Command & Conquer Generals Zero Hour units. Pick a unit from the command bar, then play a random line for an action or choose an exact line. Search covers unit names and every spoken line.

It is plain HTML, CSS and JavaScript with no build step. To run it locally, serve the folder (for example `python3 -m http.server`) and open it in a browser. The data lives in three JSON files:

- units.json - Unit name, code, faction and type. Manually created. `Variant Of` folds a variant (such as Laser Ranger) into its main unit's page. `Image` and `Tag` let a unit without its own portrait use another image with a label, and the `Bonus` type holds extras found in the game files.
- voices.json - The sounds and volume for each unit's actions. Based on the original voice.ini file.
- transcripts.json - The words spoken in each sound file. Mostly machine-transcribed: `"check": true` marks lines that still need checking by ear, and labels such as `(laughs)` mark sounds without words.

### Links

Right-click or long-press a line to copy a link to it. "Share sound" sends the clip itself, or saves it where the browser can't share files.

- `?unit=Ranger` opens a unit
- `?unit=Ranger&action=Attack` plays a random line for an action
- `?sound=iangu1c` plays an exact line
- `?q=general` searches
- `?board=iangu1c,vbussea` opens a shared set of favourites
- `?quiz` opens the quiz, and `?quiz=k7f3q-7` sets a challenge: the code picks the ten lines and 7 is the score to beat

Favourites and the best quiz score are kept in the browser (localStorage).

## Acknowledgements

This website uses sounds and images sourced from the CnC_Generals_Zero_Hour repository by Electronic Arts, which is licensed under the GNU General Public License v3 (GPLv3).