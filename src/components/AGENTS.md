# Meeting tools
- The meeting projection reads only scoped ballot judge IDs on its own authenticated page, never candidate vote totals or credentials, so projecting progress cannot disclose choices.
- Individual credential slips reuse the school-authorized password-book function and encode only the public school login URL in QR codes; keep passwords in component memory and clear by unmounting on close.- Judge live status uses `judge_presence` heartbeats (stage only, never choices; stale after 60s = 未登录) combined with ballots for 已完成提交, so the monitor reveals progress without disclosing votes.

- Judge lists, receipts and previews share judgeOrder category names and full-round nonblank-note visibility so filtering cannot shift columns.
- Object-page session creation freezes explicit candidate IDs and an integer session quota in a draft, rereading selected rows before saving; this reuses existing ballot validation without expanding the roster by category.
