# Responsiveness profile (2026-12-08)

Why the app feels less solid than the official native app: where input latency
and main-thread stalls come from, what was fixed, and what is left.

## TL;DR

- The Herdr agent screen re-rendered its **whole transcript** on every
  keystroke, every sheet open or close, and every switch back from the
  terminal. With a 180-item transcript that is 1060 components per keystroke,
  compared with 43 in a normal thread. Cost grows linearly with transcript
  length, which matches the ~200-250 ms per-key stalls seen on the Redmi
  during promo recording.
- Fixed in `src/herdr/HerdrScreens.tsx`: rows are memoized with stable props,
  and the chat stays mounted (hidden) under the terminal. A keystroke now
  renders 21 components (commit 16-18 ms down to 4-5 ms at 6x CPU throttle).
  Switching back to chat dropped from a 70-133 ms commit to 3-5 ms.
- Next biggest cause, not fixed here: thread scrolling re-renders the thread
  shell (Composer, TimelineRail, ComposerGoal, ContextRing) on every
  virtualizer range change (see cause 3).

## Method and limits

The Redmi Note 13 Pro+ was **not connected** to this machine during the work
(adb listed only the Fold7, which is off limits). All numbers come from an
emulation harness instead. Absolute milliseconds will differ on the phone;
component counts, commit costs and the ratios between scenarios transfer.

- Desktop Chrome (headless, Playwright) on an Apple M2, 412x915 viewport at
  DPR 2.625, touch, `Emulation.setCPUThrottlingRate` 6 (approximating the
  Redmi WebView). GPU, raster, IME and Android input dispatch are not
  emulated.
- Production `vite build` of the screenshot fixture (mode `screenshots`), with
  `react-dom` aliased to its profiling build so commits report
  `actualDuration`.
- React commits come from a DevTools-hook stub that counts rendered
  components per commit. Latency comes from Event Timing (input to next
  paint, 8 ms granularity, entries of 16 ms or more), input-to-frame-end
  (rAF plus MessageChannel), Long Tasks, Long Animation Frames and a rAF
  frame-gap recorder.
- Long Herdr transcript: the fixture's 9 items repeated 20 times (180 items,
  80 rendered message rows), applied by the harness at build time. The repo
  fixture is unchanged.
- The host was shared with other agents (load average 6-24 on 8 cores).
  Wall-clock timings varied 2-4x between runs. React render counts were
  exact and stable. Before and after ran back to back, twice, under the same
  load.

The harness is not part of the repo. To repeat it, re-create it from the
description above.

## Baseline (before), CPU 6x

| Interaction                                  | Result                                                                               | React work                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Keystroke, Herdr composer, long transcript   | Input to next paint p50 40-160 ms across runs; every key a long task                 | 1060 components per commit, commit p50 17-86 ms                     |
| Keystroke, Herdr composer, 9-item transcript | p50 24-48 ms                                                                         | 72 components (still every row)                                     |
| Keystroke, thread composer (control)         | p50 16-24 ms, no long tasks                                                          | 43 components; rows are memoized                                    |
| Herdr sub-agent sheet open                   | Tap to painted p50 127-253 ms, 10-21% dropped frames                                 | 1224 components                                                     |
| Herdr sub-agent sheet close                  | Tap to removed p50 395 ms, up to 167 ms frame gaps                                   | 1060 components, landing as the exit animation ends                 |
| Same `BottomSheet` in a thread (control)     | Open 50-81 ms, close 325-360 ms (250 ms is the designed exit)                        | 15 components                                                       |
| Herdr terminal to chat                       | Tap to painted p50 126-199 ms, one long task of ~90 ms                               | Whole transcript mounted again: 1140 components                     |
| Herdr chat to terminal                       | p50 ~80 ms; first switch 212-470 ms (lazy chunk)                                     | 17 components; cost is xterm's first frame (45-58 ms forced layout) |
| Tap thread list row to thread painted        | p50 108-230 ms; press feedback p50 24 ms                                             | ThreadView plus MarkdownContent mount                               |
| Long-press message to action sheet           | p50 500 ms, of which 450 ms is the designed hold (`DUR_HOLD_MS`); 24-56 ms beyond it | 55 components                                                       |
| Fling-scroll, long thread                    | 4-24% dropped frames (load-dependent); 0.4% at 1x                                    | ~1 commit per frame, ThreadView plus shell re-rendered every frame  |

## Causes, ranked by measured impact

### 1. Herdr agent screen renders the whole transcript on any screen state change (fixed)

`AgentPaneContent` owns the draft and about 40 other UI states. `HerdrChatMessage`
and `MessageView` were not memoized. Each render also passed every row a new
inline `capabilities` object and a new `below` element, which also defeated
the memo on `PartView`. So every keystroke, sheet toggle and long-press
re-rendered every row and every Lucide icon inside it. Interactions affected:
typing, sub-agent sheet open and close, the long-press menu and the view
switch.

### 2. Terminal to chat mounts the whole transcript again (fixed)

The chat was rendered conditionally (`view === 'chat' ? … : …`), so returning
from the terminal mounted every row again, including markdown.

### 3. Thread scroll re-renders the thread shell every frame (proposed)

`useVirtualizer` lives in `ThreadView` (`src/screens/ThreadScreen.tsx`), and
`@tanstack/react-virtual` calls `flushSync` on range changes and on
`isScrolling` flips. Every scroll frame therefore re-renders `ThreadView`
together with Composer, TimelineRail, ComposerGoal and ContextRing
(~620 commits over 10 flings). The virtualizer's scroll listener also shows
82-350 ms of forced layout. Newly mounted rows pay MarkdownContent (~4 ms
each at 6x).

Proposed fix: extract a memoized `ThreadMessageList` that owns the scroller,
the virtualizer, the rows, the pending-assistant slot and TimelineRail. Give
it stable props and expose `scrollToIndex`/`scrollToBottom` through
`useImperativeHandle`. Range changes then render only the list. Composer.tsx
itself needs no change. It is not implemented here: the change restructures
the 3.6k-line `ThreadView` around the Composer wiring that other chats are
editing today, so it should land on its own after those merges.

### 4. First switch to the terminal and xterm's first frame (proposed)

The first switch loads the lazy `TerminalView` chunk (212-470 ms). Each switch
then pays 45-58 ms of forced layout in xterm's first frame. Proposed fix:
preload the chunk when the agent screen mounts (idle callback), and keep a
visited terminal mounted but hidden, with a guard that skips `fit` while its
width is 0.

### 5. Long-press feedback (described only; the fix sits in owned components)

Post-hold latency is small (24-56 ms). What may feel less solid than native is
that nothing visibly charges during the 450 ms hold on message rows, and the
lift probe does layout work in the sheet's first commit. Both live in the
`MessageActionSheet` and long-press lift path, which another chat owns.

### Checked and not supported by the data

Tunnel latency context churn, background polls, BottomSheet backdrop paint,
`backdrop-filter`, press-state CSS and the thread composer itself. None of
them showed up in any measured commit or frame. Non-passive touch listeners
and compositor effects need a device trace.

## Before and after (causes 1 and 2), CPU 6x

Two back-to-back pairs on the same host load. "Before" is the build of
`99983e6`, "after" includes the fix.

| Interaction                                              | Before                       | After                   |
| -------------------------------------------------------- | ---------------------------- | ----------------------- |
| Herdr keystroke, long transcript: components per commit  | 1060                         | 21                      |
| Herdr keystroke, long transcript: commit p50             | 16.6 / 18.0 ms               | 5.3 / 3.7 ms            |
| Herdr keystroke, long transcript: input to frame end p50 | 31.4 / 34.1 ms               | 25.2 / 22.4 ms          |
| Herdr keystroke, 9 items: components per commit          | 72                           | 21                      |
| Sub-agent sheet open: components                         | 1224                         | 185 (the sheet itself)  |
| Sub-agent sheet close: largest commit                    | 1060 components, 16-29 ms    | 172 components, 6-7 ms  |
| Terminal to chat: commit                                 | 1140 components, 70 / 133 ms | 21 components, 3 / 5 ms |
| Terminal to chat: input to next paint p50                | 120 / 240 ms                 | 64 / 112 ms             |
| Thread keystroke (control, unchanged code)               | 43 components                | 43 components           |

Under this lighter host load the wall-clock gain per keystroke is small,
because the remaining per-key cost is fixed overhead and noise. The removed
work is the part that grows with the transcript: on the phone, with real
sessions longer than 80 rows, that was the 200-250 ms stall. Sheet-open wall
time did not improve measurably. That commit is now dominated by the sheet's
own content (40 `SettingsRow`s) and the open animation, and the run-to-run
spread was larger than the difference.

## Still to verify on the Redmi

1. Install a build with these commits and record a Chrome DevTools
   Performance trace while typing in a long Herdr chat. Expect no
   `HerdrChatMessage` or `MessageView` in the keystroke commit, and no per-key
   long task.
2. Close the sub-agent sheet, then switch terminal to chat. Expect no frames
   over 50 ms from React work.
3. Fling a long thread, as the baseline for cause 3.
