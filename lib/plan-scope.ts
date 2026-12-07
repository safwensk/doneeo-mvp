import { recognizeHouseholdItems } from "./household-catalog";
import { inferLocalTask } from "./learned-task-intake";
import type { JobIntelligence, PlannerAnalysis, TaskPrimitive } from "./planner";

const actions = {
  pickup: { request: "pick\\s*up|collect|ramasse(?:r)?|recupere(?:r|z)?|aller chercher|aille chercher|va chercher|chercher|reprendre(?=[^.!?]{0,100}\\b(?:magasin|comptoir|commerce|vendeur)\\b)", planned: /\b(?:pick\s*up|pickup|collect|load|release|ramass\w*|recuper\w*)\b/ },
  delivery: { request: "deliver|drop(?:\\s*off|\\s+(?:it|them))|bring back|transport(?:er|e|ez)?|livre(?:r|z)?|depose(?:r|z)?|(?:apporte|amene|rapporte|ramene)(?:r|z)?", planned: /\b(?:deliver\w*|unload|drop.?off|transport\w*|livr\w*|depos\w*|apport\w*|amen\w*|rapport\w*|ramen\w*|bring back)\b/ },
  move: { request: "carr(?:y|ying)|mov(?:e|ing)|shift(?:ing)?|relocat(?:e|ing)|take|bring|put|stack|bouge(?:r|z)?|deplace(?:r|z)?|porte(?:r|z)?|descend(?:re|s|ez)?|monte(?:r|z)?|sors|sort(?:ir|ez)|empile(?:r|z)?|mets?|mett(?:re|e)|remets?|remettre|replace(?:r|z)|vide(?:r|z)?", planned: /\b(?:mov\w*|handl\w*|carr\w*|reposition\w*|relocat\w*|return|transfer\w*|plac\w*|load|unload|stack\w*|empil\w*|deplac\w*|descend\w*)\b/ },
  mount: { request: "wall\\s*mount|mount|hang|accroche(?:r|z)?|fixe(?:r|z)?|ancre(?:r|z)?", planned: /\b(?:wall.?mount\w*|mount\w*|hang\w*|anchor\w*|accroch\w*|ancr\w*)\b/ },
  install: { request: "install(?:er|e|ez)?|reinstall(?:er|e|ez)?|connect|hook\\s*up|unsta(?:ll?e?)?|pose(?:r|z)?|branche(?:r|z)?|raccorde(?:r|z)?", planned: /\b(?:install\w*|reinstall\w*|connect\w*|mount\w*|replac\w*|ancr\w*|raccord\w*|branch\w*)\b/ },
  disconnect: { request: "disconnect|unplug|debranche(?:r|z)?|deraccorde(?:r|z)?", planned: /\b(?:disconnect\w*|unplug\w*|debranch\w*|deraccord\w*)\b/ },
  assemble: { request: "assemble(?:r|z)?|build|disassemble|set\\s+up|demonte(?:r|z)?|remonte(?:r|z)?", planned: /\b(?:assembl\w*|disassembl\w*|build\w*|set\s+up|demonter)\b/ },
  clean: { request: "clean|vacuum|mop|wash|washing(?=\\s+(?:the|my|our|a|an)\\s)|sanitize|nettoie|nettoye(?:r|z)|lave(?:r|z)?|aspire(?:r|z)?|essuie|essuye(?:r|z)|shampooiner|shampoo|fasse le menage|faire le menage|menage", planned: /\b(?:clean\w*|vacuum\w*|mop\w*|wash(?:ing|ed)?|sanitiz\w*|nettoy\w*|lav\w*|aspir\w*|essuy\w*)\b/ },
  organize: { request: "organi[sz]e|sort|declutter|organise(?:r|z)?|trie(?:r|z)?|range(?:r|z)?|classe(?:r|z)?", planned: /\b(?:organi[sz]\w*|sort\w*|declutter\w*|rang\w*|class\w*)\b/ },
  paint: { request: "paint|repaint|peindre|repeindre", planned: /\b(?:paint\w*|repaint\w*|coat\w*|peind\w*)\b/ },
  garden: { request: "mow|trim|weed|tond(?:re|s|ez)?|taille(?:r|z)?|desherbe(?:r|z)?", planned: /\b(?:mow\w*|trim\w*|weed\w*|yard|garden|tond\w*|desherb\w*)\b/ },
  repair: { request: "repair|fix|patch|replace|change|tighten|resserre(?:r|z)?|repare(?:r|z)?|remplace(?:r|z)?|change(?:r|z)?", planned: /\b(?:repair\w*|fix\w*|patch\w*|restor\w*|replac\w*|tighten\w*|resserr\w*|repar\w*|remplac\w*)\b/ },
  inspect: { request: "diagnos(?:e|tiquer)|inspect(?:er|e|ez)?|verifie(?:r|z)?|verify|test(?:er|e|ez)?", planned: /\b(?:diagnos\w*|inspect\w*|verif\w*|test\w*|assess\w*|check\w*)\b/ },
  dispose: { request: "donate|recycle(?:r|z)?|dispose|get rid of|donne(?:r|z)?|jete(?:r|z)?|evacue(?:r|z)?|enleve(?:r|z)?", planned: /\b(?:donat\w*|recycl\w*|dispos\w*|remov\w*|don\w*|jet\w*|evacu\w*)\b/ },
  remove: { request: "remove|retire(?:r|z)?|decroche(?:r|z)?", planned: /\b(?:remov\w*|detach\w*|retir\w*|decroch\w*)\b/ },
} as const;

type Action = keyof typeof actions;
type RequestedOutcome = {
  clause: string;
  action: Action;
  itemIds: string[];
  destination?: string;
  afterPrevious: boolean;
  inference?: NonNullable<ReturnType<typeof inferLocalTask>>;
};

const verbRules = (Object.entries(actions) as Array<[Action, (typeof actions)[Action]]>)
  .map(([action, rule]) => ({ action, request: new RegExp(`^(?:${rule.request})\\b`) }));
const verbs = Object.values(actions).map(rule => rule.request).join("|");
const ordered = "and then|then|after (?:that|this|which)|afterwards|next(?!\\s+to\\b)|followed by|before leaving|and on the way back|on the way out|puis|ensuite|apres(?: ca| cela)?|et apres|par la suite|pour finir|et finir par|avant de partir";
const rolePrefix = String.raw`(?:a |an |the )?(?:(?:verified|licensed|qualified) )*(?:electrician|plumber|mason|contractor|carpenter|specialist)\s+(?:to\s+)?`;
const boundary = new RegExp(String.raw`\s*(?:[.;!?\n]+|,?\s*\b(?:${ordered}|also|pis)\b\s*,?|(?:,|\b(?:and|et)\b)\s*(?=(?:(?:le|la|les)\s+|l'|fais\s+|l'aide a\s+|(?:have|get)\s+${rolePrefix})?(?:${verbs})\b))\s*`, "gi");
const orderedBoundary = new RegExp(`\\b(?:${ordered})\\b`);
const requestPrefix = new RegExp(String.raw`^(?:please\s+|(?:salut|bonjour|svp)[,\s]+|s'il vous plait\s+|i\s+(?:also\s+)?(?:want|need|would like)\s+|i'd like\s+|(?:can|could|would) you\s+|(?:someone|you|doneeo|a helper)\s+to\s+|help\s+(?:me\s+|us\s+|with\s+|to\s+)*|j'(?:ai besoin|aimerais|voudrais)\s+|je\s+(?:veux|voudrais|cherche|souhaite)\s+|(?:il\s+)?fau(?:t|drait)\s+|(?:un coup de main|quelqu'?un|quelqun|une personne)\s+(?:pour\s+)?|(?:le|la|les|fais)\s+|l'(?:aide a\s+)?|commence par\s+|finir par\s+|(?:(?:have|get)\s+)?${rolePrefix}|(?:de |pour |to |d'))`);
const delegatedRequest = /(?:il faudrait|il faut|faut|j'aimerais|j'ai besoin|je (?:veux|voudrais)|(?:veux|veut|voudrais|voudrait) que quelqu'un|quelqu'un (?:de qualifie )?(?:pour|qui)|demande a quelqu'un de|fais(?: faire| venir pour)?|(?:i need|would like) someone to|(?:need|want|have|get) (?:a |an |the )?(?:verified |licensed |qualified )?(?:electrician|plumber|mason|contractor|carpenter|specialist)(?: to)?)\s+/g;
const negative = /^(?:no\b|not\b|don't\b|do not\b|sans\b|pas\b|ne\b|aucun\b|eviter\b|je (?:peux|vais)\b|i (?:can|will)\b)/;
const conditional = /^(?:if|when|si|sauf|au cas ou)\b/;
const recurringWork = /\b(?:needs?|wants?)\b[^.!?]{0,96}?\b(?:visits?|appointments?|sessions?)\s+to\s+/g;

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();
}

function objectIds(text: string) {
  const items = recognizeHouseholdItems(text
    .replace(/\b(?:lave[ -]?vaisselle)\b/g, "dishwasher")
    .replace(/\blaveuse a pression\b/g, "pressure washer")
    .replace(/\b(?:tele|televiseur)\b/g, "television")
    .replace(/\bcanape\b/g, "sofa")
    .replace(/\b(?:boites?|cartons?)\b/g, "boxes")
    .replace(/\b(?:evier|lavabo)\b/g, "sink")
    .replace(/\b(?:laveuse|machine a laver)\b/g, "washing machine")
    .replace(/\b(?:luminaire|plafonnier)\b/g, "light fixture")
    .replace(/\b(?:commode|table de chevet)\b/g, "dresser"))
    .map(item => item.id);
  if (!items.length && /\b(?:bags?|sacs?)\b/.test(text)) return ["bags"];
  const explicit = [
    ["planter", /\bplanters?\b/], ["walkway", /\bwalkways?\b/],
    ["bench", /\b(?:bench|benches)\b/], ["pressure_washer", /\b(?:pressure|power)[- ]washer\b/],
  ] as const;
  return [...items, ...explicit.filter(([, matches]) => matches.test(text)).map(([item]) => item)];
}

function rawClauses(source: string) {
  const normalized = fold(source);
  const sourceByOffset = source.length === normalized.length ? source : normalized;
  const clauses: Array<{ text: string; afterPrevious: boolean }> = [];
  let start = 0;
  let afterPrevious = false;
  for (const match of normalized.matchAll(boundary)) {
    const text = sourceByOffset.slice(start, match.index);
    if (text.trim()) {
      clauses.push({ text, afterPrevious });
      afterPrevious = false;
    }
    afterPrevious ||= orderedBoundary.test(match[0]);
    start = match.index + match[0].length;
  }
  clauses.push({ text: sourceByOffset.slice(start), afterPrevious });
  // A customer can state the final placement as a desired result, following
  // unrelated facts about their tools. Keep that instruction as its own step.
  return clauses.flatMap(clause => {
    const wash = /\s+before\s+(?=washing\s+(?:the|my|our|a|an)\s+)/i.exec(clause.text);
    if (wash && /\b(?:carry|move|relocate|put)\b/i.test(clause.text.slice(0, wash.index)) && !/\b(?:don't|do not|never|if|unless)\b/i.test(clause.text)) {
      return [{ ...clause, text: clause.text.slice(0, wash.index) }, { text: clause.text.slice(wash.index + wash[0].length), afterPrevious: true }];
    }
    const placement = /\b(?:and\s+)?(?:I\s+|we\s+)?(?:want|would like)\s+(?:the |my |our )?(?:old |disassembled )?(?:desk|table|bed) (?:parts|pieces) stacked\b/i.exec(clause.text);
    if (!placement || placement.index === 0) return [clause];
    const prefix = clause.text.slice(0, placement.index);
    if (/^\s*(?:if|unless|do not|don't|never)\b/i.test(prefix) || /\b(?:not|don't|never)\s*$/i.test(prefix)) return [clause];
    return [{ ...clause, text: clause.text.slice(0, placement.index) }, { text: clause.text.slice(placement.index), afterPrevious: true }];
  });
}

function withoutRequestPrefix(text: string): string {
  const stripped = text.replace(/^quelqu'?un\s+(?:de qualifie\s+)?qui\s+/, "")
    .replace(/^(?:(?:peux-tu|pourrais-tu)\s+)?me\s+trouver\s+(?:qqun|quelqu'?un)(?:\s+(?:a|dans|pres de)\s+[^,.;!?]{1,60}?)?\s+pour\s+/, "")
    .replace(/^me\s+(?=(?:rapport|ramen|amen|apport))/, "")
    .replace(requestPrefix, "").replace(/^(?:aussi|faire|can they|could they|tout)\s+/, "")
    .replace(/^(?:\d{1,2}|un|une|deux|trois|quatre|one|two|three|four)\s+(?:personnes?|aides?|intervenants?|people|workers?|helpers?|movers?)\s+(?:pour|to)\s+/, "");
  return stripped === text ? text : withoutRequestPrefix(stripped);
}

export function requestedPlanOutcomes(source: string): RequestedOutcome[] {
  const clauses = rawClauses(source);
  const dishwasherRequested = objectIds(fold(source)).includes("dishwasher");
  const outcomes: RequestedOutcome[] = [];
  for (const [index, clause] of clauses.entries()) {
    const original = clause.text.trim();
    const text = fold(original).replace(/^[,:\s]+/, "");
    if (!text || negative.test(text) || conditional.test(text)) continue;
    let command = withoutRequestPrefix(text);
    const placement = /^(?:and )?(?:(?:i|we) )?(?:(?:want|would like) )?((?:the |my |our )?(?:old |disassembled )?(?:desk|table|bed) (?:parts|pieces)) stacked (.+)$/.exec(command);
    if (placement) command = `stack ${placement[1]} ${placement[2]}`;
    let verb = verbRules.find(rule => rule.request.test(command));
    if (!verb) {
      const requestedCommand = [...command.matchAll(delegatedRequest), ...command.matchAll(recurringWork)]
        .map(cue => withoutRequestPrefix(command.slice(cue.index + cue[0].length)))
        .find(candidate => verbRules.some(rule => rule.request.test(candidate)));
      if (requestedCommand) command = requestedCommand;
      const donation = command.match(/^(.+?)\s+doi(?:t|vent)\s+(?:aller|partir) au don\b/);
      if (donation) command = `donate ${donation[1]}`;
      verb = verbRules.find(rule => rule.request.test(command));
      if (!verb) {
        const inference = inferLocalTask(text, command);
        if (inference) {
          outcomes.push({ clause: original.slice(0, 160), action: inference.action,
            itemIds: objectIds(inference.subject.split(/\b(?:on|sur)\b/)[0]),
            afterPrevious: clause.afterPrevious, inference });
        }
        continue;
      }
    }
    if (verb.action === "dispose" && /^donne(?:r|z)?[- ](?:moi|nous) (?:le|un|votre) (?:prix|devis|tarif)\b/.test(command)) continue;
    let action = verb.action;
    if (action === "move" && /^take apart\b/.test(command)) action = "assemble";
    const object = command.replace(verb.request, "").trim()
      .split(/,\s*(?:il|elle|cela|on|je|nous|ils|elles|it|i|they|we)\b/)[0];
    if (!object && index + 1 === clauses.length) continue;
    const itemPhrase = object.split(/\b(?:from|into|onto|at|to|with|using|jusqu'a|dans|vers|chez|avec|du|des)\s+/)[0];
    const itemIds = objectIds(itemPhrase);
    const distantTarget = /\b(?:to|vers|jusqu'a|a)\s+(?:sherbrooke|sherbook|anjou|laval|longueuil|montreal|ottawa|gatineau|rosemont|griffintown)\b/.test(object)
      || /\bfrom .+\bto .+\b(?:street|avenue|studio|site|shop|rehearsal|residence)\b/.test(object);
    const deliveryDestination = outcomes.at(-1)?.action === "pickup"
      && (/\bto\s+(?:(?:my|our|their|his|her|the)\s+)?(?:(?:ground|first|second|third|fourth|\d+(?:st|nd|rd|th))[- ]floor\s+)?(?:appartement|apartment|appartment|apartement|appratment|house|home|condo|office|duplex)\b/.test(object)
        || /^(?:it|them)\s+to\s+(?:my|our|their|his|her|the)\s+[a-z-]+\s+(?:duplex|house|apartment|condo)\b/.test(object))
      && !/\b(?:within|inside|same) (?:property|building|house)\b/.test(object);
    if (action === "move" && (distantTarget || deliveryDestination) && /^(?:take|bring|carry)\b/.test(command)) action = "delivery";
    if (action === "move" && /^(?:take|bring|porter|emmener)\b/.test(command)
      && /\b(?:donation (?:centre|center|drop|site)|centre de dons?)\b/.test(object)) action = "dispose";
    if (action === "pickup" && /\b(?:transport|deliver|livr|apport)/.test(object)) action = "delivery";
    const referenced = /^(?:it\b|them\b|ses\b|l'ancien\b|(?:tester\s+)?le nouveau\b|la nouvelle\b)/.test(object)
      || /^(?:le |la |les |l')(?:apport|livr|depos|install)/.test(text) || !object;
    const destination = action === "delivery" ? object.match(/\b(?:to|vers|jusqu'a|a)\s+(sherbrooke|sherbook|anjou|laval|longueuil|montreal|ottawa|gatineau|rosemont|griffintown)\b/)?.[1] : undefined;
    const inherited = referenced ? outcomes.at(-1)?.itemIds ?? [] : [];
    const oldAppliance = action === "disconnect" && /\b(?:l'ancien|the old)\b/.test(object) && dishwasherRequested;
    const previous = outcomes.at(-1);
    if (action === "move" && previous?.action === "move" && !clause.afterPrevious
      && /^(?:put|place) (?:them|it) (?:in|inside|into|on)\b/.test(command)
      && /\bfrom\b/.test(fold(previous.clause)) && !/\b(?:to|into|onto)\b/.test(fold(previous.clause).split(/\bfrom\b/).at(-1) ?? "")) {
      previous.clause = `${previous.clause} and ${original}`.slice(0, 320);
      continue;
    }
    outcomes.push({ clause: original.slice(0, 160), action, itemIds: itemIds.length ? itemIds : oldAppliance ? ["dishwasher"] : inherited,
      destination, afterPrevious: clause.afterPrevious });
  }
  return outcomes;
}

type Evidence = { key: string; text: string; items: Set<string>; domain: string; action?: TaskPrimitive["workAction"] };

export function tasksNeedingExecutionDetail(analysis: PlannerAnalysis): string[] {
  const model = analysis.intelligence;
  if (!analysis.tasks.length) return [analysis.title];
  if (!model?.workstreams.length) return analysis.tasks;
  const phases = new Map(model.primitives.map(phase => [phase.id, phase]));
  const resources = new Set(model.resources.map(resource => resource.id));
  return analysis.tasks.filter((_, index) => {
    const stream = model.workstreams.find(candidate => candidate.sequence === index + 1);
    return !stream || !stream.phaseIds.some(id => phases.has(id) && !phases.get(id)?.stage) || !stream.qualification?.trim()
      || !stream.assignedRole?.trim() || !stream.completionGate?.trim()
      || !Number.isInteger(stream.minimumCrew) || stream.minimumCrew < 1
      || stream.resourceIds.some(id => !resources.has(id))
      || stream.phaseIds.some(id => {
        const phase = phases.get(id);
        return !phase || id === "general_assess" || /\bassess and complete confirmed household task\b/i.test(phase.label)
          || !phase.label.trim() || !Number.isFinite(phase.unitMinutes) || phase.unitMinutes <= 0;
      });
  });
}

export function verifyPlanCoverage(
  analysis: PlannerAnalysis,
  workstreams: JobIntelligence["workstreams"],
  primitives: TaskPrimitive[],
) {
  const requested = requestedPlanOutcomes(analysis.sourceText);
  if (requested.length < 2 && !requested.some(outcome => outcome.inference)) return [];

  const phases = new Map(primitives.map(phase => [phase.id, phase]));
  const evidence: Evidence[] = [...workstreams].sort((left, right) => left.sequence - right.sequence).flatMap(stream => stream.phaseIds.flatMap(id => {
    const phase = phases.get(id);
    // A generic assessment does not establish an execution phase, even if the
    // customer's request was copied into its workstream title.
    if (!phase || phase.stage || phase.domain === "general_maintenance" && /assess and complete confirmed household task/i.test(phase.label)) return [];
    const label = fold(phase.label);
    const title = fold(stream.title);
    const items = new Set(phase.itemId ? [phase.itemId] : [...objectIds(label), ...objectIds(title)]);
    const location = phase.locationIndex === undefined ? "" : analysis.routeNodes[phase.locationIndex]?.location ?? "";
    return [{ key: phase.id, text: fold(`${phase.label} ${location}`), items, domain: phase.domain ?? stream.domain, action: phase.workAction }];
  }));

  // Keep evidence distinct for repeated pickups, deliveries and moves. Other
  // actions can share a phase when it explicitly includes both (e.g. install and test).
  const used = new Set<string>();
  const missing: string[] = [];
  let lastMatch = -1;
  for (const outcome of requested) {
    const index = evidence.findIndex((phase, position) => {
      const keyed = `${outcome.action}:${phase.key}`;
      if (used.has(keyed) || outcome.afterPrevious && position <= lastMatch) return false;
      const taggedAction = outcome.action === "install" ? "installation" : outcome.action;
      const routeAction = outcome.action === "pickup" || outcome.action === "delivery";
      if (routeAction && phase.action && phase.action !== taggedAction) return false;
      if (outcome.action === "move" && ["pickup", "delivery"].includes(phase.action ?? "")) return false;
      const tradePhase = phase.domain === "plumbing" && outcome.itemIds.some(item => ["sink", "faucet", "toilet"].includes(item))
        || phase.domain === "electrical" && outcome.itemIds.some(item => ["light_fixture", "ceiling_fan"].includes(item));
      if (phase.action !== taggedAction && !actions[outcome.action].planned.test(phase.text)
        && !(tradePhase && ["install", "repair"].includes(outcome.action) && /approved (?:electrical work|plumbing repair)/.test(phase.text))) return false;
      if (outcome.destination && !phase.text.includes(outcome.destination.replace("sherbook", "sherbrooke"))) return false;
      return !outcome.itemIds.length || outcome.itemIds.every(item => phase.items.has(item)) || tradePhase;
    });
    if (index !== -1) {
      used.add(`${outcome.action}:${evidence[index].key}`);
      lastMatch = index;
    } else if (!missing.includes(outcome.clause)) missing.push(outcome.clause);
  }
  return missing;
}
