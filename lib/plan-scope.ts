import { recognizeHouseholdItems } from "./household-catalog";
import { inferLocalTask } from "./learned-task-intake";
import { plumbingInspectionOnly } from "./plumbing-scope";
import { normalizeIntakeForInference, type JobIntelligence, type PlannerAnalysis, type TaskPrimitive } from "./planner";

const actions = {
  pickup: { request: "pick\\s*up|collect|ramasse(?:r)?|recupere(?:r|z)?|aller chercher|aille chercher|va chercher|chercher|(?:reprends?|reprendre|reprenez)(?=[^.!?]{0,100}\\b(?:magasin|comptoir|commerce|vendeur|chez)\\b)", planned: /\b(?:pick\s*up|pickup|collect|load|release|ramass\w*|recuper\w*|repren\w*)\b/ },
  delivery: { request: "deliver|drop(?:\\s*off|\\s+(?:it|them))|bring back|(?:return|retourne(?:r|z)?)(?=[^.!?]{0,90}\\b(?:rental|supplier|vendor|store|loueur|fournisseur|magasin)\\b)|transport(?:er|e|ez)?|livre(?:r|z)?|depose(?:r|z)?|(?:apporte|amene|rapporte|ramene)(?:r|z)?", planned: /\b(?:deliver\w*|unload|drop.?off|transport\w*|livr\w*|depos\w*|apport\w*|amen\w*|rapport\w*|ramen\w*|bring back|(?:retourn\w*|return\w*)(?=[^.!?]{0,100}\b(?:rental|supplier|vendor|store|loueur|fournisseur|magasin)\b))\b/ },
  move: { request: "carr(?:y|ying)|mov(?:e|ing)|shift(?:ing)?|relocat(?:e|ing)|take|bring|put|stack|bouge(?:r|z)?|deplace(?:r|z)?|porte(?:r|z)?|descend(?:re|s|ez)?|monte(?:r|z)?|sors|sort(?:ir|ez)|empile(?:r|z)?|mets?|mett(?:re|e)|remets?|remettre|replace(?:r|z)|vide(?:r|z)?", planned: /\b(?:mov\w*|handl\w*|carr\w*|reposition\w*|relocat\w*|return|transfer\w*|plac\w*|load|unload|stack\w*|empil\w*|deplac\w*|descend\w*|depos\w*|mett\w*|mets?|vide\w*|port(?:er|ez)|porte(?= (?:les?|la|des?|un|une) )|empty\w*)\b/ },
  mount: { request: "wall\\s*mount|mount|hang|accroche(?:r|z)?|fixe(?:r|z)?|ancre(?:r|z)?", planned: /\b(?:wall.?mount\w*|mount\w*|hang\w*|anchor\w*|accroch\w*|ancr\w*|fixe\w*)\b/ },
  install: { request: "install(?:er|e|ez)?|reinstall(?:er|e|ez)?|connect|hook\\s*up|unsta(?:ll?e?)?|pose(?:r|z)?|branche(?:r|z)?|raccorde(?:r|z)?", planned: /\b(?:install\w*|reinstall\w*|connect\w*|mount\w*|replac\w*|ancr\w*|raccord\w*|branch\w*)\b/ },
  disconnect: { request: "disconnect|unplug|debranche(?:r|z)?|deraccorde(?:r|z)?", planned: /\b(?:disconnect\w*|unplug\w*|debranch\w*|deraccord\w*)\b/ },
  assemble: { request: "assemble(?:r|z)?|build|disassemble|dismantle|tear\\s+down|set\\s+up|demonte(?:r|z)?|remonte(?:r|z)?", planned: /\b(?:assembl\w*|disassembl\w*|build\w*|set\s+up|demont\w*|dismantl\w*|tear[ -]?down|take apart|montage|monte(?:r|z)?(?=[^.!?]{0,120}\b(?:en kit|a assembler|en pieces detachees)\b)|remont\w*)\b/ },
  clean: { request: "clean|vacuum|mop|wash|washing(?=\\s+(?:the|my|our|a|an)\\s)|sanitize|nettoie|nettoye(?:r|z)|lave(?:r|z)?|aspire(?:r|z)?|essuie|essuye(?:r|z)|shampooiner|shampoo|fasse le menage|faire le menage|menage", planned: /\b(?:clean\w*|vacuum\w*|mop\w*|wash(?:ing|ed)?|sanitiz\w*|nettoy\w*|lav\w*|aspir\w*|essuy\w*|menage)\b/ },
  organize: { request: "organi[sz]e|sort|declutter|organise(?:r|z)?|trie(?:r|z)?|range(?:r|z)?|classe(?:r|z)?", planned: /\b(?:organi[sz]\w*|sort\w*|declutter\w*|rang\w*|class\w*)\b/ },
  paint: { request: "paint|repaint|peindre|repeindre", planned: /\b(?:paint\w*|repaint\w*|coat\w*|peind\w*)\b/ },
  garden: { request: "mow|trim|weed|tond(?:re|s|ez)?|taille(?:r|z)?|desherbe(?:r|z)?", planned: /\b(?:mow\w*|trim\w*|weed\w*|yard|garden|tond\w*|desherb\w*)\b/ },
  repair: { request: "repair|reattach|refasten|fix|patch|replace|change|tighten|resserre(?:r|z)?|repare(?:r|z)?|remplace(?:r|z)?|change(?:r|z)?", planned: /\b(?:repair\w*|fix\w*|patch\w*|restor\w*|replac\w*|tighten\w*|resserr\w*|repar\w*|remplac\w*|reattach\w*|refasten\w*|chang\w*)\b/ },
  inspect: { request: "diagnos(?:e|tiquer)|inspect(?:er|e|ez)?|verifie(?:r|z)?|verify|test(?:er|e|ez)?", planned: /\b(?:diagnos\w*|inspect\w*|verif\w*|test\w*|assess\w*|check\w*)\b/ },
  report: { request: "(?:send|give|write|provide)\\s+(?:(?:me|us|the customer)\\s+)?(?:a\\s+)?(?:findings?\\s+)?(?:note|report|summary|findings?|update)|(?:envoie(?:r|z)?|fourni(?:r|ssez)|remettre|transmettre)\\s+(?:(?:moi|nous)\\s+)?(?:une?\\s+)?(?:rapport|note|compte rendu|resume)", planned: /\b(?:send|give|write|provide|document|envoi\w*|transme\w*|fourni\w*|remet\w*)\b.{0,85}\b(?:findings?|report|note|summary|update|rapport|compte rendu|resume)\b/ },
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
  cleanMethod?: "vacuum" | "mop";
  sharesSurfaceWithPrevious?: true;
  disassembly?: true;
  removalTarget?: string;
  orientation?: "flat" | "upright";
  protectEnds?: true;
  binLeg?: "set_out" | "return";
  inference?: NonNullable<ReturnType<typeof inferLocalTask>>;
};

const verbRules = (Object.entries(actions) as Array<[Action, (typeof actions)[Action]]>)
  .map(([action, rule]) => ({ action, request: new RegExp(`^(?:${rule.request})\\b`) }));
const binReturnVerb = String.raw`(?:return|roll|wheel|rentrer|ramener)\s+(?:them|it|the (?:recycling )?bins?|les bacs?)`;
const verbs = [...Object.values(actions).map(rule => rule.request), binReturnVerb].join("|");
const ordered = "as (?:a |the )?(?:separate )?(?:last|final) step|finally|en dernier lieu|and then|then|after (?:that|this|which)|afterwards|next(?!\\s+to\\b)|followed by|before leaving|and on the way back|on the way out|puis|ensuite|apres(?: ca| cela)?|et apres|par la suite|pour finir|et finir par|avant de partir";
const rolePrefix = String.raw`(?:a |an |the )?(?:(?:verified|licensed|qualified) )*(?:electrician|plumber|mason|contractor|carpenter|specialist)\s+(?:to\s+)?`;
const boundary = new RegExp(String.raw`\s*(?:[.;!?\n]+|,?\s*\b(?:${ordered}|also|pis)\b\s*,?|(?:[,:]|\b(?:and|et)\b)\s*(?=(?:(?:le|la|les)\s+|l'|fais\s+|l'aide a\s+|(?:have|get)\s+${rolePrefix})?(?:${verbs})\b))\s*`, "gi");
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
  const bedsideTable = /\b(?:tables? de chevet|bedside tables?|night[ -]?(?:stands?|tables?))\b/g;
  const items = recognizeHouseholdItems(text
    .replace(/\b(?:lave[ -]?vaisselle)\b/g, "dishwasher")
    .replace(/\blaveuse a pression\b/g, "pressure washer")
    .replace(/\b(?:tele|televiseur)\b/g, "television")
    .replace(/\b(?:canape|divan)\b/g, "sofa")
    .replace(/\b(?:frigo|refrigerateur)\b/g, "refrigerator")
    .replace(/\b(?:boites?|cartons?)\b/g, "boxes")
    .replace(/\b(?:evier|lavabo)\b/g, "sink")
    .replace(/\b(?:laveuse|machine a laver)\b/g, "washing machine")
    .replace(/\b(?:luminaire|plafonnier)\b/g, "light fixture")
    .replace(bedsideTable, "nightstand")
    .replace(/\bcommode\b/g, "dresser"))
    .map(item => item.id);
  if (bedsideTable.test(text) && !items.includes("nightstand")) items.push("nightstand");
  if (/\b(?:collection|collecte|pickup|ramassage)\b/.test(text) && /\b(?:schedule|calendar|horaire|calendrier)\b/.test(text)) items.push("collection_schedule");
  if (/\b(?:trash|garbage|rubbish)\b/.test(text)) items.push("household_trash");
  if (!items.length && /\b(?:bags?|sacs?)\b/.test(text)) return ["bags"];
  const explicit = [
    ["crate", /\b(?:crates?|caisses?)\b/],
    ["planter", /\bplanters?\b/], ["walkway", /\bwalkways?\b/],
    ["bench", /\b(?:bench|benches)\b/], ["pressure_washer", /\b(?:pressure|power)[- ]washer\b/],
  ] as const;
  return [...items, ...explicit.filter(([, matches]) => matches.test(text)).map(([item]) => item)];
}

type Clause = { text: string; afterPrevious: boolean; joinedByAnd?: boolean };
const toolState = /^(?:vacuum(?: cleaner)?|mop|paint|shampoo|wash|clean(?:ing)? supplies)\s+(?:is|are|was|were|will be|provided|supplied|available|included|on[ -]?site)\b/;
const returnToSupplier = /^(?:(?:une fois|(?:le )?lendemain|apres|after|when)\b[^,]{0,100},\s*)?([^,]{1,70}?)\s+(?:doi(?:t|vent) (?:etre )?retourne(?:r|es?|s)? |must be returned )((?:au|chez le|to the) (?:rental|supplier|vendor|store|loueur|fournisseur|magasin))\b/;
const orientationOnly = /^(?:transport(?:er|ez)?|carry)\s+(?:(?:it|them)\s+)?(a plat|flat|upright|debout|verticalement|horizontalement)(?: dans le vehicule| in the vehicle)?(?: (et proteger les extremites|and protect the ends))?$/;
const orientationEvidence = { flat: /\b(?:a plat|flat|horizontalement|horizontally)\b/, upright: /\b(?:debout|verticalement|upright|vertically)\b/ };
const protectEnds = /\b(?:proteg\w*|protect\w*)\b.{0,24}\b(?:extremites|ends)\b/;
const onsiteRemoval = /\b(?:to|into|dans|vers|au)\s+(?:(?:the|our|my|le|la|les)\s+)?((?:back |rear |front )?(?:storage(?: (?:room|area))?|stockroom|storeroom|garage|basement|attic|closet|shed|reserve|local de rangement|sous-sol|debarras))\b/;

function rawClauses(source: string): Clause[] {
  const normalized = fold(source);
  const sourceByOffset = source.length === normalized.length ? source : normalized;
  const clauses: Clause[] = [];
  let start = 0;
  let afterPrevious = false;
  let joinedByAnd = false;
  for (const match of normalized.matchAll(boundary)) {
    const text = sourceByOffset.slice(start, match.index);
    // A list of tools can use the same conjunction as a list of verbs.
    // Keep the list with its owner, especially before a separate instruction.
    if (/^(?:,|and|et)$/.test(match[0].trim())) {
      const before = normalized.slice(start, match.index).trim();
      const next = normalized.slice(match.index + match[0].length);
      if (/^(?:vacuum(?: cleaner)?|mop|paint|shampoo|wash|drill)(?=\s*(?:$|[.,!?;\n]|\b(?:and|is|are|supplied|provided|available|on[ -]?site|in|beside|near|at)\b))/.test(next)
        && /(?:\b(?:have|own|suppl(?:y|ied)|provide|bring|use|tools|equipment|provided|available)\b|^(?:a|an|the|our|my|your)\b)/.test(before)) continue;
    }
    if (match[0].includes(":") && (negative.test(fold(text).trim()) || conditional.test(fold(text).trim())
      || /\b(?:equipment|tools|supplies|equipement|outils|materiel|fournitures)\s*$/.test(fold(text)))) continue;
    if (text.trim()) {
      clauses.push({ text, afterPrevious, joinedByAnd });
      afterPrevious = false;
    }
    afterPrevious ||= orderedBoundary.test(match[0]);
    joinedByAnd = /^(?:and|et)$/.test(match[0].trim());
    start = match.index + match[0].length;
  }
  clauses.push({ text: sourceByOffset.slice(start), afterPrevious, joinedByAnd });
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
    .replace(/^some\s+one\s+to\s+/, "")
    .replace(/^(?:can|could|would)\s+(?:someone|(?:a|an|the)\s+(?:helper|worker|courier))\s+/, "")
    .replace(/^(?:(?:peux-tu|pourrais-tu)\s+)?me\s+trouver\s+(?:qqun|quelqu'?un)(?:\s+(?:a|dans|pres de)\s+[^,.;!?]{1,60}?)?\s+pour\s+/, "")
    .replace(/^me\s+(?=(?:rapport|ramen|amen|apport))/, "")
    .replace(requestPrefix, "").replace(/^(?:aussi|faire|can they|could they|tout)\s+/, "")
    .replace(/^(?:\d{1,2}|un|une|deux|trois|quatre|one|two|three|four)\s+(?:personnes?|aides?|intervenants?|people|workers?|helpers?|movers?)\s+(?:pour|to)\s+/, "");
  return stripped === text ? text : withoutRequestPrefix(stripped);
}

const bins = /\b(?:bins?|wheelie bins?|bacs?|poubelles?)\b/;
const curb = /\b(?:curb(?:side)?|kerb(?:side)?|trottoir|bord (?:de la rue|du chemin))\b/;
const binReturn = /^(?:bring\b.{0,50}\b(?:back|in)\b|take\b.{0,50}\bback\b|(?:roll|move|wheel)\b.{0,50}\bback\b|return|rentr(?:e|er)|ramen(?:e|er)|rapport(?:e|er)|remet(?:tre)?)\b/;
const binSetOut = /^(?:put|take|set|wheel|roll|move|carry|sortir|sorte?|mets?|mette|mettre|deplace(?:r)?|placer?)\b/;
const recurringLead = /^(?:each|every|chaque|tous les)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?:\s+(?:for|pour|pendant)\s+[\w-]+\s+(?:weeks?|semaines?))?\s*,?\s+/;

/** Two distinct loads, each collected and delivered. The intermediate location
 * is a question for the customer, not a fact inferred from the task order. */
export function mixedItemHandoffs(outcomes: readonly RequestedOutcome[]) {
  return outcomes.length === 4 && outcomes.every((o, i) =>
    o.action === (i % 2 ? "delivery" : "pickup") && o.itemIds.length === 1 &&
    (i % 2 === 0 || o.itemIds[0] === outcomes[i - 1].itemIds[0]))
    && outcomes[0].itemIds[0] !== outcomes[2].itemIds[0];
}

const secondProperty = /\b(?:to|into|vers|a|dans|jusqu'a)\s+(?:(?:my|our|the|mon|ma|notre|un|une|le|la)\s+|l')?(?:other|another|second|2nd|autre|deuxieme|seconde|2e)\s+(?:apartment|appart|condo|home|house|residence|address|maison|logement|adresse|studio|office|bureau)\b/;
const transferVerb = /\b(?:taken?|bring|deliver(?:ed)?|moved?|transport(?:ed|er|e|ez)?|apport(?:er|e|ez)|livr(?:er|e|ez)|(?:r?am|emm)en(?:er|e|ez)|deplac(?:er|e|ez))\b/;

function secondTransfer(command: string, previous: RequestedOutcome[]) {
  const prior = previous.at(-1);
  if (prior?.action !== "delivery" || prior.itemIds.length !== 1 ||
      previous.at(-2)?.action !== "pickup" || previous.at(-2)?.itemIds[0] !== prior.itemIds[0]) return;
  const target = secondProperty.exec(command);
  if (!target || /\b(?:same (?:building|property)|meme (?:immeuble|batiment)|don't|not|never|sans|pas|aucun|if|unless|si)\b/.test(command)) return;
  const transfer = command.slice(0, target.index);
  const verb = transferVerb.exec(transfer);
  if (!verb || verb.index > 0 && !/^(?:(?:i|we) (?:also )?have |j'ai |nous avons |(?:my |the |a |mon |ma |le |la |un |une )?[^,]{1,52} (?:needs? to be|doit etre) )/.test(transfer)) return;
  const items = objectIds(transfer);
  if (items.length !== 1 || items[0] === prior.itemIds[0]) return;
  return items;
}

export function requestedPlanOutcomes(source: string, classify?: Parameters<typeof inferLocalTask>[2]): RequestedOutcome[] {
  const clauses = rawClauses(source);
  const dishwasherRequested = objectIds(fold(source)).includes("dishwasher");
  const outcomes: RequestedOutcome[] = [];
  let sharedSurfaceAt = -1;
  for (const [index, clause] of clauses.entries()) {
    const original = clause.text.trim();
    const text = fold(normalizeIntakeForInference(original)).replace(/^[,:\s]+/, "");
    if (!text || negative.test(text) || conditional.test(text)) continue;
    let command = withoutRequestPrefix(text).replace(/^(bring|take|deliver) ot (?=to\b)/, "$1 it ");
    // "I have a fridge I need to take it to my other apartment" names
    // the object before its verb. It is not a second delivery of the sofa.
    const transfer = secondTransfer(command, outcomes);
    if (transfer) {
      outcomes.push({ clause: original.slice(0, 160), action: "pickup", itemIds: transfer, afterPrevious: true },
        { clause: original.slice(0, 160), action: "delivery", itemIds: transfer, afterPrevious: true });
      continue;
    }
    if (outcomes.at(-1)?.action === "delivery" && /^(?:prendre|prends?|prenez) /.test(command)
        && /^(?:(?:le |la |les |l'))?(?:livr|apport|depos|amen|transport)/.test(fold(clauses[index + 1]?.text ?? "").trim())) {
      command = command.replace(/^\w+ /, "collect ");
    }
    // A method without an item or destination constrains the single existing
    // journey. Never guess which leg it belongs to on multi-stop routes.
    const orientation = orientationOnly.exec(command);
    if (orientation) {
      const deliveries = outcomes.filter(o => o.action === "delivery");
      if (deliveries.length === 1 && !deliveries[0].orientation) {
        deliveries[0].orientation = orientationEvidence.flat.test(orientation[1]) ? "flat" : "upright";
        if (orientation[2]) deliveries[0].protectEnds = true;
        continue;
      }
    }
    // Equipment states are facts, even when a tool can also be an imperative.
    // Keep "vacuum and mop the stairs" as two commands.
    if (toolState.test(command)
      || /^(?:porte|peinture|lave[ -]linge|aspirateur|vadrouille|serpilliere)\s+(?:est|sont|sera|seront|disponibles?|sur place|fourni(?:e)?s?)\b/.test(command)
      || /^(?:la |une )porte (?:de |du |d'|a |en )/.test(text)) continue;
    if (/^(?:vacuum|mop|paint|shampoo|wash)$/.test(command) && clauses[index + 1]?.joinedByAnd
      && toolState.test(fold(clauses[index + 1].text).trim())) continue;
    command = command.replace(/^du\s+(?=menage\b)/, "");
    // A return to the supplier is a required handoff even when the customer
    // phrases it as a result rather than a direct command.
    const rentalReturn = returnToSupplier.exec(command);
    if (rentalReturn) command = "return " + rentalReturn[1] + " " + rentalReturn[2];
    if (/^(?:bring|use|rent)\s+(?:an? |the )?(?:rented )?(?:pressure|power)[- ]washer\b/.test(command)
      && /\b(?:wash(?:ing)?|clean(?:ing)?)\b/.test(fold(source))) continue;
    // Service cadence or a borough can precede the requested action.
    const delegatedBins = /(?:^|,\s*)(?:besoin que quelqu'un|(?:i |we )?need someone to)\s+(.+)$/.exec(text);
    if (delegatedBins) command = withoutRequestPrefix(delegatedBins[1]);
    const passiveLighting = /^(?:(?:i|we)\s+have\s+)?((?:(?:\d{1,2}|one|two|three|four|five|six|the|my|our)\s+)?(?:lamps?|(?:light )?bulbs?|light fixtures?))\s+(?:that\s+)?needs?\s+to\s+be\s+(?:changed|chnaged?|replaced)\b(.*)$/.exec(command);
    if (passiveLighting) command = `replace ${passiveLighting[1]}${passiveLighting[2]}`;
    const previousBin = outcomes.at(-1)?.binLeg === "set_out";
    const binCommand = withoutRequestPrefix(command.replace(recurringLead, "")).replace(/^(?:(?:les|le|la|me|nous)\s+)+/, "");
    const setOut = binSetOut.test(binCommand) && bins.test(binCommand) && curb.test(binCommand);
    const returnTarget = binCommand.match(/\b(?:to|into|vers|jusqu'a|dans|chez|au|aux|a)\s+(.+)$/)?.[1];
    const returnOnSite = previousBin && binReturn.test(binCommand)
      && (bins.test(binCommand) || /\b(?:them|it|les|le|la)\b/.test(text))
      && (!returnTarget || /^(?:(?:the|their|our|my|its|le|la|les|leur|leurs|mon|ma|notre)\s+)?(?:usual |on-site |habituel )?(?:storage|shed|garage|yard|rangement|cour|cabanon|local|remise)\b/.test(returnTarget));
    if (setOut || returnOnSite) {
      outcomes.push({ clause: original.slice(0, 160), action: "move", itemIds: ["curbside_bins"],
        binLeg: setOut ? "set_out" : "return", afterPrevious: returnOnSite || clause.afterPrevious });
      continue;
    }
    if (previousBin && binReturn.test(binCommand) && returnTarget) {
      outcomes.push({ clause: original.slice(0, 160), action: "delivery", itemIds: ["curbside_bins"],
        destination: returnTarget, afterPrevious: true });
      continue;
    }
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
        const inference = inferLocalTask(text, command, classify);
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
    if (action === "move" && /^monte(?:r|z)?\s+/.test(command)
      && /\b(?:en kit|a assembler|en pieces detachees|a monter)\b/.test(command)
      && !/\b(?:etage|escaliers?|du rez|vers|au grenier|a l'etage)\b/.test(command)) action = "assemble";
    if (action === "move" && /^take apart\b/.test(command)) action = "assemble";
    if (action === "move" && /^put up\b/.test(command) && /\b(?:shelves|shelf|brackets?|mirror|curtain rod)\b/.test(command)) action = "mount";
    const object = command.replace(verb.request, "").trim()
      .split(/,\s*(?:il|elle|cela|on|je|nous|ils|elles|it|i|they|we)\b/)[0];
    const disassembly = action === "assemble" && /^(?:demonte(?:r|z)?|disassemble|dismantle|take apart|tear down)\b/.test(command);
    const removalTarget = action === "remove" ? onsiteRemoval.exec(object)?.[1] : undefined;
    if (!object && index + 1 === clauses.length && !(disassembly && outcomes.length)) continue;
    const cleanMethod = /^(?:vacuum|aspire(?:r|z)?)\b/.test(command) ? "vacuum" : /^mop\b/.test(command) ? "mop" : undefined;
    const sharedSurface = sharedSurfaceAt === index && clause.joinedByAnd
      && !clause.afterPrevious && cleanMethod && cleanMethod !== outcomes.at(-1)?.cleanMethod;
    if (cleanMethod && !object) sharedSurfaceAt = index + 1;
    const itemPhrase = object.split(/\b(?:from|into|onto|at|to|with|using|jusqu'a|dans|vers|chez|avec|du|des)\s+/)[0];
    const itemIds = rentalReturn && /^(?:(?:les?|la|the) )?tables?$/.test(rentalReturn[1]) && outcomes.at(-1)?.itemIds.includes("folding_table")
      ? ["folding_table"] : objectIds(itemPhrase);
    const distantTarget = /\b(?:to|vers|jusqu'a|a)\s+(?:sherbrooke|sherbook|anjou|laval|longueuil|montreal|ottawa|gatineau|rosemont|griffintown)\b/.test(object)
      || /\bfrom .+\bto .+\b(?:street|avenue|studio|site|shop|rehearsal|residence)\b/.test(object);
    const deliveryDestination = outcomes.at(-1)?.action === "pickup"
      && (/^(?:it|them|the (?:parcel|package))\s+to\s+(?:me|us)\b/.test(object)
        || /\bto\s+(?:(?:my|our|their|his|her|the)\s+)?(?:(?:ground|first|second|third|fourth|\d+(?:st|nd|rd|th))[- ]floor\s+)?(?:appartement|apartment|appartment|apartement|appratment|house|home|condo|office|duplex)\b/.test(object)
        || /^(?:it|them)\s+to\s+(?:my|our|their|his|her|the)\s+[a-z-]+\s+(?:duplex|house|apartment|condo)\b/.test(object))
      && !/\b(?:within|inside|same) (?:property|building|house)\b/.test(object);
    if (action === "move" && (distantTarget || deliveryDestination ||
        outcomes.at(-1)?.action === "pickup" && secondProperty.test(object)) && /^(?:take|bring|carry)\b/.test(command)) action = "delivery";
    if (action === "move" && /^(?:take|bring|porter|emmener)\b/.test(command)
      && /\b(?:donation (?:centre|center|drop|site)|centre de dons?)\b/.test(object)) action = "dispose";
    if (action === "pickup" && /\b(?:transport|deliver|livr|apport)/.test(object)) action = "delivery";
    const referenced = /^(?:it\b|them\b|-(?:le|la|les)\b|ses\b|l'ancien\b|(?:tester\s+)?le nouveau\b|la nouvelle\b)/.test(object)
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
      ...(cleanMethod && { cleanMethod }), ...(sharedSurface && { sharesSurfaceWithPrevious: true }), ...(disassembly && { disassembly: true }),
      ...(removalTarget && { removalTarget }),
      destination, afterPrevious: clause.afterPrevious || (action === "delivery" && previous?.action === "pickup") || Boolean(rentalReturn && previous) });
  }
  return outcomes;
}

type Evidence = { key: string; streamId: string; text: string; items: Set<string>; domain: string; action?: TaskPrimitive["workAction"]; locationIndex?: number };

// Distinguish cleaning methods from equipment delivery or simply listing tools.
const methodEvidence = {
  vacuum: /\b(?:vacuum(?:ing|ed)?(?!\s+(?:is|are|cleaner|provided|available)\b)|aspir(?:e(?:r|z)?|ation)|pass(?:er|e|ez) l'aspirateur)\b/,
  mop: /\b(?:mop(?:ping|ped)?(?!\s+(?:is|are|provided|available)\b)|pass(?:er|e|ez) (?:la )?(?:serpilliere|vadrouille)|laver (?:le|les|la|a la)\b)/,
};
// An instruction to collect packaging after assembly, or to read assembly
// instructions, does not itself build anything. Require an active step.
const assemblyDomains = new Set(["furniture_assembly", "general_maintenance", "organization", "mounting", "appliance_installation"]);
const disassemblyEvidence = /\b(?:demonte(?:r|z)?|disassemble|dismantle|take apart|tear down|(?:effectuer|realiser) le demontage)\b/;
const assemblyEvidence = /\b(?:reassemble|assemble(?:r|z|s)?|build|set\s+up|(?:re)?monte(?:r|z)?|(?:effectuer|realiser) le montage|(?:perform|complete) (?:the )?assembly)\b/;
const foldingTeardown = /\b(?:replie(?:r|z)?|fold(?: up)?)\s+(?:(?:les?|la|the|all|toutes?)\s+)?(?:[\w-]+\s+){0,3}(?:tables?|chairs?|chaises?)\b/;
const retrievalMove = /\b(?:move|carry|bring|take|transfer|relocate|deplace(?:r|z)?|transport(?:e|er|ez)?|porte(?:r|z)?)\b/;
const storageName = (target: string) => target.replace(/storage (?:room|area)$/, "storage");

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
          || !phase.label.trim() || !Number.isFinite(phase.unitMinutes) || phase.unitMinutes < 0
          || phase.unitMinutes === 0 && !(phase.coordinatedByDoneeo && phase.personMinutes === 0);
      });
  });
}

export function uncoveredRequestedOutcomes(
  analysis: PlannerAnalysis,
  workstreams: JobIntelligence["workstreams"],
  primitives: TaskPrimitive[],
  requested = requestedPlanOutcomes(analysis.sourceText),
): RequestedOutcome[] {
  const matches = matchOutcomeEvidence(analysis, workstreams, primitives, requested);
  return requested.filter((_, index) => matches[index] === null);
}

function matchOutcomeEvidence(
  analysis: PlannerAnalysis,
  workstreams: JobIntelligence["workstreams"],
  primitives: TaskPrimitive[],
  requested: RequestedOutcome[],
) {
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
    return [{ key: phase.id, streamId: stream.id, text: fold(`${phase.label} ${location}`), items, domain: phase.domain ?? stream.domain, action: phase.workAction, locationIndex: phase.locationIndex }];
  }));

  // Never reuse a phase across repeated actions. A pair of methods on a single
  // surface ("vacuum and mop the stairs") may share one explicitly combined phase.
  const used = new Set<string>();
  let lastMatch = -1;
  let previousMatch = -1;
  let priorPickupStop: number | undefined;
  const mixed = mixedItemHandoffs(requested);
  const stopCount = analysis.routeNodes.length;
  return requested.map((outcome, leg) => {
    const index = evidence.findIndex((phase, position) => {
      const keyed = `${outcome.action}:${phase.key}`;
      if (used.has(keyed) && !(outcome.sharesSurfaceWithPrevious && previousMatch === position)) return false;
      if ((outcome.afterPrevious || mixed) && position <= lastMatch) return false;
      if (mixed) {
        // A route title can mention both objects. Require item-specific work
        // on every leg, even when two handoffs share the middle stop.
        if (phase.action !== outcome.action || phases.get(phase.key)?.itemId !== outcome.itemIds[0]) return false;
        if (stopCount && (stopCount < 3 || stopCount > 4 || phase.locationIndex !== (leg < 2 ? leg : stopCount - 4 + leg))) return false;
      }
      if (outcome.action === "delivery" && outcome.afterPrevious && analysis.routeNodes.length > 1 && priorPickupStop !== undefined
        && phase.locationIndex !== undefined && phase.locationIndex <= priorPickupStop) return false;
      if (outcome.binLeg) {
        if (phase.domain !== "transport_handling" && !phase.items.has("curbside_bins")) return false;
        if (phase.action === "pickup" || phase.action === "delivery" || !bins.test(phase.text)) return false;
        return outcome.binLeg === "return" ? binReturn.test(phase.text) : binSetOut.test(phase.text) && curb.test(phase.text);
      }
      const taggedAction = outcome.action === "install" ? "installation" : outcome.action;
      const routeAction = outcome.action === "pickup" || outcome.action === "delivery";
      if (routeAction && phase.action && phase.action !== taggedAction) return false;
      if (outcome.action === "move" && ["pickup", "delivery"].includes(phase.action ?? "")) return false;
      if (outcome.cleanMethod && (phase.domain === "transport_handling" || phase.action === "pickup" || phase.action === "delivery"
        || /^(?:bring|collect|locate|prepare|gather|pick up|apporter|preparer|rassembler)\b/.test(phase.text)
        || !methodEvidence[outcome.cleanMethod].test(phase.text))) return false;
      if (outcome.orientation && (!orientationEvidence[outcome.orientation].test(phase.text)
        || outcome.protectEnds && !protectEnds.test(phase.text))) return false;
      if (outcome.action === "assemble") {
        if (!assemblyDomains.has(phase.domain) || ["pickup", "delivery"].includes(phase.action ?? "")) return false;
        const label = fold(phases.get(phase.key)!.label);
        const foldUp = foldingTeardown.test(label) && (phase.items.has("folding_table") || /\b(?:folding chairs?|chaises? pliantes?)\b/.test(label));
        if (outcome.disassembly ? !(foldUp || disassemblyEvidence.test(label)) : !assemblyEvidence.test(label)) return false;
      }
      if (outcome.removalTarget && (phase.action
        || storageName(onsiteRemoval.exec(phase.text)?.[1] ?? "") !== storageName(outcome.removalTarget))) return false;
      const carryAway = outcome.removalTarget && retrievalMove.test(phase.text);
      const tradePhase = phase.domain === "plumbing" && outcome.itemIds.some(item => ["sink", "faucet", "toilet"].includes(item))
        || phase.domain === "electrical" && outcome.itemIds.some(item => ["light_fixture", "ceiling_fan"].includes(item));
      if (phase.action !== taggedAction && outcome.action !== "assemble" && !carryAway && !actions[outcome.action].planned.test(phase.text)
        && !(tradePhase && ["install", "repair"].includes(outcome.action) && /approved (?:electrical work|plumbing repair)/.test(phase.text))) return false;
      if (outcome.destination && !phase.text.includes(outcome.destination.replace("sherbook", "sherbrooke"))) return false;
      return !outcome.itemIds.length || outcome.itemIds.every(item => phase.items.has(item)) || tradePhase;
    });
    previousMatch = index;
    priorPickupStop = outcome.action === "pickup" ? evidence[index]?.locationIndex : undefined;
    if (index === -1) return null;
    const { key: phaseId, streamId } = evidence[index];
    used.add(`${outcome.action}:${phaseId}`);
    lastMatch = index;
    return { phaseId, streamId, position: index };
  });
}

function orderedExpectations(actions: readonly Action[]): RequestedOutcome[] {
  return actions.map((action, index) => ({ clause: (index + 1) + ". " + action, action, itemIds: [], afterPrevious: index > 0 }));
}

export function matchExpectedPlanActions(analysis: PlannerAnalysis, actions: readonly Action[]) {
  const model = analysis.intelligence;
  if (!model) return actions.map(() => null);
  const actual = requestedPlanOutcomes(analysis.sourceText);
  const expected = orderedExpectations(actions);
  const requested = actual.length === expected.length && expected.every(({ action }, index) => actual[index].action === action)
    ? expected.map((step, index) => ({ ...actual[index], clause: step.clause, afterPrevious: step.afterPrevious }))
    : expected;
  return matchOutcomeEvidence(analysis, model.workstreams, model.primitives, requested);
}

export function verifyPlanCoverage(
  analysis: PlannerAnalysis,
  workstreams: JobIntelligence["workstreams"],
  primitives: TaskPrimitive[],
  expectedActions?: readonly Action[],
) {
  const requested = expectedActions ? orderedExpectations(expectedActions) : requestedPlanOutcomes(analysis.sourceText);
  const missing = uncoveredRequestedOutcomes(analysis, workstreams, primitives, requested).map(outcome => outcome.clause);
  if (!expectedActions && plumbingInspectionOnly(analysis.sourceText) && primitives.some(phase => phase.domain === "plumbing"
    && (phase.id === "plumbing_repair" || /\b(?:repair|replace|install)\b/i.test(phase.label)))) {
    missing.push("Keep the requested plumbing work to inspection and obtain separate approval before repair or replacement.");
  }
  if (!expectedActions && /\b(?:parcel|package|colis)\b/i.test(analysis.sourceText)
    && requested.some(outcome => outcome.action === "pickup") && requested.some(outcome => outcome.action === "delivery")) {
    const lastStop = analysis.routeNodes.length - 1;
    if (lastStop < 1 || !primitives.some(phase => phase.workAction === "pickup" && phase.locationIndex === 0)
      || !primitives.some(phase => phase.workAction === "delivery" && phase.locationIndex === lastStop)) {
      missing.push("The parcel pickup and delivery need executable steps at their respective stops.");
    }
  }
  return [...new Set(missing)];
}
