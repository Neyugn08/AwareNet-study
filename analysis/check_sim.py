#!/usr/bin/env python3
"""Checks analysis.py on simulated data (proposal 8: "check it recovers the planted effect and
reports nothing on null data"). Each check prints PASS or FAIL; exit code 1 if any fails.

  1. Parsing: a Sheet CSV with the JSON split over several columns reads back identically.
  2. Exclusions: every planted bad row is excluded for its planted reason, and no clean row is.
  3. Null data (no effect), many datasets of 50 per arm:
       H1 family-wise false-positive rate (either Holm-adjusted contrast p < .05) <= 5%;
       H2 false-positive rate <= 5%.
  4. Planted effect: the C-N and C-P estimates are unbiased against the true population
     difference, the 95% CIs cover it ~95% of the time, and the power is reported.

Usage: analysis/.venv/bin/python analysis/check_sim.py [--reps 300]
"""
import argparse
import json
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import analysis as A  # noqa: E402
import anonymise as N  # noqa: E402
import simulate as S  # noqa: E402

ITEMS = A.load_items()
RESULTS = []


def check(name, ok, detail):
    RESULTS.append(ok)
    print(f'[{"PASS" if ok else "FAIL"}] {name}: {detail}')


def dataset(seed, prm, n=50, contam=S.CONTAM):
    sessions, retests, truth = S.simulate(n, prm, seed, contam, retest=False)
    payloads, dups = A.dedupe(sessions)
    df, _ = A.build(payloads, ITEMS)
    df = df[~df['pilot']]
    df_x, _ = A.flag_exclusions(df)
    return df_x[~df_x['excluded']], df_x, truth, dups


def check_parsing():
    sessions, retests, _ = S.simulate(5, S.NULL, 7, retest=True)
    with tempfile.TemporaryDirectory() as d:
        S.write_sheet_csv(sessions, Path(d) / 's.csv', cell_limit=2500)  # forces 3-5 columns per row
        S.write_sheet_csv(retests, Path(d) / 'r.csv', 'retest', cell_limit=2500)
        back = A.read_payloads(Path(d) / 's.csv')
        back_r = A.read_payloads(Path(d) / 'r.csv')
    same = json.dumps(back, sort_keys=True) == json.dumps(sessions, sort_keys=True)
    same_r = json.dumps(back_r, sort_keys=True) == json.dumps(retests, sort_keys=True)
    check('parsing', same and same_r, f'{len(back)} sessions and {len(back_r)} retests read back from split cells')


def check_anonymise():
    """anonymise.py removes every code, and the analysis of the anonymised file gives the same
    tables (including the linked retest) as the raw coded export."""
    import filecmp
    sessions, retests, _ = S.simulate(50, S.EFFECT, 21, retest=True)
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        S.write_sheet_csv(sessions, d / 's.csv')
        S.write_sheet_csv(retests, d / 'r.csv', 'retest')
        A.main([str(d / 's.csv'), '--retest', str(d / 'r.csv'), '--out', str(d / 'raw'), '--unblind'])
        anon, _ = N.anonymise(A.dedupe(sessions)[0], retests)
        (d / 'anon.jsonl').write_text('\n'.join(json.dumps(x, ensure_ascii=False) for x in anon), encoding='utf-8')
        A.main([str(d / 'anon.jsonl'), '--out', str(d / 'anon'), '--unblind'])
        text = (d / 'anon.jsonl').read_text(encoding='utf-8')
        no_codes = 'completionCode' not in text and 'retestCode' not in text and 'AN-' not in text
        tables = ['h1_primary', 'e6_retest', 'e6_attrition', 'exclusions']
        same = all(filecmp.cmp(d / 'raw' / 'tables' / f'{t}.csv', d / 'anon' / 'tables' / f'{t}.csv', shallow=False) for t in tables)
        osf = (d / 'anon' / 'participants.csv').read_text(encoding='utf-8')
        safe = 'age_band' in osf and ',age,' not in osf.splitlines()[0] and 'retest_code' not in osf
    check('anonymisation', no_codes and same and safe,
          f'no codes left: {no_codes}; tables {tables} identical to the raw export: {same}; OSF file age-banded, no codes: {safe}')


def check_exclusions():
    _, df_x, truth, dups = dataset(11, S.NULL)
    kinds = df_x['sessionId'].map(truth['kinds'])
    expected = {'attention': 'x_attention', 'speed': 'x_speed', 'straightline': 'x_straightline',
                'dishonest': 'x_honesty', 'ineligible': 'x_ineligible'}
    problems = []
    for kind, col in expected.items():
        planted = kinds == kind
        if not df_x.loc[planted, col].all():
            problems.append(f'{kind}: {int((~df_x.loc[planted, col]).sum())} planted rows not caught')
    clean_excluded = int((df_x['excluded'] & (kinds == 'ok')).sum())
    if clean_excluded:
        problems.append(f'{clean_excluded} clean rows excluded')
    if dups != truth['duplicates']:
        problems.append(f'duplicates {dups} vs planted {truth["duplicates"]}')
    counts = {k: int((kinds == k).sum()) for k in expected}
    check('exclusions', not problems, '; '.join(problems) or f'planted {counts}, duplicates {dups}: all caught, no clean row excluded')


def run_reps(prm, reps, n):
    rows = []
    for r in range(reps):
        df, *_ = dataset(1000 + r, prm, n)
        _, t1 = A.primary(df)
        _, t2 = A.secondary(df)
        _, tfa = A.fa_check(df)
        t1 = t1.set_index('contrast')
        rows.append({'cn': t1.loc['C-N', 'diff'], 'cn_lo': t1.loc['C-N', 'ci_lo'], 'cn_hi': t1.loc['C-N', 'ci_hi'],
                     'cp': t1.loc['C-P', 'diff'], 'cp_lo': t1.loc['C-P', 'ci_lo'], 'cp_hi': t1.loc['C-P', 'ci_hi'],
                     'cn_d': t1.loc['C-N', 'd'], 'cn_holm': t1.loc['C-N', 'p_holm'], 'cp_holm': t1.loc['C-P', 'p_holm'],
                     'pn_p': t1.loc['P-N', 'p'], 'h2_p': t2['p'].iloc[0], 'h2_diff': t2['diff'].iloc[0],
                     'h3_p': t2['p'].iloc[1], 'sec_holm_min': t2['p_holm'].min(),
                     'fa_cn_p': tfa.set_index('contrast').loc['C-N', 'p']})
    import pandas as pd
    return pd.DataFrame(rows)


def true_diffs(prm):
    b, _ = S.item_params(S.load_items())
    items = S.load_items()
    m = {a: np.mean([S.expected_post_disc(a, prm, f, items, b) for f in 'XY']) for a in 'NPC'}
    return m['C'] - m['N'], m['C'] - m['P']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--reps', type=int, default=300)
    ap.add_argument('--n', type=int, default=50)
    a = ap.parse_args()
    check_parsing()
    check_exclusions()
    check_anonymise()

    R = a.reps
    mc = 2 * np.sqrt(0.05 * 0.95 / R)  # 2 Monte Carlo SEs around a 5% rate
    null = run_reps(S.NULL, R, a.n)
    fwer = ((null['cn_holm'] < .05) | (null['cp_holm'] < .05)).mean()
    check('null H1 family-wise error', fwer <= 0.05 + mc, f'{fwer:.3f} of {R} null datasets had a Holm p < .05 (limit .05 + {mc:.3f})')
    h2 = (null['h2_p'] < .05).mean()
    check('null H2 false positives', h2 <= 0.05 + mc, f'{h2:.3f} (limit .05 + {mc:.3f})')
    sec = (null['sec_holm_min'] < .05).mean()
    check('null secondary family (H2+H3, Holm) error', sec <= 0.05 + mc, f'{sec:.3f} (limit .05 + {mc:.3f})')
    fa = (null['fa_cn_p'] < .05).mean()
    check('null false-alarm check (C-N) false positives', fa <= 0.05 + mc, f'{fa:.3f} (limit .05 + {mc:.3f})')
    print(f'       null E1 (P-N, unadjusted) p < .05: {(null["pn_p"] < .05).mean():.3f}; mean C-N estimate {null["cn"].mean():+.4f} (truth 0)')

    eff = run_reps(S.EFFECT, R, a.n)
    t_cn, t_cp = true_diffs(S.EFFECT)
    for name, col, truth in (('C-N', 'cn', t_cn), ('C-P', 'cp', t_cp)):
        bias = eff[col].mean() - truth
        se = eff[col].std() / np.sqrt(R)
        cover = ((eff[f'{col}_lo'] <= truth) & (truth <= eff[f'{col}_hi'])).mean()
        cse = 2 * np.sqrt(0.95 * 0.05 / R)
        check(f'effect {name} recovery', abs(bias) <= 3 * se and abs(cover - 0.95) <= cse + 0.01,
              f'true diff {truth:.3f}, mean estimate {eff[col].mean():.3f} (bias {bias:+.4f}, MC SE {se:.4f}); '
              f'95% CI coverage {cover:.3f}')
    print(f'       planted effect: mean d (C-N) {eff["cn_d"].mean():.2f}; power H1a (C-N, Holm) {(eff["cn_holm"] < .05).mean():.2f}, '
          f'H1b (C-P, Holm) {(eff["cp_holm"] < .05).mean():.2f}, H2 {(eff["h2_p"] < .05).mean():.2f} at n = {a.n} per arm')
    print('ALL PASS' if all(RESULTS) else 'SOME CHECKS FAILED')
    sys.exit(0 if all(RESULTS) else 1)


if __name__ == '__main__':
    main()
