# Hotel Autopilot

A program that runs a small hotel by itself. It watches what happens in the hotel
system (bookings, arrivals, check-outs, guest messages, notices) and decides what to do:
which room each guest gets, where the cleaners and the repair person go, and how to
answer every guest.

Repository: https://github.com/Zaahiid/hotel-assignment

## How it works

Every second the program runs one *tick*:

1. **Read what happened** from `GET /events` and update its picture of the hotel.
2. **Look at the rooms** with `GET /rooms`, the live source of truth for who is where.
3. **Act on whatever is due**, most time-critical first:
   - move guests out of rooms a notice has taken out of service (the only reason it moves anyone)
   - give every arrived guest a room
   - reply to guest messages (safety first)
   - send the repair person
   - send free cleaners to dirty rooms

Decisions come from the current state, not from single events. A failed call, a missed
event or a restart is picked up on the next tick.

### Hard rules in code, language in the AI

| Part | Who decides | Why |
|---|---|---|
| Room choice, cleaning, repairs | Plain rules in [`src/hotel`](src/hotel) | Must always be right and fast. Easy to test. |
| Booking comments, guest messages, the notice | Gemini, with a fixed JSON output shape | Free text needs language understanding. |
| `escalate`, refund wording | Rules in [`replies.js`](src/hotel/replies.js) | Money and safety are never left to the model. |

If Gemini is not configured, slow (over 12 seconds) or failing, the program falls back to
keyword rules, so replies still go out on time.

### Room choice

- Rooms ending 1–2 are single, 3–4 double, 5 family. A guest can get a bigger room, never a smaller one.
- Step-free guests only go to floor 1. Comments can add needs ("my husband uses a wheelchair").
- The smallest room that fits wins. Floor 1 is kept for guests who need it.
- Guests who are hardest to place (step-free, family) are placed first.
- A floor *wish* from a comment gives way when nothing else is free: a room on another floor beats a guest walking out.

### Cleaning and repairs

- Cleaners are sent to dirty, empty rooms. Rooms close to the 4-hour limit go first, then rooms a
  waiting guest could use, then rooms for guests arriving soon, then the oldest.
- One repair person, one job at a time. Unsafe rooms go first, then the oldest report.
  Broken rooms are not given to new guests until repaired.

### The old hotel system

- Requests are spaced to 4 a second (the limit is 5), leaving room for manual calls.
- Reads are retried with backoff. Writes are not retried blindly, because after a timeout we
  cannot know whether the action happened. The program re-checks the rooms first. Assigning
  the same room again is safe, so a failed assignment is retried with the *same* room and
  does not turn into a move.
- State is saved after every tick, so the program can be stopped, changed and resumed mid-day.

## Setup

Needs Node.js 22.9 or newer.

```bash
npm install
cp .env.example .env     # then fill in HOTEL_API_KEY and GEMINI_API_KEY
npm test
```

## Running a day

1. Start a day on the task page.
2. Start the program straight away:

   ```bash
   npm start
   ```

3. Watch the console. Every decision is printed with the hotel time and also written to
   `logs/run-*.jsonl`.
4. To change code mid-day, stop with `Ctrl+C`, edit, then continue where it left off:

   ```bash
   npm run resume
   ```

On the first practice day, `npm run recon` records everything the API returns into `recon/`,
without acting. That is the quickest way to check the real data shapes.

### When the notice arrives

The program beeps and prints the notice in purple. Gemini turns it into a plan, which is applied
straight away:

- rooms or floors to block (guests there are moved automatically)
- rooms to clean before anything else
- rooms for the repair person
- when the blocks are lifted again
- the number of cleaners

If Gemini fails three times, keyword rules read the room numbers and floors from the notice
instead. Anything the program cannot do by itself is printed as **"To do by hand"**.

For example, the practice notice *"A safety inspector is coming. Rooms 103 and 204 must be empty
and clean at 17:08 and stay that way for one hour"* becomes: block 103 and 204, move their
guests, clean both rooms first, and unblock at 18:08.

Check the plan and correct it with the control script if needed. Changes reach the running
program within a second:

```bash
npm run ctl -- block-floor 3        # take floor 3 out of service, guests are moved
npm run ctl -- unblock-floor 3
npm run ctl -- block-room 204
npm run ctl -- clean-first 204      # clean this room before any other
npm run ctl -- unblock-all
npm run ctl -- cleaners 1           # one cleaner went home
npm run ctl -- pause                # stop automatic actions while you act by hand
npm run ctl -- resume
npm run ctl -- rooms                # live room table
npm run ctl -- assign <bookingId> <room>
npm run ctl -- reply <messageId> yes safety,room_problem "Help is on the way."
npm run ctl                         # list all commands
```

The settings live in `data/overrides.json`, which can also be edited directly.

## Project layout

```
src/
  index.js            wires everything together and starts the loop
  config.js           settings from .env
  hotelApi.js         rate-limited API client with retries
  hotel/
    rules.js          every rule and limit from the assignment
    state.js          what the program knows, built from events and /rooms
    manager.js        the tick loop
    allocation.js     which room a guest gets
    housekeeping.js   where cleaners and the repair person go
    replies.js        topics, escalate flag, safe reply text
    overrides.js      settings a person can change mid-run
    store.js          saves state for resume
  ai/
    assistant.js      reads comments, messages and notices, with fallback
    prompts.js        instructions and output schemas for Gemini
    gemini.js         Gemini client
    keywordRules.js   fallback when the model is unavailable
    workQueue.js      limits parallel AI calls, urgent first
scripts/
  recon.js            records raw API data during a practice day
  ctl.js              manual control during a run
test/                 unit tests (node:test)
```
