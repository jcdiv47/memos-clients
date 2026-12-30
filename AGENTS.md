# Memos

The app is `MemosNSH/`: TSX on Native Shell (NSH) 0.12, one code base for macOS and iOS. Its README says what it does
and where the code lives.

## Done means

```sh
bun scripts/check-conventions.ts                     # the app's conventions, as checks
cd MemosNSH && nsh check && nsh test && nsh build    # types, headless tests, bundler warnings
```

CI runs both. New behavior gets a headless test (`nsh/test` against `tests/fakeServer.ts`) on the platforms it
changes, phone and Mac. When a check rejects something you believe is right, change the check, not the code around it.

## What no check catches

- Nothing that wraps a text input may take a `transform`: NSH hosts the input's native view in the parent of its
  outermost transformed ancestor, above that parent's other children, so a transform high up draws the input over
  whatever covers it.
- Every server field is read and written in both dialects (Memos 26.x `memos.api`, 0.31 `memos.api.v1`); the
  translation lives in `api/client.ts`.
- Controls are nsh-ui's 0.2 line (the one for NSH 0.11), composed in `ui/` and restyled by tokens in `theme.json`.
- Reuse what is there before adding to it: a memo command belongs in `components/memoCommands.tsx` (every menu, the
  context menu and the shortcuts read it), a control in `ui/`, a token in `theme.json` or `ui/motion.ts`.
