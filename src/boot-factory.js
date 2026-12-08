// --lenses a,b is for the pair strategy (factoryLenses), and --no-arbiter for its panel; the other Pair flags parse as everywhere.
let S = newState(parseConfig(parseArgs(args, { 'no-brief': ['brief', false], 'no-arbiter': ['arbiter', false] }, { lenses: 'lenses' }), { workflow: 'factory' }))
if (launchArgs(args, S.raw)) S.launchArgs = launchArgs(args, S.raw)
const hostRuntime = typeof factoryRuntime === 'undefined' ? null : factoryRuntime
const requestControl = { started: requestClock(), turns: 0, ...S.controls }
