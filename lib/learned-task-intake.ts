import { classifyTaskAction } from "./task-action-classifier";

// Anchor the model to an explicitly requested action and the surrounding
// source spans. It classifies the action without supplying new facts.
const passiveAction = /\b[a-z]{3,}(?:ed|ee?s?)(?=\s+(?:into|onto|to|by|according to|in|en|dans|par|selon|vers)\b)/g;
const requestCue = /^(?:please\s+)?(?:i\s+(?:also\s+)?(?:need|want|would like)|i'd like|je\s+(?:veux|voudrais|souhaite)|j'(?:ai besoin|aimerais|voudrais))\b/;

export function inferLocalTask(original: string, command: string, classify: typeof classifyTaskAction = classifyTaskAction) {
  if (process.env.DONEEO_TASK_ML === "off" || !requestCue.test(original) || command === original) return;
  const intents = [...command.matchAll(passiveAction)].flatMap(candidate => {
    const subject = command.slice(0, candidate.index).trim();
    const complement = command.slice(candidate.index + candidate[0].length).trim();
    if (subject.length < 3 || subject.length > 120 || complement.length > 100
      || /\b(?:not|never|pas|jamais|already|deja)\b/.test(subject)
      || /\b(?:unless|if|si|sauf)\b/.test(complement)) return [];
    const actionPhrase = [candidate[0], ...complement.split(/\s+/, 5)].join(" ");
    const intent = classify(actionPhrase);
    return intent ? [{ action: intent.action, subject, complement }] : [];
  });
  const [intent] = intents;
  if (intents.length === 1 && intent.action === "organize") {
    return { ...intent, action: intent.action };
  }
}
