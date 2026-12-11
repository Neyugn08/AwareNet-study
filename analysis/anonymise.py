#!/usr/bin/env python3
"""Turn the coded (pseudonymous) export into an anonymous one (proposal section 6).

Run ONCE, after the last payment, the retest close and the withdrawal deadline, and after any
withdrawal requests have been honoured:
  1. links each retest to its session by the retest code (first retest per code; later ones dropped);
  2. embeds the retest in the session and removes completionCode and retestCode everywhere;
  3. writes one JSON line per session. analysis.py reads this file directly
     (python analysis.py anon_sessions.jsonl) and finds the embedded retests itself.
Then delete the code columns (or the whole Sheets) and the raw CSV exports: from that moment no
answer can be traced to a payment.

Withdrawals: list completion codes to delete with --withdraw CODE [CODE ...].

Usage: analysis/.venv/bin/python analysis/anonymise.py SESSIONS.csv [--retest RETEST.csv]
           --out anon_sessions.jsonl [--withdraw AN-XXXX-XXXX ...]
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from analysis import dedupe, read_payloads  # noqa: E402


def anonymise(sessions, retests, withdraw=()):
    withdraw = set(withdraw)
    kept = [d for d in sessions if d.get('completionCode') not in withdraw]
    by_code = {}
    for r in retests or []:
        by_code.setdefault(r.get('retestCode'), r)  # first retest per code only
    out = []
    for d in kept:
        d = json.loads(json.dumps(d))
        r = by_code.get(d.get('retestCode')) if d.get('retestCode') else None
        if r:
            d['retest'] = {'startedAt': r['startedAt'], 'totalMs': r.get('totalMs'), 'data': r['data']}
        d.pop('completionCode', None)
        d.pop('retestCode', None)
        out.append(d)
    return out, len(sessions) - len(kept)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('sessions')
    ap.add_argument('--retest')
    ap.add_argument('--out', required=True)
    ap.add_argument('--withdraw', nargs='*', default=[])
    a = ap.parse_args()
    sessions, dups = dedupe(read_payloads(a.sessions))
    retests = read_payloads(a.retest) if a.retest else []
    out, removed = anonymise(sessions, retests, a.withdraw)
    text = '\n'.join(json.dumps(d, ensure_ascii=False) for d in out) + '\n'
    if 'AN-' in text or '"R-' in text:
        sys.exit('a code pattern is still present; not written')
    Path(a.out).write_text(text, encoding='utf-8')
    linked = sum(1 for d in out if 'retest' in d)
    print(f'wrote {len(out)} sessions ({linked} with a linked retest; {removed} withdrawn; {dups} duplicate rows dropped) '
          f'to {a.out}. Now delete the code columns / Sheets and the raw exports.')


if __name__ == '__main__':
    main()
