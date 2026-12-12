# Working in Pankti

## Commit and push each completed change

- Treat each independently reviewable change as a checkpoint. Keep a fix or feature together with the tests it needs. Give unrelated fixes, experiments, and documentation updates their own commits.
- As soon as a checkpoint works, run the relevant checks, inspect the diff, and stage only the files or hunks for that change. Leave other contributors’ work alone.
- Commit with a message describing the outcome. Push that commit to the remote branch designated for the task and verify that the remote contains it before starting the next change. For long-running work, push completed checkpoints while the remaining work continues.
- If checks or a push fail, resolve the problem and retry. Report any unresolved blocker and distinguish local commits from verified pushes. Never force-push to satisfy a checkpoint.
- In the handoff, list the pushed commit IDs and what each changed. Follow any explicit user instruction to hold commits or pushes.

## Forecast evaluation

Use Delhi NCR delivery and Jalgaon reconstructed dine-in sales for current forecast training comparisons, backtests and reports. Kolkata is retired from the active evaluation.

## Overview voice regression checks

For changes to Overview speech, interpretation, or shop actions, run the interaction suite against the disposable shops (`npm run eval:overview`). Use `npm run eval:overview:audio` for speech recognition and reply audio, and `npm run eval:overview:turns` for pause and interruption decisions. Add a regression for any new failure. Report text, synthesized audio, and browser playback results separately. Each hosted run uses the configured provider credentials.
