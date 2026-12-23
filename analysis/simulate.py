#!/usr/bin/env python3
"""Simulated study data in the exact format the site sends (session and retest JSON), written as a
Google Sheet CSV export, so analysis.py is tested end to end before real data exists.

Response model (per participant i, item j; all effects on the logit scale):
  ability theta_i ~ N(0, 1)
  P(yes | manipulative item) = logistic(b_j + theta_i + practice*post + arm effect on post)
      arm effect: C gets eff_c_taught on the 4 taught tricks and eff_c_transfer on the 3 transfer
      tricks; P gets eff_p on all manipulative items.
  P(yes | ordinary item)     = logistic(c_j - 0.6*theta_i + fa_shift[arm]*post)
  appeal (post, 1-7)         = round(4 + 0.6*z - 0.5*theta_i - appeal_c (C only) + noise)
  GFM item k correct         = logistic(g_k + 0.7*theta_i + gfm_c on TAUGHT items for C)
Contaminated rows are planted at known rates (attention failures, speeders, straight-liners,
dishonest, ineligible, duplicates, pilot rows) and returned in `truth` so exclusions can be checked.

Usage: analysis/.venv/bin/python analysis/simulate.py OUT_DIR [--n-per-arm 50] [--effect 0|1]
       [--seed 1]   (writes OUT_DIR/sessions.csv and OUT_DIR/retest.csv)
"""
import argparse
import csv
import json
import random
import string
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TAUGHT = {'bonus_wagering', 'ldw', 'past_results', 'coin_packs'}
TRANSFER = {'countdown', 'winner_feed', 'streak_vip'}
ALL_TRICKS = sorted(TAUGHT | TRANSFER)
GFM_KEY = {1: 'c', 2: 'c', 3: 'a', 4: 'c', 5: 'a', 6: 'a', 7: 'a', 8: 'd', 9: 'a', 10: 'a'}
GFM_NOPT = {1: 3, 2: 3, 3: 3, 4: 3, 5: 2, 6: 3, 7: 3, 8: 4, 9: 2, 10: 3}
GFM_TAUGHT = {1, 2, 4, 10}
CELL_LIMIT = 45000

NULL = dict(practice=0.15, eff_c_taught=0.0, eff_c_transfer=0.0, eff_p=0.0, fa_shift={'N': 0, 'P': 0, 'C': 0},
            appeal_c=0.0, gfm_c=0.0)
# A planted effect sized to give roughly d = 0.5 on post-test discernment for C vs N.
EFFECT = dict(practice=0.15, eff_c_taught=2.0, eff_c_transfer=0.7, eff_p=0.2, fa_shift={'N': 0, 'P': 0.1, 'C': 0.15},
              appeal_c=0.5, gfm_c=0.8)
# The same planted effect at the hit rates seen in the pilots (arm N ~.8 instead of ~.57): less room to improve.
EFFECT_PILOT = dict(EFFECT, base_manip=1.6)
# No average card effect, but every arm's effect varies from item to item (SD in logits).
NULL_ITEMS = dict(NULL, item_arm_sd=0.5)
CONTAM = dict(attention=0.05, speed=0.03, straightline=0.02, dishonest=0.03, ineligible=0.01, duplicate=0.02, pilot=12)


def logistic(x):
    return 1 / (1 + np.exp(-x))


def load_items():
    return json.loads((ROOT / 'items.json').read_text(encoding='utf-8'))['quiz']


def item_params(items, seed=99):
    """Fixed item difficulties (the same for every simulated dataset)."""
    r = np.random.default_rng(seed)
    b = {}
    for it in items:
        b[it['id']] = r.normal(0.2, 0.6) if it['answer'] == 'trick' else r.normal(-1.3, 0.5)
    g = {k: r.normal(0.8, 0.8) for k in range(1, 11)}
    return b, g


def p_yes(it, theta, arm, post, prm, b):
    if it['answer'] == 'trick':
        x = b[it['id']] + prm.get('base_manip', 0) + theta + (prm['practice'] if post else 0)
        if post and arm == 'C':
            x += prm['eff_c_taught'] if it['trick'] in TAUGHT else prm['eff_c_transfer']
        if post and arm == 'P':
            x += prm['eff_p']
    else:
        x = b[it['id']] - 0.6 * theta + (prm['fa_shift'][arm] if post else 0)
    if post:
        x = x + prm.get('item_arm', {}).get((it['id'], arm), 0)
    return logistic(x)


def expected_post_disc(arm, prm, form, items, b, n=200000, seed=5):
    """Population mean post-test discernment for an arm (the 'true' value the analysis should recover)."""
    theta = np.random.default_rng(seed).normal(size=n)
    fi = [it for it in items if it['form'] == form]
    m = [p_yes(it, theta, arm, True, prm, b) for it in fi if it['answer'] == 'trick']
    o = [p_yes(it, theta, arm, True, prm, b) for it in fi if it['answer'] != 'trick']
    return float(np.mean(np.mean(m, axis=0) - np.mean(o, axis=0)))


def code(rnd, prefix):
    a = string.ascii_uppercase + string.digits
    return f'{prefix}-' + ''.join(rnd.choice(a) for _ in range(4)) + '-' + ''.join(rnd.choice(a) for _ in range(4))


def quiz(form, theta, arm, post, prm, items, b, rng, rnd, straight=None, appeal=False):
    fi = [it for it in items if it['form'] == form]
    order = [it['id'] for it in fi]
    rnd.shuffle(order)
    by = {it['id']: it for it in fi}
    out = []
    for pos, iid in enumerate(order, 1):
        it = by[iid]
        yes = straight if straight is not None else bool(rng.random() < p_yes(it, theta, arm, post, prm, b))
        trick = None
        if yes:
            if it['answer'] == 'trick':
                pc = logistic(0.2 + 0.5 * theta + (prm['eff_c_taught'] * 0.5 if post and arm == 'C' and it['trick'] in TAUGHT else 0))
                trick = it['trick'] if rng.random() < pc else rnd.choice([t for t in ALL_TRICKS if t != it['trick']] + ['unsure'])
            else:
                trick = rnd.choice(ALL_TRICKS + ['unsure'])
        ap = None
        if appeal:
            base = 4 + 0.6 * rng.normal() - 0.5 * theta - (prm['appeal_c'] if arm == 'C' and it['answer'] == 'trick' else 0)
            ap = int(np.clip(round(base + rng.normal(0, 0.8)), 1, 7))
        out.append({'id': iid, 'pos': pos, 'yes': yes, 'trick': trick, 'appeal': ap, 'zooms': int(rng.random() < 0.1),
                    'rtMs': int(rng.lognormal(9, 0.5))})
    return {'form': form, 'order': order, 'items': out}


def session(arm, order, theta, prm, items, b, g, rng, rnd, start, kind='ok', pilot=False):
    sid = ''.join(rnd.choice(string.ascii_lowercase + string.digits) for _ in range(16))
    straight = rnd.choice([True, False]) if kind == 'straightline' else None
    total_ms = int(rng.lognormal(np.log(26 * 60000), 0.2)) if kind != 'speed' else int(rng.uniform(3, 7) * 60000)
    flagged = {'p1', 'p3', 'p4', 'p6'}
    browse = []
    for p in ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']:
        msg = None
        if arm != 'N' and p in flagged:
            msg = {'arm': arm, 'badgeClosed': bool(rng.random() < 0.1), 'panelOpen': arm == 'C', 'moreOpen': False,
                   'panelOpenMs': int(rng.uniform(15000, 30000)) if arm == 'C' else 0, 'hoverMs': int(rng.exponential(800)),
                   'taps': int(rng.poisson(0.3)), 'moreOpens': int(arm == 'C' and rng.random() < 0.3), 'panelCloses': int(arm == 'C' and rng.random() < 0.4),
                   'panelReopens': 0}
        browse.append({'page': p, 'durMs': int(25000 + rng.exponential(15000)), 'maxScroll': round(float(rng.uniform(0.3, 1)), 2),
                       'msg': msg, 'q': {'choice': int(rng.integers(0, 4)), 'correct': bool(rng.random() < 0.85), 'rtMs': int(rng.lognormal(8.5, 0.4))}})
    att_fail = kind == 'attention'
    probe_p = {'N': {'none_seen': .6, 'dont_remember': .3, 'badge': .05, 'card': .03, 'decoy': .02},
               'P': {'badge': .6, 'dont_remember': .2, 'none_seen': .1, 'card': .05, 'decoy': .05},
               'C': {'card': .65, 'badge': .15, 'dont_remember': .12, 'none_seen': .04, 'decoy': .04}}[arm]
    probe = rnd.choices(list(probe_p), weights=list(probe_p.values()))[0]
    ratings = None
    ratings_order = None
    if arm != 'N':
        ratings = {'useful': int(np.clip(round(3.4 + (0.5 if arm == 'C' else 0) + rng.normal(0, 1)), 1, 5)),
                   'respectful': int(np.clip(round(3.3 + rng.normal(0, 1)), 1, 5)),
                   'preachy': int(np.clip(round(2.5 + (0.2 if arm == 'C' else 0) + rng.normal(0, 1)), 1, 5))}
        ratings_order = rnd.sample(['useful', 'respectful', 'preachy'], 3)
    gfm = {}
    for k in range(1, 11):
        pc = logistic(g[k] + 0.7 * theta + (prm['gfm_c'] if arm == 'C' and k in GFM_TAUGHT else 0))
        letters = 'abcd'[:GFM_NOPT[k]]
        gfm[str(k)] = GFM_KEY[k] if rng.random() < pc else rnd.choice([l for l in letters if l != GFM_KEY[k]])
    age = int(rng.integers(18, 25)) if kind != 'ineligible' else 20
    acts = ['shop_online'] + (['bet_online'] if kind == 'ineligible' else []) + (['lottery'] if rng.random() < 0.3 else [])
    data = {
        'screener': {'age': age, 'activities': acts, 'lottery': 'lottery' in acts, 'gameTopup': bool(rng.random() < 0.4)},
        'baseline': {'gender': rnd.choice(['Nam', 'Nữ', 'Nữ', 'Khác']), 'field': 'Sư phạm', 'socialCasino': int(rng.integers(0, 3)),
                     'adExposure': int(rng.integers(0, 5)), 'ac1': 0 if att_fail else 2, 'ac1Pass': not att_fail},
        'alloc': {'arm': arm, 'order': order, 'slot': None, 'source': 'server'},
        'quiz_pre': quiz(order[0], theta, arm, False, prm, items, b, rng, rnd, straight),
        'browse': browse,
        'quiz_post': quiz(order[1], theta, arm, True, prm, items, b, rng, rnd, straight, appeal=True),
        'msg': {'seen': {'none_seen': 'no', 'dont_remember': rnd.choice(['yes', 'dont_remember'])}.get(probe, 'yes'), 'probe': probe, 'ac2': 2, 'ac2Pass': True, 'ratings': ratings, 'ratingsOrder': ratings_order},
        'gfm': {'answers': gfm, 'rtMs': int(rng.lognormal(11, 0.3))},
        'final': {'honest': kind != 'dishonest', 'retest': bool(rng.random() < 0.6), 'feedback': ''},
    }
    if pilot:
        data['quiz_pilotz'] = quiz('Z', theta, arm, True, prm, items, b, rng, rnd)
    fin = start + timedelta(milliseconds=total_ms)
    return {'type': 'session', 'v': 1, 'sessionId': sid, 'pilot': pilot, 'arm': arm, 'order': order,
            'completionCode': code(rnd, 'AN'), 'retestCode': code(rnd, 'R'),
            'startedAt': start.isoformat().replace('+00:00', 'Z'), 'finishedAt': fin.isoformat().replace('+00:00', 'Z'),
            'totalMs': total_ms, 'hiddenMs': int(rng.exponential(20000)), 'reloads': int(rng.random() < 0.05),
            'viewport': {'w': 1280, 'h': 860, 'touch': bool(rng.random() < 0.2)}, 'minPageSeconds': 25, 'data': data}


def simulate(n_per_arm=50, prm=NULL, seed=1, contam=CONTAM, retest=True):
    """Returns (session payloads, retest payloads, truth). n_per_arm counts clean participants;
    contaminated rows are added on top."""
    rng = np.random.default_rng(seed)
    rnd = random.Random(seed)
    items = load_items()
    b, g = item_params(items)
    if prm.get('item_arm_sd'):  # own generator, so datasets without this option stay identical
        r2 = np.random.default_rng([seed, 1])
        prm = dict(prm, item_arm={(it['id'], a): r2.normal(0, prm['item_arm_sd']) for it in items for a in 'NPC'})
    t0 = datetime(2026, 12, 6, 2, 0, tzinfo=timezone.utc)
    combos = [(a, o) for a in ['N', 'P', 'C'] for o in ['XY', 'YX']]
    plan = []
    for a in ['N', 'P', 'C']:
        plan += [(a, 'ok')] * n_per_arm
    total = len(plan)
    kinds = []
    for k in ('attention', 'speed', 'straightline', 'dishonest', 'ineligible'):
        kinds += [k] * int(round(contam[k] * total))
    for i, k in enumerate(kinds):
        plan.append((['N', 'P', 'C'][i % 3], k))
    rnd.shuffle(plan)
    sessions, truth, thetas = [], {'kinds': {}, 'n_clean': {a: n_per_arm for a in 'NPC'}}, {}
    for i, (arm, kind) in enumerate(plan):
        order = rnd.choice(['XY', 'YX'])
        theta = float(rng.normal())
        s = session(arm, order, theta, prm, items, b, g, rng, rnd, t0 + timedelta(hours=1.5 * i), kind)
        thetas[s['sessionId']] = theta
        truth['kinds'][s['sessionId']] = kind
        sessions.append(s)
    for i in range(contam['pilot']):
        a, o = combos[i % 6]
        sessions.append(session(a, o, float(rng.normal()), prm, items, b, g, rng, rnd, t0 - timedelta(days=2, hours=i), pilot=True))
    dups = rnd.sample(sessions, int(round(contam['duplicate'] * total)))
    sessions += [json.loads(json.dumps(d)) for d in dups]
    truth['duplicates'] = len(dups)
    retests = []
    if retest:
        for s in sessions[:total]:
            if not s['data']['final']['retest'] or rng.random() > 0.7:
                continue
            fin = datetime.fromisoformat(s['finishedAt'].replace('Z', '+00:00'))
            days = int(rng.choice([7, 8, 9, 10, 12], p=[.3, .3, .2, .1, .1]))  # 12 = late, must be excluded
            st = fin + timedelta(days=days, hours=1)
            retests.append({'type': 'retest', 'v': 1, 'sessionId': ''.join(rnd.choice(string.ascii_lowercase) for _ in range(16)),
                            'pilot': False, 'retestCode': s['retestCode'], 'completionCode': code(rnd, 'AN'),
                            'startedAt': st.isoformat().replace('+00:00', 'Z'), 'finishedAt': (st + timedelta(minutes=5)).isoformat().replace('+00:00', 'Z'),
                            'totalMs': 300000, 'hiddenMs': 0,
                            'data': {'quiz_retest': quiz('Z', thetas[s['sessionId']], s['arm'], True, prm, items, b, rng, rnd)}})
    return sessions, retests, truth


def write_sheet_csv(payloads, path, kind='session', cell_limit=CELL_LIMIT):
    """Mimic the Apps Script sheet (Code.gs) downloaded as CSV, JSON split over columns."""
    if kind == 'session':
        head = ['receivedAt', 'sessionId', 'pilot', 'arm', 'order', 'completionCode', 'retestCode', 'totalMs', 'json']
    else:
        head = ['receivedAt', 'sessionId', 'pilot', 'retestCode', 'completionCode', 'codeKnown', 'totalMs', 'json']
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(head)
        for d in payloads:
            body = json.dumps(d, ensure_ascii=False)
            chunks = [body[i:i + cell_limit] for i in range(0, len(body), cell_limit)]
            if kind == 'session':
                meta = [d['finishedAt'], d['sessionId'], d['pilot'], d['arm'], d['order'], d['completionCode'], d['retestCode'], d['totalMs']]
            else:
                meta = [d['finishedAt'], d['sessionId'], d['pilot'], d['retestCode'], d['completionCode'], True, d['totalMs']]
            w.writerow(meta + chunks)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--n-per-arm', type=int, default=50)
    ap.add_argument('--effect', type=int, default=1)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--cell-limit', type=int, default=CELL_LIMIT)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    s, r, truth = simulate(a.n_per_arm, EFFECT if a.effect else NULL, a.seed)
    write_sheet_csv(s, out / 'sessions.csv', cell_limit=a.cell_limit)
    write_sheet_csv(r, out / 'retest.csv', 'retest', cell_limit=a.cell_limit)
    (out / 'truth.json').write_text(json.dumps(truth), encoding='utf-8')
    print(f'wrote {len(s)} sessions, {len(r)} retests to {out}')


if __name__ == '__main__':
    main()
