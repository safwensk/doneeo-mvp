import { recognizeHouseholdItems } from "./household-catalog";
import { normalizeIntakeForInference, type EquipmentRequirement, type TaskPrimitive } from "./planner";
import { plumbingInspectionOnly } from "./plumbing-scope";
import { affirmativeWorkText, explicitlyLicensedTrade, requestedCrew, requestedProviderTrades, staffTradeForTask } from "./staffing-requirements";
import type { Qualification, WorkDomain } from "./work-ontology";

export type OperationPolicy = {
  domain: WorkDomain;
  qualification: Qualification;
  minimumCrew: number;
  lowMinutes: number;
  unitMinutes: number;
  highMinutes: number;
  equipment: EquipmentRequirement[];
  skill: string;
  requiredTrades: ReturnType<typeof requestedProviderTrades>;
  workAction?: TaskPrimitive["workAction"];
};

type Operation = {
  domain: WorkDomain;
  qualification: Qualification;
  skill: string;
  minutes: [number, number, number];
  equipment: string[];
  workAction?: TaskPrimitive["workAction"];
};

const fold = (text: string) => affirmativeWorkText(normalizeIntakeForInference(text)).replace(/\s+/g, " ").trim();
// Exclude only the bounded disclaimer or non-contact check. Preserve adjacent
// instructions so that a real trade action in the same sentence is still seen.
function tradeScope(text: string) {
  const value = text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").toLowerCase().replace(/\s+/g, " ");
  return fold(value
    .replace(/\baucune? (?:branchement|raccordement|connexion|installation) electrique n'est (?:necessaire|requise?)\b/g, " ")
    .replace(/\bno electrical (?:connection|hookup|installation|work) (?:is )?(?:needed|required|necessary)\b/g, " ")
    .replace(/\b(?:verifi(?:er|ez)|confirmer|s'assurer de) l'absence (?:de (?:cables?(?: electriques?)?|fils?(?: electriques?)?|tuyaux?|canalisations?))(?: (?:ou|et|ni) (?:de )?(?:cables?(?: electriques?)?|fils?(?: electriques?)?|tuyaux?|canalisations?))*\b/g, " ")
    .replace(/\b(?:check|verify|confirm) (?:for the absence of |the absence of |(?:that )?(?:there (?:is|are) )?no )(?:electrical )?(?:wiring|wires?|cables?|pipes?)(?: (?:or|and) (?:electrical )?(?:wiring|wires?|cables?|pipes?))*\b/g, " "));
}
const unsupportedRisk = /\b(?:asbestos|amiante|lead paint|peinture au plomb|mou?ld|moisissure\w*|biohazard|chemical spill|roof(?:ing)?|toiture|high voltage|haute tension|gas line|gas appliance|ligne de gaz|gaz naturel|load[- ]bearing|structural wall|mur porteur|refrigerant|fire alarm|medical emergency|medication|medicament\w*|personal care|soins personnels|nursing|forced entry|break into|illegal dumping|power line\w*)\b/;
const electrical = /\b(?:electric(?:al|ian)|electri(?:que|cien|cite)|wiring|hardwir\w*|cablage|breaker|disjoncteur|circuit|outlet|prise de courant|light fixture|ceiling light|plafonnier|gradateur)\b/;
const plumbing = /\b(?:plumb\w*|plombier\w*|plomberie|siphon|(?:sink |drain |p[- ])trap|drain line|water line|tuyau\w*|faucet|robinet\w*|pipe\w*|toilet|evier|sink|lavabo)\b/;
const repair = /\b(?:replace|change\w*|install\w*|repair|fix|replac\w*|remplac\w*|repar\w*|disconnect\w*|connect\w*|raccord\w*|debouch\w*|unclog\w*|leak\w*|fuite\w*)\b/;
const pressure = /\b(?:pressure[- ]wash\w*|power[- ]wash\w*|(?:nettoy\w*|lav\w*) (?:a |haute |a haute )?pression)\b/;
const eventItems = /\b(?:folding (?:tables?|chairs?)|(?:tables?|chaises?) pliantes?)\b/;
const event = /\b(?:event|booth|exhibit\w*|fair|foire|kiosque|salon|vernissage|evenement|reception)\b/;
const display = /\b(?:display|presentoir|modular stand|stand modulaire)\b/;
const setup = /\b(?:set[- ]?up|arrange|set out|place|position\w*|install\w*|mettr\w*|dispos\w*|placer|montage|monter|monte|depli\w*|unfold\w*)\b/;
const teardown = /\b(?:take[- ]?down|tear[- ]?down|break down|pack up|disassembl\w*|demont\w*|repli\w*|plier|fold)\b/;
const coordination = /\b(?:book\w*|reserv\w*|coordinat\w*|coordonn\w*|confirm\w*)\b/;
const rental = /\b(?:rent|renting|louer|loue|location de|rental of|(?:bring|apport\w*|fournir)\b.{0,45}\b(?:rented|rental|loue\w*|de location))\b/;
const platform = /\b(?:work platform|plate[- ]?forme de travail)\b/;
function platformRental(source: string) {
  return source.split(/[.!?;\n]+/).find(clause => platform.test(clause)
    && /\b(?:rent|renting|rental of|louer|location de)\b.{0,65}\b(?:work platform|plate[- ]?forme de travail)\b/.test(clause)
    && !/\b(?:not|never|no|pas|sans|aucune?)\s+(?:de |to )?(?:rent\w*|louer|location)\b|n't rent\b/.test(clause));
}
const washing = /\b(?:clean\w*|wash(?:ing)?|vacuum(?:ing)?|mop(?:ping)?|sanitize|sweep|wipe|housekeeping|dust|scrub|nettoi\w*|nettoy\w*|lav(?:e|er|age)|menage|aspir(?:e|er)|essuy\w*|balay\w*|depoussier\w*)\b/;
const pickup = /\b(?:pick[- ]?up|collect\w*|retrieve|recuper\w*|reprend\w*|ramass\w*|chercher)\b/;
const delivery = /\b(?:deliver\w*|drop[- ]?off|livr\w*|apport\w*|retourn\w*|return|bring|transport\w*|ramen\w*)\b/;
const onsite = /\b(?:garage|basement|sous[- ]sol|storage|entrepot|shed|remise|room|chambre|hallway|same (?:building|property)|backyard|sortie|entrance)\b/;
const handling = /\b(?:carry\w*|move|moving|relocat\w*|reposition\w*|unload\w*|load|lift|deplac\w*|porter|soulev\w*|descendre|emmen\w*|manutention)\b/;
const bulky = /\b(?:heavy|bulky|oversized|lourd\w*|encombrant\w*|canape|divan|long (?:\w+ )?bench|grand banc|large (?:modular )?display|grand presentoir|two[- ]person|a deux)\b/;
const cleaningArea = /^(?:(?:the|la|les|le|and|et|kitchen|cuisine|bathrooms?|salle de bain[s]?|floors?|planchers?|sols?|stairs|escaliers?|palier|hallway|couloir|bedrooms?|chambres?)\b[ ,.&]*)+$/;

// Read team instructions independently of quantities of objects, visit counts
// and customer participation. Unknown or oversized crews need manual review.
function instructedCrew(text: string) {
  return Math.max(1, ...text.split(/[.,;!?\n]/).map(clause => {
    const direction = clause.replace(/^.*?\b(?:manufacturer|manual|notice|fabricant|organizer|organisateur)\b.*?\b(?=(?:\d+|two|three|four|five|six|seven|eight|deux|trois|quatre|cinq|sept|huit)\s+(?:people|persons?|workers?|helpers?|personnes?|aides?))/, "");
    const { paidMinimum, totalMinimum } = requestedCrew(direction);
    return Math.max(paidMinimum, totalMinimum);
  }));
}

function selectOperation(text: string, source: string): Operation | null {
  const op = (domain: WorkDomain, qualification: Qualification, skill: string,
    minutes: Operation["minutes"], equipment: string[], workAction?: Operation["workAction"]): Operation =>
    ({ domain, qualification, skill, minutes, equipment, ...(workAction ? { workAction } : {}) });

  if (electrical.test(text)) return null; // Preserve the dedicated electrical eligibility and intake path.
  const inspectOnly = plumbingInspectionOnly(text);
  if (plumbing.test(text) && (repair.test(text) || inspectOnly)) {
    return op("plumbing", "licensed_professional", "Plumbing", [30, 60, 120],
      ["plumbing_tools", "leak_protection", ...(inspectOnly ? [] : ["plumbing_parts"])]);
  }
  if (coordination.test(text) && /\b(?:loading (?:door|dock|bay)|chargement|service (?:door|entrance)|porte de service|access|acces)\b/.test(text))
    return op("organization", "general_helper", "Access coordination", [5, 10, 20], []);
  if (rental.test(text) && (eventItems.test(text) || pressure.test(text) || platformRental(text) && !display.test(text)))
    return op("organization", "general_helper", "Equipment coordination", [5, 10, 20],
      [eventItems.test(text) ? "folding_table" : pressure.test(text) ? "pressure_washer" : "work_platform"]);
  if (washing.test(text) || pressure.test(text) || washing.test(source) && cleaningArea.test(text)) {
    if (pressure.test(text) || pressure.test(source) && /\b(?:outdoor|walkway|path|driveway|patio|allee|trottoir|terrasse)\b/.test(text))
      return op("cleaning", "skilled_executor", "Pressure washing", [30, 60, 120], ["pressure_washer", "ppe"]);
    const emptyFirst = /\b(?:empty|clear|vid(?:e|er)|debarass\w*)\b/.test(text);
    return op("cleaning", "general_helper", "Cleaning", emptyFirst ? [25, 45, 90] : [15, 35, 75], ["cleaning_equipment", "cleaning_products"]);
  }
  if (/\b(?:hang\w*|mount\w*|attach\w*|fix\w*|accroch\w*|suspend\w*|install\w*)\b/.test(text)
    && /\b(?:wall|cloison|mur|frames?|cadres?|mirror|miroir|tableau\w*|shelf|etagere|tv)\b/.test(text))
    return op("mounting", "skilled_executor", "Wall mounting", [20, 45, 90], ["drill", "level", "stud_finder", "mounting_hardware"]);
  if (/\b(?:reattach\w*|tighten\w*|resecure|fasten|refix\w*|resserr\w*|revisse\w*)\b/.test(text)
    || /\b(?:handle\w*|knob\w*|drawer\w*|hinge\w*|poignee\w*|tiroir\w*|charniere\w*|bouton\w*)\b/.test(text)
       && /\b(?:fix\w*|adjust\w*|ajust\w*|repair|repar\w*|remplac\w*|replace)\b/.test(text))
    return op("general_maintenance", "skilled_executor", "Hardware adjustment", [10, 20, 40], ["assembly_tools"]);
  if ((teardown.test(text) || setup.test(text))
    && (eventItems.test(text) || eventItems.test(source) && /\b(?:tables?|chairs?|chaises?|aisles?|allees?)\b/.test(text)
      || event.test(source) && !display.test(text) && /\b(?:foire|fair|event|kiosque|booth|demont\w*|teardown)\b/.test(text)))
    return op("organization", "general_helper", teardown.test(text) ? "Event teardown" : "Event setup", [15, 35, 80], []);
  if (/\b(?:assembl\w*|disassembl\w*|put together|monter|monte|demont\w*|montage)\b/.test(text) || display.test(text) && setup.test(text)) {
    if (!/\b(?:furniture|meuble\w*|table\w*|desk|bureau|shelf|etagere|bed|lit|kit|bookcase|chair|chaise|nightstand|cabinet|armoire|flat[- ]pack)\b/.test(text) && !display.test(text)) return null;
    const resources = ["assembly_tools"];
    if (/\b(?:drill|perceuse)\b/.test(source)) resources.push("drill");
    if (platformRental(source)) resources.push("work_platform");
    return op("furniture_assembly", "skilled_executor", "Furniture assembly", [20, 45, 100], resources);
  }
  if (pickup.test(text) || delivery.test(text)) {
    const action = pickup.test(text) ? "pickup" : "delivery";
    if (!onsite.test(text) || /\b(?:store|shop|chez|seller|vendor|dealer|supplier|loueur|vendeur|magasin|delivery)\b/.test(text))
      return op("transport_handling", "general_helper", "Delivery", [15, 30, 60], ["vehicle", "straps", "blankets"], action);
  }
  if (handling.test(text) || onsite.test(text) && /\b(?:take|put|remove|bring|carry|mettre|mette|sortir|descendre|apport\w*|transport\w*)\b/.test(text))
    return op("transport_handling", "general_helper", "Lifting and moving", [10, 25, 60],
      [...(bulky.test(text) ? ["dolly"] : []), ...(/\b(?:blankets?|couvertures?)\b/.test(text) ? ["blankets"] : [])]);
  if (/\b(?:pack|packing|unpack\w*|label\w*|organis\w*|organiz\w*|arrang\w*|sort|sorting|group|stack\w*|catalog\w*|inventory|empty|classify|alphabetize|bundle|range(?:r|ment)?|class\w*|regroup\w*|tri(?:e|er|age)|etiquet\w*|empil\w*|vid(?:e|er)|emball\w*|deball\w*)\b/.test(text))
    return op("organization", "general_helper", "Organizing", [15, 35, 90], []);
  return null;
}

// These items require an actual rental quote. A suggested task never authorizes a rental.
const rentalItems: Record<string, EquipmentRequirement> = {
  folding_table: { id: "folding_table", name: "Folding table", purpose: "Verify quantity, rental terms and return arrangements before approval", required: true, rentalEstimate: 0 },
  work_platform: { id: "work_platform", name: "Work platform", purpose: "Confirm required reach, suitability and rental terms before approval", required: true, rentalEstimate: 0 },
};

// Only explicit customer statements can establish supply. A drill without its
// bits, a screwdriver without the toolkit, or a vacuum without a mop is partial.
const suppliedGroups: Record<string, RegExp[]> = {
  cleaning_equipment: [/\b(?:vacuum|aspirateur)\b/, /\b(?:mop|vadrouille|serpilliere)\b/],
  cleaning_products: [/\b(?:cleaning products|cleaning supplies|produits (?:de nettoyage|menagers|d'entretien)|les produits$)\b/],
  drill: [/\b(?:drill|perceuse)\b/, /\b(?:bits|meches|forets|embouts)\b/],
  assembly_tools: [/\b(?:assembly (?:tool ?kit|tools)|(?:trousse|ensemble) d'outils de montage)\b/],
  blankets: [/\b(?:(?:moving|protective) blankets|couvertures de (?:demenagement|protection))\b/],
  straps: [/\b(?:(?:cargo|moving|tie-down|load) straps|sangles (?:de demenagement|d'arrimage))\b/],
  pressure_washer: [/\b(?:pressure washer|power washer|laveuse a pression|nettoyeur (?:a )?haute pression)\b/],
};

function suppliedOnSite(id: string, request: string) {
  const required = suppliedGroups[id];
  if (!required) return false;
  const clauses = request.split(/[.!?;\n]+/).map(text => text.trim());
  const possible = clauses.filter(text => required.some(item => item.test(text)));
  // Ambiguous, negated and conditional statements keep verification open.
  if (possible.some(text => /\b(?:if|si|unless|maybe|might|could|not|no|never|without|pas|sans|manque|broken|casse\w*|rent\w*|louer|bring|acheter|buy|provide your|need|besoin)\b|n't\b/.test(text))) return false;
  const supplied = possible.filter(text =>
    /^(?:(?:i|we) (?:already )?(?:have|own|will supply|will provide)|j'ai|nous avons|je fournis|nous fournissons)\s/.test(text)
    || /\b(?:is|are) (?:available|on[- ]?site|beside the entrance|by the door)\b|\b(?:est|sont) (?:disponibles?|sur place|a l'entree)\b/.test(text)
    || /\b(?:with|using) (?:my|our) (?:moving|protective) blankets\b|\bavec (?:mes|nos) couvertures de demenagement\b/.test(text));
  return required.every(item => supplied.some(text => item.test(text)));
}

/** Policy comes from a customer-backed clause. A model suggestion can disqualify
 * an operation, but cannot set its staffing, tools, licence or commercial terms.
 * The caller still applies the complete order-level rules and approval gates.
 */
export function operationPolicy(customerTask: string, proposedAction: string, source: string,
  catalogue: Record<string, EquipmentRequirement>): OperationPolicy | null {
  const task = tradeScope(customerTask);
  const action = tradeScope(proposedAction);
  const request = fold(source);
  if (!task || !action || !request || unsupportedRisk.test(request) || unsupportedRisk.test(action) || unsupportedRisk.test(task)
      || electrical.test(action) || /\b(?:bypass|ignore|skip|without|sans)\s+(?:the |l')?(?:approval|permission|autorisation|safety|licen[cs]e)\b/.test(action)) return null;
  const choice = selectOperation(task, request);
  if (!choice) return null;
  if (plumbing.test(action) && repair.test(action) && choice.domain !== "plumbing") return null;
  if (choice.domain === "plumbing" && plumbingInspectionOnly(task) && !plumbingInspectionOnly(action) && repair.test(action)) return null;

  const trades = requestedProviderTrades(source).filter(trade => staffTradeForTask(trade, choice.domain, task));
  if (choice.domain === "plumbing" && !trades.includes("Plumbing")) trades.push("Plumbing");
  if (trades.some(trade => trade !== "Carpentry" && trade !== "Plumbing")) return null;
  const qualification = explicitlyLicensedTrade(source, trades) || choice.domain === "plumbing" ? "licensed_professional"
    : trades.length ? "skilled_executor" : choice.qualification;
  const physical = ["transport_handling", "furniture_assembly", "mounting"].includes(choice.domain);
  // A bedside table is not the catalogue's two-person dining table.
  const items = physical ? recognizeHouseholdItems(task.replace(/\b(?:table de chevet|bedside table|side table|end table)\b/g, "nightstand")) : [];
  if (items.some(item => item.traits.includes("specialist_move"))) return null;
  const specialCrew = choice.domain === "furniture_assembly" || choice.skill.startsWith("Event");
  const minimumCrew = Math.max(instructedCrew(task), specialCrew ? instructedCrew(request) : 1,
    ...items.map(item => item.defaultCrew), physical && bulky.test(task) ? 2 : 1);
  if (minimumCrew > 4) return null;

  const equipment: EquipmentRequirement[] = [];
  for (const id of choice.equipment) {
    const item = catalogue[id] ?? rentalItems[id];
    if (!item) return null;
    const optionalPlatform = id === "work_platform" &&
      /\b(?:if (?:needed|required|necessary)|si (?:necessaire|requis\w*)|au besoin)\b/.test(platformRental(request) ?? "");
    equipment.push({ ...item,
      ...(optionalPlatform ? { required: false, purpose: "Only if required for safe reach. Confirm the platform height, quote and customer approval before renting." } : {}),
      ...(suppliedOnSite(id, request) ? { suppliedOnSite: true as const } : {}),
    });
  }
  const { minutes: [lowMinutes, unitMinutes, highMinutes], ...operation } = choice;
  return { ...operation, qualification, minimumCrew, requiredTrades: trades, lowMinutes, unitMinutes, highMinutes, equipment };
}
