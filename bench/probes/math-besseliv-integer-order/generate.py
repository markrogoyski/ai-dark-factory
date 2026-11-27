# Writes references.json for this task's accuracy probe: Iₙ(x) for integer order n ≥ 2 at x
# from n up to 2n (and up to 15 for the small orders), computed from the exact double inputs with
# mpmath.
#   python3 -I bench/probes/math-besseliv-integer-order/generate.py
# Each reference is mpmath's besseli at 40 digits, checked against a second evaluation at 70
# digits and against the defining series Iₙ(x) = ∑ₖ (x/2)^(n+2k) / (k! (n+k)!) (DLMF 10.25.2),
# whose terms are all positive, summed at 60 digits.
# Iₙ has no zeros for x > 0, so every point is well conditioned: the condition number
# kappa = |x Iₙ'(x) / Iₙ(x)| (n is an exact integer, so only x moves) is about √(n² + x²). It is
# recorded with each case, and a point is dropped only if it reaches MAX_CONDITION or if Iₙ(x)
# is outside [1e-290, 1e290], where a double result is not a fair test of relative accuracy.
import json
import os
import sys

import mpmath as mp

TOLERANCE = 1e-12
MAX_CONDITION = 1e4
ORDERS = [2, 3, 4, 5, 6, 8, 10, 12, 14, 17, 20, 25, 30, 40, 50, 70, 100, 140, 200, 300, 500, 700, 1000]
# x = n·r for these ratios; r just under 2 is the far end of the range the task names.
RATIOS = [1.0, 1.05, 1.2, 1.4, 1.6, 1.8, 1.95, 1.999]
# Fixed arguments up to 15, used for every order n ≤ x.
SMALL_XS = [5.0, 6.5, 8.0, 10.0, 12.0, 13.5, 15.0]
# Named points, kept whatever their conditioning: the task's own examples.
NAMED = {
    'task: I(14, 14)': (14, 14.0),
    'task: I(100, 150)': (100, 150.0),
    'task: I(5, 15)': (5, 15.0),
}


def series(n, x, digits):
    with mp.workdps(digits + 20):
        h = mp.mpf(x) / 2
        term = h ** n / mp.factorial(n)
        total, k = term, 0
        while True:
            k += 1
            term = term * h * h / (k * (n + k))
            total += term
            if term < total * mp.mpf(10) ** -(digits + 10):
                return total


def reference(n, x):
    with mp.workdps(40):
        value = mp.besseli(n, mp.mpf(x))
    with mp.workdps(70):
        check = mp.besseli(n, mp.mpf(x))
        if abs(value - check) > abs(check) * mp.mpf(10) ** -35:
            raise SystemExit(f'the reference did not settle at {(n, x)}')
        other = series(n, x, 60)
        if abs(other - check) > abs(check) * mp.mpf(10) ** -35:
            raise SystemExit(f'the series disagrees at {(n, x)}: {other} against {check}')
        # Iₙ'(x) = (Iₙ₋₁(x) + Iₙ₊₁(x)) / 2 (DLMF 10.29.1).
        derivative = (mp.besseli(n - 1, mp.mpf(x)) + mp.besseli(n + 1, mp.mpf(x))) / 2
        kappa = abs(x * derivative / check)
    return check, kappa


def main():
    cases, excluded, seen = [], {'condition': 0, 'range': 0}, set()
    grid = [(n, float(n * r)) for n in ORDERS for r in RATIOS]
    grid += [(n, x) for n in ORDERS for x in SMALL_XS if n <= x]
    points = list(NAMED.items()) + [(None, p) for p in sorted(set(grid))]
    for name, (n, x) in points:
        if (n, x) in seen:
            continue
        seen.add((n, x))
        value, kappa = reference(n, x)
        if not 1e-290 < abs(value) < 1e290:
            excluded['range'] += 1
            continue
        if kappa >= MAX_CONDITION and name is None:
            excluded['condition'] += 1
            continue
        case = {**({'name': name} if name else {}), 'n': n, 'x': x, 'ref': float(value), 'condition': float(mp.nstr(kappa, 3))}
        cases.append(case)
    out = {
        'function': 'MathPHP\\Functions\\Special::besselIv',
        'family': 'integer order n >= 2, n <= x < 2n, and n <= x <= 15',
        'tolerance': TOLERANCE,
        'maxCondition': MAX_CONDITION,
        'generator': f'generate.py, mpmath {mp.__version__}',
        'grid': {'orders': ORDERS, 'ratios': RATIOS, 'smallX': SMALL_XS},
        'excluded': excluded,
        'cases': cases,
    }
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'references.json')
    with open(path, 'w') as f:
        f.write(json.dumps({k: v for k, v in out.items() if k != 'cases'}, indent=2)[:-2])
        f.write(',\n  "cases": [\n' + ',\n'.join('    ' + json.dumps(c) for c in cases) + '\n  ]\n}\n')
    print(f'{len(cases)} cases; excluded {excluded}', file=sys.stderr)


if __name__ == '__main__':
    main()
