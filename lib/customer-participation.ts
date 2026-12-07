export function customerParticipationFromText(source: string): boolean | undefined {
  const statements = source.replace(/[’‘]/g, "'").split(/[.!?;\n]+/).map(statement => statement.trim());
  const clearChoices = statements.filter(statement => !/\b(?:maybe|might|not sure|unsure|depends|(?:if|whether) (?:i|we) (?:can|could|will|can't|cannot)|if (?:i|we) (?:am|are)\b)\b/i.test(statement));
  const frenchChoices = clearChoices.map(statement => statement.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
    .filter(statement => !/\b(?:peut-etre|pas sur|incertain|si (?:je|nous) (?:peux|pouvons)|a voir)\b/.test(statement));
  const prefersWholeJob = /(?:^|\b(?:you|doneeo|your team|the crew)(?:\s+(?:can|could|should|to|will))?\s+)(?:please\s+)?(?:handle|do|take care of)\s+(?:the (?:whole|entire|full) (?:job|work|task|move|thing)|everything|it all)\b|\b(?:handle|do) (?:it|the (?:job|work|task|move)) without (?:me|us)\b/i;
  const cannotParticipate = /\b(?:i|we|the customer)\s+(?:can't|cannot|can not|won't|will not|(?:am|are|is)?\s*(?:unable to|not able to))\s+(?:safely\s+)?(?:help|assist|participate|take part|lift|carry|be (?:there|present|on site))\b/i;
  if (clearChoices.some(statement => prefersWholeJob.test(statement) || cannotParticipate.test(statement))
    || frenchChoices.some(statement => /\b(?:je (?:ne )?peux pas|nous (?:ne )?pouvons pas)\s+(?:aider|participer|soulever|porter|tenir l'autre bout)\b|\b(?:prenez|gerez)\s+(?:tout|le travail au complet)\s+en charge\b/.test(statement))) return false;
  const canParticipate = /\b(?:i|we)(?:'ll|\s+(?:can|will|am able to|are able to))\s+(?:(?:be (?:there|home|on site) to |safely )?(?:help|assist)\b(?!\s+(?:with|by|answer|provide)\b)|(?:help|assist) with (?:the (?:job|work|task|move|lift|carry)|lifting|carrying|moving|loading|unloading|assembly|sorting|organi[sz]ing|light items)\b|(?:take part|participate|join in|work alongside|be the second person|lift|carry|load|unload)\b)/i;
  if (clearChoices.some(statement => canParticipate.test(statement))
    || frenchChoices.some(statement => /\b(?:je peux|nous pouvons)\s+(?:aider|participer|soulever|porter|tenir l'autre bout|prendre une extremite|donner un coup de main)\b/.test(statement))) return true;
  return undefined;
}

export function normalizeCustomerParticipationAnswer(answer: unknown): boolean | undefined {
  if (typeof answer === "boolean") return answer;
  if (typeof answer !== "string") return undefined;
  const choice = customerParticipationFromText(answer);
  if (choice !== undefined) return choice;
  if (/^\s*(?:yes|yep|yeah|sure|i can|oui|je peux)[.!\s]*$/i.test(answer)) return true;
  if (/^\s*(?:no|nope|no thanks|i can['’]t|doneeo can handle it|non|non merci)[.!\s]*$/i.test(answer)) return false;
  return undefined;
}
