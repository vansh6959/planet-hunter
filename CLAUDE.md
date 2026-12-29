# Planet Hunter

Find planets around other stars in real NASA data, then fly to them.

## What it is
- Load real brightness recordings of stars from NASA's TESS telescope (free, public).
- Find the small, regular dips that happen when a planet passes in front of its star.
- Work out the planet's size and how long its orbit takes.
- Fly there in 3D and see an artist's guess of it, clearly labelled as a guess.

## Build order
1. Find one planet that is already known, in real data, and compare our numbers with the published ones.
2. Do the same for several known planets, plus stars with no known planet, to measure false alarms.
3. An interactive page: brightness graph, dips marked, sliders for the limit, folding the graph on the orbit.
4. The 3D view of the star and planet.
5. Search stars nobody has confirmed. Anything found is only a candidate: check for double stars, noise and known lists before getting excited, and never announce it as a discovery.

## How we work
- The user knows basic coding, finds typing exam code boring, and learns by changing things and seeing what happens. Claude writes it, the user breaks it. No homework.
- Keep code readable, with the important numbers easy to find and change.
- Explain what is happening in simple words. Goal: the user can say why each step works and spot which part is bugged.
- They already get: dips must be bigger than the noise, too high a limit misses planets, too low turns noise into planets. Next idea to meet while building: real planets repeat evenly.
- The user is on a Pro plan: batch work, few screenshots, no subagents.
- Ask before large downloads. No commit, push or publishing unless asked.
