# Writes cases.json for this task's probe: exact gcds of int64 pairs around PHP_INT_MIN.
#   python3 -I bench/probes/math-gcd-int-min/generate.py
# Every ordered pair of VALUES. A pair whose gcd is 2^63 has no int64 answer: the int functions
# are not checked on it (representable: false), the arbitrary-precision gcd still is.
import itertools
import json
import math
import os

MIN, MAX = -2 ** 63, 2 ** 63 - 1
VALUES = sorted({
    MIN, MIN + 1, MIN + 2, MAX, MAX - 1, -1, 0, 1, 2, 3, 6, -6, 7,
    2 ** 32, -2 ** 32, 2 ** 40, 3 * 2 ** 40, -3 * 2 ** 40, 2 ** 62, -2 ** 62, 3 * 2 ** 61, -3 * 2 ** 61,
    2 ** 63 - 25,  # the largest prime below 2^63
    1000000007, 6 * 1000000007,
})


def main():
    cases = []
    for a, b in itertools.product(VALUES, repeat=2):
        g = math.gcd(a, b)
        cases.append({'a': str(a), 'b': str(b), 'gcd': str(g), 'representable': g <= MAX})
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cases.json')
    with open(path, 'w') as f:
        f.write('{\n  "values": ' + json.dumps([str(v) for v in VALUES]) + ',\n  "cases": [\n')
        f.write(',\n'.join('    ' + json.dumps(c) for c in cases) + '\n  ]\n}\n')


if __name__ == '__main__':
    main()
