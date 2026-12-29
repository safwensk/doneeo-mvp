import { confirmedDishwasherAddress, extractStreetAddresses, isCompositeDishwasherRequest, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";
import { requestedPlanOutcomes } from "./plan-scope";
import { onsiteContainerWork } from "./source-backed-work";
import { explicitlyLicensedTrade, requestedProviderTrades } from "./staffing-requirements";
import { taskActionModelVersion } from "./task-action-classifier";
import type { WorkDomain } from "./work-ontology";

type Outcome = ReturnType<typeof requestedPlanOutcomes>[number];
type Operation = {
  title: string;
  domain: WorkDomain;
  minutes: number;
  equipment?: string[];
  question?: [string, string];
  intake?: readonly (readonly [string, string])[];
  route?: "pickup" | "donation";
  sortingChecks?: true;
  sortingRestriction?: string;
  minimumCrew?: number;
  proof?: string;
  firstVisitOnly?: boolean;
};

const equipment: Record<string, EquipmentRequirement> = {
  carpet_extractor: { id: "carpet_extractor", name: "Carpet extractor", purpose: "Clean the carpet with a method suitable for its fibres and backing", required: true, rentalEstimate: 42 },
  shop_vacuum: { id: "shop_vacuum", name: "Shop vacuum", purpose: "Vacuum the garage floor using a machine suitable for the debris", required: true, rentalEstimate: 35, supplyType: "reusable" },
  countertop_protection: { id: "countertop_protection", name: "Reusable countertop protection", purpose: "Protect the countertop during fixture removal and placement", required: true, rentalEstimate: 0, supplyType: "reusable" },
  furniture_fasteners: { id: "furniture_fasteners", name: "Model-compatible replacement fasteners", purpose: "Complete assembly after approval of the missing parts", required: true, rentalEstimate: 12, supplyType: "consumable" },
};

const assemble = (title: string, minutes: number, missingParts = false): Operation => ({
  title, domain: "furniture_assembly", minutes,
  equipment: missingParts ? ["assembly_tools", "furniture_fasteners"] : ["assembly_tools"],
  ...(missingParts ? { question: ["fitting", "What model or dimensions should the replacement fastener match?"] as [string, string] } : {}),
});
const move = (title: string, minutes = 15): Operation => ({ title, domain: "transport_handling", minutes });

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();
}

function taskLabel(clause: string) {
  return clause.charAt(0).toUpperCase() + clause.slice(1);
}

function sortingRestriction(source: string) {
  const item = String.raw`((?:box|bin|container)\s+(?:marked|labe?lled|labeled)\s+["'“‘][^"'”’\r\n]{1,64}["'”’])`;
  const keepClosed = new RegExp(String.raw`\b${item}\s+(?:must|should|needs to)\s+(?:stay|remain)\s+(?:closed|sealed)\b`, "i");
  const doNotOpen = new RegExp(String.raw`\b(?:don't|do not|never)\s+open\s+(?:the\s+)?${item}`, "i");
  const excluded = source.match(keepClosed)?.[1] ?? source.match(doNotOpen)?.[1];
  return excluded ? `Keep the ${excluded} closed.` : undefined;
}

function sinkReplacement(outcomes: Outcome[], request: string): Operation[] | undefined {
  const [remove, install, ...connections] = outcomes;
  const source = fold(request);
  const sink = /\b(?:sink|lavabo|evier)\b/;
  const reconnect = /\b(?:reconnect\w*|connect\w*|raccord\w*)\b/;
  const leak = /\b(?:leaks?|fuites?|etancheite)\b/;
  const reconnectionRequested = source.split(/[.!?;\n]+/).some(clause =>
    /\b(?:plumber|plombier(?:e)?)\b[^,]{0,45}\b(?:to|pour)\s+/.test(clause) && reconnect.test(clause)
      && !/\b(?:do not|don't|without|no need|sans|pas|aucun\w*)\b/.test(clause))
    || connections.some(outcome => outcome.action === "install" && reconnect.test(fold(outcome.clause)));
  if (remove?.action !== "remove" || !sink.test(fold(remove.clause)) || install?.action !== "install"
    || !/\b(?:replacement|new sink|remplacant|nouvel evier|nouveau lavabo)\b/.test(fold(install.clause))
    || !connections.length || !connections.every(outcome => {
      const clause = fold(outcome.clause);
      return outcome.action === "inspect" && leak.test(clause)
        || outcome.action === "install" && reconnect.test(clause);
    }) || !connections.some(outcome => outcome.action === "inspect")
    || !reconnectionRequested
    || /\b(?:do not|don't|no|sans|pas de|ne pas)\s+(?:want to\s+|need to\s+)?(?:reconnect\w*|connect\w*|raccord\w*)\b/.test(source)
    || !requestedProviderTrades(request).includes("Plumbing")
    || !explicitlyLicensedTrade(request, ["Plumbing"])) return;

  const french = /\b(?:lavabo|evier|plombier|comptoir)\b/.test(source);
  const double = /\bdouble\b/.test(fold(remove.clause));
  const oldSink = french ? `l’ancien ${/\blavabo\b/.test(fold(remove.clause)) ? "lavabo" : "évier"}${double ? " double" : ""}`
    : `the old ${double ? "double " : ""}sink`;
  const protect = /\b(?:countertop|comptoir|worktop)\b/.test(source);
  const needsHelp = /\b(?:heavy|lourd\w*|helper|aide pour le poids|deuxieme personne)\b/.test(source);
  const existingWrench = /\b(?:i (?:already )?have (?:a |my )?pipe wrench|j'ai (?:deja )?une cle a tuyau)\b/.test(source);
  const purchased = /\b(?:already (?:bought|purchased)|deja achet\w*)\b/.test(source);
  const approveHose = /\b(?:hose|supply line|flexible)\b/.test(source) && /\b(?:approv\w*|approuv\w*)\b/.test(source);
  const lifting = needsHelp ? french ? " avec l’aide d’une deuxième personne" : " with a second person to help lift" : "";
  const protectedArea = french ? "Protéger le comptoir" : "Protect the countertop";
  const removeTitle = french ? `Isoler l’alimentation en eau, débrancher la plomberie et retirer ${oldSink}${lifting}`
    : `Isolate the water supply, disconnect the plumbing and remove ${oldSink}${lifting}`;
  const fitTitle = french ? `Vérifier la compatibilité et installer le lavabo de remplacement${purchased ? " déjà acheté" : ""}${lifting}`
    : `Verify fit and install the replacement sink${purchased ? " supplied by the customer" : ""}${lifting}`;
  const hose = french ? " Obtenir l’approbation du prix avant d’acheter un flexible, seulement s’il est nécessaire."
    : " Get price approval before buying a supply hose if one is needed.";
  const limitation = existingWrench ? french ? " Une clé à tuyau est fournie par le client." : " The customer has a pipe wrench." : "";
  return [
    { title: protect ? `${protectedArea}. ${removeTitle}` : removeTitle, domain: "plumbing", minutes: 45,
      minimumCrew: needsHelp ? 2 : 1, equipment: ["plumbing_tools", ...(protect ? ["countertop_protection"] : [])],
      question: ["sink_shutoff", french ? "Les robinets d’arrêt d’eau sont-ils accessibles et fonctionnels?" : "Are the water shutoff valves accessible and working?"] },
    { title: fitTitle, domain: "plumbing", minutes: 55, minimumCrew: needsHelp ? 2 : 1,
      question: ["sink_fit", french ? "Le lavabo neuf a-t-il les mêmes dimensions et le même type de pose que l’ancien?"
        : "Does the replacement sink match the existing cutout and mounting type?"] },
    { title: (french ? "Raccorder la plomberie et tester l’étanchéité." : "Reconnect the plumbing and perform a leak test.")
        + (approveHose ? hose : "") + limitation, domain: "plumbing", minutes: 35, equipment: ["plumbing_tools"],
      question: ["sink_connections", french ? "Les raccords d’eau et d’évacuation sont-ils compatibles avec le nouveau lavabo?"
        : "Can the replacement use the existing water and drain connections?"] },
  ];
}

function operationFor(outcome: Outcome, previous: Operation | undefined, next: Outcome | undefined, analysis: PlannerAnalysis): Operation | undefined {
  const { sourceText: request, extractedAnswers: answers } = analysis;
  const text = fold(outcome.clause);
  if (outcome.inference?.action === "organize") {
    const { subject, complement } = outcome.inference;
    return { title: `Sort ${subject} ${complement}`, domain: "organization", minutes: 30, sortingChecks: true };
  }
  const trimAccess = `${text} ${answers.yard_condition ?? ""}`.replace(/\b(?:no ladder (?:is )?(?:needed|required)|without (?:a )?ladder)\b/gi, "");
  const elevatedTrim = /\b(?:above ground[- ]level reach|(?:need|requires?) (?:a )?ladder|ladder (?:is )?(?:needed|required)|(?:on|from|with) (?:a |the )?ladder|high branches|overhead)\b/i;
  if (outcome.action === "garden" && /\btrim\b.{0,60}\b(?:garden|hedges?|shrubs?)\b/.test(text) && !elevatedTrim.test(trimAccess)) {
    const subject = text.match(/\btrim\b.{0,60}\b(hedges?|shrubs?)\b/)?.[1] ?? "garden plants";
    return { title: `Trim the requested ${subject} from ground level and clear clippings according to the agreed disposal plan`,
      domain: "yard_garden", minutes: 60, equipment: ["garden_tools"], intake: [
        ["yard_size", "What size area or length of hedge needs trimming?"],
        ["yard_condition", "How overgrown is the area, and is any trimming above ground-level reach?"],
        ["yard_equipment", "Which suitable trimming tools are already available and working?"],
        ["yard_disposal", "Where should the clippings go when the trimming is complete?"],
      ] };
  }
  if (outcome.action === "assemble") {
    const dismantle = /\b(?:disassemble|dismantle|take apart|demonter)\b/.test(text);
    const action = dismantle ? "Disassemble" : "Assemble";
    const desk = text.match(/^(?:take apart|disassemble|assemble) (?:a |an |the |my |our )?((?:(?:new|old|cramped|standing|adjustable) )*desk)$/);
    if (desk) return { ...assemble(`${action} the ${desk[1]}`, dismantle ? 35 : 50),
      question: ["desk_model", dismantle ? "What clear working space is available to dismantle the desk and protect its parts?"
        : "Which desk model is being assembled, and are its instructions and parts available?"] };
    if (/\b(?:bed|lit)\b/.test(text)) return assemble(`${action} the ${text.includes("ikea") ? "IKEA " : ""}bed`, 45);
    if (/\b(?:nightstands?|tables? de chevet)\b/.test(text)) {
      const count = text.match(/\b(?:two|deux|2)\b/) ? "two " : "";
      return assemble(`${action} the ${count}nightstand${count ? "s" : ""}`, count ? 90 : 45);
    }
    if (/\b(?:table pliante|folding table)\b/.test(text)) {
      return assemble(`${action} the folding table`, 35, /\b(?:missing|lost|perdu|manque)\b/.test(text));
    }
    if (/\b(?:banc d'entree|entry bench)\b/.test(text)) return assemble(`${action} the entry bench`, 45);
    if (/\b(?:penderie|wardrobe)\b/.test(text)) return {
      ...assemble(`${action} the wardrobe`, 60),
      question: ["anchoring", "What wardrobe model is it, and what anchoring does the manufacturer require?"],
    };
  }
  if (outcome.action === "move") {
    const localGarage = /\b(?:to|into)\s+(?:(?:the|my|our)\s+)?(?:garage|grage)\s*$/;
    if (outcome.itemIds.includes("boxes") && localGarage.test(text) && extractStreetAddresses(request).length <= 1
      && !/\b(?:another|other|separate|off[- ]site)\s+(?:garage|property|address)|\b(?:pick\s*up|deliver|transport)\b/.test(text)) {
      const count = Number(String(answers.box_details ?? "").match(/^\s*(\d{1,3})\b/)?.[1]
        ?? text.match(/\b(\d{1,3})\s+boxes\b/)?.[1] ?? 0);
      const weight = `${answers.heaviest_box ?? ""} ${answers.handling_size_weight ?? ""} ${text}`;
      const heavy = Number(weight.match(/\b(\d+(?:\.\d+)?)\s*kg\b/i)?.[1] ?? 0) >= 23
        || Number(weight.match(/\b(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)\b/i)?.[1] ?? 0) >= 50
        || /\b(?:two[- ]person|very heavy)\b/i.test(weight);
      return { title: `Carry ${count || "the"} boxes to the garage and verify placement`, domain: "transport_handling",
        minutes: count ? Math.max(20, count * 4) : 30, minimumCrew: heavy ? 2 : 1,
        ...(heavy ? { equipment: ["dolly"] } : {}), intake: [
          ...(!count ? [["box_details", "How many boxes need to go to the garage?"]] as const : []),
          ...(!answers.handling_size_weight ? [["heaviest_box", "What is the approximate weight of the heaviest box?"]] as const : []),
          ["handling_access", "Where are the boxes now, and are there stairs or other obstacles on the path to the garage?"],
        ] };
    }
    const trashSetOut = /^(?:move|take|carry|put) (?:out (?:(?:the|my|our) )?(?:trash|garbage|rubbish)|(?:(?:the|my|our) )?(?:trash|garbage|rubbish)(?: bags?)? out)\s*$/;
    const offsiteTrash = /\b(?:off[- ]?site|landfill|dump(?:ing)? site|transfer station|recycling cent(?:er|re)|another address|(?:haul|drive|take) (?:it |them |the bags )?away)\b/i;
    if (outcome.itemIds.includes("household_trash") && trashSetOut.test(text)
      && answers.hidden_hazards !== true && !/^\s*(?:yes|oui)\b/i.test(String(answers.hidden_hazards ?? ""))
      && !offsiteTrash.test(String(answers.trash_destination ?? ""))
      && !/\b(?:hazardous waste|chemicals?|solvents?|asbestos|biohazard|broken glass)\b/i.test(`${answers.trash_scope ?? ""} ${answers.hidden_hazards ?? ""}`)) {
      const bags = Number(String(answers.trash_amount ?? "").match(/\b(\d+)\s+bags?\b/i)?.[1] ?? 0);
      return { title: "Carry the approved household trash to the agreed on-site collection point", domain: "transport_handling",
        minutes: Math.max(15, bags * 3), intake: [
          ["trash_amount", "How many bags of household trash should be carried out?"],
          ["trash_destination", "Where on the property should the bags go, such as a trash bin, trash room or curb?"],
          ["hidden_hazards", "Is there anything hazardous or sharp mixed in with the household trash?"],
        ] };
    }
    const stack = text.match(/\b((?:old |disassembled )?(?:desk|table|bed) (?:parts|pieces)) stacked (flat )?((?:next to|beside|inside|in) (?:the |my |our )?(?:recycling room|storage room|garage|closet))$/);
    if (stack) return move(`Stack the ${stack[1]} ${stack[2] ?? ""}${stack[3]}. Leave the access path clear.`, 15);
    const portableItems = /\b(?:bags?|boxes|bins?|totes?|sacs?|cartons?|bacs?)\b/;
    const drivewayPlacement = /\b(?:to|into|dans|vers)\s+(?:my|our|the|ma|notre|la)\s+(?:car|vehicle|voiture)\s+(?:on|in|dans|sur)\s+(?:(?:my|our|the|mon|notre|la)\s+)?(?:driveway|entree|allee)\b/;
    const indoorPlacement = /\b(?:to|into|dans|vers)\s+(?:my|our|the|ma|notre|le|la|l')\s*(?:garage|basement|closet|alcove|sous.sol|placard)\b/;
    const sameProperty = /\b(?:on|within|in)\s+the\s+same\s+(?:property|building|floor|home)\b|\b(?:dans le meme batiment|au meme etage)\b/;
    if (/^(?:carry|move|take|bring|deplace(?:r|z)?)\b/.test(text) && portableItems.test(text)
      && (drivewayPlacement.test(text) || indoorPlacement.test(text) && sameProperty.test(fold(request)))) {
      return { ...move(taskLabel(outcome.clause)),
        question: ["carry_access", "How many bags or containers need carrying, and are any heavy or is the path difficult to access?"] };
    }
    if (/^(?:vide|empty)\b/.test(text) && next?.action === "clean" && /\b(?:garde.robes?|closets?)\b/.test(fold(next.clause))) {
      return move("Move the contents out of the closets before cleaning");
    }
    if (/\b(?:pieces|parts)\b.*\b(?:placard|closet)\b/.test(text) && previous?.domain === "furniture_assembly") {
      return move("Place the disassembled parts and keep the hardware together in the closet");
    }
    if (/\b(?:cles|keys)\b.*\b(?:boite|box)\b/.test(text)) {
      return { title: "Return the keys to the owner's designated key box", domain: "elder_support", minutes: 10,
        question: ["key_handoff", "Where is the owner's key box and how should Doneeo confirm the drop-off?"] };
    }
    if (/\b(?:bacs d'herbes|herb planters|herb containers)\b/.test(text)) return move("Move the herb planters away from the cleaning area");
    if (previous?.title === "Move the herb planters away from the cleaning area" && /\b(?:a l'abri|under cover|in a sheltered)\b/.test(text)) {
      return move("Place the herb planters under cover, away from the work area", 10);
    }
    if (/\b(?:bacs|totes|bins)\b.*\b(?:decorations|decor)\b.*\b(?:closet|placard)\b/.test(text)) {
      const count = text.match(/\b(?:three|trois|3)\b/) ? "three " : "";
      return move(`Carry the ${count}decoration bins to the closet`);
    }
  }
  if (outcome.action === "mount" && /^(?:hang|mount|attach) (?:the |my |a )?cable tray$/.test(text)) {
    return { title: "Mount the cable tray at the confirmed fixing point using compatible hardware. Obtain price approval before buying missing fixings.",
      domain: "mounting", minutes: 25, equipment: ["drill", "mounting_hardware"],
      question: ["tray_mount", "Where should the cable tray attach, what material is the fixing surface, and are the compatible fixings supplied?"] };
  }
  if (outcome.action === "clean") {
    if (/\b(?:carpet|tapis)\b/.test(text) && /\b(?:shampoo\w*|extract\w*|steam.clean)\b/.test(text)) {
      const livingRoom = /\b(?:salon|living room)\b/.test(text);
      return { title: `Clean the ${livingRoom ? "living-room " : ""}carpet with an extractor and allow it to dry`, domain: "cleaning", minutes: 75,
        equipment: ["carpet_extractor"], question: ["carpet_surface", "What size is the carpet, and does its care label allow wet extraction?"] };
    }
    if (/\b(?:pressure wash\w*|laveuse a pression|laver a pression)\b/.test(text) && /\b(?:pavers|dalles|patio|walkway|alle[eé])\b/.test(text)) {
      const surface = /\b(?:dalles|pavers)\b/.test(text) ? "pavers" : "outdoor surface";
      return { title: `Pressure wash the ${surface} using a surface-appropriate setting`, domain: "cleaning", minutes: 75,
        equipment: ["pressure_washer"], question: ["washing_access", "What area needs washing, and is a working water connection available nearby?"] };
    }
    if (/\b(?:entree|entryway)\b/.test(text)) return { title: "Light-clean the entryway and verify the result", domain: "cleaning", minutes: 25, equipment: ["cleaning_equipment", "cleaning_products"] };
    if (/\b(?:garde.robes?|closets?)\b/.test(text)) {
      const count = text.match(/\b(?:two|deux|2)\b/) ? "two " : "";
      return { title: `Clean the ${count}closets and leave the surfaces dry`, domain: "cleaning", minutes: 30,
        equipment: ["cleaning_equipment", "cleaning_products"] };
    }
    if (/\b(?:aspirer|vacuum)\b/.test(text) && /\b(?:basement|sous.sol)\b/.test(text)) {
      return { title: "Vacuum the requested basement floor and remove collected dust", domain: "cleaning", minutes: 40, equipment: ["cleaning_equipment"] };
    }
    if (/\b(?:aspir(?:e|er|ez)|vacuum)\b/.test(text) && /\bgarage\b/.test(text)) {
      return { title: "Vacuum the garage floor", domain: "cleaning", minutes: 35,
        equipment: [/\bshop[- ]?vac(?:uum)?\b/i.test(request) ? "shop_vacuum" : "cleaning_equipment"] };
    }
  }
  if (outcome.action === "organize" && /\b(?:keep\s*\/\s*donate|(?:keep|conserver)\s+(?:and|et|ou|or)\s+(?:donate|donner))\b/.test(text)) {
    const restriction = sortingRestriction(request);
    return { title: taskLabel(outcome.clause) + (restriction ? `. ${restriction}` : ""),
      domain: "organization", minutes: 30, sortingChecks: true, sortingRestriction: restriction };
  }
  if (outcome.action === "organize" && /\b(?:groceries|provisions|courses)\b/.test(text)) {
    return { title: "Organize the groceries on the designated shelves", domain: "organization", minutes: 15 };
  }
  if (outcome.action === "pickup" && /\b(?:groceries|courses|epicerie)\b/.test(text) && /\b(?:prepaid|already paid|deja reglees?|deja payees?)\b/.test(text)) {
    return { title: "Collect and deliver the prepaid groceries", domain: "transport_handling", minutes: 25, route: "pickup",
      question: ["pickup_release", "What order reference or collection instructions should the executor use?"] };
  }
  if (outcome.action === "dispose" && /\b(?:rug|tapis)\b/.test(text) && /\b(?:donation|don)\b/.test(text)) {
    return { title: "Take the old rug to the donation centre if they accept it", domain: "transport_handling", minutes: 25, route: "donation",
      question: ["donation_acceptance", "Has the donation centre agreed to accept the rug, or should Doneeo confirm acceptance before pickup?"] };
  }
  if (["repair", "install"].includes(outcome.action) && /\b(?:gradateur|dimmer)\b/.test(text)) {
    return { title: "Replace the electrical dimmer and verify compatibility", domain: "electrical", minutes: 55,
      equipment: ["electrical_tools", "electrical_parts"],
      question: ["dimmer_model", "What dimmer or light model is in place, and do you already have the compatible replacement?"] };
  }
}

// Small, bounded visits can reuse the normal access, schedule, task and proof
// machinery. Refuse partial matches and let the broader planner review them.
function routineVisit(source: string, outcomes: Outcome[], answers: PlannerAnalysis["extractedAnswers"]): Operation[] | undefined {
  const text = fold(source);
  if (/\b(?:repair|install|electrical|plumb\w*|wiring|gas|medical|medication|medicament|soins|livr\w*|deliver|transport|paint|remove|secur\w*|drill|demont\w*|packages?|poubelles?|hazard\w*|mold|high ladder|ladder|echelle)\b/.test(text)) return;
  const enter: [string,string][] = /\b(?:open the door|i.ll be home|ouvre la porte|ouvrir la porte|a la maison|serai la)\b/.test(text)
    ? [] : [["home_access","Who will provide access and secure the property after the visit?"]];
  if (/\bcarpet (?:extraction|shampooing)\b/.test(text) && /\bvacuum\w*\b/.test(text) &&
      /\bwip\w* tables\b/.test(text) && outcomes.every(o => o.action === "clean") &&
      !/\b(?:kitchen|bathroom|windows?|dishes|chairs?|bins?|laundry|trash|move furniture)\b/.test(text)) {
    return [
      { title:"Extract and clean the carpet, then check drying time", domain:"cleaning", minutes:75,
        equipment:["carpet_extractor","cleaning_products"], intake:[...enter,
          ["carpet_surface","How large is the carpet, is extraction permitted and how much drying time is available before the room reopens?"]],
        proof:"Verify the result and confirm the room can reopen by the agreed time." },
      { title:"Wipe tables and vacuum the hard floor", domain:"cleaning", minutes:45,
        equipment:["cleaning_equipment","cleaning_products"],intake:[["surface_notes","Are there surface restrictions or allergies?"]],
        proof:"Review the tables and floor with the customer before handoff." }
    ];
  }
  if (outcomes.length === 2 && outcomes[0].action === "organize" && outcomes[1].action === "mount" &&
      outcomes[1].itemIds.includes("shelf") && /\bgarage\b/.test(text)) {
    const count = fold(outcomes[1].clause).match(/\b(\d{1,2}|one|two|three|four) (?:shelf|shelves)\b/)?.[1];
    const quantity = count && (Number(count) || (["one","two","three","four"].indexOf(count) + 1));
    return [
      { title: "Organize the garage and clear the agreed work area", domain:"organization", minutes:90, sortingChecks:true,
        intake:[["organization_size","How large and full is the garage?"],["sorting_decisions","Who will decide what to keep and where to put it?"],
          ["organization_heavy_items","Any heavy, fragile or hazardous items to set aside?"]] },
      { title: "Mount " + (count ?? "the") + " shelves and verify their final placement", domain:"mounting",
        minutes: 15 + 25 * (quantity || 1), equipment:["drill","mounting_hardware"],
        intake:[["shelf_scope","What size and load rating are the shelves, and where should they go?"],
          ["wall_type","What is the garage wall made of?"],["mount_hardware_status","Do you have compatible brackets and fasteners?"],
          ["concealed_services","Are there pipes, wiring or restrictions at the proposed location?"]],
        proof:"Verify wall suitability, mounting hardware, stability and agreed placement." }
    ];
  }
  if (outcomes.length === 2 && outcomes.every(o => o.action === "clean") && /kitchen/.test(fold(outcomes[0].clause))
      && outcomes[1].itemIds.includes("window") && /first visit/.test(text) && /every|weekly/.test(text)) {
    return [
      { title:"Clean the kitchen on each scheduled visit", domain:"cleaning", minutes:60,
        equipment:["cleaning_equipment","cleaning_products"],
        intake:[...enter,["cleaning_depth","How much cleaning does the kitchen need each visit?"],
          ["surface_notes","Any allergies, delicate surfaces or products to avoid?"]],
        proof:"Review the kitchen after each visit." },
      { title:"Wash the windows on the first visit only", domain:"cleaning", minutes:30, firstVisitOnly:true,
        equipment:["cleaning_equipment","cleaning_products"],
        intake:[["window_scope","How many windows need washing, which sides and can they be reached from the floor?"]],
        proof:"Check the agreed windows on the first visit. Exclude this work from all later visits." }
    ];
  }
  if (outcomes.length <= 1 && outcomes.every(o => o.action === "clean") &&
      /\b(?:menage|nettoyer)\b/.test(text) && /\b(?:standard|leger)\b/.test(text) &&
      !/\b(?:vitres?|fenetres?|laver|sous-sol|autre|et ensuite|aussi|puis|recur\w*|chaque|semaine)\b/.test(text)) {
    const rooms = ["cuisine","salle de bain","salon","chambre"].filter(room => text.includes(room));
    if (rooms.length !== 1) return;
    return [{ title: "Nettoyer les surfaces et le sol de la " + rooms[0].replace(/^salon$/, "pièce de séjour")
        + (text.includes("douche") ? ", y compris la douche et l’évier" : ""),
      domain: "cleaning", minutes: 60, equipment: ["cleaning_equipment","cleaning_products"],
      intake: [...enter, ["surface_notes","Quels produits ou surfaces faut-il éviter? Y a-t-il des allergies?"]],
      proof: "Vérifier les surfaces et le sol avec le client avant de fermer la demande." }];
  }
  if (outcomes.length === 1 && outcomes[0].action === "organize" &&
      /\bplier\b.{0,40}\bling[e] propre\b/.test(text) && /\branger\b/.test(text) && !/\b(?:laver aussi|puis|repasser|ensuite)\b/.test(text)) {
    const baskets = text.match(/\b(\d{1,2}) paniers?\b/)?.[1];
    if (!baskets || Number(baskets) < 1 || !/chambre/.test(text)) return;
    return [{ title: "Plier le linge propre de " + baskets + " paniers et le ranger dans la chambre",
      domain:"organization", minutes: 15 * Number(baskets), intake: enter,
      proof:"Vérifier avec le client le rangement de chaque panier." }];
  }
  if (outcomes.length || /\b(?:clean|wash|sort|collect|do laundry|nettoy\w*|grocery|shopping|buy|other chores|another job|also help)\b/.test(text)) return;
  const water = /\b(?:water|arroser)\b.{0,35}\b(?:plants?|plantes?)\b/.test(text);
  const feed = /\b(?:feed|nourrir)\b.{0,20}\b(?:cat|chat)\b/.test(text);
  const walk = /\b(?:walk|promener|marche pour)\b.{0,20}\b(?:dog|chien)\b|\bchien en promenade\b/.test(text);
  if (!water && !feed && !walk) return;
  const tasks: Operation[] = [];
  const french = /arroser|chat\b|chien/.test(text);
  const recurring = /\b(?:every|weekly|daily|chaque|semaines|tous les)\b/.test(text);
  const recurringQuestions: [string,string][] = recurring ? [["preferred_visits", french ?
    "À quelle date les visites commencent-elles et quelles sont les exceptions à l’horaire indiqué?" :
    "When should the visits start, and are there exceptions to the schedule you gave?"]] : [];
  const access = [...enter,...recurringQuestions];
  if (water) {
    const count = text.match(/(\d{1,3}) (?:indoor )?(?:plants?|plantes?)\b/)?.[1];
    const intake: [string,string][] = [...access];
    if (!count) intake.push(["plant_count","How many plants need watering, and where are they?"]);
    if (!/instructions.{0,30}(?:pot|label)/.test(text)) intake.push(["plant_instructions", "What watering instructions should we follow for each group of plants?"]);
    tasks.push({title: french ? "Arroser les " + (count ?? "") + " plantes selon les instructions" :
      "Water " + (count ?? "the") + " plants according to their instructions", domain:"yard_garden",
      minutes: Math.max(15, 2 * Number(count ?? 10)), intake, proof:"Check each pot and record any plant skipped or needing attention."});
  }
  if (feed) tasks.push({ title:french ? "Nourrir le chat selon les instructions" : "Feed the cat using the agreed food and portions",
    domain:"general_maintenance", minutes:15, intake:[...access, ["feeding_instructions","Which food, portion, feeding time and access precautions should the helper follow?"],
      ["emergency_contact","Who can the helper reach if the cat needs attention?"]], proof:"Record feeding, report any issue and confirm the cat is secure." });
  if (walk) {
    const duration = text.match(/\b(\d{1,3})\s*(?:minutes?|min)\b/)?.[1]
      ?? String(answers.walk_duration ?? "").match(/^(\d{1,3})(?:\s*(?:minutes?|min))?$/i)?.[1];
    const intake: [string,string][] = [...access];
    if (!duration) intake.push(["walk_duration","How long should each walk be?"]);
    if (!/sociable|temperament|reactiv/.test(text) || !/leash|laisse/.test(text))
      intake.push(["dog_handling","What size and temperament is the dog, and which leash or harness should the helper use?"]);
    intake.push(["emergency_contact", french ? "Qui joindre en cas de problème pendant la promenade?" : "Who can the helper reach during the walk?"]);
    tasks.push({title: (french ? "Promener le chien en laisse" : "Walk the dog on leash") + (duration ? " · " + duration + " minutes" : ""),
      domain:"general_maintenance", minutes: Number(duration || 30) + 10, intake, proof:"Confirm the walk duration and safe handoff back to the designated person."});
  }
  return tasks.sort((a,b) => {
    const position = (op:Operation) => text.search(op.domain === "yard_garden" ? /water|arroser/ : /cat|chat/i.test(op.title) ? /feed|nourrir/ : /walk|promen|marche/);
    return position(a) - position(b);
  });
}

export function planCompoundHouseholdWork(analysis: PlannerAnalysis, catalog: Record<string, EquipmentRequirement>) {
  if (analysis.handlingAndDelivery || isCompositeDishwasherRequest(analysis.sourceText)) return;
  const outcomes = requestedPlanOutcomes(analysis.sourceText);
  const modelUsed = outcomes.some(outcome => outcome.inference);
  const containers = outcomes.length === 2 ? onsiteContainerWork(analysis.sourceText, analysis.verifiedTaskClauses) : undefined;
  let operations: Operation[] | undefined = routineVisit(analysis.sourceText, outcomes, analysis.extractedAnswers);
  if (containers) {
    const { items, origin, destination, count, approximate, handTruck, staffKey } = containers;
    const minutes = Math.max(15, Math.ceil(count * 1.5 / 5) * 5);
    operations = [
      { title: `Move ${approximate ? "approximately " : ""}${count} ${items} from ${origin} to ${destination}`
          + (staffKey ? ". Arrange storage access with staff, who keep the key." : "")
          + (handTruck ? " Use the available on-site hand truck." : ""),
        domain: "transport_handling", minutes, equipment: handTruck ? ["dolly"] : [] },
      { title: `Sort the ${items.match(/(?:boxes|bins|cartons|totes)$/i)![0]} by their existing labels in ${destination}.`
          + (/\bsealed\b/i.test(items) ? " Keep them sealed." : ""),
        domain: "organization", minutes: Math.max(10, Math.ceil(count / 5) * 5) },
    ];
  }
  if (!operations && outcomes.length < 3 && !modelUsed) return;
  operations ??= sinkReplacement(outcomes, analysis.sourceText);
  if (!operations) {
    operations = [];
    for (const [index, outcome] of outcomes.entries()) {
      const operation = operationFor(outcome, operations.at(-1), outcomes[index + 1], analysis);
      if (!operation) return;
      operations.push(operation);
    }
  }
  const external = operations.filter(operation => operation.route);
  // Independently routed work with multiple external stops uses the existing
  // transport planner so all civic addresses and handoffs stay authoritative.
  if (external.length > 1) return;
  const routeKind = external[0]?.route;
  const addresses = extractStreetAddresses(analysis.sourceText);
  const externalClause = operations.findIndex(operation => operation.route);
  const namedExternalAddress = externalClause >= 0 ? extractStreetAddresses(outcomes[externalClause].clause)[0] : undefined;
  const serviceCandidates = namedExternalAddress ? addresses.filter(location => location !== namedExternalAddress) : routeKind ? [] : addresses;
  const serviceAddress = confirmedDishwasherAddress("service_address", analysis.extractedAnswers.service_address)
    || (serviceCandidates.length === 1 ? serviceCandidates[0] : undefined);
  const externalAddress = routeKind && confirmedDishwasherAddress("service_address",
    analysis.extractedAnswers[routeKind === "pickup" ? "compound_pickup_address" : "compound_donation_address"])
    || namedExternalAddress;
  const routeNodes = routeKind && externalAddress && serviceAddress ? (routeKind === "pickup" ? [
    { location: externalAddress, actions: ["Collect the prepaid groceries"] },
    { location: serviceAddress, actions: ["Deliver the prepaid groceries"] },
  ] : [
    { location: serviceAddress, actions: ["Collect the old rug after the donation centre approves it"] },
    { location: externalAddress, actions: ["Deliver the accepted rug to the donation centre"] },
  ]) : [];
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string, taskBlockId?: string) => {
    questions.push({ id, label, taskBlockId, required: true, type: "text" });
  };
  if (!serviceAddress) ask("service_address", "What is the exact service address?");
  const existingQuestions = analysis.questions.filter(question => /^(?:schedule|preferred_visits|deadline|frequency)$/.test(question.id));
  questions.push(...existingQuestions);
  if (!analysis.scheduleWindow && !analysis.extractedAnswers.schedule && !existingQuestions.some(question => question.id === "schedule")) {
    ask("schedule", "What date and arrival window should Doneeo plan for these tasks?");
  }
  const taskDetails = operations.map((operation, index) => {
    const taskBlockId = `task_${index + 1}_${operation.domain}`;
    const previous = operations[index - 1];
    if (operation.question) ask(`compound_${index + 1}_${operation.question[0]}`, operation.question[1], taskBlockId);
    for (const [id, label] of operation.intake ?? []) {
      if (analysis.extractedAnswers[id] === undefined && !questions.some(question => question.id === id)) ask(id, label, taskBlockId);
    }
    if (operation.route === "pickup" && !externalAddress) ask("compound_pickup_address", "What is the civic address for grocery pickup?", taskBlockId);
    if (operation.route === "donation" && !externalAddress) ask("compound_donation_address", "What is the civic address of the donation centre?", taskBlockId);
    const resources = [...(operation.equipment ?? []), ...(operation.route ? ["vehicle"] : []), "ppe"];
    const minimumCrew = operation.minimumCrew ?? 1;
    const primitive: TaskPrimitive = {
      id: `compound_${index + 1}_${operation.domain}`,
      label: operation.title, quantity: 1, unitMinutes: operation.minutes, personMinutes: operation.minutes * minimumCrew, parallelizable: false,
      dependencies: previous ? [`compound_${index}_${previous.domain}${previous.sortingChecks ? "_verify" : ""}`] : [],
      domain: operation.domain,
      ...(operation.firstVisitOnly ? { firstVisitOnly: true as const } : {}),
      lowMinutes: Math.ceil(operation.minutes * 0.8), highMinutes: Math.ceil(operation.minutes * 1.5), minimumCrew, recommendedCrew: minimumCrew,
      qualification: operation.domain === "electrical" || operation.domain === "plumbing" ? "licensed_professional"
        : ["furniture_assembly", "mounting"].includes(operation.domain) ? "skilled_executor" : "general_helper",
      ...(operation.route && routeNodes.length ? { locationIndex: operation.route === "pickup" ? 0 : 1 } : {}),
      ...(operation.route === "pickup" ? { workAction: "pickup" as const } : {}),
    };
    const phases: TaskPrimitive[] = operation.sortingChecks ? [
      { ...primitive, id: `${primitive.id}_prepare`, stage: "preparation", label: "Confirm sorting rules, destinations and supplies with the customer",
        unitMinutes: 5, personMinutes: 5, lowMinutes: 5, highMinutes: 10 },
      { ...primitive, dependencies: [`${primitive.id}_prepare`] },
      { ...primitive, id: `${primitive.id}_verify`, stage: "verification", label: "Review the labels and final placement with the customer",
        unitMinutes: 10, personMinutes: 10, lowMinutes: 5, highMinutes: 15, dependencies: [primitive.id] },
    ] : [primitive];
    const completionGate = operation.sortingChecks
      ? ["The customer approves the labels and final placement. Leave any excluded items in place.", operation.sortingRestriction].filter(Boolean).join(" ")
      : operation.proof;
    return { primitive, phases, completionGate, resourceIds: resources, requiresVehicle: Boolean(operation.route) };
  });
  const ids = new Set(taskDetails.flatMap(task => task.resourceIds));
  const resources = [...ids].map(id => catalog[id] ?? equipment[id]).filter(Boolean);
  return { taskDetails, equipment: resources, questions, routeNodes,
    localTaskModel: modelUsed ? taskActionModelVersion : undefined,
    items: operations.flatMap(operation => operation.route ? [operation.route === "pickup" ? "prepaid groceries" : "old area rug"] : []) };
}
