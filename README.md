# Stick Fight Web

**Sketch Sled** is a separate drawn-track competition for **1–8 online players**.
Choose it in the online lobby, ready up and start. The Local menu offers **solo
practice** for this mode (the combat modes still support two local players).

Everyone starts with a **blank canvas**, a fixed starting sled and **4,000 ink
units**, measured by total line length. Build privately for **two minutes**.
The workflow is **Draw -> Test -> Submit**: land a test jump, name the track,
and explicitly submit the verified layout. A thumbnail shows the submitted
version. Reopening a submission removes it from the tour until you test and
submit again. Unsubmitted tracks are skipped; there is no prebuilt fallback.
If nobody submits, the match returns to results with no winning map.

Freehand lines are gently smoothed, endpoint snapping is optional, and the
brush eraser removes only the area beneath it. Undo/redo restore ink. The meter
and cursor both show ink remaining, and strokes stop when the allowance runs
out. Wheel zooms, middle/right drag or Pan moves the view, and F fits the track.
Practice testing is unlimited; a faint previous-flight trail helps place
landings and failure messages explain what to fix. Space switches between
practice and editing. A/D or arrows lean; there are no brakes, jump or tuck.

Each submitted map gets a **seven-second introduction** with its name,
creator, camera sweep and launch countdown. Everyone rides together, including
the creator, as non-colliding ghosts. Each player gets **two scored attempts**;
R ends the current attempt. The second starts automatically 1.5 seconds after
the first crashes or times out. Attempts last at most 30 seconds; the course
ends when everyone finishes, with a 65-second safety deadline.

A jump counts after at least 0.2 seconds airborne followed by **0.5 seconds of
stable landing**. Landings get a snow burst, sound and airtime callout. Each
rider's **best landed jump across two attempts** contributes to the map's
average; failed landings contribute zero. **The map with the highest average
wins for its creator**: 2.21 seconds beats 1.89 seconds. Averages are rounded to
hundredths for display and ranking; equal averages share the win. Best riders
receive separate awards that never change map rankings. A disconnected rider
keeps their recorded score (or zero) in the current course's average; departed
creators retain their submitted maps and results. Local practice uses the same
rules and can start the tour early once its track is submitted.

A 2–8 player arena game for the browser, with saber duels, blaster battles,
wild-west showdowns and co-op sword survival. One machine
runs the server, which both serves the game page and runs the authoritative
simulation; everyone else just opens a URL.

Saber Duel is the default lobby mode. Round-based modes usually end when one
fighter or side remains, while Saber Deathmatch tracks kills over 90 seconds.
Classic and Melee Only have been removed from the mode menus.

Saber modes use sci-fi arenas. High Noon rotates between its frontier town and
train. Gun Game and Hot Potato use the original gun arenas.

**Sword Survival** is a cooperative sword mode for **1–8 players
online**, or two players sharing a keyboard locally. Everyone fights on the
same team in the **Moonlit Dojo**, now with balcony routes and a high central
perch. Enemy numbers grow with wave and team size, with warned entrances across
the floor and balconies. Guards advance while defending; flankers circle behind
you. Heavy guards, captains and the commander telegraph attacks that must be
blocked or dodged: swinging into them does not clash away the strike.
Balcony troops fire visible blaster bolts that a timed katana block reflects
toward your aim; a held guard absorbs bolts at a guard cost.

The five-wave run builds through these objectives:

- Wave 1: clear a coordinated assault.
- Wave 2: protect the reactor while clearing the wave. Losing it ends the run.
- Wave 3: intercept the marked runner before it channels the upper alarm.
- Wave 4: defeat the marked captain before its 20-second deadline.
- Wave 5: defeat a three-phase saber commander and its escort. Break its guard
  with attacks or perfect parries, then punish the opening. Each health phase
  restores its guard, speeds up its attacks and calls reinforcements.

Failed alarm or captain objectives call one extra reinforcement group rather
than ending the run. All objectives, marked targets, boss health and guard
state are shown in the arena/HUD. Fallen allies still return between waves.

Choose Sword Survival in the local mode menu, or select it in the online lobby
and ready up. A solo online host can start without a second player. Click/F
slashes with a katana; right-click/E blocks online. Local P2 uses period to
slash and semicolon to block. Movement, double jumps, dashes, directional
guards, perfect parries and clashes work as usual. Katanas have steel blades
and metallic swing/clash sounds. Regular enemies take one unblocked slash,
armored guards two, and the captain four. Enemy masks, scarves and helmets
distinguish their roles, while **INCOMING** and **! STRIKE** warn of danger.

Players have 150 HP, can survive several ordinary hits, and briefly resist
follow-up damage after a hit. Friendly fire is disabled. Fallen allies wait
for the wave to end; clearing it fully heals and restores the team before a
short recovery break and countdown. If everyone falls, the run ends. Clearing
wave five wins together. The player HUD and final standings include humans
only; NPCs do not consume the eight player slots. This first version uses one
arena and simple platform-aware AI, ready for playtesting and balance tuning.

**Saber Duel** has its own sci-fi arenas: **Desert Outpost** (twin suns),
**Lava Refinery** (touch the lava and you're out), **Reactor Shaft** (a
bottomless shaft down the middle), **Ice Base** (launch pads up to the
gantry), **Treetop Village** (no ground below the rope bridges), **Cloud
Colony** (floating over a sunset cloud sea), **Hangar Bay** (duel on a lifting
shuttle), and **Crystal Mine** (grinders in the pit).

Saber arenas choose their size at the start of each round: **compact** for
2–3 players, **standard** for 4–5, and **expanded** for 6–8. Compact layouts
shorten horizontal and vertical travel; expanded layouts widen fighting
surfaces. Movement speed and jump strength stay the same. The countdown
shows the selected size, which stays fixed through eliminations that round.

**Reactor Shaft** has two elevators running in opposite directions, alongside
permanent climbing routes. Jump off or press down to drop through a lift.
**Treetop Village** has rope bridges that start cracking when stood on:
after 1.5 seconds they collapse, then rebuild six seconds later. Orange/red
planks and a draining bar warn of collapse; a green bar shows rebuilding.
**Desert Outpost** has shifting side awnings around a fixed upper perch.
**Lava Refinery** surges every 12 seconds: a two-second warning and a dashed
peak line tell you to climb; the side decks and upper catwalks remain safe.
**Ice Base** has marked blue ice patches that retain momentum, plus launch
pads that alternate a cyan boosted jump every three seconds.
**Cloud Colony** has solid landing pads that drift toward the plaza and back,
carrying anyone standing on them. **Hangar Bay** lifts its shuttle and cockpit
together, opening routes underneath. **Crystal Mine** has glowing solid
barriers: slash one to open a shortcut. It regrows after eight seconds, waiting
if a fighter is still in the way. Each map explains its mechanic at countdown.

In online mixed matches with 3+ players and both sides represented, about a
third of Saber Duel rounds become a **Team Duel**. Yellow and Purple roll a side each team round. Other colors have fixed sides. Light spawns left and Dark spawns right. The host can also choose
team-only or free-for-all matches. Blades pass through allies, and the last
side standing wins the round for every member. Each round's final kill plays
back in slow motion. On odd team rounds, one randomly chosen member of the smaller
side becomes the **Master**. Both ends of their saber strike, they have 200 HP
and eight throws, and credited kills refill all eight. The role resets next round.

**Master Duel · 1v1** is available locally and online. Pick a class in the lobby
or the local class menu. Each has 200 HP and eight throws. Class traits are
always available through the normal guard and throw controls.

| Class | Saber style | Base trait |
|---|---|---|
| Duelist | Single saber | Riposte: a wider 0.4-second parry window on normal guards; success gives your next slash half recovery for two seconds. |
| Twinblade | Two separate sabers | Split Throw: Q throws one saber while retaining the other for attacks and blocks. Each throw costs one charge; catch it before throwing again. |
| Sentinel | Double-bladed staff | Deflecting Spin: while guarding, returns thrown sabers from all directions. Melee from behind still hits; normal guard exhaustion applies. |

Health and throws reset each round; class selections persist for
rematches. Color has no effect on teams in this mode. Hosts can choose an
arena and a first-to-five or first-to-ten match.

Master Duel also has **Force powers on R** (local P2: **NumPad 0**), with their
own cooldown shown in the HUD. Duelist gets **Force Pull** (6 seconds), Twinblade
gets **Force Leap** (5 seconds), and Sentinel gets **Force Push** (6 seconds).
Pull and Push affect opponents in a cone along your aim, deal no direct damage,
and are blocked by solid walls. Guard toward the caster to resist most of the
impulse. Leap launches upward and toward your aim without invulnerability or
refilling normal jumps. A brief visible wind-up prevents attacking or guarding;
taking a hit interrupts the cast and still spends the cooldown. All powers
recharge fully at the start of each round. The class traits above still apply.

In both saber modes, two thrown sabers that collide spark and return to their
owners. Each Q throw costs one charge.

Sabers can also **block**: hold right-click (online) and any swing, punch or
thrown saber coming from the side you face is stopped, without knockback. Blocking in the first 200 ms of guard
staggers the attacker for 0.4 seconds. Hits from behind still land, you move slower behind
your guard, and a block lasts at most 1.5 s before it needs a moment to
recharge. **Throw** (Q) sends your saber out like a boomerang: it deals 50 damage once per opponent per throw (five throws normally or eight for the Master, fully replenished on each credited kill in matches starting with 3+ players) and flies back to your hand, but you're empty-handed until
you catch it, and a guard (or a swinging blade) knocks it back.

Saber combat has distinct sounds and callouts for blocks, perfect parries,
clashes and guard exhaustion, plus separate saber-hit, throw and catch cues.
Countdowns use deep pulses and a layered start impact instead of chiptune
beeps. Jumps, double jumps, wall jumps and dashes use varied wind/energy sweeps;
landings add boot impacts scaled to landing speed. High Noon adds boot/spur
texture, while saber modes add energy tones. Pickups and reloads use mechanical
clicks, and perfect parries have a short echo. These effects are generated
locally with Web Audio; no sound downloads are required.
The cyan meter under a fighter's health/throw indicators shows remaining
guard time; it turns amber near exhaustion and red during recovery. An online
**YOU** badge identifies your fighter; the shared local screen uses **P1/P2**.
Team badges use **▲ Light** and **◆ Dark** shapes as well as blade colors.

A four-entry kill feed distinguishes slashes, saber throws, falls, lava,
grinders and departures. The end of each saber round shows up to three
highlights for eliminations, perfect parries, clashes or survival, including
tied players. These results come from the authoritative simulation and reset
each round; match scores are preserved. Round banners last three seconds after
the final-kill replay so there is time to read the highlights.

Levels are defined in `shared/levels.js` — adding one is just another entry
in that file. Give a level a `tag` to reserve it for modes with a matching
`levelTag` in `shared/modes.js`, and a `theme` for its own sky and lighting.

## Prerequisites

1. Visit [nodejs.org](https://nodejs.org), choose the **LTS** release, and follow
   the installation instructions for your operating system. On Windows or
   macOS, run the installer with the default options; it includes **npm**.
2. Reopen your terminal (or restart your IDE), then run `node --version` to
   confirm Node.js is installed.

## Host a game

```sh
git clone https://github.com/Reece-Bunnage/web-brawler.git
cd web-brawler
npm install
npm start
```

The server prints `listening on http://localhost:3000`. Open that URL to play
on the host machine.

**Playing over LAN:** other players open `http://<host-LAN-IP>:3000`, where
`<host-LAN-IP>` is the host's local address — find it with `ipconfig getifaddr
en0` (macOS), `hostname -I` (Linux), or `ipconfig` (Windows). Use `PORT=8080
npm start` to pick a different port.

### Smooth LAN play

If online play looks choppy, press **F2** in-game for the net overlay — it
tells you whether the problem is the network or the machine:

- high `gap p90` with good `fps` → the network. Put the **host on ethernet**;
  laptop Wi-Fi power saving adds 50–300 ms bursts.
- low `gap` but low `fps` → the client machine. Close duplicate tabs (every
  open tab renders its own copy) and don't host + play in a browser on an
  underpowered machine.
- Keep the host awake: on macOS run the server with `caffeinate -dims npm
  start` so the OS never throttles it.

Healthy numbers on a LAN: ~60 snap/s, p90 gap under ~25 ms, interp 33–50 ms,
pred err a few px.

**Playing over the internet:** either forward the port on your router
(NAT/port-forwarding to the host machine), or use a tunnel such as
[ngrok](https://ngrok.com) (`ngrok http 3000`) and share the URL it prints.
Either way you are exposing a server on your machine to the internet — only
share the address with people you trust, and stop the server when you're done.

## Modes

**Saber Deathmatch** replaces gun Deathmatch: 1 minute 30 seconds of regular-saber
FFA, with blocks, parries, throws and endless respawns. No classes, teams or
weapon drops. Respawns choose a safe authored spawn far from living opponents,
restore full health and saber throws, and grant exactly **one second of
protection**. Attacking does **not** cancel or extend that protection.
Most kills wins; fewer deaths breaks a tie, and an exact tie is a draw.
The leader (or tied leaders) gets a visible marker. The final 30 seconds have
an urgent countdown, with audio cues at the warning and closing seconds.

**Jedi Juggernaut** pits one saber wielder against everyone else with blaster
rifles. Each player gets a Jedi turn before anyone repeats. The Jedi has
250 HP in 1v1, plus 50 HP per additional opponent (550 HP against seven),
lethal saber strikes and saber throws. Classes cycle each round: **Duelist**
gets easier bolt parries, faster ripostes and **Force Pull**; **Twinblade**
keeps a saber while throwing the other and gets **Force Leap**; **Sentinel**
gets a spinning guard that reflects bolts from any direction and **Force Push**.
Press **R** for the Jedi's Force power (**NumPad 0** for local P2).
After a damaging bolt hit, the Jedi gets 0.2 seconds of hit protection and a
shorter flinch, preventing simultaneous volleys from stacking instant damage.
The squad has 100 HP each and unlimited 12-shot magazines: **R** reloads in
1.5 seconds (**NumPad 0** for local P2); empty rifles reload automatically.
Weapons are fixed to roles, with no drops or Tab swapping and no friendly fire.
The Jedi starts opposite the squad. A round ends when the Jedi falls or the
whole squad is eliminated. All squad members score a squad win, including
fallen teammates. Colors do not decide roles. Lobby map and round-win settings apply.

**Blaster Mayem** is a Saber Duel FFA variant with starting blaster rifles
and falling lightsabers. Everyone begins with **12 shots**. Touch a lightsaber
to add it to your inventory, then press **Tab** to swap weapons (**NumPad 2**
for local P2). Click/F fires the rifle or swings the saber. **R** reloads in
1.5 seconds (**NumPad 0** for local P2); empty rifles reload automatically.
Three blaster hits eliminate a regular fighter; saber strikes stay lethal.
With the saber equipped, right-click/E guards: the first 200 ms reflect bolts
toward your aim, while later blocks absorb bolts and drain guard faster.
Reflected bolts take your color and award you the kill; eliminating the original
shooter displays **RETURN TO SENDER!** Rifles cannot block. Saber throws still
use Q, and you must catch the saber before swapping to a rifle.
The mode uses Saber Duel arenas, random spread-out FFA spawns, and lobby map
and round-win settings.

**High Noon · Quickdraw** is a wild-west mode for 2–8 players, rotating between
**Dustwater Gulch** (street cover, balconies, roofs and a water tower) and
**Frontier Express** (connected train carriages, jumpable closed doors,
solid rooftop chimneys, roof routes, barrel cover,
spinning wheels and passing desert scenery). Each round
shuffles safe spawns, starts blind, reveals the town, then waits for a random
**DRAW!** signal. Movement and firing stay locked until that signal.

Six-shot revolvers kill in one hit. Bright, slower bullets can be dodged with
jumps, dashes and platform drops. **R** reloads (local P2: **NumPad 0**).
Tap **right-click/E** (local P2: **semicolon**) for a short hat deflection that
catches one frontal bullet and redirects it along your aim. It has a cooldown;
holding it gives no permanent shield. Deflected bullets take your color and
award you the elimination. Reloading leaves you unable to shoot or deflect.
First to five rounds wins, with a sepia slow-motion final elimination.

On the ground, **Shift** performs a committed combat roll with a 1.2-second
cooldown. Hold **C** or **Left Ctrl** to crouch and move slowly behind low
barrels; local P2 uses **NumPad 3** to crouch and **/** to roll. Rolls and crouches
lower the actual bullet hitbox, but low shots still hit. Rolling prevents firing,
reloading and hat flicks until the roll ends. Airborne Shift still dashes;
**S** still drops through platforms. Remain aboard the train: falling off loses
the round just like falling off other arenas.

Perfect saber parries now stun attackers for **0.55 seconds**, up from 0.4,
giving Jedi modes a slightly larger opening to counterattack. Normal held
blocks and Survival's steel parries keep their previous timing.

Near misses can knock your hat off with a **CLOSE SHAVE!** cue. Losing a hat is
cosmetic; your next deflection produces a spare. A saloon piano plays before
the signal and cuts at **DRAW!**, with boots and cocking sounds in the blackout.
The sheriff's wanted poster tracks the round leader (rotating tied leaders),
and occasional tumbleweeds roll through town.

The complete agreed design and remaining ideas are saved in [HIGH_NOON_PLAN.md](HIGH_NOON_PLAN.md).

Online room chat works in the lobby and during matches: press **Enter** (or
click **Chat**) to type, **Enter** to send, and **Esc** to cancel. Controls pause
while typing. Messages use the sender's selected color; recent messages fade
during play, and opening chat shows up to 40 messages. Messages are limited to
160 characters with a half-second cooldown and are kept only in server memory.

In the online lobby, choose a unique fighter/saber color under **Light Side**
or **Dark Side**. Purple is Light Side and Yellow is Dark Side; your chosen
side stays the same each team round. Player counts beside each heading help you balance the sides;
uneven teams are allowed. Colors stay selected for rematches.

For Saber Duel, the host can select **first to 5 or 10**, **mixed rounds**,
**free-for-all only**, or **Light vs Dark every round**, and **rotating arenas**
or a fixed saber arena. Mixed rounds can become team rounds with 3+ players
when both sides are represented. Team-only matches require someone on each
side. Rule changes clear everyone’s ready check; changing color only unreadies
the player making that change.

- **Local** — two players share one keyboard in one browser. No network
  involved at all (the sim runs in the page), so it's also the quickest way to
  try the game.
- **Online** — 2–8 players connect to the host's URL, ready up in the lobby
  (colors are auto-assigned), and the host starts. The server runs the one
  true simulation; clients send inputs and render what the server broadcasts.

## Controls

**Local (two players, one keyboard):**

| Action | Player 1 | Player 2 |
|---|---|---|
| Move | A / D | ← / → |
| Aim up / down | W / S | ↑ / ↓ |
| Jump / double jump | W or Space | ↑ |
| Punch / fire | F | . (period) |
| Dash | Left Shift | / (slash) |
| Throw held gun (or saber) | Q | , (comma) |
| Block (Saber Duel, hold) | E | ; (semicolon) |
| Drop through platform | S (on a platform) | ↓ (on a platform) |

Aim is 8-way from held direction keys; with nothing held you aim where you
face.

**Online:** move with A/D, jump with W or Space, drop with S — and **aim with
the mouse, click to fire** (F also works), Q to throw, and in Saber Duel
**hold right-click to block**. Your own fighter is client-side
predicted, so movement feels instant even though the server is authoritative.

- Unarmed you punch; with a gun you shoot. Uzis spray while held, everything
  else fires per click/press.
- Touching a gun picks it up (and swaps out the one you had).
- F1 toggles the debug overlay.
- Hold **1** while standing still for a looping crouch-and-stand emote (local P2: **NumPad 1**). Release to stop. Movement and combat cancel it; online players can see it too.

## The arsenal

- **Pistol** — dependable semi-auto.
- **Uzi** — hold to hose, wide spray.
- **Shotgun** — five pellets, huge kick (the recoil moves *you* too).
- **Bazooka** — slow rocket, big boom, no friends.
- **Grenades** — lobbed arc, detonates on impact.
- **Sniper** — hold to charge (the laser sight gives you away), release for a
  near one-shot with a kick like a mule.
- **Lightsaber** — Saber Duel mode only, never drops. One swing defeats a regular fighter, two defeat a Master. If both
  of you swing, the blades clash and nobody dies. Judge your reach, young LUKE.

## Development notes

- `npm test` runs the simulation test suite; `node test/online.test.js` runs a
  full lobby/match integration test against a real server process.
- `node test/survival.test.js` checks co-op damage, NPC navigation, wave
  progression, recovery, defeat, victory and control-driven five-wave runs.
  `node test/survival.online.test.js` checks real solo, two- and eight-player
  rooms, synchronized NPC warnings and continuing after a teammate leaves.
- Sword Survival's wave director, enemy role data and AI inputs live in
  `shared/survival.js`; shared tuning lives in `shared/constants.js`. NPCs run
  only in the authoritative sim and send poses/wind-ups through snapshots.
- `node test/arenas.online.test.js` checks real 2-, 4-, and 8-player saber
  rooms, arena sizes, and synchronized terrain clocks across every saber map.
- `node test/feedback.browser.test.mjs` optionally checks Canvas rendering,
  snapshot feedback and real offline Web Audio synthesis, including mute and
  a crowded mix. It writes a preview screenshot in a temporary directory.
  Set `CHROME_BIN` if Chrome is not in its default Windows installation path.
- Saber layout resolution and round-local mechanics live in `shared/arenas.js`.
  Level definitions can add `movingPlatforms: [{id,x,y,endX,endY,w,h,period}]`
  (either endpoint coordinate is optional), or `id` and `breakable: true` on
  pass-through platforms for collapsing bridges. Solid terrain can add
  `id` and `motion: {dx,dy,period}`, or `id` and `crystal: true` for breakable
  barriers. `iceSurfaces` mark slippery ground, lava `surge` sets its rise
  distance, and bounce-pad `boostPhase` offsets alternating boosts. Timing,
  movement modifiers and size factors live in `shared/constants.js`.
- The entire game simulation lives in `/shared` and runs identically in Node
  (online mode) and the browser (local mode) — including the seeded RNG for
  weapon drops, so replays are deterministic. The server serves `/shared` to
  the browser directly — no build step, no bundler, only dependency is `ws`.
- Tunables (physics, HP, weapon stats, round count) live in
  `shared/constants.js` and `shared/weapons.js`.
- This repo previously held a Smash-style brawler; that game is intact in git
  history (tag/browse commits before the "Stick Fight pivot" series).
