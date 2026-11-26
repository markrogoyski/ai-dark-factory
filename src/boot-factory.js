let S = newState(parseConfig(parseArgs(args, { 'no-brief': ['brief', false] }), { workflow: 'factory' }))
if (launchArgs(args, S.raw)) S.launchArgs = launchArgs(args, S.raw)
const hostRuntime = typeof factoryRuntime === 'undefined' ? null : factoryRuntime
const requestControl = { started: requestClock(), turns: 0, ...S.controls }
