import type { planCompoundHouseholdWork } from "./compound-household";
import { requestedCrew } from "./staffing-requirements";
import { confirmedDishwasherAddress, extractStreetAddresses, type EquipmentRequirement, type PlannerAnalysis, type PlannerQuestion, type TaskPrimitive } from "./planner";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/’/g, "'");
const screenSize = /\b(\d{2,3})\s*(?:[- ]?(?:inch(?:es)?|in)\b|pouces?\b|")/i;
const unpackaged = /\b(?:unboxed|unpackaged|no (?:original )?box|without (?:a |its |the )?(?:original )?box|not (?:in (?:its |the )?(?:original )?box|boxed)|sans (?:sa |la |aucune )?boite|(?:n'a plus|n'a pas|pas de) (?:sa |de )?boite)\b/;
const fittedCase = /\b(?:padded (?:tv |screen |transport )?(?:case|crate)|caisse (?:de transport )?rembourree)\b/;

export function planLargeScreenDelivery(
  analysis: PlannerAnalysis, catalog: Record<string, EquipmentRequirement>, pickupClause: string, deliveryClause: string, mounting = false,
): ReturnType<typeof planCompoundHouseholdWork> {
  const source = fold(analysis.sourceText);
  const size = screenSize.exec(pickupClause)?.[1];
  if (!mounting && Number(size || 0) < 55 && requestedCrew(analysis.sourceText).paidMinimum < 2) return;
  if (/\b(?:same (?:building|property|address)|meme (?:batiment|propriete|adresse))\b/.test(source)) return;
  const remaining = source.replace(/\b(?:no|without|do not|don't|pas de|sans|aucune?)\s+(?:wall[- ]mount(?:ing)?|installation|mounting|pose murale|fixation murale)\b/g, "");
  if (mounting && (!catalog.drill || !catalog.mounting_hardware)) return;
  if (mounting && /\b(?:outlet|wire|wiring|electrical|cablage|electricite|prise)\b/.test(remaining)) return;
  if (!mounting && /\b(?:wall[- ]mount|mount(?:ing)?|install(?:ation|er)?|fixer|accrocher|pose murale|fixation murale)\b/.test(remaining)) return;

  const french = /\b(?:pouces?|livrer|reprendre|recuperer|chercher|ramasser)\b/.test(source);
  const pickupPlace = pickupClause.match(/(?:\ben magasin\b|\bau magasin\b|\bchez\b|\bfrom\b|\bat\b|\bin\b|\bprès de\b|\sà\b).*/i)?.[0] ?? "";
  const deliveryPlace = deliveryClause.replace(/^.*?(?:livr(?:er|e|ez)|deliver(?: it)?|bring (?:it|the TV)|drop (?:it )?off|take (?:it|the TV))\s*/i, "").trim();
  const answers = analysis.extractedAnswers;
  const handlingFacts = [source, answers.tv_dimensions_weight, answers.tv_carry_clearance, answers.delivery_dropoff_access]
    .filter((value): value is string => typeof value === "string").map(fold).join(". ");
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string, stop = 1) => {
    if (answers[id] === undefined || answers[id] === "") {
      questions.push({ id, label, required: true, type: "text", taskBlockId: `task_${stop}_transport_handling` });
    }
  };
  const pickupId = "route_handoff_1_address";
  const deliveryId = "route_handoff_2_address";
  const address = (id: string, place: string) =>
    confirmedDishwasherAddress("service_address", answers[id]) || extractStreetAddresses(place)[0];
  const pickup = address(pickupId, pickupPlace);
  const delivery = address(deliveryId, deliveryPlace);
  if (!pickup) ask(pickupId, french ? "Quelle est l’adresse exacte du point de collecte de la télé?" : "What is the exact street address for TV pickup?");
  if (!delivery) ask(deliveryId, french ? "Quelle est l’adresse exacte de livraison de la télé, avec le numéro d’appartement si applicable?" : "What is the exact TV delivery address, including the apartment number if applicable?", 2);

  const releaseKnown = /\b(?:release code|pickup code|pickup authori[sz]ation|order (?:number|reference)|code de retrait|autorisation de retrait|numero de commande)\b/.test(source);
  const pickupAccessKnown = /\b(?:loading dock|loading bay|service entrance|quai de chargement|entree de service|retrait au comptoir|curbside pickup)\b/.test(source);
  if (!releaseKnown || !pickupAccessKnown) {
    const release = french ? "comment l’équipe sera-t-elle autorisée à retirer la télé" : "how will the crew be authorized to collect the TV";
    const loading = french ? "où l’équipe peut-elle charger le véhicule" : "where can the crew load the vehicle";
    const details = [!releaseKnown && release, !pickupAccessKnown && loading].filter(Boolean).join(french ? " et " : " and ");
    ask("tv_pickup_release", details.charAt(0).toUpperCase() + details.slice(1) + "?");
  }
  const knownFit = /\b\d+(?:[.,]\d+)?\s*(?:kg|kilos?|kilogrammes?|lbs?|pounds?|livres?)\b/.test(handlingFacts);
  const dimensions = /\b\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:cm|mm|inches?|po|pouces?)\b/.test(source);
  if (!knownFit || (!dimensions && !size)) ask("tv_dimensions_weight", french
    ? (knownFit ? "Quelles sont les dimensions ou le modèle de la télé pour choisir sa protection?" : "Quel est le poids approximatif de la télé, ou son modèle pour vérifier le poids et choisir une caisse adaptée?")
    : (knownFit ? "What are the TV dimensions or model so the crew can fit the protection?" : "What is the TV's approximate weight or model so the crew can check the lift and case fit?"));
  const tightPath = /\b(?:narrow|tight|etroites?|serre[es]*)\b/.test(source);
  const clearanceKnown = /\b(?:clearance|passage|doorway|landing|stair(?:way|case)?|escalier|palier)\b[^.;]{0,35}\b\d+(?:[.,]\d+)?\s*(?:cm|inches?|pouces?|po)\b/.test(handlingFacts);
  if (tightPath && !clearanceKnown) ask("tv_carry_clearance", french
    ? "Quelle largeur reste-t-il au passage le plus étroit, y compris les virages ou paliers, pour passer la télé protégée?"
    : "How much clearance is there at the narrowest doorway, turn or landing for the protected TV?", 2);
  const access = analysis.sourceText.match(/(?:marches? étroites?|escaliers? étroits?|narrow stairs?|tight stair(?:s|well)?|no elevator|pas d[’']ascenseur|sans ascenseur)/gi) ?? [];
  if (!access.length && !/\b(?:ground floor|level access|rez-de-chaussee|plain-pied|ascenseur|elevator)\b/.test(fold(deliveryClause))) {
    ask("delivery_dropoff_access", french ? "Quel est le trajet de portage depuis le véhicule jusqu’à la pièce de livraison (étage, escaliers ou ascenseur)?" : "What is the carry path from the vehicle to the delivery room, including floor, stairs or elevator?", 2);
  }

  const timeWindow = analysis.sourceText.match(/\b\d{1,2}\s*h(?:\s*\d{2})?\s*(?:à|a|[-–])\s*\d{1,2}\s*h(?:\s*\d{2})?\b/i)?.[0];
  const dated = /\b(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|demain|aujourd'hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))\b/.test(source);
  if (!answers.schedule && !(dated && (analysis.scheduleWindow || timeWindow))) ask("schedule", timeWindow
    ? (french ? "Pour quelle date avez-vous la fenêtre " : "On what date is the ") + timeWindow + (french ? "?" : " window?")
    : (french ? "Quelle date et quelle plage horaire faut-il prévoir?" : "What date and time window should we plan for?"));

  const sized = (french ? "la télé" : "the TV") + (size ? (french ? " de " + size + " pouces" : " (" + size + " inches)") : "");
  const boxKnown = answers.delivery_packaging === true || !unpackaged.test(source) && /\b(?:in (?:its |the )?(?:original )?box|already boxed|dans sa boite d'origine)\b/.test(source);
  const protectionNeeded = answers.delivery_packaging === false || unpackaged.test(source) || fittedCase.test(source);
  if (!boxKnown && !protectionNeeded) {
    questions.push({ id: "delivery_packaging", label: french ? "La télé a-t-elle un emballage adapté au transport?" : "Is the TV already in fitted protective packaging?", required: true, type: "boolean", taskBlockId: "task_1_transport_handling" });
  }
  const protection = french ? (protectionNeeded ? "dans une caisse rembourrée adaptée" : "dans un emballage adapté")
    : (protectionNeeded ? "in a fitted padded screen case" : "in fitted protective packaging");
  const pickLabel = (french ? "Récupérer " : "Pick up ") + sized + (pickupPlace ? " " + pickupPlace : "") + (french ? " et la charger debout " : " and load it upright ") + protection;
  const deliverLabel = (french ? "Transporter et livrer " : "Transport and deliver ") + sized + (deliveryPlace ? " " + deliveryPlace : "") + (access.length ? " (" + access.join(", ") + ")" : "");
  const labels = [pickLabel, deliverLabel];
  const complete = Boolean(pickup && delivery);
  const routeNodes = complete ? [{ location: pickup!, actions: [pickLabel] }, { location: delivery!, actions: [deliverLabel] }] : [];
  const resources = [catalog.vehicle, catalog.straps].filter(Boolean);
  if (protectionNeeded) resources.push({ id: "screen_case", name: "Padded TV case", purpose: "Protect the screen upright; Doneeo arranges pickup and return after any rental is approved.", required: true, rentalEstimate: 28 });
  const gates = french ? [
    "Vérifier l’autorisation de retrait et l’état de l’écran. Confirmer la disponibilité des sangles et de la protection au magasin. Faire approuver toute location avant réservation.",
    "Vérifier le passage avec l’écran protégé avant de le porter. Déposer la télé à l’endroit convenu et vérifier son état avec le destinataire.",
  ] : [
    "Verify release and screen condition. Confirm the protection and straps are available at pickup. Obtain approval before reserving a rental.",
    "Verify clearance for the protected screen before carrying it. Place the TV in the agreed room and check its condition with the recipient.",
  ];
  if (timeWindow) gates[0] += (french ? " Fenêtre demandée : " : " Requested window: ") + timeWindow + ".";
  if (mounting) {
    for (const [id, label, localized] of [
      ["wall_type", "What material is the wall at the TV location?", "Quel est le matériau du mur pour la télé?"],
      ["mount_hardware_status", "Do you have a compatible bracket and fasteners for this TV and wall?", "Avez-vous le support et les fixations compatibles avec cet écran et ce mur?"],
      ["concealed_services", "Are there known cables, pipes or restrictions at the mounting location?", "Y a-t-il des câbles, conduites ou restrictions à cet emplacement?"],
    ]) {
      if (answers[id] === undefined) questions.push({id, label: french ? localized : label,
        type: "text", required: true, taskBlockId: "task_3_mounting"});
    }
  }
  const taskDetails = labels.map((label, index) => {
    const id = index ? "screen_delivery" : "screen_pickup";
    const minutes = index && tightPath ? 35 : 25;
    const primitive: TaskPrimitive = {
      id, label, itemId: "television", domain: "transport_handling", workAction: index ? "delivery" : "pickup",
      ...(complete ? { locationIndex: index } : {}), quantity: 1, unitMinutes: minutes, personMinutes: minutes * 2,
      minimumCrew: 2, recommendedCrew: 2, qualification: "skilled_executor", parallelizable: false,
      dependencies: index ? ["screen_pickup"] : [],
    };
    return { primitive, phases: [primitive], completionGate: gates[index], resourceIds: resources.map(item => item.id), requiresVehicle: true };
  });
  if (mounting) {
    const primitive: TaskPrimitive = {
      id: "screen_mount", label: french ? "Fixer la télé au mur et vérifier sa stabilité" : "Wall-mount the TV, level it and verify stability",
      domain: "mounting", itemId: "television", quantity: 1, unitMinutes: 55, personMinutes: 110,
      minimumCrew: 2, recommendedCrew: 2, qualification: "skilled_executor", parallelizable: false,
      dependencies: ["screen_delivery"], ...(complete ? { locationIndex: 1 } : {}),
    };
    const kit = [catalog.drill, catalog.mounting_hardware].filter(Boolean);
    resources.push(...kit);
    taskDetails.push({ primitive, phases: [primitive], requiresVehicle: false, resourceIds: kit.map(item => item.id),
      completionGate: "Verify wall suitability and hardware compatibility before mounting. Confirm stability and placement with the customer." });
    if (complete) routeNodes[1].actions.push(primitive.label);
  }
  return { taskDetails, equipment: resources, questions, routeNodes, items: [sized], localTaskModel: undefined };
}

