# src/lib rules
- Judge signatures (`judgeSignature.ts`) live in `judge_signatures` (admin-managed, judge reads own only), not on `judges`, whose rows the whole school can read; ballots snapshot the bound signature through the `ballots_bind_signature` insert trigger when `submit_ballot(..., _sign)` signs, so clients never upload a snapshot and later rebinding cannot alter submitted ballots.
