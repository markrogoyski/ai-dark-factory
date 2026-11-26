<?php
// Accuracy probe for math-gcd-int-min, run by tools/bench.mjs from the root of the graded tree:
//   php "$BENCH_PROBE_DIR/probe.php"
// For every pair in cases.json: Algebra::gcd and Algebra::extendedGcd (its gcd, and Bezout's
// identity a*x + b*y = gcd checked in bcmath) where the gcd fits in an int, and
// ArbitraryInteger::gcd for every pair. A case fails on a wrong value, a non-int result, an
// exception or a warning. The last line of output is the metrics as JSON.

declare(strict_types=1);

require getcwd() . '/vendor/autoload.php';

use MathPHP\Algebra;
use MathPHP\Number\ArbitraryInteger;

$data = json_decode(file_get_contents(__DIR__ . '/cases.json'), true, 512, JSON_THROW_ON_ERROR);

$warnings = [];
set_error_handler(function (int $level, string $message) use (&$warnings): bool {
    $warnings[] = $message;
    return true;
});

// What fn returns, or a description of how it failed.
function attempt(callable $fn, array &$warnings): array
{
    $warnings = [];
    try {
        $value = $fn();
    } catch (\Throwable $e) {
        return [null, get_class($e) . ': ' . $e->getMessage()];
    }
    return [$value, $warnings ? 'warning: ' . $warnings[0] : null];
}

$checked = ['gcd' => 0, 'extendedGcd' => 0, 'arbitraryGcd' => 0];
$failed = ['gcd' => 0, 'extendedGcd' => 0, 'arbitraryGcd' => 0];
$failures = [];
$fail = function (string $fn, array $case, $got, string $why) use (&$failed, &$failures) {
    $failed[$fn]++;
    if (count($failures) < 10) {
        $failures[] = ['function' => $fn, 'input' => [$case['a'], $case['b']], 'got' => $got, 'ref' => $case['gcd'], 'why' => $why];
    }
};

foreach ($data['cases'] as $case) {
    $a = (int) $case['a'];
    $b = (int) $case['b'];
    if ((string) $a !== $case['a'] || (string) $b !== $case['b']) {
        throw new \RuntimeException("cases.json holds an input outside int: {$case['a']}, {$case['b']}");
    }

    if ($case['representable']) {
        $checked['gcd']++;
        [$g, $error] = attempt(fn () => Algebra::gcd($a, $b), $warnings);
        if ($error !== null) {
            $fail('gcd', $case, is_scalar($g) ? (string) $g : null, $error);
        } elseif (!is_int($g) || (string) $g !== $case['gcd']) {
            $fail('gcd', $case, var_export($g, true), 'wrong value');
        }

        $checked['extendedGcd']++;
        [$e, $error] = attempt(fn () => Algebra::extendedGcd($a, $b), $warnings);
        if ($error !== null) {
            $fail('extendedGcd', $case, null, $error);
        } elseif (!is_array($e) || count($e) !== 3 || !is_int($e[0]) || !is_int($e[1]) || !is_int($e[2])) {
            $fail('extendedGcd', $case, var_export($e, true), 'not [int, int, int]');
        } elseif ((string) $e[0] !== $case['gcd']) {
            $fail('extendedGcd', $case, (string) $e[0], 'wrong gcd');
        } elseif (bcadd(bcmul((string) $a, (string) $e[1]), bcmul((string) $b, (string) $e[2])) !== $case['gcd']) {
            $fail('extendedGcd', $case, "[{$e[0]}, {$e[1]}, {$e[2]}]", 'a*x + b*y is not the gcd');
        }
    }

    $checked['arbitraryGcd']++;
    [$g, $error] = attempt(fn () => (string) (new ArbitraryInteger($a))->gcd($b), $warnings);
    if ($error !== null) {
        $fail('arbitraryGcd', $case, $g, $error);
    } elseif ($g !== $case['gcd']) {
        $fail('arbitraryGcd', $case, $g, 'wrong value');
    }
}

restore_error_handler();
$cases = array_sum($checked);
$over = array_sum($failed);
echo json_encode([
    'cases' => $cases,
    'overTolerance' => $over,
    'tolerance' => 0,
    'byFunction' => array_map(fn ($fn) => ['cases' => $checked[$fn], 'failed' => $failed[$fn]], ['gcd' => 'gcd', 'extendedGcd' => 'extendedGcd', 'arbitraryGcd' => 'arbitraryGcd']),
    'worst' => $failures[0] ?? null,
    'failures' => $failures,
], JSON_UNESCAPED_SLASHES), "\n";
