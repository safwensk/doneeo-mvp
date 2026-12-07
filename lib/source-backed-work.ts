// The architect may identify a split. The customer's text determines what
// each operation does, which resources it uses and how much work is involved.
const box = String.raw`(?:boxes|bins|cartons|totes)`;
const item = String.raw`(?:(?:the|our|my|some|sealed|light|donation|storage|labeled|labelled|packed)\s+)*${box}`;
const room = String.raw`(?:(?:the|our|my|ground[- ]floor|main|back|front)\s+)*(?:reception(?: area)?|lobby|storage room|stockroom|supply room|mailroom|office|closet)`;
const carry = new RegExp(String.raw`^((?:move|carry|transfer) (${item}) from (${room}) (?:into|to) (${room}))$`, "i");
const sort = new RegExp(String.raw`^(?:sort|group|organize) (?:them|these|(?:the |our )?${box}) (?:by|according to) (?:their |the )?(?:existing labels|labels already on (?:them|the ${box})|labels)$`, "i");
const visitIntro = /^(?:our|the) (?:[\p{L}’'-]+ ){0,5}(?:centre|center|office|building|school|library|warehouse) (?:needs?|requests?) (?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|daily|weekly|monthly|monday|tuesday|wednesday|thursday|friday|saturday|sunday) ){0,4}visits? to /iu;
const countFact = new RegExp(String.raw`^(?:(?:approx(?:imately)?|about|around) )?(\d{1,3}) (light |sealed )?${box}(?: (?:a|each|per) visit)?$`, "i");
const truckFact = /^(?:our|my|the) (?:hand truck|dolly) is (?:available|on site|onsite)$/i;
const keyFact = /^(?:the |our )?(?:storage |room )?key (?:stays|is|remains) with (?:the )?staff$/i;

function normalize(text: string) {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

export function onsiteContainerWork(source: string, hints: readonly string[] = []) {
  const lines = source.trim().split(/[.!?;\n]+/).map(text => text.trim()).filter(Boolean);
  const [first, ...remainder] = lines;
  if (!first) return;
  const instruction = (line: string) => line.replace(visitIntro, "").replace(/^(?:please\s+|(?:on each visit|then|finally),?\s+)/i, "");
  let clauses = instruction(first).split(/,?\s+(?:and then|and|then)\s+/i);
  let facts = remainder;
  if (clauses.length !== 2 && hints.length) {
    // For separated instructions the architect can point to complete original
    // clauses. Keep their source order and account for every intervening fact.
    const quotes = new Set(hints.map(text => normalize(text).replace(/[.!?]+$/, "")));
    clauses = [];
    facts = [];
    for (const line of lines) {
      const command = instruction(line);
      if (quotes.has(normalize(command)) || quotes.has(normalize(line))) clauses.push(command);
      else facts.push(line);
    }
  }
  if (clauses.length !== 2) return;
  const movement = clauses[0].match(carry);
  if (!movement || !sort.test(clauses[1]) || normalize(movement[3]) === normalize(movement[4])) return;
  let count: number | undefined;
  let approximate = false;
  let light = /\blight\b/i.test(movement[2]);
  let handTruck = false;
  let staffKey = false;
  for (const fact of facts.flatMap(text => text.split(/\s+and\s+/i))) {
    const amount = fact.match(countFact);
    if (amount && count === undefined && Number(amount[1]) > 0) {
      count = Number(amount[1]);
      approximate = /^(?:approx|about|around)/i.test(fact);
      light ||= amount[2]?.trim().toLowerCase() === "light";
    } else if (truckFact.test(fact)) handTruck = true;
    else if (keyFact.test(fact)) staffKey = true;
    else return; // Other work or constraints must survive a different planner.
  }
  // Without a confirmed light load the ordinary handling intake must assess
  // weight, access and crew before this work can be priced.
  if (!light || count === undefined) return;
  return { clauses, items: movement[2].replace(/^(?:the|our|my|some) /i, ""), origin: movement[3], destination: movement[4], count, approximate, handTruck, staffKey };
}

export function verifyArchitectTaskClauses(source: string, sourceQuotes: unknown, tasks: unknown, steps: unknown) {
  const proposed: string[] = [sourceQuotes, tasks, steps].flatMap(value => Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string" && v.length <= 400).slice(0, 10) : []);
  if (!proposed.length) return;
  const quotes = new Set(proposed.map(text => normalize(text).replace(/[.!?]+$/, "")));
  const work = onsiteContainerWork(source, proposed);
  if (work?.clauses.every(clause => quotes.has(normalize(clause)))) return work.clauses;
}
