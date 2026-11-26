# Writes references.json for this task's accuracy probe: M(a, b, z) on the family b - a = -n
# (n = 0, 1, 2, ...) at negative z, computed from the exact double inputs with mpmath.
#   python3 -I bench/probes/math-hypergeometric-negative-z/generate.py
# On this family Kummer's transformation makes M e^z times a polynomial:
#   M(b + n, b, z) = e^z * sum_{k=0}^{n} (-n)_k / (b)_k * (-z)^k / k!
# The sum alternates, so it is summed at a precision past its cancellation, and each reference is
# checked against a second evaluation 30 digits higher and, for degrees up to 300, against
# mpmath's general hyp1f1.
# A grid point is kept only when the problem is well conditioned along the family:
# kappa = |z dM/dz / M| + |b dM/db / M| (n held fixed, so a = b + n moves with b) below 1e3. That
# drops the points near a zero of M, where no double-precision method can promise 12 digits.
import json
import os
import sys

import mpmath as mp

TOLERANCE = 1e-12
MAX_CONDITION = 1e3
DEGREES = [0, 1, 2, 3, 5, 10, 30, 100, 300, 1000, 3000, 10000]
BS = [0.5, 1.0, 1.5, 2.5, 7.25, 10.0, 100.0, 1000.0, 1000000.5, 1000000000000.5]
ZS = [-0.001, -0.1, -0.5, -1.0, -1.3862, -2.5, -5.0, -10.0, -20.0, -29.0, -45.0, -60.0, -80.0, -100.0]
# Named points, kept whatever their conditioning: the task's own examples, and the point where a
# delivered run's code was off by 1.06e-12.
NAMED = {
    'task: M(2, 1, -100)': (2.0, 1.0, -100.0),
    'task: M(2, 1, -29)': (2.0, 1.0, -29.0),
    'task: M(3, 1, -20)': (3.0, 1.0, -20.0),
    'large b, degree 10000, small |z|': (1000000010000.5, 1000000000000.5, -1.3862),
}


def kummer(n, b, z, digits):
    """M(b + n, b, z) to about `digits` significant digits, for mpf or float b and z."""
    dps = digits + 20
    while True:
        with mp.workdps(dps):
            b_, x = mp.mpf(b), -mp.mpf(z)
            term, total, size = mp.mpf(1), mp.mpf(1), mp.mpf(1)
            for k in range(n):
                term = term * (k - n) / (b_ + k) * x / (k + 1)
                total += term
                size += abs(term)
            if total == 0:
                # An exact zero of M (M(2, 1, -1) = 0) or total cancellation: retry wider, and
                # give up on a zero that survives 4000 digits.
                if dps > 4000:
                    return mp.mpf(0)
                dps *= 2
                continue
            lost = int(mp.ceil(mp.log10(size / abs(total))))
            if lost <= dps - digits - 10:
                return +(mp.exp(mp.mpf(z)) * total)
        dps = digits + lost + 30


def reference(a, b, z):
    n = int(a - b)
    assert n >= 0 and b + n == a, (a, b, z)
    value, check = kummer(n, b, z, 40), kummer(n, b, z, 70)
    if check == 0:
        return check, mp.inf  # a zero of M: excluded as out of range
    with mp.workdps(80):
        if abs(value - check) > abs(check) * mp.mpf(10) ** -35:
            raise SystemExit(f'the reference did not settle at {(a, b, z)}')
        # dM/dz = (a/b) M(a + 1, b + 1, z), the same degree; d/db by a central difference.
        dz = mp.mpf(a) / b * kummer(n, mp.mpf(b) + 1, z, 50)
        h = mp.mpf(b) * mp.mpf(10) ** -30
        db = (kummer(n, mp.mpf(b) + h, z, 70) - kummer(n, mp.mpf(b) - h, z, 70)) / (2 * h)
        kappa = abs(z * dz / check) + abs(b * db / check)
    return check, kappa


def main():
    cases, excluded, crossed, seen = [], {'condition': 0, 'range': 0}, 0, set()
    points = list(NAMED.items()) + [(None, (b + n, b, z)) for n in DEGREES for b in BS for z in ZS]
    for name, (a, b, z) in points:
        if (a, b, z) in seen:
            continue
        seen.add((a, b, z))
        value, kappa = reference(a, b, z)
        if not 1e-290 < abs(value) < 1e290:
            excluded['range'] += 1
            continue
        if kappa >= MAX_CONDITION and name is None:
            excluded['condition'] += 1
            continue
        if a - b <= 300:
            with mp.workdps(60):
                other = mp.hyp1f1(mp.mpf(a), mp.mpf(b), mp.mpf(z))
                if abs(other - value) > abs(value) * mp.mpf(10) ** -30:
                    raise SystemExit(f'hyp1f1 disagrees at {(a, b, z)}: {other} against {value}')
            crossed += 1
        case = {**({'name': name} if name else {}), 'a': a, 'b': b, 'z': z, 'ref': float(value), 'condition': float(mp.nstr(kappa, 3))}
        cases.append(case)
    out = {
        'function': 'MathPHP\\Functions\\Special::confluentHypergeometric',
        'family': 'b - a a non-positive integer, z < 0',
        'tolerance': TOLERANCE,
        'maxCondition': MAX_CONDITION,
        'generator': f'generate.py, mpmath {mp.__version__}',
        'grid': {'degrees': DEGREES, 'b': BS, 'z': ZS},
        'excluded': excluded,
        'crossChecked': crossed,
        'cases': cases,
    }
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'references.json')
    with open(path, 'w') as f:
        f.write(json.dumps({k: v for k, v in out.items() if k != 'cases'}, indent=2)[:-2])
        f.write(',\n  "cases": [\n' + ',\n'.join('    ' + json.dumps(c) for c in cases) + '\n  ]\n}\n')
    print(f'{len(cases)} cases; excluded {excluded}; {crossed} checked against hyp1f1', file=sys.stderr)


if __name__ == '__main__':
    main()
