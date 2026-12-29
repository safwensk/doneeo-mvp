import type { PlannerAnalysis, PlannerQuestion } from "./planner";

export type PhotoFollowUp = {
  kind: "access" | "appliance" | "damage" | "fixture";
  label: string;
  guidance: string;
};

export type PhotoRequest = PhotoFollowUp & { taskId?: string; questionId: string };

const prompts = {
  access: {
    kind: "access",
    label: "Add a photo of the carrying path",
    guidance: "A photo of the stairs, doorway or tight turn helps me plan how to carry the item. Include any required measurements and stair counts in your answer.",
  },
  applianceModel: {
    kind: "appliance",
    label: "Add a photo of the appliance model label",
    guidance: "A photo of a reachable model label helps me identify the parts and tools for the job. Include any requested measurements in your answer.",
  },
  applianceConnection: {
    kind: "appliance",
    label: "Add a photo of the visible appliance hookup",
    guidance: "A photo of a visible, safely accessible hookup helps me plan which installation parts to bring. Leave the appliance and connections in place.",
  },
  damage: {
    kind: "damage",
    label: "Add a photo of the affected area",
    guidance: "A photo of the affected item or surface helps me plan what to inspect and bring. Take it from a safe position and describe the issue in your answer.",
  },
  fixture: {
    kind: "fixture",
    label: "Add a photo of the fixture or mounting area",
    guidance: "A photo of the bracket or intended mounting surface helps me plan the work. Include any requested measurements and known wall details in your answer.",
  },
} satisfies Record<string, PhotoFollowUp>;

type Question = Pick<PlannerQuestion, "id" | "label" | "help">;

const nonVisualId = /(?:^|_)(?:date|schedule|deadline|time|frequency|recurrence|address|contact|phone|email|availability|budget|payment|permission|licen[cs]e|permit|floor|access_code|lockbox)(?:_|$)/;
const nonVisualLabel = /\b(?:what|which) (?:date|day|time|address|street|phone number|email)\b|\b(?:when (?:can|do|does|is|will|should)|how often|who (?:will|can|should)|permit|licen[cs]e|licensed|insurance|certification|(?:access|entry|door|gate|lockbox) code)\b/i;
const accessId = /^(?:stop_\d+_access|delivery_(?:pickup|dropoff)_access|handling_access|sofa_access_fit|dining_table_access_fit)(?:_\d+)?$/;
const appliance = /\b(?:appliance|dishwasher|washer|dryer|refrigerator|fridge|stove|range|lave-vaisselle|refrigerateur|laveuse|secheuse|cuisiniere)\b/i;
const fixture = /\b(?:wall mount|mounting|bracket|fixture|sconce|plaster|drywall|mur|support mural|luminaire|fixation)\b/i;

const withoutAccents = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "");

/** Select visual context for the active question while keeping its normal answer required as before. */
export function photoFollowUpFor(question: Question | null | undefined, taskTitle?: string | null): PhotoFollowUp | null {
  if (!question || nonVisualId.test(question.id)) return null;

  if (question.id === "dolly_rating") return {
    kind: "fixture", label: "Add a photo of the dolly’s load rating",
    guidance: "Show the label if it’s accessible. Please include the printed rating in your reply.",
  };
  const label = withoutAccents(question.label);
  if (nonVisualLabel.test(label)) return null;

  const details = `${label} ${withoutAccents(question.help ?? "")}`;
  const context = `${details} ${withoutAccents(taskTitle ?? "")}`;

  if (accessId.test(question.id) || /\b(?:carrying path|carrying route|loading path|doorways?|narrow turns?|flights? of stairs|stairs?|stairwells?|escaliers?|portes? etroites?)\b/i.test(label)
    || (/\b(?:access path|access route|access to the)\b/i.test(label) && /\b(?:stairs?|doorways?|narrow turns?)\b/i.test(details))) return prompts.access;

  if (appliance.test(context)) {
    if (/(?:^|_)model(?:_\d+)?$/.test(question.id) || /\b(?:model(?: number)?|numero de modele|modele)\b/i.test(label)) return prompts.applianceModel;
    if (/(?:^|_)connection(?:_scope)?(?:_\d+)?$/.test(question.id)
      || /\b(?:hookups?|(?:water|drain|gas|power|electrical) connections?|raccordements?|branchements?)\b/i.test(label)) return prompts.applianceConnection;
  }

  if (/^(?:maintenance_condition|surface_condition)(?:_\d+)?$/.test(question.id)
    || /\b(?:visible damage|damaged area|where.{0,24}damaged|cracks?|dents?|peeling|dommages? visibles?|fissures?)\b/i.test(label)) return prompts.damage;

  if (/^(?:wall_type|mounted_item|mount_hardware_status|lamp_replacement_type)(?:_\d+)?$/.test(question.id)
    || (fixture.test(context) && /\b(?:surface|wall material|wall type|mounting area|bracket|fixture model|type de mur|modele|fixation)\b/i.test(label))) return prompts.fixture;

  return null;
}

function accessPhotoFor(question: PlannerQuestion): PhotoFollowUp {
  const pickup = /\b(?:pickup|pick up|collect)\b/i.test(question.label) || /^stop_1_access$|^delivery_pickup_access$/i.test(question.id);
  const delivery = /\b(?:delivery|drop[- ]?off)\b/i.test(question.label) || /^delivery_dropoff_access$/i.test(question.id);
  if (!pickup && !delivery) return prompts.access;
  return { ...prompts.access, label: `Add a photo of the ${pickup ? "pickup" : "delivery"} carrying path` };
}

/** Offer a photo only as a way to clarify the question currently being answered. */
export function proposeJobPhoto(
  analysis: Pick<PlannerAnalysis, "title" | "sourceText" | "taskBlocks" | "extractedAnswers"> | null | undefined,
  question: PlannerQuestion | undefined,
): PhotoRequest | null {
  if (!analysis || !question || question.required === false || Object.hasOwn(analysis.extractedAnswers, question.id)) return null;
  const tasks = analysis.taskBlocks ?? [];
  const task = tasks.find(item => item.id === question.taskBlockId);
  const context = tasks.length <= 1 ? `${task?.title ?? analysis.title} ${analysis.sourceText}` : task?.title;
  const prompt = photoFollowUpFor(question, context);
  if (!prompt) return null;
  return {
    ...(prompt.kind === "access" ? accessPhotoFor(question) : prompt),
    taskId: question.taskBlockId,
    questionId: question.id,
  };
}
