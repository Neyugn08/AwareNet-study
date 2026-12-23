#!/usr/bin/env python3
"""AwareNet online study: the preregistered analysis.

Reads the Google Sheet export ("sessions" tab downloaded as CSV) or a folder of session JSON files,
scores every participant from items.json, applies the preregistered exclusions, fits the models
and writes a report (report.md) plus every table (tables/*.csv) and the anonymised per-participant
dataset for OSF (participants.csv).

Plan: AwareNet docs/research/research_proposal.txt, sections 3 (H1, H2, E1-E7), 4.2 (scores),
4.5 (retest), 4.6 (GFM) and 8 (exclusions, models, robustness, blinding). Every choice the
proposal leaves open is marked [DECIDE] here and in the report, to settle before preregistering.

Usage (from the repo root):
  analysis/.venv/bin/python analysis/analysis.py SESSIONS [--retest RETEST.csv] [--out DIR]
                                                 [--pilot] [--unblind]
  SESSIONS: the sessions tab as CSV, or a directory of *.json session files.
  --pilot    analyse the pilot rows only (form difficulty, reliability, ceiling, timings).
  --unblind  show the real arm names. Without it the arms are masked letters (proposal 8:
             "arm codes are random letters until the main models are run").
Verified on simulated data: analysis/check_sim.py.
"""
import argparse
import csv
import json
import re
import secrets
import sys
from datetime import datetime, timedelta, timezone
from itertools import combinations
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.formula.api as smf
from scipy import stats
from statsmodels.stats.anova import anova_lm
from statsmodels.stats.multitest import multipletests

csv.field_size_limit(sys.maxsize)
ROOT = Path(__file__).resolve().parent.parent
ARMS = ['N', 'P', 'C']
TAUGHT_TRICKS = {'bonus_wagering', 'ldw', 'past_results', 'coin_packs'}  # the 4 study cards
TRANSFER_TRICKS = {'countdown', 'winner_feed', 'streak_vip'}             # no card covers these
# E3 (agreed by the author 5/12): the proposal names "social casino vs real-money distinction items" but lists no
# items. Sets by trick type: coin packs are social casino; deposit bonuses, losses
# disguised as wins and winner feeds are shown with real money. Past results, countdowns and
# VIP/streak items appear in both settings and are left out. Replace with a per-item "setting"
# field in items.json if you tag the items yourself (that field wins when present).
SETTING_BY_TRICK = {'coin_packs': 'social', 'bonus_wagering': 'money', 'ldw': 'money', 'winner_feed': 'money'}
GFM_KEY = {1: 'c', 2: 'c', 3: 'a', 4: 'c', 5: 'a', 6: 'a', 7: 'a', 8: 'd', 9: 'a', 10: 'a'}
GFM_TAUGHT = [1, 2, 4, 10]
GFM_UNTAUGHT = [3, 5, 6, 7, 8, 9]
EXCLUDING_ACTIVITIES = {'bet_online', 'casino', 'sports_bet', 'doi_thuong', 'cards_money'}
FLAGGED_PAGES = ['p1', 'p3', 'p4', 'p6']
PROBE_CORRECT = {'N': 'none_seen', 'P': 'badge', 'C': 'card'}
VN = timezone(timedelta(hours=7))
RETEST_WINDOW_DAYS = (7, 10)              # proposal 4.5, local (Vietnam) calendar days
RETEST_HARD_CLOSE = datetime(2026, 12, 29, 23, 59, 59, tzinfo=VN)
EXCLUSION_REASONS = ['ineligible', 'attention', 'speed', 'straightline', 'honesty']


# ----------------------------------------------------------------------------------------------
# Loading
# ----------------------------------------------------------------------------------------------
def read_payloads(path):
    """Session (or retest) JSON payloads from a Sheet CSV export, a .jsonl file or a folder."""
    path = Path(path)
    if path.is_dir():
        return [json.loads(p.read_text(encoding='utf-8')) for p in sorted(path.glob('*.json'))]
    if path.suffix == '.jsonl':
        return [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines() if line.strip()]
    with open(path, newline='', encoding='utf-8') as f:
        rows = list(csv.reader(f))
    start = rows[0].index('json')  # Code.gs splits long JSON over this and the following columns
    out = []
    for r in rows[1:]:
        if not any(c.strip() for c in r):
            continue
        cells = [c for c in r[start:] if c != '']
        text = ''.join(cells)
        try:
            out.append(json.loads(text))
        except json.JSONDecodeError:
            # Only if the export kept Code.gs's leading apostrophes (Sheets normally drops them).
            out.append(json.loads(''.join(c[1:] if c.startswith("'") else c for c in cells)))
    return out


def dedupe(payloads):
    seen, out, dups = set(), [], 0
    for d in payloads:
        if d.get('sessionId') in seen:
            dups += 1
            continue
        seen.add(d.get('sessionId'))
        out.append(d)
    return out, dups


def load_items(path=ROOT / 'items.json'):
    items = json.loads(Path(path).read_text(encoding='utf-8'))['quiz']
    for it in items:
        it['manip'] = it['answer'] == 'trick'
        it['type'] = 'taught' if it['trick'] in TAUGHT_TRICKS else 'transfer' if it['trick'] in TRANSFER_TRICKS else 'ordinary'
        it['setting'] = it.get('setting') or SETTING_BY_TRICK.get(it['trick'])
    return {it['id']: it for it in items}


# ----------------------------------------------------------------------------------------------
# Scoring (proposal 4.2)
# ----------------------------------------------------------------------------------------------
def dprime(hits, n_sig, fas, n_noise):
    """d' with the log-linear correction (Hautus, 1995): add 0.5 to counts and 1 to trials."""
    h = (hits + 0.5) / (n_sig + 1)
    f = (fas + 0.5) / (n_noise + 1)
    return stats.norm.ppf(h) - stats.norm.ppf(f)


def score_test(q, items, prefix):
    """Scores for one 12-item test. Returns (scores dict, per-item long rows)."""
    form_items = [it for it in items.values() if it['form'] == q['form']]
    answers = {a['id']: a for a in q['items']}
    missing = [it['id'] for it in form_items if it['id'] not in answers]
    if missing:
        raise ValueError(f'{prefix}: missing answers for {missing}')
    manip = [it for it in form_items if it['manip']]
    ordinary = [it for it in form_items if not it['manip']]
    yes = {i: bool(answers[i]['yes']) for i in answers}
    hits = sum(yes[it['id']] for it in manip)
    fas = sum(yes[it['id']] for it in ordinary)
    s = {
        'form': q['form'],
        'hit': hits / len(manip),
        'fa': fas / len(ordinary),
        'dprime': dprime(hits, len(manip), fas, len(ordinary)),
        'hit_taught': np.mean([yes[it['id']] for it in manip if it['type'] == 'taught']),
        'hit_transfer': np.mean([yes[it['id']] for it in manip if it['type'] == 'transfer']),
        # Trick naming: answered yes AND picked the item's own trick, over all manipulative items.
        'naming': np.mean([yes[it['id']] and answers[it['id']].get('trick') == it['trick'] for it in manip]),
        'yes_all_same': len(set(yes.values())) == 1,
        'rt_median_ms': float(np.median([answers[i].get('rtMs', np.nan) for i in answers])),
    }
    s['disc'] = s['hit'] - s['fa']
    for setting in ('social', 'money'):
        vals = [yes[it['id']] for it in manip if it['setting'] == setting]
        s[f'hit_{setting}'] = np.mean(vals) if vals else np.nan
    appeals_m = [answers[it['id']].get('appeal') for it in manip]
    appeals_o = [answers[it['id']].get('appeal') for it in ordinary]
    s['appeal_manip'] = np.mean(appeals_m) if all(a is not None for a in appeals_m) else np.nan
    s['appeal_ord'] = np.mean(appeals_o) if all(a is not None for a in appeals_o) else np.nan
    long = [{'test': prefix, 'item': it['id'], 'form': it['form'], 'type': it['type'], 'trick': it['trick'],
             'yes': yes[it['id']], 'correct': yes[it['id']] == it['manip'],
             'named': yes[it['id']] and answers[it['id']].get('trick') == it['trick'] if it['manip'] else None,
             'appeal': answers[it['id']].get('appeal'), 'pos': answers[it['id']].get('pos')}
            for it in form_items]
    return {f'{prefix}_{k}': v for k, v in s.items()}, long


def score_session(d, items):
    x = d['data']
    sc, base, final, msg = x.get('screener', {}), x.get('baseline', {}), x.get('final', {}), x.get('msg', {})
    row = {
        'sessionId': d['sessionId'], 'pilot': bool(d.get('pilot')), 'arm': d['arm'], 'order': d['order'],
        'alloc_source': (x.get('alloc') or {}).get('source'),
        'age': sc.get('age'), 'lottery': bool(sc.get('lottery')), 'game_topup': bool(sc.get('gameTopup')),
        'eligible': (sc.get('age') is not None and 18 <= sc['age'] <= 24
                     and not EXCLUDING_ACTIVITIES.intersection(sc.get('activities') or [])),
        'gender': base.get('gender'), 'field': base.get('field'),
        'social_casino_freq': base.get('socialCasino'), 'ad_exposure_freq': base.get('adExposure'),
        'ac1_pass': bool(base.get('ac1Pass')), 'ac2_pass': bool(msg.get('ac2Pass')),
        'honest': final.get('honest'), 'retest_optin': final.get('retest'),
        'total_min': d['totalMs'] / 60000, 'hidden_min': (d.get('hiddenMs') or 0) / 60000,
        'reloads': d.get('reloads', 0), 'touch': bool((d.get('viewport') or {}).get('touch')),
        'viewport_w': (d.get('viewport') or {}).get('w'),
        'finished_at': d.get('finishedAt'), 'retest_code': d.get('retestCode'),
        'feedback': final.get('feedback') or '',
    }
    long = []
    for key, prefix in (('quiz_pre', 'pre'), ('quiz_post', 'post'), ('quiz_pilotz', 'pilotz')):
        if x.get(key):
            s, l = score_test(x[key], items, prefix)
            row.update(s)
            long += l
    row['straightline'] = bool(row['pre_yes_all_same'] and row['post_yes_all_same']
                               and row_yes(x['quiz_pre']) == row_yes(x['quiz_post']))
    # Browsing and the message (manipulation checks, E5)
    browse = x.get('browse') or []
    row['page_q_correct'] = sum(bool((b.get('q') or {}).get('correct')) for b in browse)
    row['page_dwell_mean_s'] = np.mean([b['durMs'] for b in browse]) / 1000 if browse else np.nan
    flagged = [b for b in browse if b.get('page') in FLAGGED_PAGES and b.get('msg')]
    for k in ('panelOpenMs', 'hoverMs', 'taps', 'moreOpens', 'panelCloses', 'panelReopens'):
        row[f'msg_{k}'] = sum((b['msg'].get(k) or 0) for b in flagged) if flagged else np.nan
    row['msg_badge_closed'] = sum(bool(b['msg'].get('badgeClosed')) for b in flagged) if flagged else np.nan
    row['probe'] = msg.get('probe')
    row['probe_seen'] = msg.get('seen')  # two-step probe (13/12); missing in pilot round 1
    row['probe_correct'] = msg.get('probe') == PROBE_CORRECT[d['arm']]
    for k, v in (msg.get('ratings') or {}).items():
        row[f'rating_{k}'] = v
    # GFM (4.6): answers stored as option letters in the original order
    g = (x.get('gfm') or {}).get('answers') or {}
    for n in range(1, 11):
        row[f'gfm{n}'] = int(g.get(str(n)) == GFM_KEY[n]) if g else np.nan
    if g:
        row['gfm_total'] = sum(row[f'gfm{n}'] for n in range(1, 11))
        row['gfm_taught'] = sum(row[f'gfm{n}'] for n in GFM_TAUGHT)
        row['gfm_untaught'] = sum(row[f'gfm{n}'] for n in GFM_UNTAUGHT)
    for l in long:
        l['sessionId'] = d['sessionId']
    return row, long


def row_yes(q):
    return {bool(a['yes']) for a in q['items']}


# ----------------------------------------------------------------------------------------------
# Exclusions (proposal 8, preregistered; applied in this order, each person counted under every
# rule they break, excluded if any)
# ----------------------------------------------------------------------------------------------
def flag_exclusions(df):
    df = df.copy()
    # [DECIDE] "< 1/3 of the median": median over all received non-pilot sessions, before any
    # exclusion (so the rule does not depend on the other rules).
    med = df['total_min'].median()
    df['x_ineligible'] = ~df['eligible']
    df['x_attention'] = ~(df['ac1_pass'] & df['ac2_pass'])
    df['x_speed'] = df['total_min'] < med / 3
    # [DECIDE] "identical answers on all quiz items": the same yes/no on all 24 pre+post items.
    df['x_straightline'] = df['straightline']
    df['x_honesty'] = df['honest'].eq(False)
    df['excluded'] = df[[f'x_{r}' for r in EXCLUSION_REASONS]].any(axis=1)
    return df, med


# ----------------------------------------------------------------------------------------------
# Statistics helpers
# ----------------------------------------------------------------------------------------------
def _cols(terms):
    return [re.sub(r'^C\((\w+)\)$', r'\1', t) for t in terms]


def pooled_sd(df, y, arms):
    g = [df.loc[df['arm'] == a, y].dropna() for a in arms]
    num = sum((len(v) - 1) * v.var(ddof=1) for v in g if len(v) > 1)
    den = sum(len(v) for v in g) - len(g)
    return float(np.sqrt(num / den)) if den > 0 else np.nan


def ancova(df, y, covs, contrasts, ref, cov_type='nonrobust'):
    """OLS y ~ arm + covariates; returns (fit, table of contrasts with d and 95% CIs).

    d = adjusted difference / pooled within-arm SD of y (raw, unadjusted); its CI is the CI of the
    difference divided by the same SD (the SD is treated as fixed: an approximation)."""
    data = df.dropna(subset=[y] + _cols(covs))
    arm_term = f"C(arm, Treatment('{ref}'))"
    res = smf.ols(f'{y} ~ {arm_term}' + ''.join(f' + {c}' for c in covs), data=data).fit(cov_type=cov_type)
    arms = sorted(data['arm'].unique())
    sd = pooled_sd(data, y, arms)
    rows = []
    for a, b in contrasts:
        L = np.zeros(len(res.params))
        for arm, sign in ((a, 1), (b, -1)):
            name = f'{arm_term}[T.{arm}]'
            if arm != ref:
                L[list(res.params.index).index(name)] += sign
        t = res.t_test(L)
        lo, hi = np.asarray(t.conf_int(alpha=0.05)).ravel()
        est = float(np.asarray(t.effect).ravel()[0])
        rows.append({'outcome': y, 'contrast': f'{a}-{b}', 'diff': est, 'ci_lo': lo, 'ci_hi': hi,
                     'p': float(np.asarray(t.pvalue).ravel()[0]), 'd': est / sd, 'd_lo': lo / sd, 'd_hi': hi / sd,
                     'n': int(res.nobs)})
    return res, pd.DataFrame(rows)


def assumption_checks(df, y, covs, ref, res):
    data = df.dropna(subset=[y] + _cols(covs))
    arm_term = f"C(arm, Treatment('{ref}'))"
    resid = res.resid
    out = {'outcome': y, 'n': int(res.nobs)}
    out['shapiro_p'] = float(stats.shapiro(resid).pvalue) if 3 <= len(resid) <= 5000 else np.nan
    groups = [resid[data['arm'] == a] for a in sorted(data['arm'].unique())]
    out['levene_p'] = float(stats.levene(*groups, center='median').pvalue)
    slope_cov = covs[0]
    inter = smf.ols(f'{y} ~ {arm_term} * {slope_cov}' + ''.join(f' + {c}' for c in covs[1:]), data=data).fit()
    out['slopes_equal_p'] = float(anova_lm(res, inter)['Pr(>F)'].iloc[1])
    out['skew_resid'] = float(stats.skew(resid))
    return out


def welch(a, b):
    a, b = pd.Series(a).dropna(), pd.Series(b).dropna()
    diff = a.mean() - b.mean()
    va, vb = a.var(ddof=1) / len(a), b.var(ddof=1) / len(b)
    se = np.sqrt(va + vb)
    df_ = (va + vb) ** 2 / (va ** 2 / (len(a) - 1) + vb ** 2 / (len(b) - 1))
    tcrit = stats.t.ppf(0.975, df_)
    sd = np.sqrt(((len(a) - 1) * a.var(ddof=1) + (len(b) - 1) * b.var(ddof=1)) / (len(a) + len(b) - 2))
    return {'mean_a': a.mean(), 'mean_b': b.mean(), 'diff': diff, 'ci_lo': diff - tcrit * se,
            'ci_hi': diff + tcrit * se, 'p_welch': float(stats.ttest_ind(a, b, equal_var=False).pvalue),
            'p_mannwhitney': float(stats.mannwhitneyu(a, b).pvalue), 'd': diff / sd, 'n_a': len(a), 'n_b': len(b)}


def wilson(k, n):
    if n == 0:
        return (np.nan, np.nan)
    z = 1.959964
    p = k / n
    c = (p + z * z / (2 * n)) / (1 + z * z / n)
    h = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return (c - h, c + h)


def kr20(X):
    X = np.asarray(X, dtype=float)
    X = X[~np.isnan(X).any(axis=1)]
    k = X.shape[1]
    if k < 2 or len(X) < 3:
        return np.nan
    p = X.mean(axis=0)
    var_total = X.sum(axis=1).var(ddof=0)
    return float(k / (k - 1) * (1 - (p * (1 - p)).sum() / var_total)) if var_total > 0 else np.nan


def omega_total(X):
    """McDonald's omega (total) from a one-factor principal-axis solution on Pearson (phi)
    correlations. Phi correlations understate loadings for binary items, so this is a lower
    estimate; good enough to check "omega around .6" (Leonard, 2018) and to compare forms."""
    X = np.asarray(X, dtype=float)
    X = X[~np.isnan(X).any(axis=1)]
    X = X[:, X.std(axis=0) > 0]
    if X.shape[1] < 3 or len(X) < 5:
        return np.nan
    R = np.corrcoef(X, rowvar=False)
    h2 = np.clip(1 - 1 / np.diag(np.linalg.pinv(R)), 0.005, 0.995)
    for _ in range(500):
        Rr = R.copy()
        np.fill_diagonal(Rr, h2)
        w, v = np.linalg.eigh(Rr)
        lam = v[:, -1] * np.sqrt(max(w[-1], 0))
        new = np.clip(lam ** 2, 0.005, 0.995)
        if np.max(np.abs(new - h2)) < 1e-7:
            break
        h2 = new
    if lam.sum() < 0:
        lam = -lam
    s = lam.sum()
    return float(s ** 2 / (s ** 2 + (1 - lam ** 2).sum()))


# ----------------------------------------------------------------------------------------------
# The planned models (also used by check_sim.py)
# ----------------------------------------------------------------------------------------------
def primary(df, ref='N'):
    """H1: post disc ~ arm + pre disc + order; contrasts C-N, C-P, Holm over the two. E1 (P-N)
    comes from the same model, unadjusted."""
    res, t = ancova(df, 'post_disc', ['pre_disc', 'C(order)'], [('C', 'N'), ('C', 'P'), ('P', 'N')], ref)
    h1 = t['contrast'].isin(['C-N', 'C-P'])
    t['p_holm'] = np.nan
    t.loc[h1, 'p_holm'] = multipletests(t.loc[h1, 'p'], method='holm')[1]
    t['role'] = np.where(h1, 'H1 (confirmatory)', 'E1 (exploratory)')
    return res, t


def secondary_h2(df, ref='N'):
    res, t = ancova(df, 'post_appeal_manip', ['pre_disc', 'C(order)'], [('C', 'N')], ref)
    t['role'] = 'H2 (secondary; predicted C < N, so a negative difference)'
    return res, t


def secondary_h3(df, ref='N'):
    """H3 (added 15/12, before preregistration): post-test hit rate on the 5 TAUGHT-trick items
    ~ arm + pre-test taught hit rate + order; predicted C > N (a positive difference)."""
    res, t = ancova(df, 'post_hit_taught', ['pre_hit_taught', 'C(order)'], [('C', 'N')], ref)
    t['role'] = 'H3 (secondary; predicted C > N, so a positive difference)'
    return res, t


def secondary(df, ref='N'):
    """Secondary family H2 + H3, Holm-corrected over the two (decided 15/12)."""
    r2, t2 = secondary_h2(df, ref)
    r3, t3 = secondary_h3(df, ref)
    t = pd.concat([t2, t3], ignore_index=True)
    t['p_holm'] = multipletests(t['p'], method='holm')[1]
    return (r2, r3), t


def fa_check(df, ref='N'):
    """Planned check (4.2): post-test false-alarm rate ~ arm + pre-test FA + order; C-N and C-P,
    two-sided, no correction (interpretive, not a hypothesis)."""
    res, t = ancova(df, 'post_fa', ['pre_fa', 'C(order)'], [('C', 'N'), ('C', 'P')], ref)
    t['role'] = 'planned check (two-sided, uncorrected)'
    return res, t


def interpret(h1, sec, fa):
    """Pre-registered reading of C vs N (decided 15/12). 'up'/'down' = p < .05 in that direction
    (Holm p for H1 and H3, plain p for false alarms); 'flat' otherwise."""
    def direction(t, contrast, pcol, role=None):
        r = t[(t['contrast'] == contrast) & (t['role'].str.startswith(role) if role else True)]
        if r.empty or not np.isfinite(r[pcol].iloc[0]):
            return 'n/a'
        return ('up' if r['diff'].iloc[0] > 0 else 'down') if r[pcol].iloc[0] < .05 else 'flat'
    d1 = direction(h1, 'C-N', 'p_holm')
    d3 = direction(sec, 'C-N', 'p_holm', 'H3')
    dfa = direction(fa, 'C-N', 'p')
    rules = {('up', 'up', 'flat'): 'the card improves telling tricks from honest pages',
             ('up', 'flat', 'flat'): 'the card improves discernment (not specifically on taught tricks)',
             ('flat', 'up', 'up'): 'the card raises suspicion of everything, not discrimination',
             ('flat', 'up', 'flat'): 'the card helps on taught tricks, but the net gain in discernment is too small to detect at this sample size',
             ('flat', 'flat', 'flat'): 'no detectable effect of the card',
             ('flat', 'flat', 'up'): 'the card raises suspicion of honest pages without better trick detection',
             ('down', 'flat', 'up'): 'the card lowers discernment by raising suspicion of honest pages',
             ('down', 'up', 'up'): 'the card raises suspicion more than it improves detection'}
    reading = rules.get((d1, d3, dfa), 'pattern not covered by the pre-registered table: describe it, do not interpret it as support')
    return {'H1 discernment C-N': d1, 'H3 taught hits C-N': d3, 'false alarms C-N': dfa, 'reading': reading}


def blinded_pairs(arms):
    return list(combinations(sorted(arms), 2))


# ----------------------------------------------------------------------------------------------
# Report helpers
# ----------------------------------------------------------------------------------------------
def fmt(v, nd=2):
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return ''
    if isinstance(v, (bool, np.bool_)):
        return 'yes' if v else 'no'
    if isinstance(v, (int, np.integer)):
        return str(v)
    if isinstance(v, (float, np.floating)):
        return f'{v:.{nd}f}'
    return str(v)


def fmt_p(p):
    if p is None or np.isnan(p):
        return ''
    return '<.001' if p < 0.001 else f'{p:.3f}'


def md_table(df, pcols=('p', 'p_holm', 'p_welch', 'p_mannwhitney', 'shapiro_p', 'levene_p', 'slopes_equal_p')):
    cols = list(df.columns)
    lines = ['| ' + ' | '.join(map(str, cols)) + ' |', '|' + '---|' * len(cols)]
    for _, r in df.iterrows():
        lines.append('| ' + ' | '.join(fmt_p(r[c]) if c in pcols else fmt(r[c]) for c in cols) + ' |')
    return '\n'.join(lines)


class Report:
    def __init__(self, out):
        self.out = Path(out)
        (self.out / 'tables').mkdir(parents=True, exist_ok=True)
        self.lines = []

    def h(self, text, level=2):
        self.lines += ['', '#' * level + ' ' + text, '']

    def p(self, text):
        self.lines += [text, '']

    def table(self, name, df, note=None):
        df.to_csv(self.out / 'tables' / f'{name}.csv', index=False)
        self.lines += [f'Table `{name}`' + (f': {note}' if note else ''), '', md_table(df), '']

    def write(self):
        (self.out / 'report.md').write_text('\n'.join(self.lines).strip() + '\n', encoding='utf-8')


# ----------------------------------------------------------------------------------------------
# Main analysis
# ----------------------------------------------------------------------------------------------
def build(payloads, items):
    rows, long = [], []
    for d in payloads:
        if d.get('type', 'session') != 'session':
            continue
        r, l = score_session(d, items)
        rows.append(r)
        long += l
    return pd.DataFrame(rows), pd.DataFrame(long)


def analyse_main(df_all, long_all, rep, retest_payloads, items, unblind, dups):
    df_all = df_all[~df_all['pilot']].copy()
    df_x, med = flag_exclusions(df_all)
    df = df_x[~df_x['excluded']].copy()

    # Masking (proposal 8). Message-specific tables reveal the arms (only P and C have ratings,
    # only C has a panel), so they are written only when unblinded.
    if unblind:
        ref, h1_contrasts = 'N', None
    else:
        letters = secrets.SystemRandom().sample(['K', 'Q', 'W'], 3)
        mask = dict(zip(ARMS, letters))
        (rep.out / 'blind_key.json').write_text(json.dumps(mask), encoding='utf-8')
        for frame in (df_x, df):
            frame['arm'] = frame['arm'].map(mask)
        ref = sorted(letters)[0]
        rep.p('**BLINDED RUN.** Arms are masked letters; the key is in `blind_key.json` (do not open '
              'it until the main models are final). Contrasts below are all pairs of masked arms, with no '
              'Holm correction. Message-specific tables (manipulation checks, E4, E5) are skipped because '
              'they reveal the arms. Re-run with `--unblind` for the preregistered tests.')
    arms = sorted(df['arm'].unique()) if not unblind else ARMS

    # --- Sample and exclusions ----------------------------------------------------------------
    rep.h('1. Sample and exclusions')
    rep.p(f'Sessions received (non-pilot, after removing {dups} duplicate rows): {len(df_x)}. '
          f'Median completion time {med:.1f} min; the speed rule excludes < {med / 3:.1f} min.')
    ex = []
    for a in arms:
        g = df_x[df_x['arm'] == a]
        ex.append({'arm': a, 'received': len(g), **{r: int(g[f'x_{r}'].sum()) for r in EXCLUSION_REASONS},
                   'excluded (any)': int(g['excluded'].sum()), 'analysed': int((~g['excluded']).sum())})
    rep.table('exclusions', pd.DataFrame(ex), 'counts per rule (a person breaking two rules counts under both)')
    alloc = df_x.groupby('arm')['alloc_source'].value_counts().unstack(fill_value=0).reset_index()
    rep.table('allocation_source', alloc, '"local" = Apps Script unreachable, the site randomised itself')

    # --- Baseline balance -----------------------------------------------------------------------
    rep.h('2. Baseline by arm (analysed sample)')
    bal = []
    for a in arms:
        g = df[df['arm'] == a]
        bal.append({'arm': a, 'n': len(g), 'age_mean': g['age'].mean(), 'female_pct': 100 * g['gender'].eq('Nữ').mean(),
                    'social_casino_freq_mean': g['social_casino_freq'].mean(), 'ad_exposure_mean': g['ad_exposure_freq'].mean(),
                    'lottery_pct': 100 * g['lottery'].mean(), 'game_topup_pct': 100 * g['game_topup'].mean(),
                    'order_XY_pct': 100 * g['order'].eq('XY').mean(), 'touch_pct': 100 * g['touch'].mean(),
                    'pre_disc_mean': g['pre_disc'].mean(), 'pre_disc_sd': g['pre_disc'].std()})
    rep.table('baseline', pd.DataFrame(bal), 'freq scales 0 = never ... 4 = daily')

    # --- Descriptives of every quiz outcome -------------------------------------------------------
    rep.h('3. Quiz outcomes by arm (means)')
    cols = ['disc', 'hit', 'fa', 'dprime', 'hit_taught', 'hit_transfer', 'naming', 'hit_social', 'hit_money']
    desc = []
    for a in arms:
        g = df[df['arm'] == a]
        for t in ('pre', 'post'):
            desc.append({'arm': a, 'test': t, **{c: g[f'{t}_{c}'].mean() for c in cols}})
        desc.append({'arm': a, 'test': 'post appeal', 'disc': np.nan,
                     **{c: np.nan for c in cols[1:]}, 'appeal_manip': g['post_appeal_manip'].mean(),
                     'appeal_ord': g['post_appeal_ord'].mean()})
    rep.table('quiz_descriptives', pd.DataFrame(desc))

    # --- H1 / E1 --------------------------------------------------------------------------------
    rep.h('4. H1 (primary): post-test discernment, ANCOVA')
    rep.p('Model: post_disc ~ arm + pre_disc + form order (OLS). d = adjusted difference / pooled '
          'within-arm SD of post_disc.')
    if unblind:
        res, t1 = primary(df, ref)
    else:
        res, t1 = ancova(df, 'post_disc', ['pre_disc', 'C(order)'], blinded_pairs(arms), ref)
    rep.table('h1_primary', t1)
    checks = [assumption_checks(df, 'post_disc', ['pre_disc', 'C(order)'], ref, res)]

    # Robustness (proposal 8): d' outcome, no exclusions, rank-based ANCOVA
    rob = []
    contrasts = [('C', 'N'), ('C', 'P')] if unblind else blinded_pairs(arms)
    for label, frame, y, cov in (("d' instead of discernment", df, 'post_dprime', 'pre_dprime'),
                                 ('no exclusions', df_x, 'post_disc', 'pre_disc')):
        _, t = ancova(frame, y, [cov, 'C(order)'], contrasts, ref)
        t.insert(0, 'check', label)
        rob.append(t)
    rk = df.assign(r_post=df['post_disc'].rank(), r_pre=df['pre_disc'].rank())
    _, t = ancova(rk, 'r_post', ['r_pre', 'C(order)'], contrasts, ref)
    t.insert(0, 'check', 'rank-based ANCOVA (Conover & Iman ranks; diff in rank units)')
    rob.append(t)
    rob = pd.concat(rob, ignore_index=True)
    if unblind:
        rob['p_holm'] = rob.groupby('check')['p'].transform(lambda s: multipletests(s, method='holm')[1])
    rep.table('h1_robustness', rob)

    # --- H2 -------------------------------------------------------------------------------------
    rep.h('5. H2 and H3 (secondary): appeal of manipulative offers; hits on taught tricks')
    rep.p('Model: mean appeal (1-7) of the 8 manipulative post-test items ~ arm + pre_disc + order. '
          'No pre-test appeal exists (appeal is asked on the post-test only), so pre_disc is the covariate.')
    if unblind:
        res2, t2 = secondary_h2(df, ref)
    else:
        res2, t2 = ancova(df, 'post_appeal_manip', ['pre_disc', 'C(order)'], blinded_pairs(arms), ref)
    if unblind:
        (res2, res3), tsec = secondary(df, ref)
        rep.table('h2_h3_secondary', tsec, 'Secondary family (H2 appeal, H3 taught-trick hits), Holm over the two')
    else:
        rep.table('h2_appeal', t2)
        res3, t3 = ancova(df, 'post_hit_taught', ['pre_hit_taught', 'C(order)'], blinded_pairs(arms), ref)
        rep.h('5b. H3 (secondary): hit rate on the taught-trick items')
        rep.table('h3_taught_hits', t3)
    checks.append(assumption_checks(df, 'post_appeal_manip', ['pre_disc', 'C(order)'], ref, res2))
    # H2 robustness (decided 22/12: ratings pile up at 1, mostly in C, so spread differs by arm)
    h2c = [('C', 'N')] if unblind else blinded_pairs(arms)
    _, ta = ancova(df, 'post_appeal_manip', ['pre_disc', 'C(order)'], h2c, ref, cov_type='HC3')
    ta.insert(0, 'check', 'HC3 robust standard errors (unequal spread)')
    rk2 = df.assign(r_app=df['post_appeal_manip'].rank(), r_pre=df['pre_disc'].rank())
    _, tb = ancova(rk2, 'r_app', ['r_pre', 'C(order)'], h2c, ref)
    tb.insert(0, 'check', 'rank-based ANCOVA (diff in rank units)')
    rep.table('h2_robustness', pd.concat([ta, tb], ignore_index=True), 'H2 robustness; report alongside, does not replace the planned test')
    app = df.groupby('arm')['post_appeal_manip'].agg(share_at_1=lambda s: (s <= 1).mean(), mean='mean', sd='std').round(2).reset_index()
    rep.table('h2_distribution', app, 'person-mean appeal by arm: share at the floor (all 8 items rated 1), mean, SD')
    checks.append(assumption_checks(df, 'post_hit_taught', ['pre_hit_taught', 'C(order)'], ref, res3))

    rep.h('5c. Planned check: false alarms by arm (two-sided, uncorrected)')
    rep.p('Model: post-test false-alarm rate ~ arm + pre-test false-alarm rate + order. Tests whether '
          'the card makes people call honest pages tricks ("suspicious of everything").')
    if unblind:
        _, tfa = fa_check(df, ref)
    else:
        _, tfa = ancova(df, 'post_fa', ['pre_fa', 'C(order)'], blinded_pairs(arms), ref)
    rep.table('fa_check', tfa)
    if unblind:
        rep.h('5d. Pre-registered reading of the C vs N results')
        rep.table('interpretation', pd.DataFrame([interpret(t1, tsec, tfa)]))

    rep.h('6. Assumption checks')
    rep.p('shapiro_p: normality of residuals; levene_p: equal residual variance across arms; '
          'slopes_equal_p: arm x covariate interaction (homogeneity of regression slopes). A small p '
          'flags a problem; then lean on the robustness rows.')
    rep.table('assumptions', pd.DataFrame(checks))

    # --- Exploratory ----------------------------------------------------------------------------
    rep.h('7. Exploratory analyses (no hypotheses; estimates with 95% CIs, unadjusted p)')
    pairs = [('C', 'N'), ('C', 'P'), ('P', 'N')] if unblind else blinded_pairs(arms)
    ex_tabs = []
    for label, y, cov in (('E2 transfer hit rate', 'post_hit_transfer', 'pre_hit_transfer'),
                          ('E3 social-casino items, hit rate', 'post_hit_social', 'pre_hit_social'),
                          ('E3 real-money items, hit rate', 'post_hit_money', 'pre_hit_money'),
                          ('Secondary: trick naming', 'post_naming', 'pre_naming'),
                          ('Taught-trick hit rate', 'post_hit_taught', 'pre_hit_taught'),
                          ('False-alarm rate', 'post_fa', 'pre_fa')):
        _, t = ancova(df, y, [cov, 'C(order)'], pairs, ref)
        t.insert(0, 'analysis', label)
        ex_tabs.append(t)
    rep.table('exploratory_quiz', pd.concat(ex_tabs, ignore_index=True),
              'each: post score ~ arm + same score on the pre-test + order. E3 sets: coin packs = social casino; bonus, LDW, winner feed = real money')

    # E7 GFM
    _, t = ancova(df, 'gfm_total', ['pre_disc'], [('C', 'N'), ('C', 'P')] if unblind else blinded_pairs(arms), ref)
    t.insert(0, 'analysis', 'GFM total (0-10)')
    rep.table('e7_gfm', t, 'E7: score ~ arm + pre_disc (total score only)')
    # Subscores DESCRIPTIVE only (decided 22/12: 4-item TAUGHT omega .25-.34 in pilot 2): no tests.
    rep.table('e7_gfm_subscores', df.groupby('arm').agg(taught_mean=('gfm_taught', 'mean'), taught_sd=('gfm_taught', 'std'), untaught_mean=('gfm_untaught', 'mean'), untaught_sd=('gfm_untaught', 'std'), n=('gfm_total', 'count')).round(2).reset_index(),
              'E7 subscores by arm, descriptive only (TAUGHT items 1,2,4,10 of 4; UNTAUGHT items 3,5-9 of 5); no tests')
    G = df[[f'gfm{n}' for n in range(1, 11)]].to_numpy()
    rel = [{'scale': name, 'k': len(idx), 'kr20': kr20(G[:, [i - 1 for i in idx]]), 'omega': omega_total(G[:, [i - 1 for i in idx]])}
           for name, idx in (('GFM total', range(1, 11)), ('TAUGHT', GFM_TAUGHT), ('UNTAUGHT', GFM_UNTAUGHT))]
    rep.table('gfm_reliability', pd.DataFrame(rel))
    rep.table('gfm_items', pd.DataFrame([{'item': str(n), **{a: df.loc[df['arm'] == a, f'gfm{n}'].mean() for a in arms}}
                                         for n in range(1, 11)]), 'proportion correct per item and arm')

    if unblind:
        manipulation_and_messages(df, rep)

    # Other measured outcomes (proposal 8: "every outcome measured is reported")
    rep.h('8. Other measured outcomes by arm')
    oth = []
    for a in arms:
        g = df[df['arm'] == a]
        oth.append({'arm': a, 'page_q_correct_of6': g['page_q_correct'].mean(), 'page_dwell_mean_s': g['page_dwell_mean_s'].mean(),
                    'total_min_median': g['total_min'].median(), 'hidden_min_median': g['hidden_min'].median(),
                    'reloads_mean': g['reloads'].mean(), 'retest_optin_pct': 100 * g['retest_optin'].eq(True).mean()})
    rep.table('other_outcomes', pd.DataFrame(oth))

    # Reliability of the quiz forms (also a pilot check)
    rep.h('9. Quiz reliability (analysed sample)')
    rep.table('quiz_reliability', quiz_reliability(long_all[long_all['sessionId'].isin(df['sessionId'])]))

    # E6 retest
    if retest_payloads is not None:
        retest(df, retest_payloads, items, rep, ref, unblind, arms)

    rep.h('Decisions to settle before preregistering')
    rep.p('\n'.join(f'- {x}' for x in DECIDE_LIST))
    return df_x


def manipulation_and_messages(df, rep):
    rep.h('7b. Manipulation checks, E4 and E5 (messages)')
    probe = []
    for a in ARMS:
        g = df[df['arm'] == a]
        k, n = int(g['probe_correct'].sum()), len(g)
        lo, hi = wilson(k, n)
        counts = g['probe'].value_counts()
        probe.append({'arm': a, 'n': n, 'correct_answer': PROBE_CORRECT[a], 'correct_pct': 100 * k / n if n else np.nan,
                      'ci_lo_pct': 100 * lo, 'ci_hi_pct': 100 * hi,
                      'said_seen_pct': 100 * (g['probe_seen'] == 'yes').mean() if n else np.nan,
                      **{f'chose_{o}': int(counts.get(o, 0)) for o in ['card', 'badge', 'decoy', 'none_seen', 'dont_remember']}})
    pt = pd.DataFrame(probe)
    rep.table('probe', pt, 'comprehension probe: correct = card (C), badge (P), none_seen (N). said_seen_pct = "Có" '
              'on step 1. Arm N gives the guessing baseline: read C and P against N\'s rate of choosing card or badge')
    if {'C', 'N'} <= set(ARMS) and len(pt):
        cn = lambda arm, col: (pt.loc[pt['arm'] == arm, col].iloc[0] / max(int(pt.loc[pt['arm'] == arm, 'n'].iloc[0]), 1)) if (pt['arm'] == arm).any() else np.nan
        rep.p(f"Guess-corrected recognition: card chosen in C minus in N = {100 * (cn('C', 'chose_card') - cn('N', 'chose_card')):.0f} points; "
              f"badge chosen in P minus in N = {100 * (cn('P', 'chose_badge') - cn('N', 'chose_badge')):.0f} points.")
    # E4 for everyone, then (decided 13/12) only for those who said "Có" on probe step 1: ratings from
    # people who did not notice the message reflect the hint on the ratings screen, not the message.
    for label, sub in (('all', df), ('seen', df[df['probe_seen'] == 'yes'])):
        e4 = []
        for r in ('useful', 'respectful', 'preachy'):
            col = f'rating_{r}'
            if col in sub:
                e4.append({'rating': r, **welch(sub.loc[sub['arm'] == 'C', col], sub.loc[sub['arm'] == 'P', col])})
        if e4:
            rep.table(f'e4_ratings_{label}', pd.DataFrame(e4), 'E4: C (a) vs P (b), 1-5 agreement; Welch t and Mann-Whitney; '
                      + ('all P/C participants' if label == 'all' else 'only those who said they saw a message (probe step 1 = "Có")'))
    dw = []
    for a in ('P', 'C'):
        g = df[df['arm'] == a]
        for k in ('panelOpenMs', 'hoverMs', 'taps', 'moreOpens', 'panelCloses', 'panelReopens', 'badge_closed'):
            col = f'msg_{k}' if k != 'badge_closed' else 'msg_badge_closed'
            v = g[col].dropna()
            dw.append({'arm': a, 'measure': k + ' (sum over 4 flagged pages)', 'median': v.median(),
                       'q1': v.quantile(.25), 'q3': v.quantile(.75), 'mean': v.mean()})
    rep.table('e5_message_engagement', pd.DataFrame(dw), 'E5: descriptive only')


def quiz_reliability(long):
    out = []
    for (test, form), g in long.groupby(['test', 'form']):
        wide = g.pivot_table(index='sessionId', columns='item', values='correct', aggfunc='first').astype(float)
        hits = g[g['type'] != 'ordinary'].groupby('item')['yes'].mean()
        # Since 15/12: KR-20 also for the two parts separately. Over all 12 "correct" scores it turns
        # negative when people differ in yes-bias (right on trick items, wrong on ordinary ones).
        yw = lambda sub: sub.pivot_table(index='sessionId', columns='item', values='yes', aggfunc='first').astype(float).to_numpy()
        out.append({'test': test, 'form': form, 'n': len(wide), 'kr20_correct12': kr20(wide.to_numpy()),
                    'omega_correct12': omega_total(wide.to_numpy()),
                    'kr20_hits8': kr20(yw(g[g['type'] != 'ordinary'])), 'kr20_fa4': kr20(yw(g[g['type'] == 'ordinary'])),
                    'mean_hit': g[g['type'] != 'ordinary']['yes'].mean(), 'mean_fa': g[g['type'] == 'ordinary']['yes'].mean(),
                    'items_hit_over_85pct': ', '.join(hits[hits > 0.85].index)})
    return pd.DataFrame(out)


def retest(df, payloads, items, rep, ref, unblind, arms):
    rep.h('10. E6: delayed retest (form Z)')
    # Retests are matched by retest code (raw export) or, after anonymise.py has removed the
    # codes, by the session they were already linked to (linkedSessionId).
    by_code = {r['retest_code']: r for _, r in df.iterrows() if isinstance(r['retest_code'], str)}
    by_sid = {r['sessionId']: r for _, r in df.iterrows()}
    rows, unknown, dup = [], 0, 0
    seen = set()
    for d in payloads:
        key = d.get('linkedSessionId') or d.get('retestCode')
        p = by_sid.get(key) if d.get('linkedSessionId') else by_code.get(key)
        if p is None:
            unknown += 1  # code not in the analysed sample (typo, excluded person or pilot)
            continue
        if key in seen:
            dup += 1
            continue
        seen.add(key)
        s, _ = score_test(d['data']['quiz_retest'], items, 'rt')
        t0 = datetime.fromisoformat(p['finished_at'].replace('Z', '+00:00')).astimezone(VN)
        t1 = datetime.fromisoformat(d['startedAt'].replace('Z', '+00:00')).astimezone(VN)
        days = (t1.date() - t0.date()).days
        rows.append({'sessionId': p['sessionId'], 'days': days,
                     'in_window': RETEST_WINDOW_DAYS[0] <= days <= RETEST_WINDOW_DAYS[1] and t1 <= RETEST_HARD_CLOSE, **s})
    rt = pd.DataFrame(rows)
    rep.p(f'Retest rows: {len(payloads)}; code not in the analysed sample: {unknown}; repeated code: {dup}; '
          f'outside the 7-10 day window or after 29/12: {int((~rt["in_window"]).sum()) if len(rt) else 0} (excluded).')
    m = df.merge(rt, on='sessionId', how='left')
    att = []
    for a in arms:
        g = m[m['arm'] == a]
        att.append({'arm': a, 'analysed': len(g), 'opted_in': int(g['retest_optin'].eq(True).sum()),
                    'retest_received': int(g['days'].notna().sum()), 'in_window': int(g['in_window'].eq(True).sum())})
    rep.table('e6_attrition', pd.DataFrame(att), 'differential attrition is reported as a result, not corrected')
    m = m[m['in_window'].eq(True)]
    if m['arm'].nunique() == len(arms) and len(m) > 6:
        _, t = ancova(m, 'rt_disc', ['pre_disc', 'C(order)'], [('C', 'N'), ('C', 'P'), ('P', 'N')] if unblind else blinded_pairs(arms), ref)
        rep.table('e6_retest', t, 'retest disc ~ arm + pre_disc + order')
    else:
        rep.p('Too few in-window retests in every arm to fit the model.')


def analyse_pilot(df_all, long_all, rep):
    df = df_all[df_all['pilot']].copy()
    df, _ = flag_exclusions(df)
    rep.h('PILOT CHECKS')
    rep.p(f'Pilot sessions: {len(df)} (arms: {df["arm"].value_counts().to_dict()}). Pilot data never enter the main analysis.')
    rep.h('Form difficulty and reliability')
    lp = long_all[long_all['sessionId'].isin(df['sessionId'])]
    rep.table('pilot_forms', quiz_reliability(lp.assign(test='all')),
              'per form, pre/post/Z answers pooled. Proposal 4.2: replace items if mean hit rate > 85% (ceiling); reliability rule in pilot_reliability_rule. '
              'Pilot Z is taken after the messages, so compare forms with care')
    rep.table('pilot_forms_by_test', quiz_reliability(lp), 'the same split by test (very small n per cell)')
    # Reliability rule (proposal 4.2, changed 15/12 before preregistration): discernment on the
    # post-test vs form Z (both after the messages, different items) must correlate >= .6.
    rr = []
    for label, sub in (('all', df), ('valid (exclusion rules applied)', df[~df['excluded']])):
        ok = sub[['post_disc', 'pilotz_disc', 'pre_disc']].dropna()
        r_pz = ok['post_disc'].corr(ok['pilotz_disc']) if len(ok) > 2 else np.nan
        rr.append({'sessions': label, 'n': len(ok), 'r_post_vs_Z': r_pz,
                   'r_pre_vs_post': ok['pre_disc'].corr(ok['post_disc']) if len(ok) > 2 else np.nan,
                   'rule_r_ge_.6': 'PASS' if r_pz >= .6 else 'FAIL'})
    rep.table('pilot_reliability_rule', pd.DataFrame(rr),
              'reliability rule (4.2): discernment correlation post-test vs form Z >= .6; KR-20 per part in pilot_forms')
    rep.p(f'Pilot sessions failing the exclusion rules: {int(df["excluded"].sum())} of {len(df)}.')
    # Same people took two (main) or three (pilot) forms: paired comparison of discernment by form.
    lg = long_all[long_all['sessionId'].isin(df['sessionId'])]
    per = lg.groupby(['sessionId', 'form']).apply(
        lambda g: g.loc[g['type'] != 'ordinary', 'yes'].mean() - g.loc[g['type'] == 'ordinary', 'yes'].mean(),
        include_groups=False).unstack()
    rep.table('pilot_form_disc', pd.DataFrame([{'form': f, 'n': int(per[f].notna().sum()), 'disc_mean': per[f].mean(),
                                                 'disc_sd': per[f].std()} for f in per.columns]),
              'discernment per form (note: form X/Y position effects are confounded with order in small pilots)')
    items = lg.groupby(['item', 'type', 'trick'])['yes'].mean().reset_index().rename(columns={'yes': 'p_yes'})
    items['named_correct'] = lg.groupby('item')['named'].apply(lambda s: s.dropna().mean() if s.notna().any() else np.nan).values
    items['review'] = np.where((items['type'] == 'ordinary') & (items['p_yes'] > 0.5), 'REVIEW: ordinary > 50% "trick"',
                               np.where((items['type'] != 'ordinary') & (items['p_yes'] < 0.2), 'REVIEW: manipulative < 20% "trick"', ''))
    rep.table('pilot_items', items, 'p_yes = hit rate (manipulative) or false-alarm rate (ordinary). '
              'Answer-key rule (proposal 4.2): review ordinary items > 50% and manipulative items < 20%')
    G = df[[f'gfm{n}' for n in range(1, 11)]].to_numpy()
    rep.table('pilot_gfm', pd.DataFrame([{'item': str(n), 'p_correct': df[f'gfm{n}'].mean()} for n in range(1, 11)]
                                        + [{'item': 'KR-20', 'p_correct': kr20(G)}, {'item': 'omega', 'p_correct': omega_total(G)}]))
    rep.table('pilot_timing', pd.DataFrame([{'total_min_median': df['total_min'].median(), 'total_min_max': df['total_min'].max(),
                                             'page_dwell_mean_s': df['page_dwell_mean_s'].mean(),
                                             'ac_fail': int((~(df['ac1_pass'] & df['ac2_pass'])).sum()),
                                             'touch': int(df['touch'].sum())}]))
    fb = df.loc[df['feedback'].str.strip() != '', ['arm', 'feedback']]
    if len(fb):
        rep.table('pilot_feedback', fb.reset_index(drop=True))


def disclosure_safe(df, min_cell=5):
    """The per-participant file for OSF after the disclosure-risk review (proposal section 6):
    no codes, free text, timestamps or screen width; age in bands; gender and study-field
    categories with fewer than min_cell people merged, so no rare combination stands out."""
    out = df.drop(columns=['retest_code', 'feedback', 'finished_at', 'viewport_w', 'age'], errors='ignore').copy()
    out.insert(out.columns.get_loc('lottery'), 'age_band', np.where(df['age'] <= 20, '18-20', '21-24'))
    for col, other in (('gender', 'Khác / không trả lời'), ('field', 'Lĩnh vực khác')):
        counts = out[col].value_counts()
        rare = counts[counts < min_cell].index
        out.loc[out[col].isin(rare) | out[col].isna(), col] = other
    return out


DECIDE_LIST = [
    'Speed rule: the median is taken over all received non-pilot sessions, before other exclusions.',
    'Straight-lining: the same yes/no answer on all 24 pre- and post-test items.',
    "d: adjusted difference / pooled within-arm SD of the raw outcome; d' uses the log-linear correction.",
    'Trick naming: yes + the correct trick, over all 8 manipulative items (not only over hits).',
    'H2 covariate: pre-test discernment (no pre-test appeal exists).',
    'E7 model: score ~ arm + pre-test discernment, without form order (as worded in the proposal).',
    'Retest window: 7-10 local calendar days after the session, and no later than 29/12 (Vietnam time).',
]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('sessions')
    ap.add_argument('--retest')
    ap.add_argument('--out', default=str(ROOT / 'analysis' / 'out'))
    ap.add_argument('--items', default=str(ROOT / 'items.json'))
    ap.add_argument('--pilot', action='store_true')
    ap.add_argument('--unblind', action='store_true')
    a = ap.parse_args(argv)
    items = load_items(a.items)
    payloads, dups = dedupe(read_payloads(a.sessions))
    df_all, long_all = build(payloads, items)
    rep = Report(a.out)
    rep.h('AwareNet study: ' + ('pilot checks' if a.pilot else 'preregistered analysis'), 1)
    rep.p(f'Generated {datetime.now(VN):%Y-%m-%d %H:%M} (Vietnam time) from `{a.sessions}`.')
    if a.pilot:
        analyse_pilot(df_all, long_all, rep)
    else:
        if a.retest:
            retest_payloads = read_payloads(a.retest)
        else:  # retests embedded by anonymise.py, if any
            emb = [dict(d['retest'], linkedSessionId=d['sessionId']) for d in payloads if d.get('retest')]
            retest_payloads = emb or None
        df_x = analyse_main(df_all, long_all, rep, retest_payloads, items, a.unblind, dups)
        disclosure_safe(df_x).to_csv(Path(a.out) / 'participants.csv', index=False)
    rep.write()
    print(f'wrote {Path(a.out) / "report.md"}')


if __name__ == '__main__':
    main()
