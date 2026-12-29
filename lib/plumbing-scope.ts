export function plumbingInspectionOnly(source: string) {
  const text = source.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!/\b(?:plumb\w*|plomb\w*|sink|drip|evier|lavabo|siphon)\b/.test(text)
    || !/\b(?:inspect\w*|diagnos\w*|assess\w*|verifi\w*)\b/.test(text)) return false;

  const assertions = text.split(/[.!?;\n]+/).filter(clause =>
    !/^\s*(?:do not|don't|no|ne|pas de|sans|if|si|sauf|only after|before i approve|avec mon accord)\b/.test(clause));
  return !assertions.some(clause => /(?:^|\b(?:to|and|then|puis|et|pour|de)\s+)(?:repair|fix|replace|install|change|repar\w*|remplac\w*|install\w*|chang\w*)\b/.test(clause.trim()));
}

export function requestsInspectionReport(source: string) {
  return /\b(?:send|give|write|provide|envoi\w*|enverr\w*|transme\w*|fourni\w*)\b.{0,70}\b(?:findings?|report|note|summary|update|rapport|compte rendu)\b/i.test(source);
}
