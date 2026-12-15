export const meta = {
  name: 'factory',
  description: 'Routes one task to the process it needs: a simple change gets one implementer and one reviewer, harder work the council; escalates on evidence',
  whenToUse: 'Use for implementation work the user wants done end to end with independent review, when it is not obvious how much process it needs. A shaper and a fresh challenger clarify the goal before intake; a groomed ticket from the dark-factory:groom skill gets one re-check instead. Pass brief: false (--no-brief) to skip or an absolute brief file path in brief to reuse it (re-checked once when context, plan, criteria or mode also bear on the goal). An Opus intake reads the task and the code and picks a tier: simple (Sonnet implements, Codex Astra reviews, at most one fix pass: about 8-11 agent turns), fix (a subtle bug: Opus and Astra attempt it blind and debate, through /council), feature (Opus and Astra each plan it blind and debate the plans; the chosen plan, merged with the best of the other, is built by its author in at most 4 checked increments, then audited for correctness, design and tests: about 27-42 agent turns) or architecture (a request for a design or plan, or one connected piece of work too big for one feature: Opus, Astra and Sonnet design it blind and debate the designs; the chosen design\'s author writes a milestone plan, reviewed for grounding (Astra), sequencing (Opus) and risk and alternatives (Gemini Hydrogen) and revised once; nothing is built: about 37-52 agent turns). The lowest tier that plausibly suffices is chosen, because a run whose tier the evidence shows is too low hands the work to a higher tier automatically, in the same run: Simple on failing verification after its fix pass, an upheld design finding, a change over its size budget, or the implementer saying so; Feature when its chosen plan needs more than 4 increments, which goes to architecture before anything is built. An architecture result lists milestones[], each with a task, draft criteria, the earlier milestones it builds on, a tier and ready-made args: show them, then offer to run each as its own /factory run with Workflow({name: "dark-factory:factory", args: milestones[i].args}), one at a time and in order, committing each before the next, or the whole plan in one dark-factory:run-plan run from runPlan.planFile, as forTheOrchestrator says; the user picks, and neither starts unasked. When the user names a tier, pass it in `tier` (or prefix a string task with --tier simple); if intake disagrees, the run stops with status needs-tier before tier work, and you ask the user once: rerun with tierConfirmed: true to keep their tier, or with intake\'s. A kept tier is where the run starts, not a ceiling. When the task bundles separate pieces of work (a checklist, several fixes with their own causes, one commit per item), intake stops the run with status needs-split and lists them: ask the user once whether to run each piece as its own /factory run, in order and committing each before the next, or the whole task as one (rerun with noSplit: true). Seats work in git worktrees checked out from HEAD, so they cannot see uncommitted files: if the work follows a plan or other document that is not committed (a plan from plan mode under ~/.claude/plans/, an untracked PLAN.md, a checklist), pass its absolute path in `plan`, e.g. {task: "Do item 13 on the bug checklist", plan: ["/abs/path/BUG_CHECK_LIST.md"]}, and say in the task which part to do; do not paste the document. `simple: {implementer, reviewer, maxLines, maxFiles}` changes the Simple tier; strategy: "pair" runs Pair below Architecture instead (pair: {author, reviewer, maxReviews, maxDesignReviews, spec, lenses, arbiter}), and Pair\'s lenses (pair: {lenses: ["security"]} or --strategy pair --lenses security, off unless asked) run only there: Factory refuses lenses without strategy: "pair" before its first turn, and so does Pair\'s implementation retro (rethink: true or --strategy pair --rethink, off unless asked; the result carries rethink and an "Implementation retro" section): Factory refuses rethink without strategy: "pair" before its first turn; every /council argument (seats, spec, audit, rounds, ...) passes through to the council tiers, audit: {tests: <model>} swaps the Feature tier\'s tests auditor (Sonnet), and audit: {risk: <model>} the Architecture tier\'s risk reviewer (Gemini Hydrogen; swap it for "sonnet" if the Antigravity CLI is unavailable).',
  phases: [
    { title: 'Brief', detail: 'shape the outcome and purpose, then challenge unresolved readings before routing', model: 'opus' },
    { title: 'Intake', detail: 'reads the task and the code, and picks the tier the work needs', model: 'opus' },
    { title: 'Setup', detail: 'worktrees, room, and acceptance criteria fixed before anyone starts', model: 'opus' },
    { title: 'Spec', detail: 'council tiers: two reviewers attack the acceptance criteria before work begins' },
    { title: 'Solve', detail: 'the change, the plans or designs, or every seat working alone and blind; neutral checks' },
    { title: 'Round 1', detail: 'critique, challenge, adopt, revise, vote; neutral checks and adjudication' },
    { title: 'Round 2', detail: 'critique, challenge, adopt, revise, vote; neutral checks and adjudication' },
    { title: 'Round 3', detail: 'critique, challenge, adopt, revise, vote; neutral checks and adjudication' },
    { title: 'Synthesize', detail: 'the winning author folds in amendments and fixes standing findings, or writes the final plan or the milestone plan' },
    { title: 'Ratify', detail: 'the other seats sign off or object; one fix pass for upheld objections' },
    { title: 'Build', detail: 'feature: the chosen plan, built one increment a turn, each checked' },
    { title: 'Audit', detail: 'the review of the change, the council\'s independent audit, or the review of the milestone plan; one fix pass or revision for what is upheld' },
    { title: 'Retro', detail: 'one agent reviews the process notes and suggests changes to the workflow', model: 'sonnet' },
    { title: 'Record', detail: 'the run facts are saved for tuning the router', model: 'haiku' },
  ],
}

// GENERATED by tools/build.mjs from the files under src/: edit those, then `make build` (install.sh does).

// factory — routes one task to the process it needs, and hands it up when the evidence says so.
//
//   /factory <task>            /factory --tier simple <task>
//   args: {task, tier, tierConfirmed, noSplit, simple, plan, ...every /council argument}
//   tier:  'simple' | 'fix' | 'feature' | 'architecture'; unset, the Opus intake picks it. A pinned tier
//          intake disagrees with stops the run (needs-tier) until it is confirmed (tierConfirmed: true).
//   noSplit: run a task intake would split into separate runs (needs-split) as one.
//   simple: {implementer: 'sonnet', reviewer: 'astra', maxLines: 200, maxFiles: 8}
//
// Shape: Brief -> [needs-user] -> Intake -> [needs-plan | needs-split | needs-tier] ->
//   simple:  Setup (1 seat) -> Solve -> check -> Review (-> panel) -> one fix pass -> check -> facts
//            (handed up to fix or feature when simpleTrigger fires: a fresh state and that tier's flow)
//   feature: Setup -> Spec -> plans (Solve, Rounds) -> final plan (Synthesize) -> Build, one increment
//            a turn, each checked -> Audit (correctness, design, tests) -> one fix pass -> re-review
//            (handed up to architecture, before the build, when the plan needs more than 4 increments)
//   architecture: Setup -> Spec -> designs (Solve, Rounds) -> final design and milestone plan
//            (Synthesize) -> Audit (grounding, sequencing, risk) -> one revision -> re-review; nothing built
//   fix: the council (see council.js), with Opus and Astra.
// Every factory run records its facts (lib/tiers.js runFacts) for `council retro --summary`; the
// model retro runs only on notable runs.
function Ge(e,t){const n=String(e??"");return n.length<=t?n:n.slice(0,t)+" […]"}function g(e,t){
return Ge(String(e??"").replace(/\s+/g," ").trim(),t)}function re(e){return`dark-factory:${e}`}function k(e){return`'${String(
e).replace(/'/g,`'\\''`)}'`}function ie(e){return/^[\w./:@%+=,-]+$/.test(String(e))?String(e):k(e)}function R(e){if(!e||
typeof e!=="object")return e;const t={...e};if(t.type==="object"&&t.properties){t.properties=Object.fromEntries(Object.entries(
t.properties).map(([n,r])=>[n,R(r)]));t.required=Object.keys(t.properties);t.additionalProperties=false}if(t.type==="arr\
ay"&&t.items)t.items=R(t.items);return t}const se=(e,t)=>`${e} ${t}${e===1?"":"s"}`;function He(e){if(!e||typeof e!=="ob\
ject"||!("resumable"in e)||e.status==="needs-user")return e;const t=typeof e.resumeSteps==="string"?e.resumeSteps:"";for(const n of[
e,e.summary]){if(!n||typeof n!=="object")continue;if(t&&typeof n.forTheOrchestrator==="string")n.forTheOrchestrator=n.forTheOrchestrator.
split(` ${t}`).join("").split(t).join("");delete n.resumable;delete n.resumeSteps}return e}function oe(e,t={},n={}){if(typeof e!==
"string")return e||{};const r={},i={seats:"seats",tier:"tier",strategy:"strategy",author:"author",reviewer:"reviewer","m\
ax-reviews":"maxReviews","max-design-reviews":"maxDesignReviews","max-turns":"maxTurns","max-run-min":"maxRunMin",candidates:"\
candidates",reviewers:"reviewers",mode:"mode",runtime:"runtime",...n};let a=e,s;while(true){if(/^\s*--explain(?:\s|$)/.test(
a)){r.explain=true;a=a.replace(/^\s*--explain(?:\s+|$)/,"");continue}const c=a.match(/^\s*--([\w-]+)(?:\s+([\s\S]*))?$/);
if(c&&Object.hasOwn(t,c[1])){r[t[c[1]][0]]=t[c[1]][1];a=c[2]||"";continue}s=a.match(/^\s*--([\w-]+)[= ]\s*([^\s]+)(?:\s+([\s\S]*))?$/);
if(!s||!i[s[1]]&&s[1]!=="repair-passes")break;if(s[1]==="repair-passes")r.repair={maxPasses:s[2]};else r[i[s[1]]]=s[2];a=
s[3]||""}return{task:a,...r}}function ae(e,t){if(typeof e!=="string"||!t||t.task===e)return null;const{explain:n,...r}=t;
return r}function F(e,t){const n=e.launchArgs||e.factory?.launchArgs;return n?`exactly this object: ${JSON.stringify(n)}`:
t}const Ue=/\b(implement|fix|add|writ(e|ing)|build|refactor|migrat\w*|port|rename|remove|delete|optimi[sz]\w*|patch|introduce|support)\b/i;
const Xe=/\b(design|architect\w*|propos(e|al)|approach(es)?|trade-?offs?|strategy|plan)\b/i;const G=["implement","invest\
igate","design"];const Ke={implement:800,investigate:1500,design:4e3,plan:1500};const H={opus:{vendor:"claude",model:"op\
us",name:"Claude Opus"},sonnet:{vendor:"claude",model:"sonnet",name:"Claude Sonnet"},fable:{vendor:"claude",model:"fable",
name:"Claude Fable"},haiku:{vendor:"claude",model:"haiku",name:"Claude Haiku"},astra:{vendor:"codex",model:"gpt-6.3-astr\
a",name:"Codex Astra"},sol:{vendor:"codex",model:"gpt-6.2-sol",name:"Codex Sol"},luna:{vendor:"codex",model:"gpt-6-luna",
name:"Codex Luna"},terra:{vendor:"codex",model:"gpt-6.1-terra",name:"Codex Terra"},gemini:{vendor:"gemini",model:"gemini\
-4-hydrogen",name:"Gemini Hydrogen",efforts:["low","medium","high","xhigh"]},argon:{vendor:"gemini",model:"gemini-4-argo\
n",name:"Gemini Argon",efforts:["low","medium","high"]},neon:{vendor:"gemini",model:"gemini-4-neon",name:"Gemini Neon",efforts:[
"low","medium","high","xhigh"]}};const Je=["opus","sonnet","astra","gemini"];const ze=["opus","astra","sol"];const Ve=/^(?=.*[A-Za-z0-9])[A-Za-z0-9._~:@+\/-]{1,128}$/;
const Ze=e=>e.external===true||e.vendor!=="claude";const E=(e,t)=>e==="codex"?{...t,external:true}:t;const U={intake:"as\
tra",setup:"astra",checker:"astra",questions:"luna",spec:"astra",retro:"astra",record:"luna"};const Ye={intake:"medium",
setup:"medium",checker:"medium",questions:"low",spec:"medium",retro:"medium",record:"low"};function Qe(e){if(e.host!=="c\
odex")return{};const t=e.roles&&typeof e.roles==="object"?e.roles:{};for(const n of Object.keys(t))if(!(n in U))throw new Error(
`factory: unknown role '${n}'. Known: ${Object.keys(U).join(", ")}.`);return Object.fromEntries(Object.entries(U).map(([
n,r])=>{const i=t[n];const a=i&&typeof i==="object"?i:{model:i};const s=a.model||n==="checker"&&e.checkModel||r;return[n,
x(s,a.effort||Ye[n])]}))}function ce(e,t,n){return e.roles&&e.roles[t]?e.roles[t]:{vendor:"claude",model:n.model,name:n.
model,effort:n.effort}}const le=["low","medium","high","xhigh","max"];const Se=[...le,"ultra"];function x(e,t){const n=String(
e).trim(),r=n.toLowerCase();let i;if(H[r])i={key:r,...H[r]};else if(r.startsWith("codex:")&&r.length>6)i={key:r,vendor:"\
codex",model:r.slice(6),name:`Codex ${r.slice(6)}`};else if(r.startsWith("gemini:")&&r.length>7)i={key:r,vendor:"gemini",
model:r.slice(7),name:`Gemini ${r.slice(7)}`,slug:true};else if(r.startsWith("openrouter:")&&Ve.test(n.slice(11))){const c=n.
slice(11);i={key:`openrouter:${c}`,vendor:"openrouter",model:c,name:`OpenRouter ${c}`}}else throw new Error(`council: un\
known seat '${e}'. Known: ${Object.keys(H).join(", ")}, codex:<model-id>, gemini:<model-id> or openrouter:<model-id>.`);
const a=t&&typeof t==="object"?t[i.key]:t;i.effort=a?String(a).toLowerCase():"high";const s=i.vendor==="codex"?Se:le;if(!s.
includes(i.effort))throw new Error(`council: effort '${i.effort}' is not valid for ${i.name}. Valid: ${s.join(", ")}.`);
if(i.vendor==="gemini"&&!i.slug){const c=["low","medium","high","xhigh","max","ultra"];const l=c.indexOf(i.effort);i.effort=
i.efforts.reduce((d,f)=>Math.abs(c.indexOf(f)-l)<=Math.abs(c.indexOf(d)-l)?f:d);i.model=`${i.model}-${i.effort}`}delete i.
efforts;delete i.slug;return i}const X=["performance","security","maintainability","tests","numerical","general"];function et(e,t){
if(e===void 0||e===false)return[];const n=typeof e==="string"?e.split(",").map(a=>a.trim()).filter(Boolean):e;const r=`p\
air: lenses lists lens names (${X.join(", ")}), or {lens, model, effort} objects.`;if(!Array.isArray(n))throw new Error(
r);const i=new Set;return n.map(a=>{const s=typeof a==="string"?{lens:a.trim()}:a;if(!s||typeof s!=="object"||Array.isArray(
s)||Object.keys(s).some(c=>!["lens","model","effort"].includes(c))||!X.includes(s.lens))throw new Error(`${r}${s&&typeof s===
"object"&&typeof s.lens==="string"&&!X.includes(s.lens)?` "${g(s.lens,40)}" is not one.`:""}`);if(i.has(s.lens))throw new Error(
`pair: lenses lists ${s.lens} twice.`);i.add(s.lens);return{lens:s.lens,...x(s.model||t.key,s.effort||"high")}})}const tt=e=>e.
vendor==="openrouter"?`openrouter:${e.model}`:e.vendor;const N=e=>(Array.isArray(e)?e:typeof e==="string"?e.split(","):[]).
map(t=>String(t).trim()).filter(Boolean);const K={correctness:{model:"astra",id:"XC"},design:{model:"opus",id:"XD"}};const ue={
tests:{model:"sonnet",id:"XT"}};const de=4;const fe={review:{model:"astra",id:"XR"}};const pe={grounding:{model:"astra",
id:"XG"},sequencing:{model:"opus",id:"XS"},risk:{model:"gemini",id:"XK"}};const nt={correctness:{model:"astra",id:"XC"},
design:{model:"astra",id:"XD"}};const rt={tests:{model:"luna",id:"XT"}};const it={grounding:{model:"astra",id:"XG"},sequencing:{
model:"astra",id:"XS"},risk:{model:"luna",id:"XK"}};function st(e,t=K){if(e===false)return[];const n=e&&typeof e==="obje\
ct"?e:{};return Object.entries(t).map(([r,i])=>({lens:r,id:i.id,...x(n[r]||i.model,n.effort||"high")}))}const he={coverage:"\
astra",intent:"opus"};function ot(e,t=he){if(e===false)return{reviewers:[],ask:false};const n=e&&typeof e==="object"?e:{};
return{reviewers:Object.entries(t).map(([r,i])=>({lens:r,...x(n[r]||i,n.effort||"high")})),ask:e==="ask"||n.ask===true}}
function at(e,t={}){const n=oe(e);const r=n.host==="codex"?"codex":"claude";const i=Qe(n);const a=String(n.task||n.prompt||
n.question||"").trim();if(!a){throw new Error("council: no task given. Pass args as a string, or {task, mode?, seats?, r\
ounds?, ...}.")}const s=t.tier==="simple"?ye(n).simple:null;const c=!!s||G.includes(n.mode);const l=s?"implement":c?n.mode:
Ue.test(a)?"implement":Xe.test(a)?"design":"investigate";const d=(s?[x(s.implementer,n.effort)]:(N(n.seats).length?N(n.seats):
r==="codex"?ze:Je).map(u=>x(u,n.effort))).map(u=>E(r,u));if(!s&&(d.length<2||d.length>6))throw new Error("council: use b\
etween 2 and 6 seats.");const f=r==="codex"?nt:K;const $=r==="codex"?rt:ue;const j=r==="codex"?it:pe;const D=s?{reviewers:[],
ask:false}:ot(n.spec,r==="codex"?{coverage:"astra",intent:"astra"}:he);return{raw:n,host:r,roles:i,task:a,modeGiven:c,mode:l,
controls:Gt(n),rounds:Math.max(1,Math.min(3,Number(n.rounds)||2)),context:String(n.context||"").trim(),plan:(Array.isArray(
n.plan)?n.plan:n.plan?[n.plan]:[]).map(u=>String(u).trim()).filter(Boolean),cli:String(n.cli||"dark-factory"),allowDirty:n.
allowDirty===true,evidence:n.evidence===true,narrow:n.narrow!==false,retro:n.retro!==false,approval:n.approval===true,ballot:n.
ballot===true,clarifications:(Array.isArray(n.clarifications)?n.clarifications:[]).filter(u=>u&&u.id&&u.answer).map(u=>({
id:String(u.id),answer:String(u.answer),afterRound:Number.isInteger(u.afterRound)?u.afterRound:-1})),lineup:d,panel:(N(n.
panel).length?N(n.panel):r==="codex"?["astra","sol"]:["opus","astra"]).map(u=>E(r,x(u,"high"))),auditors:s?[{lens:"revie\
w",id:fe.review.id,...x(s.reviewer,"high")}].map(u=>E(r,u)):st(n.audit,t.tier==="feature"?{...f,...$}:t.tier==="architec\
ture"?j:f).map(u=>E(r,u)),specReviewers:s?[]:D.reviewers.map(u=>E(r,u)),specAsk:s?false:D.ask,workflowName:t.workflow||"\
council",tier:t.tier||null,simple:s,escalation:t.escalation||null,checkModel:r==="codex"?i.checker.key:["sonnet","opus",
"haiku","fable"].includes(n.checkModel)?n.checkModel:"sonnet",letters:"ABCDEF".slice(0,d.length).split("")}}function ct(e){
return{...e,postWords:Ke[e.mode],run:null,seats:[],criteria:[],verify:"",refs:[],baselineOk:true,baselineNote:"",ledger:[],
byId:{},challenges:[],adoptions:[],votes:{},ballots:{},questions:[],pendingQ:[],pos:{},behaviour:{},testResults:{},notes:[],
seatNotes:{},processNotes:[],turnLog:[],relayFailures:[],longPosts:[],inContention:null,dropped:[],declined:[],lastRound:0,
blocked:{},exhausted:{},fixStandIns:{},vendorTimes:[],spec:{ran:false,reviews:{},findings:[],applied:[],assumptions:[],answered:[],
before:null},auditedTag:null,factory:null,build:null,milestones:null}}function me(e){return{turnLog:e.turnLog.slice(),processNotes:e.
processNotes.slice(),notes:e.notes.slice(),relayFailures:e.relayFailures.slice(),vendorTimes:e.vendorTimes.slice(),exhausted:{
...e.exhausted||{}}}}function lt(e){return[...e.lineup,...e.panel,...e.specReviewers,...e.auditors,...e.ensemble?[e.ensemble.
compare]:[],...e.host==="codex"?Object.values(e.roles).map(t=>E(e.host,t)):[]].filter(Ze)}function ge(e){return[...new Set(
lt(e).map(tt))]}function ut(e){if(e.host!=="codex"||e.raw.hostRunId===void 0||e.raw.hostRunId===null)return null;const t=e.
raw.hostRunId;const n=e.pair?.setupAttempt||0;const r=`${t}-${e.tier||e.workflowName}${n?`-answered${n>1?`-${n}`:""}`:""}`;
if(typeof t!=="string"||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(t)||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r)){throw new Error(
"factory: hostRunId must contain only letters, digits, dots, underscores and hyphens, starting with a letter or digit.")}
return r}function dt(e,t){return e.auditors.find(n=>n.id===t)}function ft(e,t){return e.seats.find(n=>n.L===t)}function pt(e){
return e.seats.filter(t=>t.active)}function ht(e,t){return e.seats.some(n=>n.L===t&&n.active)}function mt(e,t){const n=pt(
e).length||e.seats.length;const r=Number(t);return r?Math.max(1,Math.min(n,r)):Math.max(2,Math.ceil(2*n/3))}function gt(e){
return mt(e,e.raw.escalateAt)}const yt=e=>(Object.entries({...K,...ue,...fe,...pe}).find(([,t])=>t.id===e)||[])[0];function wt(e,t,n=Infinity){
return e.clarifications.some(r=>r.id===t&&!(Number(r.afterRound)>n))}function bt(e,t){return new Set([...t.raisedBy,...t.
seconds].filter(n=>ht(e,n))).size}function kt(e){const t=e.raw.intakeLimits||{};return`Choose collaboration separately f\
rom complexity: strategy=pair for a scoped implementation with one clear approach that benefits from repeated review; st\
rategy=independent for competing root causes or plans. Keep the tier based on task complexity. Architecture and investig\
ations always use independent attempts.

You are the intake for a software factory. A task arrives, and you decide how much process it needs, before anyone works\
 on it. Read; don't change anything, don't attempt the task, and don't run tests or builds. A few minutes of reading is \
enough: the task, any document it names, and the code it touches.

# Task

${e.task}
${be(e,true)}${e.context?`
# Context from the user

${e.context}
`:""}${e.plan.length?`
# Documents the user gave

${e.plan.map(n=>`- ${n}`).join("\n")}
`:""}
# The documents the work follows

If the task depends on a plan, checklist or other document, find it: the paths above, or a file the task names (resolved\
 against the repository root, and ~/.claude/plans/ for a plan named there). If it depends on one you can't identify or f\
ind, including "the plan" with no file named, return status "needs-plan" with planMissing saying what is missing. Never \
pick a plan yourself. Otherwise planMissing is "", and status is "ok" (or "needs-split", below).

${t.maxRunMin||t.maxTurns?`# Execution budget
The entire task has ${t.maxRunMin||"unlimited"} minutes and ${t.maxTurns||"unlimited"} model turns, including verificati\
on, audits and delivery. If the chosen process is unlikely to fit, explicitly warn in reasons. Preserve all required che\
cks; do not call a risky task simple to fit a deadline. A fully specified implementation can use Pair at Feature complex\
ity.

`:""}# The tiers, cheapest first

- "simple": a change to the code that is small, contained and unambiguous: roughly 3 files or fewer and about 100 change\
d lines, no public API or schema change, no design choice the request leaves open, and for a bug, a cause that is alread\
y clear. One implementer, one reviewer.
- "fix": a bug or a question whose cause is unknown or subtle, where the obvious answer may be wrong, but the eventual c\
hange is contained. Two independent attempts, cross-checked.
- "feature": new behaviour with real design choices, a public API change, work across several modules, or a request that\
 is ambiguous. Two independent plans, debated and merged, then built in at most ${de} checked increments and audited for\
 correctness, design and tests.
- "architecture": the request asks for a design or a plan (with milestones, options, trade-offs) rather than the change \
itself, or the work is too big for one feature: one connected change that needs more than about ${de} reviewable increme\
nts, or one where a design decision must be settled before its increments can be planned. Three independent designs, deb\
ated; the chosen one is broken into milestones, each built later by a run of its own.

Pick the lowest tier that plausibly suffices. A run whose tier proves too low hands the work up automatically, on eviden\
ce, and that costs a few turns; a tier too high costs dozens. A request that is ambiguous is never simple.

# One task or several

Some requests bundle pieces of work that stand on their own: a checklist of bugs, a list of fixes that each have their o\
wn cause, a task that asks for one commit per item. One run debates and reviews them all together, so the whole costs th\
e tier of its hardest piece, and each piece is reviewed as part of a crowd. When the request is two or more such pieces,\
 each with its own cause or deliverable and each reviewable and committable by itself, return status "needs-split" and l\
ist the pieces in \`split\`, in the order to do them:
- \`task\`: the piece as a task of its own, for someone who has not seen this request: what to change and why, what to rea\
d (the same documents, by path, and the part that applies) and what done means. Bookkeeping the request asks for on each\
 piece, such as a tracker row or a changelog entry, goes with that piece.
- \`tier\`: your estimate for that piece alone, from the tiers above.
- \`after\`: the numbers (from 1) of earlier pieces it builds on, since each run starts from the committed code; [] if non\
e.

Don't split one change that touches many files, steps of one feature that only make sense together, or a request whose p\
ieces are simple together. Pieces that stand on their own are a split; one connected piece of work too big to build at o\
nce is architecture. List at most 12 pieces, grouping small related ones when there are more. With "needs-split", still \
give the tier, mode, reasons and signals for the request as a whole, since it may be run as one anyway. Otherwise \`split\
\` is [].

The mode is what the work delivers: "implement" (a change someone commits), "investigate" (an answer, with nothing in th\
e repository changed) or "design" (a design or plan). Architecture is always design.

# Your answer

Return the tier, the mode, and in \`reasons\` up to three sentences on why, naming what in the code or the task decided it\
. Fill \`signals\` from what you read: the kind of request; your estimate of how many files the change touches (0 for an i\
nvestigation or a design); whether it changes a public API or schema; whether it crosses modules; whether existing tests\
 cover the area ("yes", "no" or "unknown"); whether the request is ambiguous; and whether a plan or other document was g\
iven or named.`}function jn(e,t){const n=gt(e);return e.questions.filter(r=>!wt(e,r.id,t)&&bt(e,r)>=n)}function vt(e,t){
return{version:1,executor:t?.executor||null,evaluator:t?.evaluator||null,invocation:t?.invocation||null,candidate:t?.candidate||
null,inputs:t?.inputs||null}}function Dn(e,t){const n=ft(e,t),r=dt(e,t);return n?`${t} (${n.name})`:r?`the ${r.lens} aud\
itor (${r.name})`:String(t)}function C(e,t,n){const r=e.workflowName==="council"?"council":"run";return{status:"needs-pl\
an",reason:`the task depends on a document the ${r} couldn't find: ${t||"unspecified"}`,mode:e.mode,task:e.task,runDir:n||
null,notes:e.notes,forTheOrchestrator:`The ${r} stopped before ${r==="council"?"any seat":"any work"} started: the task \
depends on a plan or document it couldn't find (${g(t,300)||"unspecified"}). Seats work in worktrees checked out from HE\
AD and can't see uncommitted files, so the document has to be passed in. Find it yourself: `+(e.host==="codex"?"look in \
the repository and the documents named in this conversation. Then rerun the runner with the original args and the docume\
nt's absolute path in plan. ":`a plan made in this conversation is under ~/.claude/plans/; otherwise look in the reposit\
ory for the file the user named. Then rerun with object args and its absolute path: Workflow({name: "${re(e.workflowName)}\
", args: {task: <the task, saying which part to do>, plan: ["/abs/path"], …the other args}}). `)+"Don't paste the docu\
ment into the task. If you can't tell which document is meant, ask the user."+(n?` Remove the partial run with \`${e.cli}\
 cleanup --run-dir ${ie(n)} --all\`.`:"")}}function v(e,t,n,r){return{status:t,reason:n,mode:e.mode,task:e.task,runDir:e.
run?e.run.runDir:null,notes:e.notes,...r||{},forTheOrchestrator:`The council stopped early (${t}): ${n}. Tell the user p\
lainly; nothing was applied to their tree.`+(e.run?` Clean up with \`${e.cli} cleanup --run-dir ${ie(e.run.runDir)} --al\
l\` unless they want to inspect it.`:"")}}function $t(e,t){const n=t.final||{};const r=n.snapshotRef?.match(/\/([A-Z])-([^/]+)$/);
return{artifactType:"dark-factory-summary",artifactVersion:1,status:t.status,workflow:t.workflow||e.workflowName,...t.provenance?
{provenance:vt(e,t.provenance)}:{},runDir:t.runDir,stopReason:t.stopReason||t.error||"",final:{readiness:n.readiness,snapshotRef:n.
snapshotRef||null,snapshotTree:n.snapshotTree||null,post:n.post||null,diff:n.diff||null,worktree:n.worktree||null,suite:n.
suite?{ran:n.suite.ran,passed:n.suite.passed,command:n.suite.command||e.verify,log:n.suite.log||null,...n.suite.failureKind?
{failureKind:n.suite.failureKind}:{},...n.suite.overrides?{overrides:n.suite.overrides}:{}}:null,...n.deliveryHold?{deliveryHold:n.
deliveryHold}:{}},findings:(t.findings||[]).filter(i=>i.status==="open").map(i=>({id:i.id,severity:i.severity,statement:i.
statement})),questions:t.questions||[],delivery:t.delivery||null,artifacts:{room:t.room||e.run?.room||null,verification:t.
runDir?`${t.runDir}/verification.json`:null,measurement:r?`${t.runDir}/jobs/measure-${r[1]}-${r[2]}/status.json`:null},cleanupAfterDelivery:`\
dark-factory cleanup --run-dir ${k(t.runDir)}`}}const A=["simple","fix","feature","architecture"];const M={implementer:"\
sonnet",reviewer:"astra",maxLines:200,maxFiles:8};const xt={...M,implementer:"astra"};function ye(e){const t=e.tier===void 0||
e.tier===null||e.tier===""?null:String(e.tier).toLowerCase();if(t&&!A.includes(t))throw new Error(`factory: unknown tier\
 '${e.tier}'. Known: ${A.join(", ")}.`);const n=e.simple&&typeof e.simple==="object"?e.simple:{};const r=e.host==="codex"?
xt:M;const i=(a,s)=>Number.isInteger(Number(a))&&Number(a)>0?Number(a):s;return{tier:t,tierConfirmed:e.tierConfirmed===true,
noSplit:e.noSplit===true,simple:{implementer:String(n.implementer||r.implementer),reviewer:String(n.reviewer||r.reviewer),
maxLines:i(n.maxLines,M.maxLines),maxFiles:i(n.maxFiles,M.maxFiles)}}}function Ot(e){const t=i=>i!==void 0&&i!==false&&i!==
""&&!(Array.isArray(i)&&!i.length);const n=t(e.lenses),r=t(e.pair?.lenses);if(!n&&!r)return;if(e.lenses!==void 0&&e.pair?.
lenses!==void 0)throw new Error("factory: give lenses once, as lenses or as pair: {lenses}, not both.");if(e.strategy!==
"pair")throw new Error(`factory: lenses are Pair's focused reviews and run only with strategy: "pair" (--strategy pair),\
 where Factory runs Pair, or in /dark-factory:pair. Factory's simple, fix, feature and architecture tiers review through\
 their own auditors and take no lenses.`);et(n?e.lenses:e.pair.lenses,{key:"astra"})}const Et={"no-brief":["brief",false],
"no-arbiter":["arbiter",false],rethink:["rethink",true]};function At(e){const t=e.rethink,n=e.pair?.rethink;if([t,n].some(
r=>r!==void 0&&typeof r!=="boolean"))throw new Error("factory: rethink must be true or false (--rethink in a string task\
).");if(t!==true&&n!==true)return;if(t!==void 0&&n!==void 0)throw new Error("factory: give rethink once, as rethink or a\
s pair: {rethink}, not both.");if(e.strategy!=="pair")throw new Error(`factory: rethink is Pair's implementation retro a\
nd runs only with strategy: "pair" (--strategy pair), where Factory runs Pair, or in /dark-factory:pair. Factory's simpl\
e, fix, feature and architecture tiers take no rethink.`)}function L(e){const t=e&&A.includes(e.tier)?e.tier:"feature";if((t===
"simple"||t==="feature")&&e&&e.mode&&e.mode!=="implement")return e.mode==="design"?"architecture":"fix";return t}function Rt(e){
const t=e&&e.status==="needs-split"&&Array.isArray(e.split)?e.split.filter(n=>n&&String(n.task||"").trim()):[];if(t.length<
2)return[];return t.map((n,r)=>({n:r+1,title:g(n.title,120)||`Piece ${r+1}`,task:String(n.task).trim(),tier:A.includes(n.
tier)?n.tier:"feature",after:[...new Set((Array.isArray(n.after)?n.after:[]).filter(i=>Number.isInteger(i)&&i>=1&&i<=r))]}))}
function Tt(e,t){const n=e.factory;if(!n.asked||n.tierConfirmed)return null;const r=L(t);return r===n.asked?null:{asked:n.
asked,recommended:r}}function It(e,t,n){return{status:"needs-tier",task:e.task,asked:t.asked,recommended:t.recommended,reasons:n.
reasons||"",signals:n.signals||null,notes:e.notes,forTheOrchestrator:`The factory stopped before ${e.factory?.brief?"tie\
r work":"creating anything"}: the user asked for the ${t.asked} tier, and intake recommends ${t.recommended} (${g(n.reasons,
400)||"no reason given"}). Ask the user in one short message whether to keep ${t.asked} or switch to ${t.recommended}, w\
ith intake's reason. `+(e.host==="codex"?`Rerun the runner with the original args file and tierConfirmed: true to keep i\
t, or tier: "${t.recommended}" to switch. This starts a new run. `:`To keep it: Workflow({name: "dark-factory:factory", \
resumeFromRunId: <this run's id>, args: <${F(e,"exactly the args you launched with, as an object")}>, plus tierConfirmed\
: true}). To switch: the same call with tier: "${t.recommended}" instead. Intake replays from cache either way. `)+"A ke\
pt tier is only where the run starts: if the evidence shows it is too low, the run still hands the work up."}}function jt(e,t,n){
const r=L(n);const i=e.factory&&e.factory.asked;return{status:"needs-split",task:e.task,items:t,tier:r,reasons:n.reasons||
"",signals:n.signals||null,notes:e.notes,forTheOrchestrator:`The factory stopped before ${e.factory?.brief?"tier work":"\
creating anything"}: intake found ${t.length} separate pieces of work in this task (${g(n.reasons,400)||"no reason given"}\
). One run would debate and review them all together, at the cost of the hardest piece. Show the user the pieces (items[\
]: title, estimated tier, and the earlier pieces each builds on) and ask in one short message: run them one at a time (r\
ecommended), or the whole task as one ${i||r} run. `+(e.host==="codex"?"One at a time: rerun the runner for each piece i\
n order, preserving the original args and replacing task with that piece's task, so plan, context and the rest carry ove\
r. ":`One at a time: for each piece in order, Workflow({name: "dark-factory:factory", args: <${F(e,"the args you launche\
d with")}>, with task replaced by the piece's task}), so plan, context and the rest carry over. `)+`Each run starts from\
 HEAD and stops on a dirty tree, so present each result as usual and wait for the user to commit it before the next piec\
e starts. Don't pin the estimated tiers: each run's intake picks its own${i?`. The user pinned ${i} for the whole task; \
ask whether it applies to each piece`:""}. `+(e.host==="codex"?"As one: rerun the runner with the original args and noSp\
lit: true. This starts a new run.":`As one: Workflow({name: "dark-factory:factory", resumeFromRunId: <this run's id>, ar\
gs: <${F(e,"exactly the args you launched with, as an object")}>, plus noSplit: true}). Intake replays from cache.`)}}function Dt(e){
return`Original task: ${e.task}
Context: ${e.context||"(none)"}
Documents: ${JSON.stringify(e.plan)}
Explicit constraints: ${JSON.stringify({mode:e.raw.mode,criteria:e.raw.criteria,verify:e.raw.verify})}
Inspect the repository${e.raw.repo?" at "+e.raw.repo:""} and the documents relevant to this request. Read only, apart fr\
om saving the requested brief. Preserve the user's wording and decisions. If a document the task depends on cannot be fo\
und, name it in planMissing where provided; otherwise planMissing is "". A planMissing stops the run, so put assumptions\
 and open points in the brief, never there. Include "testing", "implementation" and "internal design" in delegated. Keep\
 the brief short.`}function w(e){return typeof e==="string"&&!!e.trim()}function T(e){return e&&["outcome","purpose","sc\
ope","nonGoals","verification"].every(t=>w(e[t]))&&Array.isArray(e.acceptanceExamples)&&e.acceptanceExamples.length&&e.acceptanceExamples.
every(w)&&Array.isArray(e.delegated)&&e.delegated.every(w)}function we(e,t){return e?.version===1&&e.state===t&&Array.isArray(
e.decisions)&&e.decisions.every(n=>n&&[n.id,n.question,n.answer].every(w))&&!!T(e.brief)}function be(e,t=false){const n=_(
e);if(!n)return"";const r=n.brief;const i=[`Outcome: ${r.outcome}`,`Purpose: ${r.purpose}`];if(t)i.push(`Scope: ${r.scope}`,
`Non-goals: ${r.nonGoals}`,"Acceptance examples:",...r.acceptanceExamples.map(a=>"- "+a),`Verification: ${r.verification}`,
`Delegated decisions: ${r.delegated.join(", ")}.`,...n.decisions.map(a=>`User decision ${a.id} (${a.question}): ${a.answer}`));
return"\n# Goal brief\n\n"+i.join("\n")+"\n"}function Ft(e,t){const n=Oe(e);if(!n||!t)return false;return t.source===n||
!!e.run?.runDir&&t.path===`${e.run.runDir}/refs/${n.slice(n.lastIndexOf("/")+1)}`}function Nt(e,t){const n=_(e);if(!n)return t;
const r=e.refs.find(f=>Ft(e,f));const i=r?.path||Oe(e);const a=(b(e).droppedDecisions||[]).map(f=>`Earlier decision ${f.
id} no longer applies (${f.status}): ${g(f.reason,300)}`);const s=be(e,true).replace("\n# Goal brief\n\n","").trimEnd()+
(a.length?"\n"+a.join("\n"):"")+"\nBrief file: "+i;let c=t.report?.markdown||"";const l=/^(?:### )?How the run went:?$/m;
c=l.test(c)?c.replace(l,f=>f+"\n\n"+s):"### How the run went\n\n"+s+(c?"\n\n"+c:"");const d=b(e).ticketTitle;return{...t,
brief:n,briefFile:i,...d?{ticket:qt(d,n)}:{},report:{...t.report,markdown:c}}}const ke="Groomed by dark-factory";const J=[
{field:"outcome",heading:"Outcome"},{field:"purpose",heading:"Why"},{field:"scope",heading:"Scope"},{field:"nonGoals",heading:"\
Out of scope"},{field:"acceptanceExamples",heading:"Acceptance examples",list:true},{field:"verification",heading:"How w\
e'll know it's done"},{field:"delegated",heading:"Left to the implementers",list:true},{field:"decisions",heading:"Decis\
ions",list:true,optional:true}];function Ct(e){const t=e.trim().replace(/^#{1,6}\s+/,"").replace(/^h[1-6]\.\s+/i,"").replace(
/^[*_]+|[*_]+$/g,"").replace(/:$/,"").trim().replace(/[‘’]/g,"'").toLowerCase();return J.find(n=>n.heading.toLowerCase()===
t)||null}function Mt(e){return e.trim().replace(/^[*_]+|[*_]+$/g,"").toLowerCase().startsWith(ke.toLowerCase())}const ve=/^\s*(?:[-*•]|#|\d+[.)])\s+/;
function $e(e){const t=[];for(const n of e){if(!n.trim())continue;if(ve.test(n))t.push(n.replace(ve,"").trim());else if(t.
length)t[t.length-1]+=" "+n.trim();else t.push(n.trim())}return t}function Lt(e){const t=/^([A-Z][1-9][0-9]*)\s*[:.]\s*(.+?)\s+(?:→|->)\s+(.+)$/.
exec(e);return t?{id:t[1],question:t[2].trim(),answer:t[3].trim()}:null}function _t(e){const t=String(e||"").replace(/\r\n?/g,
"\n").split("\n");const n=t.findIndex(Mt);if(n<0)return null;const r={},i=[];let a=null;for(const l of t.slice(0,n)){if(/^\s*-{3,}\s*$/.
test(l))continue;const d=Ct(l);if(d){if(r[d.field])return null;a=d;r[d.field]=[];continue}if(a)r[a.field].push(l);else if(l.
trim())i.push(l.trim().replace(/^#{1,6}\s+/,"").replace(/^h[1-6]\.\s+/i,""))}const s={};let c=[];for(const l of J){const d=r[l.
field];if(!d){if(l.optional)continue;return null}if(l.field==="decisions"){const f=$e(d).filter($=>!/^none\.?$/i.test($));
c=f.map(Lt);if(c.some($=>!$))return null}else s[l.field]=l.list?$e(d):d.map(f=>f.trim()).filter(Boolean).join("\n")}if(!T(
s)||!s.delegated.length)return null;if(new Set(c.map(l=>l.id)).size!==c.length)return null;return{title:i.join(" "),brief:s,
decisions:c}}function qt(e,t){const n=t.brief;const r=s=>s.map(c=>`- ${c}`).join("\n");const i=t.decisions.length?t.decisions.
map(s=>`- ${s.id}: ${s.question} → ${s.answer}`).join("\n"):"None.";const a={...n,acceptanceExamples:r(n.acceptanceExamples),
delegated:r(n.delegated),decisions:i};return`# ${e}

`+J.map(s=>`## ${s.heading}

${a[s.field]}`).join("\n\n")+`

---

${ke}
`}function Pt(e){return g(String(e||"").split("\n").find(t=>t.trim())||"Untitled",100)}function Bt(e,t,n){const r=Math.max(
0,...e.map(i=>String(i.id)).filter(i=>i.startsWith(t)).map(i=>Number(i.slice(t.length))||0));return Array.from({length:n},
(i,a)=>`${t}${r+a+1}`)}const xe=["holds","superseded","obsolete"];function Wt(e,t){if(!Array.isArray(t)||t.length!==e.length)
return null;const n=new Map;for(const r of t){if(!r||typeof r.id!=="string"||n.has(r.id)||!xe.includes(r.status)||!w(r.reason))
return null;n.set(r.id,r)}if(!e.every(r=>n.has(r.id)))return null;return e.filter(r=>n.get(r.id).status==="holds")}function b(e){
return e.factory||e.goal||null}function _(e){return b(e)?.brief||null}function Oe(e){return b(e)?.briefFile||""}function z(e,t,n,r=1e4){
if(e===void 0)return t;const i=Number(e);if(!Number.isSafeInteger(i)||i<1||i>r)throw new Error(`${n} must be an integer \
from 1 to ${r}.`);return i}function Gt(e){const t=e.repair===void 0?null:e.repair;if(t!==null&&(!t||typeof t!=="object"||
Array.isArray(t)))throw new Error("repair must be an object.");if(t?.minor!==void 0&&!["block","report"].includes(t.minor))
throw new Error("repair.minor must be block or report.");return{maxTurns:z(e.maxTurns,null,"maxTurns"),maxRunMin:z(e.maxRunMin,
null,"maxRunMin",10080),repair:t&&{maxPasses:z(t.maxPasses,2,"repair.maxPasses",20),minor:t.minor||"block"}}}function Ht(e,t){
const n=e.raw.strategy||"auto";if(!["auto","pair","independent"].includes(n))throw new Error("strategy must be auto, pai\
r, or independent.");const r=["seats","simple","panel","spec","audit","roles","evidence"].filter(s=>e.raw[s]!==void 0&&!(s===
"spec"&&e.raw[s]==="ask"));if(n==="pair"&&r.length)throw new Error(`Pair strategy does not accept ${r.join(", ")}; confi\
gure participants with pair: {author, reviewer, maxReviews}.`);const i=e.factory.tier;const a=e.raw.mode||t.mode;if(n===
"pair"&&(a!=="implement"||i==="architecture"))throw new Error("Pair strategy requires an implementation below Architectu\
re.");return n==="pair"||n==="auto"&&!r.length&&t.strategy==="pair"&&a==="implement"&&i!=="architecture"?"pair":"indepen\
dent"}function Ut(e){const t=n=>n.map(r=>({model:r.key,vendor:r.vendor,effort:r.effort}));return{workflow:e.factory?"fac\
tory":e.workflowName,tier:e.factory?.tier||e.tier,strategy:e.factory?.strategy||(e.pairOptions?"pair":"independent"),mode:e.
mode,output:e.workflowName==="ensemble"?"measured, independently reviewed candidates and advisory ranking; no automatic \
selection":e.mode==="implement"?"reviewed implementation in a worktree; delivery pending":e.tier==="architecture"?"revie\
wed design and milestones; no implementation":e.mode,participants:t(e.lineup),reviewers:t(e.auditors),panel:t(e.panel),specification:t(
e.specReviewers),...e.pairOptions?.lenses?{lenses:e.auditors.slice(1).map(n=>({lens:n.lens,model:n.key,vendor:n.vendor,effort:n.
effort,stages:e.pairOptions.design===false?["code"]:["design","code"]}))}:{},roles:Object.fromEntries(Object.entries(e.roles||
{}).map(([n,r])=>[n,{model:r.key,vendor:r.vendor}])),requiredCLIs:ge(e).map(n=>n==="gemini"?"agy":n),verification:e.verify||
e.raw.verify||"discovered during setup; not yet run",limits:{...e.controls,repair:e.controls.repair||(e.tier==="simple"?
{maxPasses:1,minor:"block"}:null),maxReviews:e.pairOptions?.maxReviews||null,rounds:e.pairOptions?null:e.rounds},effort:e.
pairOptions?`Setup${e.specReviewers.length?", a spec review":""}, ${e.pairOptions.design===false?"no design stage; ":"de\
sign and "}code turns, up to the review budget; measurements between code revisions.`+(e.pairOptions.lenses?` Lens revie\
ws: up to ${se(e.pairOptions.lenses.length*(e.pairOptions.design===false?1:2),"turn")} (${e.pairOptions.lenses.join(", ")}\
, once per stage), plus the author and review rounds their findings need.`:""):"Depends on findings, retries and escalat\
ion. Limits are caps, not cost forecasts.",intake:e.factory?.intake||null}}function Xt(e,t,n,r){const i={};for(const s of e.
spec.findings){const c=i.specification||(i.specification={found:0,upheld:0,refuted:0,amended:0});c.found++;if(s.status===
"accepted")c.upheld++;if(s.status==="rejected")c.refuted++;if(e.spec.applied.some(l=>l.id===s.id))c.amended++}for(const s of e.
ledger.filter(c=>c.kind==="finding")){const c=yt(s.author)?"audit":typeof s.round==="number"?"debate":"ratification";const l=i[c]||
(i[c]={found:0,upheld:0,refuted:0,fixed:0});l.found++;if(s.status==="verified")l.upheld++;if(s.status==="refuted")l.refuted++;
if(s.fixed)l.fixed++}for(const s of e.pair?.findings||[]){const c=i[s.stage]||(i[s.stage]={found:0,upheld:0,refuted:0,fixed:0});
c.found++;if(s.status==="fixed"){c.fixed++;c.upheld++};if(s.status==="refuted")c.refuted++}const a=t.candidates;if(a)i.ensembleReview=
{found:a.reduce((s,c)=>s+c.reviews.reduce((l,d)=>l+(d.defects?.length||0),0),0)};return{version:1,taskId:e.raw.evaluation?.
taskId||null,variant:e.raw.evaluation?.variant||null,repetition:e.raw.evaluation?.repetition||null,workflow:e.factory?"f\
actory":e.workflowName,tier:e.factory?.tier||e.tier,strategy:e.factory?.strategy||(e.pair?"pair":"independent"),host:e.host,
elapsedMs:n,turns:r,turnsByRole:e.turnLog.reduce((s,c)=>({...s,[c.role]:(s[c.role]||0)+1}),{}),failedTurns:e.turnLog.filter(
s=>!s.ok).length,findingsByStage:i,...a?{candidates:{total:a.length,ready:a.filter(s=>s.final.readiness.state==="ready").
length}}:{},readiness:t.final?.readiness?.state||null,delivery:t.delivery?.status||"not-recorded",escalated:!!e.factory?.
escalation,requestedImplementation:e.factory?.intake?.mode==="implement"||e.mode==="implement",deliveredImplementation:false,
tokens:null,cost:null,limits:{maxTurns:e.controls.maxTurns,maxRunMin:e.controls.maxRunMin},...e.pairOptions?.lenses?{lensFindings:Object.
fromEntries(e.pairOptions.lenses.map(s=>{const c=e.pair.findings.filter(l=>l.lens===s);return[s,{found:c.length,blocking:c.
filter(l=>l.severity!=="minor").length,fixed:c.filter(l=>l.status==="fixed").length,refuted:c.filter(l=>l.status==="refu\
ted").length}]}))}:{},...e.pair?{userDecisions:{asked:e.pair.asked?.length||0,answered:e.pair.decisions?.length||0,unused:(t.
unusedAnswers||[]).length}}:{}}}function I(e){if(!Number.isFinite(e))return"?";const t=n=>String(n<10?Math.round(n*10)/10:
Math.round(n));return e<1e3?String(Math.round(e)):e<1e6?`${t(e/1e3)}k`:`${t(e/1e6)}M`}const Kt=e=>Math.round(e/6e4);function Ee(e,t){
if(!t)return"";if(t.meter!==void 0){return t.meter>0?`

### Token use

Claude Code's budget meter counted about ${I(t.meter)} output tokens while this workflow ran (its own agents and anythin\
g else in the session). Input, cache and per-model counts, Codex and Gemini turns included: \`${e.cli} usage --run-dir ${k(
e.run?.runDir||"RUN")}\`.`:""}const n=Object.entries(t.byModel||{});const r=t.missing||[];if(!n.length&&!r.length)return"";
const i=(c,l)=>`| ${c} | ${l.turns} | ${I(l.input)} | ${I(l.cachedInput)} | ${I(l.cacheCreation)} | ${I(l.output)} | ${Kt(
l.seconds*1e3)} min |`;const a=n.length?["| Model | Turns | Input | Cached | Cache writes | Output | Turn time |","|---|\
---|---|---|---|---|---|",...n.sort((c,l)=>l[1].input-c[1].input).map(([c,l])=>i(c,l)),i("**Total**",t.total)].join("\n"):
"";const s=r.length?`

${se(r.length,"turn")} reported no usage (${[...new Set(r.map(c=>c.reason))].slice(0,3).join("; ")}): the result's metri\
cs.tokens reads them back from the vendors' logs where it can, and lists the rest as missing.`:"";return`

### Token use

${a}${s}`}const Jt=1;const zt={pair:"pair",independent:"council"};const Vt=["turnLog","processNotes","notes","relayFailu\
res","vendorTimes"];function Ae(e){return re(zt[e.strategy])}function Zt(e,t){return{version:Jt,strategy:e.factory.strategy,
tier:e.factory.tier,factory:e.factory,carried:me(e),control:t}}const V="$factoryWire";const Fn=Object.freeze({});function Z(e){
if(e===void 0||typeof e==="number"&&(!Number.isFinite(e)||Object.is(e,-0))){return{[V]:Object.is(e,-0)?"-0":String(e)}}if(e===
null||typeof e!=="object")return e;if(Array.isArray(e))return Array.from(e,Z);const t=Object.fromEntries(Object.entries(
e).map(([n,r])=>[n,Z(r)]));return Object.hasOwn(e,V)?{[V]:"object",value:t}:t}function Yt(e,t){return{started:e.started??
null,turns:e.turns,maxTurns:e.maxTurns??null,maxRunMin:e.maxRunMin??null,meterStart:Number.isFinite(t)?t:null}}function O(e){
return e!==null&&typeof e==="object"&&!Array.isArray(e)}function Re(e,t){return e==="simple"&&(t==="fix"||t==="feature")||
e==="feature"&&t==="architecture"}function Qt(e,t){for(let n=e;n!==null&&n!==void 0;n=n.earlier){if(!O(n)||!Re(n.from,n.
to))return"illegal escalation edge";if(n.to!==t)return"escalation chain does not lead to this tier";t=n.from}return""}function St(e){
if(!O(e))return"carried must be an object";const t=Vt.find(r=>!Array.isArray(e[r]));if(t)return`carried.${t} must be an \
array`;const n=e.exhausted;return O(n)&&Object.values(n).every(r=>typeof r==="string")?"":"carried.exhausted must be an \
object of strings"}function Y(e,t){const n=Reflect.ownKeys(e);return n.length===t.length&&n.every(r=>t.includes(r))}function Te(e,t,n=new WeakMap){
if(Object.is(e,t))return true;if(!e||!t||typeof e!=="object"||typeof t!=="object")return false;if(Array.isArray(e)!==Array.
isArray(t))return false;const r=n.get(e)??new WeakSet;if(r.has(t))return true;r.add(t);n.set(e,r);const i=Reflect.ownKeys(
e);return i.length===Reflect.ownKeys(t).length&&i.every(a=>Object.hasOwn(t,a)&&Te(e[a],t[a],n))}function en(e,t){const n=l=>{
throw new Error(`factory: unexpected result from ${Ae(e)} (${l}).`)};if(!O(t)||t.factoryChild!==1)n("invalid child resul\
t marker");if(Y(t,["factoryChild","final","usage"])){if(!O(t.final))n("final must be an object");if(typeof t.usage!=="bo\
olean")n("usage must be a boolean");return t}if(!Y(t,["factoryChild","handUp"]))n("invalid child result fields");const r=t.
handUp;if(!O(r)||!Y(r,["to","trigger","why","escalation","carried","turns"])){n("invalid handUp fields")}if(typeof r.trigger!==
"string"||typeof r.why!=="string")n("trigger and why must be strings");if(e.strategy!=="independent")n("only independent\
 children can hand up");if(!Re(e.tier,r.to))n("illegal hand-up edge");if(!O(r.escalation)||r.escalation.from!==e.tier||r.
escalation.to!==r.to){n("escalation does not match hand-up edge")}const i=r.escalation;const a=l=>Array.isArray(l)&&l.every(
d=>typeof d==="string");if(!a(i.findings)||!a(i.tests)||!a(i.criteria)){n("escalation findings, tests and criteria must \
be arrays of strings")}if(["trigger","why","runDir","suiteTail"].some(l=>typeof i[l]!=="string")){n("escalation trigger,\
 why, runDir and suiteTail must be strings")}const s=Qt(r.escalation,r.to);if(s)n(s);if(!Te(e.factory.escalation??null,r.
escalation.earlier??null)){n("escalation.earlier does not match incoming escalation")}if(!Number.isInteger(r.turns)||r.turns<
e.control.turns)n("turns must be an integer at least as large as the incoming count");const c=St(r.carried);if(c)n(c);return t}
function tn(e,t){return{version:e.version,strategy:e.strategy,tier:t.to,factory:{...e.factory,tier:t.to,escalation:t.escalation},
carried:me(t.carried),control:{...e.control,turns:t.turns}}}function nn(e){const t=e.factory.args;return String((e.strategy===
"pair"?{...t,...t.pair}:t).cli||"dark-factory")}let o=ct(at(oe(args,Et,{lenses:"lenses"}),{workflow:"factory"}));if(ae(args,
o.raw))o.launchArgs=ae(args,o.raw);const h=typeof factoryRuntime==="undefined"?null:factoryRuntime;const y={started:an(),
turns:0,...o.controls};const Ie=e=>({type:"string",description:`Feedback on the ${e} process, not on the task: at most t\
wo sentences on anything in this turn's instructions, inputs or tools that got in your way, such as an unclear or confli\
cting instruction, missing context, wasted effort, a limit that cut you short, or a command that failed. Name the instru\
ction or input. "" if nothing did; don't invent feedback.`});const rn=Ie("council"),sn=Ie("pair");function on(e){if(!o.retro||
!e)return e;return{...e,properties:{...e.properties,process:o.pair?sn:rn},required:[...e.required||[],"process"]}}const je=De();
function De(){try{return typeof budget!=="undefined"&&budget&&typeof budget.spent==="function"?budget.spent():null}catch{
return null}}function Fe(){if(h?.usage){try{return h.usage()}catch{return null}}const e=De();const t=y.delegated?y.meterStart:
je;return e===null||t===null?null:{meter:Math.max(0,e-t)}}function an(){if(o.controls.maxRunMin&&!h?.now)throw new Error(
"maxRunMin requires the standalone dark-factory-codex runner; the native workflow runtime has no replay-safe clock. Use \
maxTurns for native runs.");return h?.now?h.now()-(h.elapsedBefore||0):null}function cn(e){return e?.code==="CHECKPOINT_\
MISMATCH"||e?.code==="RUN_LIMIT"||e?.code==="ENGINE_DRIFT"}function ln(){const e=y;if(e.maxTurns&&e.turns>=e.maxTurns||e.
maxRunMin&&h.now()-e.started>=e.maxRunMin*6e4){const t=new Error(e.maxTurns&&e.turns>=e.maxTurns?`Run turn budget exhaus\
ted (${e.maxTurns}).`:`Run time budget exhausted (${e.maxRunMin} minutes).`);e.stop=t.message;t.code="RUN_LIMIT";throw t}
e.turns++}async function un(e){try{return await e()}catch(t){if(t.code!=="RUN_LIMIT")throw t;return{status:"blocked",stopReason:t.
message,task:o.task,runDir:o.run?.runDir||null,final:{readiness:{state:"incomplete",blocked:[],incomplete:[t.message]}}}}}
function dn(e){if(y.stop&&e.final?.readiness?.state!=="ready"){e.status="blocked";e.stopReason=y.stop;e.final={...e.final,
readiness:{state:"incomplete",blocked:e.final?.readiness?.blocked||[],incomplete:[...e.final?.readiness?.incomplete||[],
y.stop]}}}He(e);e.plan=e.plan||Ut(o);e.metrics=Xt(o,e,y.started!==null?h.now()-y.started:null,y.turns);if(!y.delegated&&
o.workflowName!=="council"&&e.report&&typeof e.report.markdown==="string"){const t=Ee(o,Fe());if(t)e.report={...e.report,
markdown:`${e.report.markdown}${t}`}}if((o.factory||o.pairOptions)&&e.runDir){e.artifactType="dark-factory-result";e.artifactVersion=
1;const{summary:t,...n}=e;return{summary:$t(o,e),...n}}return e}function fn(e,t,n,r){const i=r&&typeof r.process==="stri\
ng"?g(r.process,400):"";if(o.retro&&i&&!/^(none|n\/a|nothing)\.?$/i.test(i))o.processNotes.push({turn:e,role:t,who:n,text:i})}
function pn(e,t){const n=t&&t.permissionDenials;if(n)o.notes.push(`${e}: ${n.count} tool permission denial(s) (${n.tools.
join(", ")}). ${t.status==="done"?"The completed submission was accepted for verification and review":"The submission wa\
s not accepted"}. Denied checks are not evidence of passing; details: ${n.source}`)}async function Ne(e,t,n,r){ln();const i=ce(
o,n,t);const{copies:a,...s}=t;const{measures:c,...l}=s;const d=a?t.schema:on(t.schema);const f=h?await hn(e,{...s,schema:d},
n,r):await agent(e,{...l,schema:d});o.turnLog.push({turn:t.label,role:n,vendor:h?i.vendor:"claude",ok:!!f});fn(t.label,n,
r||(h?i.name:t.model),f);return f}async function hn(e,t,n,r,i={}){const a=ce(o,n,t);try{return await h.agent({...t,prompt:e,
vendor:a.vendor,model:a.model,effort:a.effort,role:n,who:r||a.name,run:o.run,fresh:true,onResult:s=>{pn(t.label,s);if(s.
status!=="done")o.notes.push(`${n} turn ${t.label} failed: ${g(s.error||s.status,300)}`)},timeoutMin:mn(n),...n==="setup"?
{preflightVendors:ge(o),setupRunId:ut(o)}:{},...i})}catch(s){if(cn(s))throw s;o.notes.push(`${n} turn ${t.label} failed:\
 ${g(s&&s.message||s,300)}`);return null}}function mn(e){const t=o.raw.timeoutMin;const n=t&&typeof t==="object"?t[e]:t;
const r=Math.round(Number(n));return r>0?r:null}const p={type:"string"};const gn=["testing","implementation","internal d\
esign"];const Q={type:"object",properties:{outcome:p,purpose:p,scope:p,nonGoals:p,acceptanceExamples:{type:"array",items:p},
verification:p,delegated:{type:"array",items:p}}};const q={brief:Q,planMissing:{type:"string",description:'Only when a d\
ocument the task depends on cannot be found: that document. Otherwise "": assumptions and open points belong in the brie\
f.'}};const Ce={type:"object",properties:{id:p,question:p,answer:p}};const Me={type:"object",properties:{version:{type:"\
integer"},state:p,brief:Q,decisions:{type:"array",items:Ce}}};const S={type:"object",properties:{question:p,wording:p,outcomeA:p,
outcomeB:p,evidence:p,recommendation:p,changes:p}};const yn={type:"object",properties:{id:p,status:{type:"string",enum:xe},
reason:p}};const Le={type:"array",items:{type:"object",properties:{title:p,task:p}}};const _e="For each, give the compet\
ing outcomes, evidence considered, a recommended answer and what the answer changes. Write the question, both outcomes, \
the recommendation and what changes for the user who asked, in their terms: what they would see, receive or be able to d\
o. Name internal components, roles or mechanisms only where the user's own wording does. Do not ask about testing, imple\
mentation, internal design, preferences or speculative cases. There is no completeness checklist.";function P(){return o.
workflowName==="brief"}function wn(){return o.roles?.intake||!o.roles?.setup?"intake":"setup"}function B(e,t,n){return Ne(
t+"\n\n"+Dt(o),{label:e,phase:"Brief",model:"opus",effort:"medium",schema:R({type:"object",properties:n})},wn())}function ee(e,t=false){
if(h)return"Return briefFile as an empty string. The runner saves the file.";const n=t?"STATE":"settled";const r=e==="he\
ld";return`Write the object you return in brief as UTF-8 JSON to a temporary file with the file tool. Save it by running\
 this helper, substituting the quoted temporary file path for FILE${t?" and provisional for STATE if questions survive, \
otherwise settled":""}${r?", and for DECISIONS the quoted JSON array of the carried decisions you mark holds, unchanged \
and in their order":""}:
${o.cli} brief --repo ${o.raw.repo?k(o.raw.repo):'"$PWD"'} --content FILE --state ${n} --decisions ${r?"DECISIONS":k(JSON.
stringify(e))}
Copy the printed briefFile and document.brief exactly. On helper failure leave briefFile empty.`}async function qe(e,t,n,r){
const i={version:1,state:t,brief:e,decisions:n};const a=h?await h.brief({document:i}):{document:i,briefFile:r};return W(
a,t)}function W(e,t){const n=e?.document;const r=t==="settled"?"/BRIEF.json":"/BRIEF.provisional.json";if(typeof e?.briefFile!==
"string"||!e.briefFile.startsWith("/")||!e.briefFile.endsWith(r)||!we(n,t))return v(o,"failed",e?.error||"Factory could \
not read or save a valid goal brief.");const i=b(o);i.brief={...n,brief:{...n.brief,delegated:bn(n.brief.delegated)}};i.
briefFile=e.briefFile;return null}function bn(e){const t=gn.filter(n=>!e.some(r=>r.trim().toLowerCase().startsWith(n)));
return[...e,...t]}function Pe(e){return T(e?.brief)&&Array.isArray(e.questions)&&e.questions.every(t=>t&&Object.keys(S.properties).
every(n=>w(t[n]))&&t.outcomeA.trim()!==t.outcomeB.trim())}function kn(e){const t=e.raw.criteria;return!!e.context||e.plan.
length>0||G.includes(e.raw.mode)||(Array.isArray(t)?t.length>0:!!String(t||"").trim())}async function vn(){const e=o.raw;
if(!b(o))o.goal={};if(e.brief===false)return null;if(e.brief!==void 0){if(typeof e.brief!=="string"||!e.brief.startsWith(
"/"))return v(o,"failed","brief must be false or an absolute path to a settled brief.");if(o.factory&&!kn(o)){if(h)return W(
await h.brief({source:e.brief}),"settled");return null}if(h){const n=await h.brief({source:e.brief});const r=W(n,"settle\
d");if(r)return r;return await te(_(o),"","")}return await te(null,e.brief,"")}const t=_t(o.task);if(t){const n=t.title||
g(t.brief.outcome,100);b(o).ticketTitle=n;return await te({version:1,state:"settled",brief:t.brief,decisions:t.decisions},
"",n)}return await $n()}async function $n(){phase("Brief");const e=P();const t=await B("brief shape","Shape the requeste\
d goal into a short brief. State the user-visible outcome and its purpose, scope and non-goals, concrete acceptance exam\
ples and the observable evidence that would verify delivery. Delegate testing, implementation and internal design explic\
itly. Do not ask the user questions or decide a tier."+(e?' Give the ticket a short title in title. If the text names no\
 outcome anyone could deliver, say why in notActionable and return your best draft; otherwise return notActionable as ""\
.':""),e?{...q,title:p,notActionable:p}:q);if(t?.planMissing)return C(o,t.planMissing,null);if(e&&w(t?.notActionable))return xn(
t.notActionable);if(!T(t?.brief))return v(o,"failed","The shaper returned no usable goal brief.");if(e)b(o).ticketTitle=
w(t.title)?g(t.title,100):Pt(o.task);const n=await B("brief challenge",`Independently challenge the draft against the or\
iginal wording. Try to show two plausible outcomes the wording permits that the user would judge differently. Quote the \
wording, spell out both outcomes and what changes for delivery or acceptance. First try to settle each difference from r\
epository evidence: read the relevant code, docs, git log, retros and available issues. Correct the draft where evidence\
 settles it. An unavailable source is not itself a reason to ask.
Return all and only unresolved what/why differences in questions. ${_e} Return [] on a clear goal, including a clear one\
-line goal. No criteria or harness review.${e?`
${Be}`:""}
Draft: ${JSON.stringify(t.brief)}
${ee([],true)}`,{...q,questions:{type:"array",items:S},briefFile:p,...e?{split:Le}:{}});if(n?.planMissing)return C(o,n.planMissing,
null);if(!Pe(n))return v(o,"failed","The brief challenger returned no usable verdict.");return await We(n,[],[],n.questions,
n.briefFile)}const Be="If the text bundles standalone pieces of work that should be separate tickets (fixes with separat\
e causes, unrelated features, one change per item of a list), list each in split with a short title and the piece as a t\
ask complete for someone who has not seen this text; otherwise return []. A goal with several acceptance examples is one\
 ticket.";async function te(e,t,n){phase("Brief");const r=P();const i=t?`Load the settled brief first. Run this exact co\
mmand:
${o.cli} brief --repo ${o.raw.repo?k(o.raw.repo):'"$PWD"'} --reuse ${k(t)}
Its document.brief is the brief to check and its document.decisions the carried decisions. Copy that document into docum\
ent.`:`Brief: ${JSON.stringify(e.brief)}
Carried decisions: ${JSON.stringify(e.decisions)}`;const a=await B("brief recheck",`Independently re-check a goal brief \
settled earlier${n?" from a groomed ticket":""} against the original task and every explicit input below. Try to show tw\
o plausible outcomes that the task, its context, its documents or its explicit constraints now permit and the user would\
 judge differently: wording the brief no longer matches, an input that conflicts with it, or a question an edit opened. \
Quote the wording, spell out both outcomes and what changes for delivery or acceptance. First try to settle each differe\
nce from repository evidence: read the relevant code, docs, git log, retros and available issues. Correct the brief wher\
e evidence settles it. An unavailable source is not itself a reason to ask.
Give a verdict on every carried decision in decisionReview, with its id: holds when it still applies as answered; supers\
eded when one of your questions replaces it (name that question in reason); obsolete when the task no longer contains wh\
at it was about. Keep the decisions that hold; never ask again what one of them settles.
Return all and only unresolved what/why differences in questions. ${_e} Return [] when the brief still captures the goal\
. No criteria or harness review.${r?`
${Be}`:""}
${i}
${ee("held",true)}${h?"":"\nCopy the printed document.decisions into savedDecisions."}`,{...q,questions:{type:"array",items:S},
decisionReview:{type:"array",items:yn},briefFile:p,...t?{document:Me}:{},...h?{}:{savedDecisions:{type:"array",items:Ce}},
...r?{split:Le}:{}});if(a?.planMissing)return C(o,a.planMissing,null);const s=t?a?.document:e;if(t&&!we(s,"settled"))return v(
o,"failed","Factory could not read or save a valid goal brief.");const c=s.decisions;const l=Pe(a)?Wt(c,a.decisionReview):
null;if(!l)return v(o,"failed","The brief re-check returned no usable verdict.");const d=b(o);d.droppedDecisions=a.decisionReview.
filter(f=>f.status!=="holds");return await We(a,c,l,a.questions,a.briefFile)}async function We(e,t,n,r,i){const a=P()?"G":
"B";const s=Bt(t,a,r.length);const c=r.map((u,m)=>({...u,id:s[m],kind:"brief"}));if(P())b(o).split=Array.isArray(e.split)?
e.split.filter(u=>u&&w(u.title)&&w(u.task)):[];const l=await qe(e.brief,c.length?"provisional":"settled",n,i);if(l)return l;
const d=u=>JSON.stringify((Array.isArray(u)?u:[]).map(m=>[m?.id,m?.question,m?.answer]));if(!h&&e.savedDecisions!==void 0&&
d(e.savedDecisions)!==d(n))return v(o,"failed","The saved goal brief does not keep exactly the carried decisions that ho\
ld.");if(!c.length)return null;const f=[...n],$=[];for(const u of c){const m=o.clarifications.filter(In=>In.id===u.id);if(m.
length!==1||!m[0].answer.trim())$.push(u);else f.push({id:u.id,question:u.question,answer:m[0].answer})}if($.length){const u=h?
"Resume the saved hostRunDir with --resume and an args file":`Resume this dark-factory:${o.workflowName} workflow in the\
 same session using resumeFromRunId and ${F(o,"the original arguments")}`;const m=`${u}, appending {id, answer} entries \
to clarifications. Keep earlier answers unchanged.`;return{status:"needs-user",task:o.task,questions:$,decisions:f,resumable:true,
resumeSteps:m,forTheOrchestrator:"Ask all questions together. Show both outcomes, the recommendation and what the answer\
 changes. "+m}}const j=await B("brief answered",`Revise the brief so its outcome, scope and acceptance examples follow t\
he user's answers. The answers settle the challenge.
Brief: ${JSON.stringify(e.brief)}
Questions: ${JSON.stringify(c)}
User decisions: ${JSON.stringify(f)}
${ee(f)}`,{brief:Q,briefFile:p});if(!T(j?.brief))return v(o,"failed","The shaper returned no usable answered brief.");const D=await qe(
j.brief,"settled",f,j.briefFile);if(!D){const u=new Set(f.map(m=>m.id));o.raw={...o.raw,clarifications:o.raw.clarifications.
filter(m=>!u.has(m?.id))};o.clarifications=o.clarifications.filter(m=>!u.has(m.id));if(o.pairOptions)o.pairOptions={...o.
pairOptions,answers:o.pairOptions.answers.filter(m=>!u.has(m?.id))}}return D}function xn(e){return{status:"not-actionabl\
e",task:o.task,reason:g(e,600),forTheOrchestrator:`The text names no outcome anyone could deliver: ${g(e,600)} Tell the \
writer what is missing and groom again once the ticket says what it should achieve.`}}const On=R({type:"object",properties:{
strategy:{type:"string",enum:["independent","pair"],description:"Pair for scoped implementation with one clear approach \
and iterative review; independent for competing hypotheses or plans. Architecture and investigations require independent\
."},status:{type:"string",enum:["ok","needs-plan","needs-split"]},tier:{type:"string",enum:A},mode:{type:"string",enum:G},
reasons:{type:"string",description:"Up to three sentences: what in the task or the code decided the tier."},planMissing:{
type:"string",description:'With status "needs-plan": the document the task depends on that you could not find. Otherwise\
 "".'},signals:{type:"object",properties:{kind:{type:"string",enum:["bug","feature","change","question","design"]},files:{
type:"integer",description:"Your estimate of the files the change touches; 0 for an investigation or a design."},publicApi:{
type:"boolean",description:"Does it change a public API or schema?"},crossModule:{type:"boolean"},testsCover:{type:"stri\
ng",enum:["yes","no","unknown"]},ambiguous:{type:"boolean"},planGiven:{type:"boolean"}}},split:{type:"array",description:'\
With status "needs-split": the separate pieces of work, in the order to do them. Otherwise [].',items:{type:"object",properties:{
title:{type:"string",description:"A few words naming the piece."},task:{type:"string",description:"The piece as a task o\
f its own, complete for someone who has not seen this request."},tier:{type:"string",enum:A,description:"Your estimate f\
or this piece alone."},after:{type:"array",items:{type:"integer"},description:"The numbers (from 1) of earlier pieces th\
is one builds on; [] if none."}}}}}});async function En(){let e=kt(o),t=On;const n=typeof o.raw.brief==="string"&&!h&&!_(
o);if(n){e=`Before choosing a tier, load the supplied settled brief. Run this exact command:
${o.cli} brief --repo ${o.raw.repo?k(o.raw.repo):'"$PWD"'} --reuse ${k(o.raw.brief)}
Use its document with the original task. Copy its document and briefFile into your result. On failure leave briefFile em\
pty.

${e}`;t=R({type:"object",properties:{...t.properties,document:Me,briefFile:p}})}const r=await Ne(e,{label:"intake",phase:"\
Intake",schema:t,model:"opus",effort:"medium"},"intake");if(n){const i=W(r,"settled");if(i)return{error:i};const{document:a,
briefFile:s,...c}=r;return{intake:c}}return{intake:r}}async function An(){const e=o.raw;const t=ye(e);Ot(e);At(e);o.factory=
o.launchArgs?{launchArgs:o.launchArgs}:{};const n=await vn();if(n)return n;phase("Intake");const{intake:r,error:i}=await En();
if(i)return i;if(!r)return v(o,"failed","the intake agent returned nothing");if(r.status==="needs-plan")return C(o,r.planMissing,
null);const a=Rt(r);o.factory={...o.factory,tier:null,asked:t.tier,tierConfirmed:t.tierConfirmed,chosenBy:"intake",recommended:L(
r),intake:r,escalation:null,args:o.raw,split:a.length?{pieces:a.length,declined:true}:null};if(a.length&&!t.noSplit)return jt(
o,a,r);const s=Tt(o,r);if(s)return It(o,s,r);const c=t.tier||L(r);o.factory.tier=c;o.factory.chosenBy=!t.tier?"intake":c===
o.factory.recommended?"pinned":"overruled";o.factory.strategy=Ht(o,r);log(`factory: tier ${c} (${o.factory.chosenBy}${o.
factory.chosenBy==="intake"?"":`; intake recommends ${o.factory.recommended}`}): ${g(r.reasons,200)}`);return await Rn(c,
r)}const ne=await un(An);if(!ne?.handoff)return Nt(o,dn(ne));return await Tn(ne.handoff);async function Rn(){return{handoff:Zt(
o,Yt(y,h?null:je))}}async function Tn(e){const t=n=>{const r=Ee({cli:nn(e),run:n.runDir?{runDir:n.runDir}:void 0},Fe());
return r?{...n,report:{...n.report,markdown:`${n.report.markdown}${r}`}}:n};for(;;){const n=en(e,await workflow(Ae(e),{factoryHandoff:Z(
e)}));if(n.final)return n.usage?t(n.final):n.final;const r=n.handUp;log(`factory: escalating from ${r.escalation.from} t\
o ${r.to} (${r.trigger}): ${r.why}`);e=tn(e,r)}}
