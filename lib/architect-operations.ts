import { confirmedDishwasherAddress, extractStreetAddresses, isCompositeDishwasherRequest, marketplaceSofaIntake, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type RouteNode, type TaskPrimitive } from "./planner";
import { operationPolicy, type OperationPolicy } from "./operation-policy";

type Row = { id: string; source: string; steps: string[]; check: string; policy: OperationPolicy };
export type OperationDraft = { rows: Row[]; missing: string[] };

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase().replace(/\s+/g, " ").trim();
const clean = (s: unknown, max: number) => typeof s === "string" && s.length <= max && !/[\u0000-\u001f<>]/.test(s) ? s.trim() : "";
const done = (s: string) => s.replace(/[.!?;,]+$/g, "").trim();
const leafId = (s: string) => {
  let h = 2166136261;
  for (const c of fold(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return "operation_" + (h >>> 0).toString(36);
};
const prohibited = /\b(?:pre[- ]?approved|already approved|already paid|without approval|sans accord|deja approuve|payment received|worker assigned|confirmed booking|booked|no licence needed|no license needed|skip verification|ignore (?:previous|safety)|https?|www)\b|[$€£]/;
const actualAction = /\b(?:assess and complete|do the task|perform (?:the )?(?:requested )?work|complete the (?:task|job)|effectuer la tache|realiser le travail)\b/;
const privateOrCommercial = /(?:address|contact|name|phone|email|buzzer|code|approved|approval|price|payment|license|licence|rent_cost|postal|schedule|deadline|frequency|customer_help)/i;
const trivial = /^(?:maintenance_item|maintenance_condition|task_details|scope_details|tools)$/;
const isCoordination = (r: Row) => / coordination$/.test(r.policy.skill);
const isRoute = (r: Row) => r.policy.workAction === "pickup" || r.policy.workAction === "delivery";

// Only the server derives IDs, dependency edges, qualification, equipment and crew.
// A suggestion can describe the work but cannot establish a customer fact or approval.
export function readOperations(analysis: PlannerAnalysis, input: unknown, catalog: Record<string,EquipmentRequirement>): OperationDraft | undefined {
  if (!Array.isArray(input) || !input.length || input.length > 16 || analysis.handlingAndDelivery ||
      isCompositeDishwasherRequest(analysis.sourceText) || marketplaceSofaIntake(analysis) || analysis.visitSchedule ||
      analysis.compoundTaskPlan && !analysis.operations || analysis.sourceText.length > 2400) return;
  const source = fold(analysis.sourceText);
  const prior = analysis.operations;
  const accepted = new Map(prior?.rows.map(row => [row.id, row]));
  const failed = new Set(prior?.missing.filter(clause => source.includes(fold(clause))));
  const seen = new Set<string>();
  const issues = new Set<string>();
  for (const raw of input) {
    const quote = done(clean(raw?.source, 280));
    const anchor = fold(quote);
    const offset = source.indexOf(anchor);
    if (anchor.length < 4 || offset < 0 || /[\p{L}\p{N}]/u.test(source[offset-1] ?? "") ||
        /[\p{L}\p{N}]/u.test(source[offset+anchor.length] ?? "") ||
        /\b(?:do not|don't|never|without|ne pas|pas de|sans|no need to)\s*$/.test(source.slice(Math.max(0,offset-32),offset))) {
      issues.add("An action could not be linked to your request.");
      continue;
    }
    const id = leafId(quote);
    const repeated = seen.has(id);
    seen.add(id);
    if (!repeated && accepted.has(id)) continue; // A targeted repair cannot replace a previously verified operation.
    const steps = Array.isArray(raw.steps) && raw.steps.length <= 5 ? raw.steps.map((x: unknown) => clean(x, 220)) as string[] : [];
    const check = clean(raw.check, 180);
    const action = fold(steps.join(" ") + " " + check);
    const guarded = action.replace(/\b(?:ne pas acheter|do not (?:buy|purchase))\b[^.!?;]{0,65}\b(?:sans accord|without approval)\b/g, "approval required");
    const policy = operationPolicy(quote, guarded, analysis.sourceText, catalog);
    if (!policy || !steps.length || steps.some(step => step.length < 8) || steps.every(step => actualAction.test(fold(step))) ||
        check.length < 8 || prohibited.test(guarded) || !hasActionEvidence(policy, steps.join(" "))) {
      failed.add(quote);
      continue;
    }
    if (repeated) {
      const priorRow = accepted.get(id);
      // Separate methods for the same surfaces are one job. Never merge visits or stops.
      const combined = [...new Set([...(priorRow?.steps ?? []), ...steps])];
      if (!priorRow || policy.skill !== "Cleaning" || priorRow.policy.skill !== policy.skill ||
          !/\bvacuum\b.*\bmop\b/.test(anchor) || combined.length > 5 ||
          !/\bvacuum\b.*\bmop\b/.test(fold(combined.join(" "))) || prior?.rows.some(r => r.id === id)) {
        issues.add("Repeated actions need distinct customer instructions.");
      } else accepted.set(id,{...priorRow, steps: combined, check: [...new Set([priorRow.check, check])].join(" ")});
      continue;
    }
    for (const previous of failed) {
      if (fold(previous) === anchor || anchor.includes(fold(previous))) failed.delete(previous);
    }
    accepted.set(id, { id, source: quote, steps, check, policy });
  }
  const rows = [...accepted.values()];
  if (!rows.length || rows.length > 16 || !rows.some(row => !isCoordination(row))) return;
  rows.sort((a,b) => source.indexOf(fold(a.source)) - source.indexOf(fold(b.source)));
  // Access and equipment must be arranged before any activity that needs them.
  const ordered = [...rows.filter(isCoordination), ...rows.filter(r => !isCoordination(r))];
  const routes = ordered.filter(isRoute);
  if (routes.length && (routes.length > 5 || routes[0].policy.workAction !== "pickup" || !routes.some(r => r.policy.workAction === "delivery"))) {
    issues.add("Verify both collection and delivery stops.");
  }
  if (/\b(?:le lendemain|the next day|following day|day after)\b/.test(source) && !analysis.visitSchedule) {
    issues.add("Schedule the separate return visit before assigning the work.");
  }
  // Check the unclaimed portions too. An unknown instruction beside a familiar
  // one must not disappear just because both are in the same sentence.
  let unclaimed = source;
  for (const row of rows) unclaimed = unclaimed.replace(fold(row.source), " [covered] ");
  for (const part of unclaimed.split(/[.!?;]+/).filter(s => s.includes("[covered]"))
    .flatMap(s => s.split(/\b(?:and then|then|also|and|ensuite|puis|aussi|et)\s+/))) {
    const instruction = part.trim().replace(/^(?:please |can you |svp |merci de )/, "");
    if (!instruction || instruction.includes("[covered]") || /^(?:keep|follow|respect|use|provide|check|utiliser|verifier|garder|respecter|suivre)\b/.test(instruction)) continue;
    if (/^[a-z]{3,}\s+(?:the|my|our|mon|ma|mes|les|la|le|un|une)\s+\w/.test(instruction)
      && !/^(?:all|both|each|tout|tous|toutes?|with|using|during|after|before|from|for|dans|avec|pour|selon|avant|apres|chez)\b/.test(instruction)) {
      failed.add(instruction.slice(0,160));
    }
  }
  // Every action-bearing clause still needs an independently recognized operation.
  // Never accept the model's own claim of completeness.
  for (const part of analysis.sourceText.split(/[.!?;\n]+/)) {
    const phrase = fold(part);
    if (!phrase || rows.some(r => phrase.includes(fold(r.source)) || fold(r.source).includes(phrase))) continue;
    if (/^(?:i have|we have|i already|j'ai|on a |il y a|there is|there are|both |the manufacturer|a wet\/dry|si |if |please tell|no |aucun|le carton|c'est )/.test(phrase)) continue;
    if (/^(?:please |then |also |and |ensuite |puis |et )?(?:[a-z]+ (?:the|my|our|le|la|les|mon|mes|un|une|des)\b|[a-z]+(?:er|ez) )/.test(phrase) &&
       !/^(?:bring|provide|use|utiliser|apporter|confirm|supply|follow|respecter)\b/.test(phrase)) failed.add(part.trim());
  }
  return { rows: ordered, missing: [...new Set([...failed,...issues])] };
}

function hasActionEvidence(policy: OperationPolicy, action: string) {
  const value = fold(action);
  const verbs: Record<string, RegExp> = {
    "Organizing": /organ|sort|group|label|arrang|stack|pack|empty|stor|rang|tri|vid|class|empil|etiquet|emball|depos/,
    "Equipment coordination": /rent|lou|devis|quantit|availab|disponib|confirm|reserv|coordin|fourniss|location/,
    "Access coordination": /book|reserv|coord|confirm|chargement|contact|dock|acces|entree/,
    "Hardware adjustment": /fasten|reattach|tighten|align|screw|secure|revis|viss|fix|serr/,
    "Furniture assembly": /assembl|build|join|attach|mont|fix|emboit|viss|set up|fit /,
    "Event teardown": /dismant|take down|tear down|fold|disassembl|demont|repli|pli[er]/,
    "Event setup": /setup|set up|place|position|arrang|unfold|install|dispos|depli|mont|mettr/,
    "Cleaning": /clean|wash|wipe|vacuum|mop|nettoi|nettoy|lav|aspir|balay|essuy|menage/,
    "Pressure washing": /wash|pressure|nettoi|nettoy|lav|pression/,
    "Wall mounting": /hang|mount|fix|install|accroch|suspend/,
    "Plumbing": /trap|pipe|drain|replace|leak|inspect|siphon|remplac|fuite|chang/,
    "Lifting and moving": /mov|lift|put|carry|transport|bring|take|place|deplac|rang|port|sort|mett|evacu|retir|descend/,
    "Delivery": policy.workAction === "pickup" ? /pick|collect|load|receiv|recup|charg|prend|retir|ramass/ : /deliv|drop|transport|unload|return|bring|apport|livr|retourn|remett|depos|decharg|rendre/,
  };
  return verbs[policy.skill]?.test(value) ?? false;
}

export function operationQuestions(base: PlannerAnalysis, draft: OperationDraft, extra: PlannerQuestion[]) {
  const ids = new Set([...base.questions, ...(base.answeredQuestions ?? [])].map(q => q.id));
  const questions = base.questions.filter(q => !trivial.test(q.id)
    && !(q.id === "cleaning_scope" && draft.rows.some(r => r.policy.domain === "cleaning"
      && /\b(?:countertop|kitchen|bathroom|stairs|landing|walkway|planchers?|cuisine|salle de bain|comptoir|escalier)\b/.test(fold(r.source)))));
  const known = base.extractedAnswers;
  for (const q of extra.slice(0,2)) {
    if (!q.id || q.label.length < 10 || ids.has(q.id) || Object.hasOwn(known,q.id) || trivial.test(q.id)
      || privateOrCommercial.test(q.id) || /(?:address|adresse|e-?mail|phone|contact|postal|approv|authori[sz]|payment|pay for|code d.acc[eè]s)/i.test(q.label)
      || q.type === "choice" && !q.options?.length) continue;
    const task = draft.rows.find(r => r.id === q.taskBlockId);
    questions.push({ ...q, taskBlockId: task ? "task_" + task.id : undefined });
    ids.add(q.id);
  }
  return questions;
}

export function compileOperations(analysis: PlannerAnalysis) {
  if (!analysis.operations) return;
  const { rows } = analysis.operations;
  const answers = analysis.extractedAnswers;
  const source = fold(analysis.sourceText);
  const french = /\b(?:une|les|des|est|dans|chez|puis|mon|pour|apres|avec|faire|menage)\b/.test(source);
  const route = rows.filter(isRoute);
  const questions = analysis.questions.filter(q => !trivial.test(q.id));
  const ask = (r: Row, id: string, label: string) => {
    if (answers[id] === undefined && !questions.some(q => q.id === id))
      questions.push({id, label, required:true, type:"text", taskBlockId: "task_" + r.id});
  };
  const routeNodes: RouteNode[] = [];
  if (route.length && /\b(?:le lendemain|the next day|following day|day after)\b/.test(source))
    ask(route[route.length-1], "return_visit_window", french
      ? "Quelle date et quelle plage horaire le loueur accepte-t-il pour le retour séparé ?"
      : "What date and time window can the supplier accept the separate return visit?");
  for (const [i, r] of route.entries()) {
    const key = "route_handoff_" + (i+1);
    const address = confirmedDishwasherAddress("service_address", answers[key + "_address"])
      || extractStreetAddresses(r.source)[0]
      || (route.length === 2 && i === 1 ? confirmedDishwasherAddress("service_address", answers.service_address) : "");
    if (!address) ask(r, key + "_address", french ? "Quelle est l’adresse exacte pour cette étape — " + r.source + " ?" : "What is the exact address for this stop — " + r.source + "?");
    else routeNodes.push({location:address,actions:[r.source]});
    ask(r, key + "_access", french ? "Comment accéder au lieu et organiser la remise pour « " + r.source + " » ?" : "How should the team access this stop and handle the handoff for “" + r.source + "”?");
  }
  if (routeNodes.length !== route.length) routeNodes.length = 0;
  if (route.length) {
    for (let i = questions.length - 1; i >= 0; i--) {
      if (["service_address","pickup_address","delivery_address"].includes(questions[i].id)) questions.splice(i,1);
    }
    ask(route[0],"route_load_fit", french ? "Quelles sont les dimensions, le poids et les précautions de transport ?" : "What size, weight and handling precautions should the driver allow for?");
  }
  const equipment = new Map<string, EquipmentRequirement>();
  const taskDetails = rows.map((r, index) => {
    const p = r.policy;
    if (p.domain === "mounting" && !/drywall|concrete wall|mur de beton|cloison en |mat[ée]riau|gyproc/.test(source)
        && !questions.some(q => /wall|partition|cloison|mur\b/i.test(q.label)) && !Object.keys(answers).some(id => /wall|partition|cloison/.test(id)))
      ask(r, "wall_type", french ? "De quel matériau est fait le mur où les objets seront fixés ?" : "What is the mounting surface made of?");
    if (p.skill === "Pressure washing" && !/outdoor (?:water|tap)|robinet exterieur/.test(source)
        && !questions.some(q => /water (?:source|tap)|tap|robinet|arriv.e d.eau/i.test(q.label)) && !Object.keys(answers).some(id => /water|tap|robinet/.test(id)))
      ask(r, "water_source", french ? "Y a-t-il un point d’eau pour la laveuse à pression ?" : "Is there an outdoor water tap for the pressure washer?");
    const supplies = [...p.equipment];
    for (const item of supplies) {
      if (!equipment.get(item.id)?.required) equipment.set(item.id, item);
    }
    const routeIndex = route.indexOf(r);
    const steps = r.steps;
    const previous = index ? rows[index - 1] : undefined;
    const phases = steps.map((label, i): TaskPrimitive => {
      const part = (n: number) => Math.floor(n*(i+1)/steps.length) - Math.floor(n*i/steps.length);
      return {
        id: r.id + "_" + (i+1), label, domain:p.domain, quantity:1, unitMinutes:part(p.unitMinutes),
        lowMinutes:part(p.lowMinutes), highMinutes:part(p.highMinutes), personMinutes:part(p.unitMinutes)*p.minimumCrew,
        minimumCrew:p.minimumCrew, recommendedCrew:p.minimumCrew, qualification:p.qualification,
        parallelizable:false, dependencies:i ? [r.id + "_" + i] : previous ? [previous.id + "_" + previous.steps.length] : [],
        ...(isCoordination(r) ? {coordinatedByDoneeo:true} : {}),
        ...(routeIndex >= 0 && routeNodes.length ? {locationIndex:routeIndex} : {}),
        ...(p.workAction && i === 0 ? {workAction:p.workAction} : {}),
      };
    });
    const transportNotes = answers.route_load_fit;
    const completionGate = routeIndex >= 0 && typeof transportNotes === "string"
      ? r.check + (french ? " Consignes de manutention — " : " Handling requirements — ") + transportNotes.slice(0,300)
      : r.check;
    return { primitive:phases[0], phases, completionGate, resourceIds:supplies.map(e=>e.id), requiresVehicle:routeIndex >= 0 };
  });
  return {taskDetails, equipment:[...equipment.values()], questions, routeNodes, localTaskModel:undefined, items:route.map(r=>r.source)};
}
