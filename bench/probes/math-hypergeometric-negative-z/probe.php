<?php
// Accuracy probe for math-hypergeometric-negative-z, run by tools/bench.mjs from the root of the
// graded tree:
//   php "$BENCH_PROBE_DIR/probe.php"
// Evaluates Special::confluentHypergeometric at every case in references.json (generate.py: the
// family b - a = -n at negative z, well-conditioned points only, references by mpmath) and
// reports the relative error against the reference. A NaN, an infinite result or an exception
// counts as over tolerance. The last line of output is the metrics as JSON.

declare(strict_types=1);

require getcwd() . '/vendor/autoload.php';

use MathPHP\Functions\Special;

$data = json_decode(file_get_contents(__DIR__ . '/references.json'), true, 512, JSON_THROW_ON_ERROR);
$tolerance = $data['tolerance'];
set_error_handler(fn () => true);

$errors = [];
$over = 0;
$failed = 0;
$worst = null;
$named = [];
$byDegree = [];
$overCases = [];
foreach ($data['cases'] as $case) {
    [$a, $b, $z, $ref] = [(float) $case['a'], (float) $case['b'], (float) $case['z'], (float) $case['ref']];
    try {
        $got = Special::confluentHypergeometric($a, $b, $z);
        $error = is_finite($got) ? abs($got - $ref) / abs($ref) : INF;
        $shown = is_finite($got) ? $got : (string) $got;
    } catch (\Throwable $e) {
        $error = INF;
        $shown = get_class($e) . ': ' . $e->getMessage();
    }
    if (!is_finite($error)) {
        $failed++;
    }
    $errors[] = $error;
    $entry = ['input' => [$a, $b, $z], 'degree' => (int) ($a - $b), 'got' => $shown, 'ref' => $ref,
        'relErr' => is_finite($error) ? $error : 'INF', 'condition' => $case['condition']];
    $degree = &$byDegree[$entry['degree']];
    $degree ??= ['cases' => 0, 'overTolerance' => 0, 'worstRelErr' => 0.0];
    $degree['cases']++;
    $degree['overTolerance'] += $error > $tolerance ? 1 : 0;
    $degree['worstRelErr'] = is_string($degree['worstRelErr']) || !is_finite($error) ? 'INF' : max($degree['worstRelErr'], $error);
    unset($degree);
    if ($error > $tolerance) {
        $over++;
        $overCases[] = $entry;
    }
    if ($worst === null || $error > $worst['error']) {
        $worst = $entry + ['error' => $error];
    }
    if (isset($case['name'])) {
        $named[$case['name']] = $entry['relErr'];
    }
}
restore_error_handler();

sort($errors);
unset($worst['error']);
usort($overCases, fn ($x, $y) => (is_string($y['relErr']) ? INF : $y['relErr']) <=> (is_string($x['relErr']) ? INF : $x['relErr']));
$worstError = end($errors);
echo json_encode([
    'cases' => count($errors),
    'tolerance' => $tolerance,
    'overTolerance' => $over,
    'nonFinite' => $failed,
    'worstRelErr' => is_finite($worstError) ? $worstError : 'INF',
    'medianRelErr' => is_finite($errors[intdiv(count($errors), 2)]) ? $errors[intdiv(count($errors), 2)] : 'INF',
    'worst' => $worst,
    'named' => $named,
    'byDegree' => $byDegree,
    'overCases' => array_slice($overCases, 0, 10),
], JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION), "\n";
