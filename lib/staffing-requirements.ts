import type { PlannerAnalysis } from "./planner";

export type ProviderTrade = "Electrical" | "Plumbing" | "Carpentry" | "General contracting"
  | "Heating and ventilation" | "Refrigeration" | "Masonry" | "Gas appliance service";

const tradeNames: Record<ProviderTrade, RegExp> = {
  Electrical: /\b(?:electricians?|electricien(?:ne)?s?)\b/,
  Plumbing: /\b(?:plumbers?|plombier(?:e)?s?)\b/,
  Carpentry: /\b(?:carpenters?|menuisier(?:e)?s?|charpentier(?:e)?s?)\b/,
  "General contracting": /\b(?:general contractors?|entrepreneur(?:e)?s? gener(?:al|aux))\b/,
  "Heating and ventilation": /\b(?:hvac (?:tech(?:nician)?s?|specialists?)|(?:technicien(?:ne)?s?|specialistes?) (?:hvac|cvc|cvac|en ventilation|en chauffage))\b/,
  Refrigeration: /\b(?:refrigeration (?:mechanics?|tech(?:nician)?s?)|frigoristes?)\b/,
  Masonry: /\b(?:masons?|macons?|masonry (?:person|contractor|specialist))\b/,
  "Gas appliance service": /\b(?:gas (?:fitters?|technicians?)|(?:technicien(?:ne)?s?|specialistes?) (?:en |du )?gaz)\b/,
};

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();
}

// Scope exclusions must not turn an unrelated request into a regulated job.
const tradeScopeTerms = String.raw`(?:electrical|electricity|electrician|electricien(?:ne)?|electricite|electrique|plumb\w*|plombier(?:e)?|plomberie|hardwir\w*|cablage|gas|gaz|wiring|connection|raccordement|refrigerant)\b(?:\s+(?:work|travaux|wiring|lines?|connections?))?`;
const excludedTradeScope = new RegExp(String.raw`\b(?:no(?: need for)?|without|do not (?:need|touch)|don't (?:need|touch)|aucun(?:e|s|es)?|sans|pas (?:de|d')|ne (?:pas|touche pas a))\s*(?:(?:an?|any|new|existing|additional|des|du|travaux de|travaux d')\s+)*${tradeScopeTerms}(?:\s+(?:or|ou|ni)\s+${tradeScopeTerms})*`, "g");

export function affirmativeWorkText(value: string) {
  return fold(value).replace(excludedTradeScope, " excluded scope ");
}

const headcount: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8 };
const count = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|un|une|deux|trois|quatre|cinq|sept|huit)`;
const crewNoun = String.raw`(?:people|persons?|workers?|helpers?|movers?|handlers?|executors?|crew members?|staff members?|personnes?|aides?|equipiers?|demenageurs?|intervenants?)`;
// Match the entire phrase so an existing "team of three people" cannot be
// counted a second time by the shorter "three people" form.
const countPeople = new RegExp(String.raw`\b(?:(?:(?:crew|team) of|equipe de)\s+${count}(?:\s+${crewNoun})?|${count}\s+(?:(?:additional|extra|paid|qualified|team|autres?|supplementaires?|de plus)\s+)?${crewNoun})\b`, "g");
const staffingDirective = /(?:\b(?:need|require|want|send|bring|book|must have|i(?:'d| would) like|we(?:'d| would) like|il faut|me faut|faut|besoin|il me faut|envoie|envoyez|prevois|prevoyez|j'aimerais|je veux|je voudrais|demande)\b)[^;,.!?]*$/;
const directGroupRequest = /\b(?:need|needs|requires?|want|send|bring|book|must have|looking for|(?:i|we)(?:'d| would) like|il (?:me |nous )?faut|me faut|faut|besoin d(?:e\s+|')|j'aimerais|je veux|je voudrais|je cherche|envoie|envoyez|prevois|prevoyez|demande)\s*(?:(?:a|an|the|un|une|la)\s+)?$/;
const groupRequestSuffix = /^\s*(?:[,;:]\s*)?(?:needed|required|please|to|pour|svp|necessaire|requis)\b/;
const participantIncluded = /\b(?:including me|one of (?:us|them) (?:is|will be) me|i (?:am|can be|will be) (?:one of them|the (?:first|second) person)|moi (?:compris|inclu[es]?)|dont moi|en me comptant|je suis (?:l'une|l'un|la deuxieme|le deuxieme))\b/;

export function requestedProviderTrades(request: string): ProviderTrade[] {
  const source = affirmativeWorkText(request);
  const clauses = source.split(/[.!?;\n]+/).filter(clause => !/\b(?:i am (?:an?|the)|i'm (?:an?|the)|je suis (?:un|une|le|la)|my own|i already have|j'ai deja|already hired|already on site|deja sur place|no need for|no (?:carpenter|contractor|mason|hvac|refrigeration)|pas (?:besoin|de)|sans (?:menuisier|entrepreneur|macon|technicien|frigoriste))\b/.test(clause));
  const roles = Object.entries(tradeNames) as [ProviderTrade, RegExp][];
  return roles.filter(([, pattern]) => clauses.some(clause => pattern.test(clause)
    && !/^(?:\s*(?:if|si)\b|\s*(?:the|le|la)\b[^.!?]*\b(?:said|confirmed|a confirme|a dit)\b)/.test(clause)))
    .map(([trade]) => trade);
}

export function explicitlyLicensedTrade(request: string, trades: ProviderTrade[]) {
  const source = affirmativeWorkText(request);
  return source.split(/[.!?;\n]+/).some(clause =>
    /\b(?:licensed|licen[cs]e (?:required|needed)|licencie(?:e)?|avec (?:une )?licen[cs]e|autorise(?:e)?|certifie(?:e)?)\b/.test(clause)
    && trades.some(trade => tradeNames[trade].test(clause)));
}

export function staffTradeForTask(trade: ProviderTrade, domain: string, steps: string): boolean {
  if (trade === "Electrical") return domain === "electrical" || /\b(?:hardwire|wiring|cablage|gradateur|dimmer|plafonnier|fixture)\b/.test(fold(steps)) && domain === "appliance_installation";
  if (trade === "Plumbing") return domain === "plumbing" || domain === "appliance_installation" && /\b(?:connect\w*|supply|drain|water|plumb\w*|raccord\w*|siphon)\b/.test(fold(steps));
  if (trade === "Carpentry" && domain === "furniture_assembly") return true;
  const work = fold(steps);
  if (!/\b(?:repair|replace|install|adjust|diagnos\w*|inspect|patch|repar\w*|remplac\w*|ajust\w*|fix\w*|poser)\b/.test(work)) return false;
  const scope: Partial<Record<ProviderTrade, RegExp>> = {
    Carpentry: /\b(?:door|porte|cabinet|armoire|wood|bois|hinge|charniere|shelf|etagere)\b/,
    "General contracting": /\b(?:dry\s?wall|panels?|gypse|cloison|panneaux?|structur\w*)\b/,
    "Heating and ventilation": /\b(?:hvac|cvac|ventilat\w*|fan|airflow|chauffage|ventilateur)\b/,
    Refrigeration: /\b(?:cooling|refriger\w*|fridge|frigo|freezer|congelateur)\b/,
    Masonry: /\b(?:stone|concrete|beton|pierre|brick|brique|masonry|maconnerie)\b/,
    "Gas appliance service": /\b(?:gas|gaz|dual fuel)\b/,
  };
  return scope[trade]?.test(work) === true;
}

export function requestedCrew(request: string): { paidMinimum: number; totalMinimum: number } {
  const source = fold(request);
  let paidMinimum = 1;
  let totalMinimum = 1;
  for (const match of source.matchAll(countPeople)) {
    const index = match.index ?? 0;
    const sentencePrefix = source.slice(0, index).split(/[.!?;\n]+/).at(-1) ?? "";
    const prefix = sentencePrefix.split(/,+/).at(-1) ?? "";
    const suffix = source.slice(index + match[0].length).split(/[.!?;\n]+/)[0];
    if (/\b(?:no need|(?:does not|do not|don't|doesn't) (?:need|want|require)|not necessary|pas besoin|suffit pas|if we need|si on a besoin)\b/.test(prefix)) continue;
    const isGroup = match[1] !== undefined;
    const rolePrefix = /\b(?:and|plus|et|avec)\s+(?:also\s+)?$/.test(isGroup ? sentencePrefix.replace(/\b(?:a|an|une?)\s+$/, "") : sentencePrefix)
      && requestedProviderTrades(sentencePrefix).length > 0;
    const explicitExtra = /\b(?:additional|extra|autres?|supplementaires?|de plus)\b/.test(match[0]);
    const explicit = isGroup
      ? !/\b(?:may|might|might still|could|would) need\b|\b(?:was|were) looking for\b|\b(?:ne veux pas|ne voudrais pas|sans|instead of|already have)\b/.test(prefix)
        && (directGroupRequest.test(prefix) || rolePrefix
          || /^\s*(?:a|an|une?)?\s*$/.test(prefix) && groupRequestSuffix.test(suffix))
      : staffingDirective.test(prefix) || !prefix.trim() || rolePrefix || explicitExtra;
    if (!explicit) continue;
    const quantity = match[1] ?? match[2];
    const size = /^\d+$/.test(quantity) ? Number(quantity) : headcount[quantity];
    const requested = size + (rolePrefix ? 1 : 0);
    if (requested < 2) continue;
    if (participantIncluded.test(`${prefix} ${suffix}`) && !explicitExtra && !rolePrefix) totalMinimum = Math.max(totalMinimum, requested);
    else paidMinimum = Math.max(paidMinimum, requested);
  }

  const additionalPerson = /\b(?:and|et|avec|plus)\s+(?:a|an|one|un|une)\s+(?:second|additional|extra|another|deuxieme|seconde?|autre)\s+(?:person|helper|worker|crew member|personne|aide|intervenant)\b/g;
  for (const match of source.matchAll(additionalPerson)) {
    const preceding = source.slice(0, match.index).split(/[.!?;\n]+/).at(-1) ?? "";
    if (requestedProviderTrades(preceding).length > 0 || /\b(?:someone|quelqu'un|helper|worker|personne|intervenant)\b/.test(preceding)) paidMinimum = Math.max(2, paidMinimum);
  }
  return { paidMinimum, totalMinimum };
}

export function unrepresentedStaffing(analysis: PlannerAnalysis): string[] {
  const model = analysis.intelligence;
  if (!model) return [];
  const tradeCoverage = new Set(model.workstreams.flatMap(stream => stream.requiredTrades ?? []));
  const missing = requestedProviderTrades(analysis.sourceText)
    .filter(trade => !tradeCoverage.has(trade)).map(trade => `${trade} work with the requested qualification`);
  const crew = requestedCrew(analysis.sourceText);
  if (crew.paidMinimum <= 4 && ((analysis.rulesGate?.requestedPaidCrew ?? 1) < crew.paidMinimum || model.manpower.minimum < crew.paidMinimum)) {
    missing.push(`The requested crew of ${crew.paidMinimum} paid executors`);
  }
  if (crew.totalMinimum <= 4 && model.manpower.minimum < crew.totalMinimum) {
    missing.push(`The requested team of ${crew.totalMinimum} participants`);
  }
  return missing;
}
