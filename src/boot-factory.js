// --lenses a,b and --rethink are for the pair strategy (factoryLenses, factoryRethink), and --no-arbiter for its panel; the other Pair flags parse as everywhere.
let S = newState(parseConfig(parseArgs(args, FACTORY_SWITCHES, { lenses: 'lenses' }), { workflow: 'factory' }))
if (launchArgs(args, S.raw)) S.launchArgs = launchArgs(args, S.raw)
const hostRuntime = typeof factoryRuntime === 'undefined' ? null : factoryRuntime
const requestControl = { started: requestClock(), turns: 0, ...S.controls }
